#!/usr/bin/env python3
"""Tests for lib/migrate.sh: old host folder instances into the volume layout.

Docker is not needed: the copy, verification and marker steps work on plain
folders. Stopping containers is covered by the end to end check.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


def bash(script, **env):
    prelude = (
        'set -euo pipefail; SCRIPT_DIR="{root}"; '
        'for lib in utils docker instance stack instance_files migrate; do '
        'source "$SCRIPT_DIR/lib/$lib.sh"; done; '
    ).format(root=ROOT)
    full_env = dict(os.environ, **env)
    return subprocess.run(['bash', '-c', prelude + script], capture_output=True,
                          text=True, env=full_env)


def write(path, text, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)
    os.chmod(path, mode)


class MigrateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.legacy = os.path.join(self.tmp, 'legacy')
        self.servers = os.path.join(self.tmp, 'servers')
        os.makedirs(self.servers)
        self.old = os.path.join(self.legacy, 'dayz-alpha')
        owner = '{}:{}'.format(os.getuid(), os.getgid())
        write(os.path.join(self.old, '.dayz-instance'),
              'INSTANCE_NAME=alpha\nCONTAINER_NAME=dayz-alpha\nDIR=/x\nDZ_PORT=2302\n'
              'DZ_QUERY_PORT=27016\nHOST_NETWORK=no\n', 0o600)
        write(os.path.join(self.old, '.env'),
              'PUID={}\nPGID={}\nDZ_PORT=2402\nDZ_QUERY_PORT=27116\n'.format(*owner.split(':')), 0o600)
        write(os.path.join(self.old, 'data', 'config', 'serverDZ.cfg'), 'hostname = "Alpha";\n', 0o600)
        write(os.path.join(self.old, 'data', 'profile', 'server.log'), 'log\n')
        os.symlink('../config/serverDZ.cfg', os.path.join(self.old, 'data', 'profile', 'cfg-link'))
        self.env = dict(DAYZ_SERVERS_ROOT=self.servers, LEGACY_HOST_ROOT='/home/me/servers',
                        MIGRATE_LEGACY_ROOT=self.legacy)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def run_copy(self):
        """read + copy + verify + mark, without the container step."""
        return bash(
            'm_name=""; m_container=""; m_host_net=""; m_port=""; m_query=""; m_owner=""; '
            'legacy_dir="${LEGACY}"; LEGACY_HOST_ROOT=/home/me/servers; '
            'migrate_read_instance "$legacy_dir"; target="$(servers_root)/$m_name"; '
            'migrate_copy_instance "$legacy_dir" "$target"; '
            'migrate_verify "$legacy_dir" "$target" && echo VERIFIED; '
            'move_steam_credentials "$target" "$m_owner"; '
            'migrate_mark_legacy "$legacy_dir" "$target"; echo "$m_name $m_host_net $m_port $m_query"',
            LEGACY=self.old, **self.env)

    def test_finds_old_instances_but_not_volume_ones(self):
        write(os.path.join(self.legacy, 'new', '.dayz-instance'), 'INSTANCE_NAME=new\nLAYOUT=volume\n')
        result = bash('migrate_find_legacy "{}"'.format(self.legacy), **self.env)
        self.assertEqual(result.stdout.split(), [os.path.join(self.old, '.dayz-instance')])

    def test_reads_ports_from_env_before_marker(self):
        result = self.run_copy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[-1], 'alpha no 2402 27116')

    def test_copies_data_keeps_modes_and_links(self):
        result = self.run_copy()
        self.assertIn('VERIFIED', result.stdout, result.stderr)
        new = os.path.join(self.servers, 'alpha')
        cfg = os.path.join(new, 'data', 'config', 'serverDZ.cfg')
        with open(cfg, encoding='utf-8') as f:
            self.assertEqual(f.read(), 'hostname = "Alpha";\n')
        self.assertEqual(os.stat(cfg).st_mode & 0o777, 0o600)
        self.assertEqual(os.readlink(os.path.join(new, 'data', 'profile', 'cfg-link')),
                         '../config/serverDZ.cfg')
        for d in ('serverfiles', 'state', 'backups'):  # missing before, created for the subpaths
            self.assertTrue(os.path.isdir(os.path.join(new, 'data', d)), d)

    def test_writes_volume_layout_files(self):
        self.run_copy()
        new = os.path.join(self.servers, 'alpha')
        with open(os.path.join(new, 'docker-compose.yml'), encoding='utf-8') as f:
            compose = f.read()
        self.assertIn('subpath: alpha/data/config', compose)
        self.assertIn('- "2402:2402/udp"', compose)
        self.assertNotIn('./', compose)
        with open(os.path.join(new, '.dayz-instance'), encoding='utf-8') as f:
            marker = f.read()
        self.assertIn('LAYOUT=volume\n', marker)
        self.assertIn('MIGRATED_FROM=/home/me/servers/dayz-alpha\n', marker)
        self.assertTrue(os.path.isfile(os.path.join(new, '.env')))

    def test_steam_login_moves_from_env_into_steam_env(self):
        """Audit H3: the new compose file does not pass STEAM_* from .env."""
        with open(os.path.join(self.old, '.env'), 'a', encoding='utf-8') as f:
            f.write('STEAM_USER=steamer\nSTEAM_PASS="pa$$ss word"\n')
        result = self.run_copy()
        self.assertIn('VERIFIED', result.stdout, result.stderr)
        new = os.path.join(self.servers, 'alpha')
        steam_env = os.path.join(new, 'data', 'config', '.steam.env')
        self.assertEqual(os.stat(steam_env).st_mode & 0o777, 0o600)
        got = bash('dotenv_get "$F" STEAM_USER; echo; dotenv_get "$F" STEAM_PASS', F=steam_env, **self.env)
        self.assertEqual(got.stdout, 'steamer\npa$ss word')
        with open(os.path.join(new, '.env'), encoding='utf-8') as f:
            self.assertNotIn('STEAM_', f.read())
        with open(os.path.join(self.old, '.env'), encoding='utf-8') as f:
            self.assertIn('STEAM_PASS', f.read())  # the backup stays untouched

    def test_already_migrated_instances_are_upgraded(self):
        target = os.path.join(self.servers, 'beta')
        write(os.path.join(target, '.env'), 'PUID=1\nSTEAM_USER=u\nSTEAM_PASS=p\n', 0o600)
        result = bash('upgrade_steam_credentials "$R"; upgrade_steam_credentials "$R"', R=self.servers, **self.env)
        self.assertEqual(result.returncode, 0, result.stderr)
        with open(os.path.join(target, '.env'), encoding='utf-8') as f:
            self.assertEqual(f.read(), 'PUID=1\n')
        with open(os.path.join(target, 'data', 'config', '.steam.env'), encoding='utf-8') as f:
            self.assertEqual(f.read(), 'STEAM_USER="u"\nSTEAM_PASS="p"\n')

    def test_existing_steam_env_wins(self):
        with open(os.path.join(self.old, '.env'), 'a', encoding='utf-8') as f:
            f.write('STEAM_USER=old\nSTEAM_PASS=old\n')
        write(os.path.join(self.old, 'data', 'config', '.steam.env'), 'STEAM_USER="new"\nSTEAM_PASS="new"\n', 0o600)
        self.run_copy()
        with open(os.path.join(self.servers, 'alpha', 'data', 'config', '.steam.env'), encoding='utf-8') as f:
            self.assertEqual(f.read(), 'STEAM_USER="new"\nSTEAM_PASS="new"\n')

    def test_old_folder_stays_but_is_no_longer_listed(self):
        self.run_copy()
        self.assertFalse(os.path.exists(os.path.join(self.old, '.dayz-instance')))
        self.assertTrue(os.path.isfile(os.path.join(self.old, '.dayz-instance.migrated')))
        self.assertTrue(os.path.isfile(os.path.join(self.old, 'data', 'config', 'serverDZ.cfg')))
        with open(os.path.join(self.old, 'MIGRATED.txt'), encoding='utf-8') as f:
            self.assertIn("'dayz-servers'", f.read())
        result = bash('migrate_find_legacy "{}"'.format(self.legacy), **self.env)
        self.assertEqual(result.stdout.strip(), '')

    def test_verify_detects_a_missing_file(self):
        self.run_copy()
        os.remove(os.path.join(self.servers, 'alpha', 'data', 'profile', 'server.log'))
        result = bash('migrate_verify "{}" "{}"'.format(self.old, os.path.join(self.servers, 'alpha')))
        self.assertNotEqual(result.returncode, 0)

    def test_rejects_invalid_names(self):
        write(os.path.join(self.old, '.dayz-instance'), 'INSTANCE_NAME=../../etc\n', 0o600)
        result = bash('migrate_read_instance "{}"'.format(self.old), **self.env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Invalid instance name', result.stderr)

    def test_existing_target_is_not_overwritten(self):
        os.makedirs(os.path.join(self.servers, 'alpha'))
        result = bash('migrated=(); restart=(); migrate_instance "{}"'.format(self.old), **self.env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('already exists', result.stderr)
        self.assertTrue(os.path.isfile(os.path.join(self.old, '.dayz-instance')))


if __name__ == '__main__':
    unittest.main()
