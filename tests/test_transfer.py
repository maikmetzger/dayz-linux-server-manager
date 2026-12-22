#!/usr/bin/env python3
"""Regression tests for lib/transfer.sh import (audit M5).

An export holds .env, .dayz-instance and docker-compose.yml, which name the
exported instance. Importing server1's export into server2 overwrote them:
both folders then started server1's container on server1's data.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.servers = os.path.join(self.tmp, 'servers')
        self.transfer = os.path.join(self.tmp, 'transfer')
        self.dst = os.path.join(self.servers, 'server2')
        for name, text in (('.env', 'CONTAINER_NAME=dayz-server2\n'), ('.dayz-instance', 'INSTANCE_NAME=server2\n'),
                           ('docker-compose.yml', 'subpath: server2/data/config\n'),
                           ('data/config/serverDZ.cfg', 'hostname = "two";\n')):
            write(os.path.join(self.dst, name), text)
        for name, text in (('.env', 'CONTAINER_NAME=dayz-server1\n'), ('.dayz-instance', 'INSTANCE_NAME=server1\n'),
                           ('docker-compose.yml', 'subpath: server1/data/config\n'),
                           ('data/config/serverDZ.cfg', 'hostname = "one";\n'),
                           ('data/profile/a.log', 'log\n')):
            write(os.path.join(self.transfer, name), text)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_identity_files_stay_data_is_imported(self):
        script = (
            'set -euo pipefail; SCRIPT_DIR="{root}"; '
            'for lib in colors utils docker instance stack transfer; do source "$SCRIPT_DIR/lib/$lib.sh"; done; '
            'TRANSFER_DIR="$T"; detect_docker() {{ return 0; }}; get_container_status() {{ echo STOPPED; }}; '
            'transfer_import server2'
        ).format(root=ROOT)
        env = dict(os.environ, DAYZ_SERVERS_ROOT=self.servers, T=self.transfer)
        res = subprocess.run(['bash', '-c', script], capture_output=True, text=True, env=env)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertEqual(read(os.path.join(self.dst, '.env')), 'CONTAINER_NAME=dayz-server2\n')
        self.assertEqual(read(os.path.join(self.dst, '.dayz-instance')), 'INSTANCE_NAME=server2\n')
        self.assertEqual(read(os.path.join(self.dst, 'docker-compose.yml')), 'subpath: server2/data/config\n')
        self.assertEqual(read(os.path.join(self.dst, 'data/config/serverDZ.cfg')), 'hostname = "one";\n')
        self.assertEqual(read(os.path.join(self.dst, 'data/profile/a.log')), 'log\n')
        self.assertIn('Skipped .env', res.stdout)


if __name__ == '__main__':
    unittest.main()
