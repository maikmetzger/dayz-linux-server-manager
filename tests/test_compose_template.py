#!/usr/bin/env python3
"""Regression tests for lib/instance_files.sh (compose file of the volume layout).

Compose runs inside the manager container. A relative bind mount such as
"./data/config:/dayz/config" then points to a path the Docker daemon on the
host does not know: it mounts an empty folder and the server starts with an
empty config, without any error. Every data folder must be a volume subpath.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DATA_DIRS = ['serverfiles', 'config', 'profile', 'state', 'backups']


def bash(script):
    """Run a bash snippet with the instance file libraries loaded."""
    prelude = (
        'set -euo pipefail; SCRIPT_DIR="{root}"; '
        'for lib in utils stack instance_files; do source "$SCRIPT_DIR/lib/$lib.sh"; done; '
    ).format(root=ROOT)
    return subprocess.run(['bash', '-c', prelude + script], capture_output=True,
                          text=True, check=True).stdout


class ComposeYamlTest(unittest.TestCase):
    def test_no_relative_bind_mounts(self):
        for net in ('yes', 'no'):
            yaml = bash('compose_yaml server1 {} 2302'.format(net))
            self.assertNotIn('./', yaml)
            self.assertNotIn('build:', yaml)
            self.assertNotIn('/dayz/run.sh:', yaml)  # code is baked into the image

    def test_every_data_folder_is_a_volume_subpath(self):
        yaml = bash('compose_yaml server1 yes 2302')
        for d in DATA_DIRS:
            self.assertIn('target: /dayz/{}\n'.format(d), yaml)
            self.assertIn('subpath: server1/data/{}\n'.format(d), yaml)
        self.assertEqual(yaml.count('source: servers\n'), len(DATA_DIRS))
        self.assertIn('    name: dayz-servers\n    external: true\n', yaml)

    def test_project_name_and_image(self):
        yaml = bash('compose_yaml server1 yes 2302')
        self.assertTrue(yaml.startswith('name: dayz-server1\n'))
        self.assertIn('image: ${DAYZ_SERVER_IMAGE:-dayz-server:local}\n', yaml)
        self.assertIn('pull_policy: never\n', yaml)

    def test_host_network(self):
        yaml = bash('compose_yaml server1 yes 2302')
        self.assertIn('    network_mode: host\n', yaml)
        self.assertNotIn('ports:', yaml)

    def test_bridge_publishes_game_range_and_query_port(self):
        yaml = bash('compose_yaml server1 no 2402')
        self.assertNotIn('network_mode', yaml)
        for port in range(2402, 2406):
            self.assertIn('- "{0}:{0}/udp"'.format(port), yaml)
        self.assertNotIn('2406', yaml)
        self.assertIn('- "${DZ_QUERY_PORT}:${DZ_QUERY_PORT}/udp"', yaml)

    @unittest.skipUnless(shutil.which('docker'), 'docker CLI not installed')
    def test_docker_compose_accepts_it(self):
        tmp = tempfile.mkdtemp()
        try:
            bash('write_compose_file "{}" server1 no 2302'.format(tmp))
            env = dict(os.environ, PUID='1000', PGID='1000', CONTAINER_NAME='dayz-server1',
                       DZ_QUERY_PORT='27016')
            result = subprocess.run(['docker', 'compose', '-f', os.path.join(tmp, 'docker-compose.yml'),
                                     'config', '--quiet'], capture_output=True, text=True, env=env)
            if 'is not a docker command' in result.stderr:
                self.skipTest('docker compose plugin not installed')
            self.assertEqual(result.returncode, 0, result.stderr)
        finally:
            shutil.rmtree(tmp)


class InstanceFilesTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_create_instance_data_dirs(self):
        bash('create_instance_data_dirs "{}"'.format(self.dir))
        self.assertEqual(sorted(os.listdir(os.path.join(self.dir, 'data'))), sorted(DATA_DIRS))

    def test_marker_is_private_and_marks_the_layout(self):
        bash('write_instance_marker "{}" server1 2302 27016 no "MIGRATED_FROM=/x"'.format(self.dir))
        path = os.path.join(self.dir, '.dayz-instance')
        with open(path, encoding='utf-8') as f:
            lines = f.read().splitlines()
        self.assertIn('INSTANCE_NAME=server1', lines)
        self.assertIn('CONTAINER_NAME=dayz-server1', lines)
        self.assertIn('HOST_NETWORK=no', lines)
        self.assertIn('LAYOUT=volume', lines)
        self.assertEqual(lines[-1], 'MIGRATED_FROM=/x')
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)

    def test_instance_name_rule(self):
        out = bash('for n in server1 a-b "" -x bad_name "$(printf "x%.0s" {1..33})"; do '
                   'is_valid_instance_name "$n" && echo "ok:$n" || echo "no:$n"; done')
        self.assertEqual(out.split()[:2], ['ok:server1', 'ok:a-b'])
        self.assertEqual(sum(1 for w in out.split() if w.startswith('no:')), 4)


if __name__ == '__main__':
    unittest.main()


class HealthcheckTest(unittest.TestCase):
    """pgrep -f matched the healthcheck's own sh -c line: always healthy (audit M6)."""

    def test_new_files_match_the_process_name(self):
        yaml = bash('compose_yaml server1 yes 2302')
        self.assertIn('pgrep -x DayZServer >/dev/null || pgrep -x DayZServer_x64 >/dev/null || exit 1', yaml)
        self.assertNotIn('pgrep -f', yaml)

    def test_check_fails_without_a_server_process(self):
        check = bash('printf "%s" "$DAYZ_HEALTHCHECK"')
        self.assertNotEqual(subprocess.run(['sh', '-c', check]).returncode, 0)

    def test_old_files_are_upgraded_once(self):
        root = tempfile.mkdtemp()
        try:
            os.makedirs(os.path.join(root, 'a'))
            path = os.path.join(root, 'a', 'docker-compose.yml')
            old = '    healthcheck:\n      test: ["CMD-SHELL","pgrep -f DayZServer >/dev/null || exit 1"]\n'
            with open(path, 'w') as f:
                f.write(old)
            bash('upgrade_compose_files "{0}"; upgrade_compose_files "{0}"'.format(root))
            with open(path) as f:
                text = f.read()
            self.assertEqual(text, old.replace('pgrep -f DayZServer >/dev/null || exit 1',
                                               bash('printf "%s" "$DAYZ_HEALTHCHECK"')))
        finally:
            shutil.rmtree(root)
