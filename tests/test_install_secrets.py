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

    def test_default_passwords_are_random_and_shown_once(self):
        inst = os.path.join(self.tmp, 'server1')
        res = run(f'create_instance "{inst}" server1 yes 2302 27016 user pw "" 0 0 ""; show_generated_secrets',
                  DAYZ_SERVERS_ROOT=self.tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        with open(os.path.join(inst, 'data', 'config', 'BEServer_x64.cfg')) as f:
            rcon = re.search(r'^RConPassword (\S+)$', f.read(), re.M).group(1)
        with open(os.path.join(inst, 'data', 'config', 'serverDZ.cfg')) as f:
            admin = re.search(r'passwordAdmin = "([^"]*)"', f.read()).group(1)
        for secret in (rcon, admin):
            self.assertRegex(secret, r'^[A-Za-z0-9]{20}$')
        self.assertNotEqual(rcon, admin)
        self.assertIn(f'RCON:                {rcon}', res.stdout)
        self.assertIn(f'DayZ admin (#login): {admin}', res.stdout)

    def test_given_passwords_are_kept_and_not_printed(self):
        inst = os.path.join(self.tmp, 'server2')
        res = run(f'CLI_ADMIN_PASS=Adm1nGiven; create_instance "{inst}" server2 yes 2402 27116 user pw "" 0 0 RconGiven9; '
                  'show_generated_secrets', DAYZ_SERVERS_ROOT=self.tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        with open(os.path.join(inst, 'data', 'config', 'BEServer_x64.cfg')) as f:
            self.assertIn('RConPassword RconGiven9\n', f.read())
        self.assertNotIn('Generated passwords', res.stdout)

    def test_passwords_from_the_environment(self):
        res = run('parse_args --steam-user u --name s1; echo "$CLI_STEAM_PASS|$CLI_ADMIN_PASS|$CLI_RCON_PASS|$CLI_MODE"',
                  DAYZ_STEAM_PASS='sp', DAYZ_ADMIN_PASS='ap', DAYZ_RCON_PASS='rp')
        self.assertIn('\nsp|ap|rp|1\n', '\n' + res.stdout)  # an exit trap adds terminal codes after it
        warn = run('parse_args --steam-user u --steam-pass x --admin-pass y')
        self.assertIn('--steam-pass puts the password on the command line', warn.stderr)


if __name__ == '__main__':
    unittest.main()
