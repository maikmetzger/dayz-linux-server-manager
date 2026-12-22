#!/usr/bin/env python3
"""Server image: pulled from the registry only when its source hash label
matches what this checkout builds for the same owner, otherwise built."""
import os
import subprocess
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

# fake docker: labels per image come from LABEL_<n> variables, pulls succeed unless PULL_FAILS=1
FAKE = r'''
fake_docker() {
    local IFS=" "; echo "docker $*" >> "$CALLS"
    case "$1" in
        image) local img="${@: -1}"; case "$img" in
                   dayz-server:local) echo "${LABEL_LOCAL:-}" ;;
                   *dayz-server:latest) echo "${LABEL_REMOTE:-}" ;;
               esac ;;
        pull) [[ "${PULL_FAILS:-0}" != 1 ]] ;;
        *) return 0 ;;
    esac
}
DOCKER_ARR=(fake_docker)
'''


def run(script, **env):
    calls = os.path.join(os.environ.get('TMPDIR', '/tmp'), f'stack-calls-{os.getpid()}')
    open(calls, 'w').close()
    full = dict(os.environ, CALLS=calls)
    full.pop('DAYZ_PULL_IMAGES', None)
    full.update(env)
    res = subprocess.run(['bash', '-c', f'SCRIPT_DIR="{ROOT}"; for l in colors utils docker stack; do source "{ROOT}/lib/$l.sh"; done; '
                          f'{FAKE} {script}'], capture_output=True, text=True, env=full, cwd=ROOT)
    with open(calls) as f:
        lines = f.read().splitlines()
    os.unlink(calls)
    return res, lines


def hash_for(ids):
    return subprocess.run(['bash', f'{ROOT}/docker/image-hash.sh', 'server', *ids.split(':')],
                          capture_output=True, text=True, check=True).stdout.strip()


class ServerImageTest(unittest.TestCase):
    def test_up_to_date_local_image_does_nothing(self):
        res, calls = run('ensure_server_image 1000 1000', LABEL_LOCAL=hash_for('1000:1000'))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(any(c.startswith(('docker pull', 'docker build')) for c in calls), calls)

    def test_default_owner_pulls_a_matching_published_image(self):
        res, calls = run('ensure_server_image 1000 1000', LABEL_REMOTE=hash_for('1000:1000'))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn('docker pull -q ghcr.io/maikmetzger/dayz-server:latest', calls)
        self.assertIn('docker tag ghcr.io/maikmetzger/dayz-server:latest dayz-server:local', calls)
        self.assertFalse(any(c.startswith('docker build') for c in calls), calls)

    def test_published_image_from_other_sources_is_not_used(self):
        res, calls = run('ensure_server_image 1000 1000', LABEL_REMOTE='0000000000000000')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(any(c.startswith('docker tag') for c in calls), calls)
        self.assertTrue(any(c.startswith('docker build') and 'PUID=1000' in c for c in calls), calls)

    def test_other_owner_and_force_always_build(self):
        res, calls = run('ensure_server_image 1001 1001', LABEL_REMOTE=hash_for('1000:1000'))
        self.assertFalse(any(c.startswith('docker pull') for c in calls), calls)
        self.assertTrue(any(c.startswith('docker build') and 'PUID=1001' in c for c in calls), calls)
        res, calls = run('ensure_server_image 1000 1000 1', LABEL_LOCAL=hash_for('1000:1000'))
        self.assertFalse(any(c.startswith('docker pull') for c in calls), calls)
        self.assertTrue(any(c.startswith('docker build') for c in calls), calls)

    def test_failed_pull_or_disabled_pulls_build(self):
        res, calls = run('ensure_server_image 1000 1000', PULL_FAILS='1')
        self.assertTrue(any(c.startswith('docker build') for c in calls), calls)
        res, calls = run('ensure_server_image 1000 1000', DAYZ_PULL_IMAGES='0', LABEL_REMOTE=hash_for('1000:1000'))
        self.assertFalse(any(c.startswith('docker pull') for c in calls), calls)

    def test_hash_depends_on_owner_and_ignores_working_files(self):
        self.assertNotEqual(hash_for('1000:1000'), hash_for('1001:1000'))
        files = subprocess.run(['bash', '-c', f'SCRIPT_DIR="{ROOT}"; for l in colors utils docker stack; do source "{ROOT}/lib/$l.sh"; done; '
                                'stack_manager_sources'], capture_output=True, text=True).stdout.split()
        for prefix in ('.shots/', '.handoff/', '.github/', 'tests/', 'docs/'):
            self.assertFalse(any(f.startswith(prefix) for f in files), prefix)
        self.assertIn('dayz-manager', files)


if __name__ == '__main__':
    unittest.main()
