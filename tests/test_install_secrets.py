#!/usr/bin/env python3
"""Regression tests for the installer's passwords (audit H1, M4).

The RCON default was "rcon" plus three digits of the clock (1000 values,
brute forced in seconds over UDP), the admin default "changeme<epoch>".
"""
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INSTALLER = os.path.join(ROOT, 'install-dayz-docker.sh')


def run(script, **env):
    full = dict(os.environ, **env)
    return subprocess.run(['bash', '-c', f'source "{INSTALLER}"; set +e; {script}'], capture_output=True,
                          text=True, env=full, stdin=subprocess.DEVNULL)


class InstallSecretsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def read(self, name, *path):
        with open(os.path.join(self.tmp, name, *path)) as f:
            return f.read()

    def test_a_missing_rcon_password_is_random_and_shown_once(self):
        inst = os.path.join(self.tmp, 'server1')
        res = run(f'CLI_ADMIN_PASS=Adm1nGiven; create_instance "{inst}" server1 yes 2302 27016 user pw "" 0 0; show_generated_secrets',
                  DAYZ_SERVERS_ROOT=self.tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        rcon = re.search(r'^RConPassword (\S+)$', self.read('server1', 'data', 'config', 'BEServer_x64.cfg'), re.M).group(1)
        self.assertRegex(rcon, r'^[A-Za-z0-9]{20}$')
        self.assertIn(rcon, res.stdout)
        self.assertIn('passwordAdmin = "Adm1nGiven"', self.read('server1', 'data', 'config', 'serverDZ.cfg'))
        self.assertNotIn('Adm1nGiven', res.stdout)

    def test_given_passwords_are_kept_and_not_printed(self):
        inst = os.path.join(self.tmp, 'server2')
        res = run(f'CLI_ADMIN_PASS=Adm1nGiven; CLI_RCON_PASS=RconGiven9; create_instance "{inst}" server2 yes 2402 27116 user pw "" 0 0; '
                  'show_generated_secrets', DAYZ_SERVERS_ROOT=self.tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn('RConPassword RconGiven9\n', self.read('server2', 'data', 'config', 'BEServer_x64.cfg'))
        self.assertNotIn('RconGiven9', res.stdout)

    def test_the_admin_password_is_required(self):
        res = run('parse_args --steam-user u --name s1', DAYZ_STEAM_PASS='sp')
        self.assertEqual(res.returncode, 1)
        self.assertIn('--admin-pass', res.stderr)

    def test_passwords_from_the_environment(self):
        res = run('parse_args --steam-user u --name s1; echo "$CLI_STEAM_PASS|$CLI_ADMIN_PASS|$CLI_RCON_PASS|$CLI_MODE"',
                  DAYZ_STEAM_PASS='sp', DAYZ_ADMIN_PASS='ap', DAYZ_RCON_PASS='rp')
        self.assertIn('\nsp|ap|rp|1\n', '\n' + res.stdout)
        warn = run('parse_args --steam-user u --steam-pass x --admin-pass y')
        self.assertIn('--steam-pass puts the password on the command line', warn.stderr)


if __name__ == '__main__':
    unittest.main()
