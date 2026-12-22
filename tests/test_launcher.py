#!/usr/bin/env python3
"""dayz-manager in release mode (installed by install.sh): images come from
the registry, the server image is prepared inside the manager, `update` pulls
and replaces the launcher files; the new UI is the default command."""
import os
import shutil
import stat
import subprocess
import tarfile
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
MANAGER = 'ghcr.io/maikmetzger/dayz-manager:latest'

# docker stand-in: logs every call; images exist once pulled; `run --entrypoint tar`
# streams the tarball in $NEW_FILES (the launcher files of a newer image)
FAKE_DOCKER = r'''#!/usr/bin/env bash
echo "docker $*" >> "$CALLS"
case "$1" in
    info) exit 0 ;;
    image) grep -qxF "pulled $3" "$STATE" 2>/dev/null ;;
    pull) echo "pulled $2" >> "$STATE" ;;
    volume) exit 0 ;;
    run) [[ " $* " == *" --entrypoint tar "* ]] && cat "$NEW_FILES"
         [[ "$*" == *" ports server1" ]] && echo "2302-2304 27016"
         # exit codes of the app runs, one per line (APP_EXITS), 0 when none is left
         if [[ "${@: -1}" == app && -s "${APP_EXITS:-/nonexistent}" ]]; then
             code="$(head -n1 "$APP_EXITS")"; sed -i 1d "$APP_EXITS"; exit "$code"
         fi
         exit 0 ;;
    *) exit 0 ;;
esac
'''


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.home = os.path.join(self.tmp, 'opt')
        os.makedirs(self.home)
        shutil.copy(os.path.join(ROOT, 'dayz-manager'), self.home)
        shutil.copytree(os.path.join(ROOT, 'lib'), os.path.join(self.home, 'lib'))
        with open(os.path.join(self.home, 'release.env'), 'w') as f:
            f.write(f'DAYZ_RELEASE=1\nDAYZ_MANAGER_IMAGE={MANAGER}\n')
        bin_dir = os.path.join(self.tmp, 'bin')
        os.makedirs(bin_dir)
        docker = os.path.join(bin_dir, 'docker')
        with open(docker, 'w') as f:
            f.write(FAKE_DOCKER)
        os.chmod(docker, os.stat(docker).st_mode | stat.S_IEXEC)
        self.sock = os.path.join(self.tmp, 'docker.sock')
        open(self.sock, 'w').close()
        self.calls = os.path.join(self.tmp, 'calls')
        self.new_files = os.path.join(self.tmp, 'new.tar')
        self.env = dict(os.environ, PATH=f'{bin_dir}:{os.environ["PATH"]}', CALLS=self.calls,
                        STATE=os.path.join(self.tmp, 'state'), NEW_FILES=self.new_files,
                        DOCKER_HOST=f'unix://{self.sock}', DAYZ_LEGACY_ROOT=os.path.join(self.tmp, 'none'))

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def run_launcher(self, *args, via=None):
        script = via or os.path.join(self.home, 'dayz-manager')
        res = subprocess.run(['bash', script, *args], capture_output=True, text=True, env=self.env, stdin=subprocess.DEVNULL)
        with open(self.calls) as f:
            calls = f.read().splitlines()
        os.unlink(self.calls)
        return res, calls

    def test_start_pulls_the_manager_prepares_the_server_image_inside_and_opens_the_new_ui(self):
        res, calls = self.run_launcher()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(f'docker pull {MANAGER}', calls)
        self.assertFalse(any(c.startswith('docker build') for c in calls), calls)
        runs = [c for c in calls if c.startswith('docker run')]
        self.assertTrue(runs[-2].endswith(f'{MANAGER} images'), runs)
        self.assertTrue(runs[-1].endswith(f'{MANAGER} app'), runs)
        self.assertIn('-e DAYZ_REMOTE_SERVER_IMAGE=ghcr.io/maikmetzger/dayz-server:latest', runs[-2])
        # pulled once: the next start uses the local image
        res, calls = self.run_launcher()
        self.assertFalse(any(c.startswith('docker pull') for c in calls), calls)
        self.assertTrue(calls[-1].endswith(f'{MANAGER} app'), calls)

    def test_the_old_bash_menu_is_gone(self):
        self.run_launcher()  # pulls, so the calls file exists
        res = subprocess.run(['bash', os.path.join(self.home, 'dayz-manager'), 'classic'], capture_output=True, text=True,
                             env=self.env, stdin=subprocess.DEVNULL)
        self.assertEqual(res.returncode, 1)
        self.assertNotIn('classic', res.stdout)

    def test_ufw_opens_the_ports_the_manager_lists(self):
        ufw = os.path.join(self.tmp, 'bin', 'ufw')
        with open(ufw, 'w') as f:
            f.write('#!/bin/sh\necho "ufw $*" >> "$CALLS"\n')
        os.chmod(ufw, 0o755)
        sudo = os.path.join(self.tmp, 'bin', 'sudo')
        with open(sudo, 'w') as f:
            f.write('#!/bin/sh\nexec "$@"\n')
        os.chmod(sudo, 0o755)
        res, calls = self.run_launcher('ufw', 'server1')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual([c for c in calls if c.startswith('ufw')],
                         ['ufw allow 2302:2304/udp comment DayZ server1', 'ufw allow 27016/udp comment DayZ server1'])

    def new_launcher_files(self):
        new = os.path.join(self.tmp, 'new')
        shutil.copytree(os.path.join(ROOT, 'lib'), os.path.join(new, 'lib'))
        shutil.copy(os.path.join(ROOT, 'dayz-manager'), new)
        with open(os.path.join(new, 'dayz-manager'), 'a') as f:
            f.write('# new version\n')
        with tarfile.open(self.new_files, 'w') as tar:
            tar.add(os.path.join(new, 'dayz-manager'), 'dayz-manager')
            tar.add(os.path.join(new, 'lib'), 'lib')

    def test_restart_code_of_the_ui_updates_the_launcher_and_starts_again(self):
        self.new_launcher_files()
        exits = os.path.join(self.tmp, 'exits')
        with open(exits, 'w') as f:
            f.write('75\n')
        self.env['APP_EXITS'] = exits
        res, calls = self.run_launcher()
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr + '\n'.join(calls))
        apps = [c for c in calls if c.endswith(f'{MANAGER} app')]
        self.assertEqual(len(apps), 2, calls)
        self.assertIn('-e DAYZ_RELEASE=1', apps[0])
        self.assertIn(f'-e DAYZ_MANAGER_IMAGE={MANAGER}', apps[0])
        with open(os.path.join(self.home, 'dayz-manager')) as f:
            self.assertTrue(f.read().endswith('# new version\n'))

    def test_other_exit_codes_of_the_ui_are_passed_on(self):
        exits = os.path.join(self.tmp, 'exits')
        with open(exits, 'w') as f:
            f.write('3\n')
        self.env['APP_EXITS'] = exits
        res, calls = self.run_launcher()
        self.assertEqual(res.returncode, 3)
        self.assertEqual(len([c for c in calls if c.endswith(f'{MANAGER} app')]), 1)

    def test_build_forces_the_server_image(self):
        res, calls = self.run_launcher('build')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue(calls[-1].endswith(f'{MANAGER} images --force'), calls)

    def test_update_pulls_and_replaces_the_launcher_files_through_a_symlink(self):
        self.new_launcher_files()
        os.remove(os.path.join(self.tmp, 'new', 'lib', 'mod_status.py'))
        with tarfile.open(self.new_files, 'w') as tar:
            tar.add(os.path.join(self.tmp, 'new', 'dayz-manager'), 'dayz-manager')
            tar.add(os.path.join(self.tmp, 'new', 'lib'), 'lib')
        link = os.path.join(self.tmp, 'bin', 'dayz-manager')
        os.symlink(os.path.join(self.home, 'dayz-manager'), link)
        res, calls = self.run_launcher('update', via=link)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn(f'docker pull {MANAGER}', calls)
        self.assertTrue(calls[-1].endswith(f'{MANAGER} images'), calls)
        with open(os.path.join(self.home, 'dayz-manager')) as f:
            self.assertTrue(f.read().endswith('# new version\n'))
        self.assertFalse(os.path.exists(os.path.join(self.home, 'lib', 'mod_status.py')))  # lib was replaced
        self.assertEqual(sorted(n for n in os.listdir(self.home) if n.startswith('.update') or n == 'lib.old'), [])
        self.assertTrue(os.path.exists(os.path.join(self.home, 'release.env')))

    def test_update_in_a_checkout_only_explains(self):
        res = subprocess.run(['bash', os.path.join(ROOT, 'dayz-manager'), 'update'], capture_output=True, text=True,
                             env=self.env, stdin=subprocess.DEVNULL)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn('git pull', res.stdout + res.stderr)


if __name__ == '__main__':
    unittest.main()
