#!/usr/bin/env python3
"""--rebuild-image NAME [--recreate]: the new UI rebuilds the server image
without the installer's menu, so update_server_image must not ask."""
import os
import subprocess
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INSTALLER = os.path.join(ROOT, 'install-dayz-docker.sh')

# docker and the image build are stubbed: ps reports the container as running
STUBS = (
    'ensure_server_image() { echo "build $1:$2 force=$3"; }; '
    'marker_get() { echo dayz-alpha; }; '
    'DOCKER_ARR=(fake_docker); '
    'fake_docker() { if [[ "$1" == ps ]]; then echo dayz-alpha; else echo "docker $*"; fi; }; '
    'run_in_dir() { local IFS=" "; shift; echo "in-dir $*"; }; '
    'prompt_yn() { echo ASKED; return 0; }; '
)


def run(args):
    script = (f'source "{INSTALLER}"; set +e; {STUBS} '
              f'mkdir -p "$DAYZ_SERVERS_ROOT/alpha"; touch "$DAYZ_SERVERS_ROOT/alpha/.dayz-instance"; '
              f'parse_args {args}; update_server_image "$(servers_root)/$CLI_REBUILD"')
    env = dict(os.environ, DAYZ_SERVERS_ROOT=os.environ.get('TMPDIR', '/tmp') + f'/rebuild-test-{os.getpid()}')
    return subprocess.run(['bash', '-c', script], capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL)


class RebuildImageTest(unittest.TestCase):
    def test_recreate_runs_compose_up_without_asking(self):
        res = run('--rebuild-image alpha --recreate')
        self.assertIn('force=1', res.stdout, res.stderr)
        self.assertIn('in-dir fake_docker compose up -d', res.stdout)
        self.assertNotIn('ASKED', res.stdout)
        self.assertNotIn('CLI_MODE', res.stdout)

    def test_without_recreate_the_running_container_is_left_alone(self):
        res = run('--rebuild-image alpha')
        self.assertIn('force=1', res.stdout, res.stderr)
        self.assertNotIn('compose up', res.stdout)
        self.assertNotIn('ASKED', res.stdout)

    def test_rebuild_does_not_start_the_install_mode(self):
        res = subprocess.run(['bash', '-c', f'source "{INSTALLER}"; parse_args --rebuild-image alpha; echo "mode=$CLI_MODE"'],
                             capture_output=True, text=True, stdin=subprocess.DEVNULL)
        self.assertIn('mode=0', res.stdout, res.stderr)


if __name__ == '__main__':
    unittest.main()
