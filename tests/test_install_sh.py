#!/usr/bin/env python3
"""install.sh: pulls the manager image, copies the launcher out of it, writes
release.env and links dayz-manager into the bin folder; also from a pipe."""
import os
import shutil
import stat
import subprocess
import tarfile
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INSTALL = os.path.join(ROOT, 'install.sh')

FAKE_DOCKER = r'''#!/usr/bin/env bash
echo "docker $*" >> "$CALLS"
case "$1" in
    info|pull) [[ "${DOCKER_DOWN:-0}" != 1 ]] ;;
    compose) exit 0 ;;
    --version) echo "Docker version 99" ;;
    run) cat "$IMAGE_FILES" ;;
esac
'''


class InstallShTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.bin = os.path.join(self.tmp, 'fakebin')
        os.makedirs(self.bin)
        docker = os.path.join(self.bin, 'docker')
        with open(docker, 'w') as f:
            f.write(FAKE_DOCKER)
        os.chmod(docker, os.stat(docker).st_mode | stat.S_IEXEC)
        # sudo would find the real docker (and could change the machine): run the fakes instead
        sudo = os.path.join(self.bin, 'sudo')
        with open(sudo, 'w') as f:
            f.write('#!/usr/bin/env bash\n[[ "$1" == docker ]] && exec "$@"\necho "sudo $*" >> "$CALLS"\n')
        os.chmod(sudo, 0o755)
        self.files = os.path.join(self.tmp, 'image.tar')
        with tarfile.open(self.files, 'w') as tar:
            tar.add(os.path.join(ROOT, 'dayz-manager'), 'dayz-manager')
            tar.add(os.path.join(ROOT, 'lib'), 'lib')
        self.prefix = os.path.join(self.tmp, 'share', 'dayz-manager')
        self.link_dir = os.path.join(self.tmp, 'bin')
        self.calls = os.path.join(self.tmp, 'calls')
        self.env = dict(os.environ, PATH=f'{self.bin}:{os.environ["PATH"]}', CALLS=self.calls, IMAGE_FILES=self.files,
                        HOME=self.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def install(self, *args, pipe=False, **env):
        argv = ['--yes', '--prefix', self.prefix, '--bin', self.link_dir, *args]
        full = dict(self.env, **env)
        if pipe:
            with open(INSTALL) as f:
                return subprocess.run(['bash', '-s', '--', *argv], input=f.read(), capture_output=True, text=True, env=full)
        return subprocess.run(['bash', INSTALL, *argv], capture_output=True, text=True, env=full, stdin=subprocess.DEVNULL)

    def check_installed(self, image):
        link = os.path.join(self.link_dir, 'dayz-manager')
        self.assertEqual(os.path.realpath(link), os.path.realpath(os.path.join(self.prefix, 'dayz-manager')))
        self.assertTrue(os.access(link, os.X_OK))
        self.assertTrue(os.path.isfile(os.path.join(self.prefix, 'lib', 'stack.sh')))
        with open(os.path.join(self.prefix, 'release.env')) as f:
            self.assertEqual(f.read(), f'DAYZ_RELEASE=1\nDAYZ_MANAGER_IMAGE={image}\n')
        self.assertEqual([n for n in os.listdir(self.prefix) if n.startswith('.install')], [])

    def test_installs_from_the_published_image(self):
        res = self.install()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.check_installed('ghcr.io/maikmetzger/dayz-manager:latest')
        with open(self.calls) as f:
            calls = f.read()
        self.assertIn('docker pull ghcr.io/maikmetzger/dayz-manager:latest', calls)
        self.assertIn('--entrypoint tar ghcr.io/maikmetzger/dayz-manager:latest -C /app -cf - dayz-manager lib', calls)
        self.assertIn('add ' + self.link_dir + ' to PATH', res.stdout)

    def test_runs_from_a_pipe_and_again_over_an_install(self):
        res = self.install('--image', 'example.org/dm:1', pipe=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = self.install('--image', 'example.org/dm:2', pipe=True, PATH=f'{self.link_dir}:{self.env["PATH"]}')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.check_installed('example.org/dm:2')
        self.assertIn('Start the manager with: dayz-manager', res.stdout)

    def test_unreachable_docker_stops_before_anything_is_written(self):
        res = self.install('--no-docker', DOCKER_DOWN='1')
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('not reachable', res.stderr)
        self.assertFalse(os.path.exists(self.prefix))

    def test_missing_docker_with_no_docker_flag(self):
        if shutil.which('docker', path='/usr/bin:/bin'):
            self.skipTest('a real docker is installed here')
        res = subprocess.run(['bash', INSTALL, '--yes', '--no-docker', '--prefix', self.prefix], capture_output=True, text=True,
                             env=dict(self.env, PATH='/usr/bin:/bin'), stdin=subprocess.DEVNULL)
        self.assertIn('Docker is not installed (--no-docker)', res.stderr)


if __name__ == '__main__':
    unittest.main()
