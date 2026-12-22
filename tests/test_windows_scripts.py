#!/usr/bin/env python3
"""install.ps1 and dayz-manager.ps1 (Docker Desktop) against a fake docker.
Runs where PowerShell 7 (pwsh) is installed, skipped elsewhere."""
import json
import os
import shutil
import stat
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
IMAGE = 'example.org/dm:1'

# Logs argv as JSON; answers like Docker Desktop with Linux containers.
# OS_TYPE, APP_EXIT and the state file (pulled images, volumes) steer it.
FAKE_DOCKER = r'''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ['CALLS'], 'a') as f:
    f.write(json.dumps(args) + '\n')
state_file = os.environ['STATE']
state = open(state_file).read().split('\n') if os.path.exists(state_file) else []
def remember(entry):
    with open(state_file, 'a') as f:
        f.write(entry + '\n')
cmd = args[0]
if cmd == 'info':
    print(os.environ.get('OS_TYPE', 'linux'))
elif cmd == '--version':
    print('Docker version 99')
elif cmd == 'image':
    sys.exit(0 if 'pulled ' + args[2] in state else 1)
elif cmd == 'pull':
    remember('pulled ' + args[1])
elif cmd == 'volume':
    if args[1] == 'inspect':
        sys.exit(0 if 'volume ' + args[2] in state else 1)
    remember('volume ' + args[2])
elif cmd == 'run':
    if '--entrypoint' in args and args[args.index('--entrypoint') + 1] == 'cat':
        print('# launcher from the image')
    elif args[-2:] == ['ports', 'server1']:
        print('2402 27020')
    elif args[-1] == 'app':
        codes = os.environ.get('APP_EXIT', '0').split(',')
        runs = sum(1 for line in state if line == 'app run')
        remember('app run')
        sys.exit(int(codes[min(runs, len(codes) - 1)]))
'''


