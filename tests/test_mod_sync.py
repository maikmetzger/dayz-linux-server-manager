#!/usr/bin/env python3
"""Regression tests for run.sh sync-mods (audit M3).

A wrong Steam password or a failed download only printed a warning and
sync-mods exited 0, so both UIs reported "Sync done" and cleared
[SYNC NEEDED] while the server still had the old mods.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RUN_SH = os.path.join(ROOT, 'run.sh')


class ModSyncTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.server = os.path.join(self.dir, 'serverfiles')
        self.config = os.path.join(self.dir, 'config')
        self.state = os.path.join(self.dir, 'state')
        for d in (self.server, self.config, self.state):
            os.makedirs(d)
        with open(os.path.join(self.config, 'mods.txt'), 'w') as f:
            f.write('111\n222\n')
        self.steamcmd = os.path.join(self.dir, 'steamcmd.sh')

    def tearDown(self):
        shutil.rmtree(self.dir)

    def fake_steamcmd(self, output, create=()):
        """steamcmd that prints OUTPUT and creates the workshop folders in CREATE."""
        ws = os.path.join(self.server, 'steamapps', 'workshop', 'content', '221100')
        lines = ['#!/bin/sh'] + [f'mkdir -p "{ws}/{i}"' for i in create]
        lines.append(f"printf '%s\\n' '{output}'")
        with open(self.steamcmd, 'w') as f:
            f.write('\n'.join(lines) + '\n')
        os.chmod(self.steamcmd, 0o755)

    def sync(self):
        # every folder in the temp dir: the /dayz defaults need root (CI runs as a normal user)
        env = dict(os.environ, STEAMCMD=self.steamcmd, DZ_ROOT=self.dir, DZ_SERVERFILES=self.server, DZ_CONFIG_DIR=self.config,
                   DZ_PROFILE=os.path.join(self.dir, 'profile'), DZ_STATE=self.state, STEAM_USER='user', STEAM_PASS='pw', DZ_STEAM_TMPDIR=self.dir)
        return subprocess.run(['bash', RUN_SH, 'sync-mods'], capture_output=True, text=True, env=env)

    def test_success(self):
        self.fake_steamcmd('Success. Downloaded item 111', create=('111', '222'))
        res = self.sync()
        self.assertEqual(res.returncode, 0, res.stderr)
        with open(os.path.join(self.state, 'mods.args')) as f:
            self.assertEqual(f.read(), '@111;@222')

    def test_failed_login_is_an_error(self):
        self.fake_steamcmd('FAILED login with result code Invalid Password', create=('111', '222'))
        res = self.sync()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('failed login or download', res.stderr)

    def test_missing_mod_is_an_error_but_the_rest_is_linked(self):
        self.fake_steamcmd('ERROR! Download item 222 failed (Failure).', create=('111',))
        res = self.sync()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('1 mod(s)', res.stderr)
        with open(os.path.join(self.state, 'mods.args')) as f:
            self.assertEqual(f.read(), '@111')
        self.assertEqual([n for n in os.listdir(self.dir) if 'steamcmd' in n and n != 'steamcmd.sh'], [])


if __name__ == '__main__':
    unittest.main()
