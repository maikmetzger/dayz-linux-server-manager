#!/usr/bin/env python3
"""Regression tests for files the manager and the server container share (audit M7, L5).

bans.json was written in place without a lock: the ban expiry daemon and the
manager could undo each other's change, and a crash mid-write left a
truncated file that blocked every later ban. The daemon emptied bans.txt
when grep failed and removed every line that only started with the GUID.
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
BAN_MANAGER = os.path.join(ROOT, 'lib', 'ban_manager.py')
DAEMON = os.path.join(ROOT, 'lib', 'ban_expiry_daemon.sh')


class ParallelBansTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.file = os.path.join(self.dir, 'bans.json')

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_parallel_adds_all_survive(self):
        procs = [subprocess.Popen([sys.executable, BAN_MANAGER, '--file', self.file, 'add',
                                   '--guid', f'g{i}', '--name', f'p{i}', '--duration', 'perm'],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                 for i in range(12)]
        for p in procs:
            self.assertEqual(p.wait(), 0)
        with open(self.file) as f:
            guids = {b['guid'] for b in json.load(f)['bans']}
        self.assertEqual(guids, {f'g{i}' for i in range(12)})

    def test_no_temp_files_left(self):
        subprocess.run([sys.executable, BAN_MANAGER, '--file', self.file, 'add', '--guid', 'g',
                        '--name', 'p', '--duration', '1h'], check=True, capture_output=True)
        self.assertEqual(sorted(os.listdir(self.dir)), ['bans.json', 'bans.json.lock'])


class RemoveBanLineTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.file = os.path.join(self.dir, 'bans.txt')
        with open(self.file, 'w') as f:
            f.write('abc -1\nabcdef -1\n1.2.3.4 -1\n')
        os.chmod(self.file, 0o640)

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_remove(self, guid, env=None):
        return subprocess.run(['bash', '-c', f'source "{DAEMON}"; remove_ban_line "$1" "$2"', '_', guid, self.file],
                              capture_output=True, text=True, env=env)

    def read(self):
        with open(self.file) as f:
            return f.read()

    def test_exact_first_field_only(self):
        self.assertEqual(self.run_remove('abc').returncode, 0)
        self.assertEqual(self.read(), 'abcdef -1\n1.2.3.4 -1\n')
        self.assertEqual(stat.S_IMODE(os.stat(self.file).st_mode), 0o640)

    def test_failed_filter_keeps_the_file(self):
        shim = os.path.join(self.dir, 'bin')
        os.makedirs(shim)
        with open(os.path.join(shim, 'awk'), 'w') as f:
            f.write('#!/bin/sh\nexit 2\n')
        os.chmod(os.path.join(shim, 'awk'), 0o755)
        env = dict(os.environ, PATH=shim + os.pathsep + os.environ['PATH'])
        self.assertNotEqual(self.run_remove('abc', env).returncode, 0)
        self.assertEqual(self.read(), 'abc -1\nabcdef -1\n1.2.3.4 -1\n')
        self.assertEqual(sorted(os.listdir(self.dir)), ['bans.txt', 'bin'])


if __name__ == '__main__':
    unittest.main()