@unittest.skipUnless(shutil.which('pwsh'), 'needs PowerShell 7 (pwsh)')
class WindowsScriptsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.docker = os.path.join(self.tmp, 'docker')
        with open(self.docker, 'w') as f:
            f.write(FAKE_DOCKER)
        os.chmod(self.docker, os.stat(self.docker).st_mode | stat.S_IEXEC)
        self.calls = os.path.join(self.tmp, 'calls')
        self.home = os.path.join(self.tmp, 'DayZManager')
        self.env = dict(os.environ, DAYZ_DOCKER=self.docker, CALLS=self.calls, STATE=os.path.join(self.tmp, 'state'))
        for name in ('DAYZ_STEAM_PASS', 'DAYZ_ADMIN_PASS', 'DAYZ_RCON_PASS', 'DAYZ_MANAGER_IMAGE', 'OS'):
            self.env.pop(name, None)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def pwsh(self, script, *args, **env):
        res = subprocess.run(['pwsh', '-NoProfile', '-NonInteractive', '-File', script, *args], capture_output=True,
                             text=True, env=dict(self.env, **env), stdin=subprocess.DEVNULL, timeout=60)
        calls = []
        if os.path.exists(self.calls):
            with open(self.calls) as f:
                calls = [json.loads(line) for line in f]
            os.unlink(self.calls)
        return res, calls

    def install_launcher(self):
        os.makedirs(self.home)
        shutil.copy(os.path.join(ROOT, 'dayz-manager.ps1'), self.home)
        with open(os.path.join(self.home, 'release.env'), 'w') as f:
            f.write(f'DAYZ_RELEASE=1\nDAYZ_MANAGER_IMAGE={IMAGE}\n')
        return os.path.join(self.home, 'dayz-manager.ps1')

    # --- install.ps1 ---------------------------------------------------------

    def test_install_writes_launcher_release_file_and_shim(self):
        res, calls = self.pwsh(os.path.join(ROOT, 'install.ps1'), '-Prefix', self.home, '-Image', IMAGE, '-NoPath')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn(['pull', IMAGE], calls)
        self.assertIn(['run', '--rm', '--entrypoint', 'cat', IMAGE, '/app/dayz-manager.ps1'], calls)
        with open(os.path.join(self.home, 'dayz-manager.ps1'), encoding='utf-8-sig') as f:
            self.assertEqual(f.read().strip(), '# launcher from the image')
        with open(os.path.join(self.home, 'release.env')) as f:
            self.assertEqual(f.read().split(), ['DAYZ_RELEASE=1', f'DAYZ_MANAGER_IMAGE={IMAGE}'])
        with open(os.path.join(self.home, 'dayz-manager.cmd')) as f:
            self.assertIn('-File "%~dp0dayz-manager.ps1" %*', f.read())
        self.assertIn('dayz-manager firewall NAME', res.stdout)

    def test_install_refuses_windows_containers_before_writing(self):
        res, calls = self.pwsh(os.path.join(ROOT, 'install.ps1'), '-Prefix', self.home, OS_TYPE='windows')
        self.assertIn('Linux containers', res.stdout)
        self.assertFalse(os.path.exists(self.home))
        self.assertFalse(any(c[0] == 'pull' for c in calls), calls)

    # --- dayz-manager.ps1 ----------------------------------------------------

    def test_start_prepares_everything_and_runs_the_app_as_owner_in_bridge_mode(self):
        launcher = self.install_launcher()
        res, calls = self.pwsh(launcher)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn(['pull', IMAGE], calls)
        self.assertIn(['volume', 'create', 'dayz-servers'], calls)
        self.assertIn(['run', '--rm', '--user', '0', '--entrypoint', 'chown', '-v', 'dayz-servers:/servers', IMAGE,
                       '1000:1000', '/servers'], calls)
        runs = [c for c in calls if c[0] == 'run' and IMAGE in c and '--entrypoint' not in c]
        self.assertEqual([r[-1] for r in runs], ['images', 'app'])
        app = runs[-1]
        for pair in (['--user', '0'], ['-e', 'DAYZ_RUN_AS=1000:1000'], ['-e', 'DAYZ_NETWORK_DEFAULT=bridge'],
                     ['-v', '/var/run/docker.sock:/var/run/docker.sock'], ['-e', 'PUID=1000']):
            self.assertTrue(any(app[i:i + 2] == pair for i in range(len(app))), (pair, app))
        # second start: image and volume are there
        res, calls = self.pwsh(launcher, 'classic')
        self.assertFalse(any(c[0] in ('pull', 'volume') and c[1:2] != ['inspect'] for c in calls), calls)
        self.assertEqual(calls[-1][-1], 'classic')

    def test_exit_code_of_the_app_is_passed_on(self):
        res, _ = self.pwsh(self.install_launcher(), APP_EXIT='3')
        self.assertEqual(res.returncode, 3, res.stdout + res.stderr)

    def test_restart_code_updates_the_launcher_and_starts_the_app_again(self):
        launcher = self.install_launcher()
        res, calls = self.pwsh(launcher, APP_EXIT='75,0')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        apps = [c for c in calls if c[-1] == 'app']
        self.assertEqual(len(apps), 2, calls)
        self.assertIn(f'DAYZ_MANAGER_IMAGE={IMAGE}', apps[0])
        self.assertIn('DAYZ_RELEASE=1', apps[0])
        with open(launcher, encoding='utf-8-sig') as f:
            self.assertEqual(f.read().strip(), '# launcher from the image')

    def test_install_passes_password_names_never_values(self):
        res, calls = self.pwsh(self.install_launcher(), 'install', '--cli', '--name', 'x', DAYZ_STEAM_PASS='s3cret')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        run = calls[-1]
        self.assertEqual(run[-4:], ['install', '--cli', '--name', 'x'])
        self.assertTrue(any(run[i:i + 2] == ['-e', 'DAYZ_STEAM_PASS'] for i in range(len(run))), run)
        self.assertFalse(any('s3cret' in a for c in calls for a in c))

    def test_firewall_reads_the_ports_of_the_instance(self):
        res, calls = self.pwsh(self.install_launcher(), 'firewall', 'server1')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn('Allow UDP 2402-2405, 27020', res.stdout)
        self.assertNotIn('DAYZ_RUN_AS=1000:1000', calls[-1])

    def test_update_replaces_the_launcher_and_the_server_image(self):
        launcher = self.install_launcher()
        res, calls = self.pwsh(launcher, 'update')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn(['pull', IMAGE], calls)
        self.assertEqual(calls[-1][-1], 'images')
        with open(launcher, encoding='utf-8-sig') as f:
            self.assertEqual(f.read().strip(), '# launcher from the image')

    def test_export_needs_an_empty_folder(self):
        launcher = self.install_launcher()
        dest = os.path.join(self.tmp, 'out')
        os.makedirs(dest)
        open(os.path.join(dest, 'x'), 'w').close()
        res, calls = self.pwsh(launcher, 'export', 'server1', dest)
        self.assertEqual(res.returncode, 1)
        self.assertIn('is not empty', res.stdout)
        os.unlink(os.path.join(dest, 'x'))
        res, calls = self.pwsh(launcher, 'export', 'server1', dest, '--all')
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertEqual(calls[-1][-3:], ['export', 'server1', '--all'])
        self.assertIn(f'{dest}:/transfer', calls[-1])
        # a relative folder is resolved against the current one
        res = subprocess.run(['pwsh', '-NoProfile', '-NonInteractive', '-File', launcher, 'export', 'server1', 'out'],
                             capture_output=True, text=True, env=self.env, cwd=self.tmp, stdin=subprocess.DEVNULL)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn(f'Files are in {dest}', res.stdout)

    def test_unknown_command_shows_help(self):
        res, _ = self.pwsh(self.install_launcher(), 'nonsense')
        self.assertEqual(res.returncode, 1)
        self.assertIn('dayz-manager firewall NAME', res.stdout)


if __name__ == '__main__':
    unittest.main()
