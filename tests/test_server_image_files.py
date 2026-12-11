#!/usr/bin/env python3
"""Regression tests for the files baked into the server image.

Bug: the installer copied ban_manager.py and player_manager.py into the
server container without rowfmt.py, which both import. The ban expiry daemon
then failed with ModuleNotFoundError on every expired ban.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DOCKERFILE = os.path.join(ROOT, 'docker', 'server', 'Dockerfile')


def dockerfile_lib_files():
    """lib/ files the server Dockerfile copies into /dayz/lib/."""
    with open(DOCKERFILE, encoding='utf-8') as f:
        for line in f:
            if line.startswith('COPY ') and line.rstrip().endswith('/dayz/lib/'):
                return [p for p in line.split()[1:-1]]
    raise AssertionError('no COPY ... /dayz/lib/ line in the server Dockerfile')


def stack_image_sources():
    """DAYZ_SERVER_IMAGE_SOURCES from lib/stack.sh (what the image hash covers)."""
    out = subprocess.run(['bash', '-c', 'source "{}/lib/stack.sh"; printf "%s\\n" '
                          '"${{DAYZ_SERVER_IMAGE_SOURCES[@]}}"'.format(ROOT)],
                         capture_output=True, text=True, check=True).stdout
    return out.split()


class ServerImageFilesTest(unittest.TestCase):
    def test_hash_covers_every_copied_file(self):
        sources = stack_image_sources()
        for path in dockerfile_lib_files() + ['run.sh', 'docker/server/Dockerfile']:
            self.assertIn(path, sources)
        for path in sources:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, path)), path)

    def test_python_helpers_import_with_only_the_copied_files(self):
        tmp = tempfile.mkdtemp()
        try:
            for path in dockerfile_lib_files():
                shutil.copy(os.path.join(ROOT, path), tmp)
            for name in os.listdir(tmp):
                if not name.endswith('.py'):
                    continue
                module = name[:-3]
                result = subprocess.run(
                    [sys.executable, '-I', '-c',
                     'import sys; sys.path.insert(0, sys.argv[1]); import {}'.format(module), tmp],
                    capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, '{}: {}'.format(name, result.stderr))
        finally:
            shutil.rmtree(tmp)

    def test_daemon_helpers_are_copied(self):
        names = [os.path.basename(p) for p in dockerfile_lib_files()]
        with open(os.path.join(ROOT, 'lib', 'ban_expiry_daemon.sh'), encoding='utf-8') as f:
            used = set(re.findall(r'(\w+\.py)', f.read()))
        self.assertTrue(used, 'expected the daemon to call python helpers')
        self.assertLessEqual(used, set(names))


if __name__ == '__main__':
    unittest.main()
