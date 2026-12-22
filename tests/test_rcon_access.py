#!/usr/bin/env python3
"""Who can reach RCON: the manager only (default for new instances) or external
tools. RConIP in BEServer_x64.cfg decides, in bridge mode the compose file
publishes the port as well, and the firewall commands leave a closed port out."""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INSTALLER = os.path.join(ROOT, 'install-dayz-docker.sh')
INTERNAL = 'RConIP 127.0.0.1\n'


class RconAccessTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.inst = os.path.join(self.root, 's1')
        self.cfg = os.path.join(self.inst, 'data', 'config', 'BEServer_x64.cfg')
        self.compose = os.path.join(self.inst, 'docker-compose.yml')

    def tearDown(self):
        shutil.rmtree(self.root)

    def bash(self, script, check=True):
        res = subprocess.run(['bash', '-c', f'source "{INSTALLER}"; {script}'], capture_output=True, text=True,
                             env=dict(os.environ, DAYZ_SERVERS_ROOT=self.root), stdin=subprocess.DEVNULL)
        if check:
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        return res

    def create(self, host_net='yes', *options):
        self.bash(
            f'DAYZ_STEAM_PASS=x; DAYZ_ADMIN_PASS=Adm1nGiven; parse_args --name s1 --steam-user u {" ".join(options)}; '
            f'create_instance "{self.inst}" s1 {host_net} 2302 27016 u pw "" 0 0')

    def switch(self, access):
        return self.bash(f'parse_args --rcon-access s1 {access}; switch_rcon_access "$CLI_RCON_ACCESS" "$CLI_RCON_EXTERNAL"')

    def ports(self):
        return self.bash(f'instance_firewall_ports "{self.inst}"').stdout.strip()

    def read(self, path):
        with open(path) as f:
            return f.read()

    def published(self):
        return sorted(line.strip()[3:7] for line in self.read(self.compose).splitlines() if line.endswith('/udp"') and '$' not in line)

    def test_new_instances_are_internal(self):
        self.create()
        self.assertTrue(self.read(self.cfg).endswith('RConPort 2305\nRestrictRCon 1\n' + INTERNAL))
        self.assertEqual(self.ports(), '2302-2304 27016')

    def test_external_on_request(self):
        self.create('no', '--rcon-external')
        self.assertNotIn('RConIP', self.read(self.cfg))
        self.assertEqual(self.published(), ['2302', '2303', '2304', '2305'])
        self.assertEqual(self.ports(), '2302-2305 27016')

    def test_bridge_publishes_the_port_only_when_external(self):
        self.create('no')
        before = self.read(self.compose)
        self.assertEqual(self.published(), ['2302', '2303', '2304'])
        self.switch('external')
        self.assertEqual(self.published(), ['2302', '2303', '2304', '2305'])
        self.switch('external')  # nothing twice
        self.assertEqual(self.published(), ['2302', '2303', '2304', '2305'])
        self.assertNotIn('RConIP', self.read(self.cfg))
        self.switch('internal')
        self.assertEqual(self.read(self.compose), before)
        self.assertEqual(self.read(self.cfg).count(INTERNAL), 1)
        self.assertEqual(os.stat(self.cfg).st_mode & 0o777, 0o600)
        self.assertEqual([n for n in os.listdir(os.path.dirname(self.cfg)) if '.tmp' in n], [])

    def test_host_network_compose_file_is_left_alone(self):
        self.create()
        before = self.read(self.compose)
        self.switch('external')
        self.assertEqual(self.read(self.compose), before)

    def test_a_custom_port_and_a_custom_address(self):
        self.create('no', '--rcon-external')
        with open(self.cfg, 'w') as f:
            f.write('RConPassword x\nRConPort 2400\nRConIP 10.0.0.5')  # no final newline
        self.assertEqual(self.ports(), '2302-2305 27016 2400')
        self.switch('external')
        self.assertIn('RConIP 10.0.0.5', self.read(self.cfg))
        self.assertIn('2400', self.published())
        self.switch('internal')
        self.assertEqual(self.read(self.cfg), 'RConPassword x\nRConPort 2400\n' + INTERNAL)
        self.assertEqual(self.ports(), '2302-2305 27016')

    def test_the_game_port_stays_open_when_rcon_shares_it(self):
        self.create('no')
        self.bash(f"sed -i 's/^RConPort .*/RConPort 2302/' '{self.cfg}'")
        self.switch('external')
        self.switch('internal')
        self.assertIn('2302', self.published())
        self.assertTrue(self.ports().startswith('2302'))

    def test_instances_from_before_the_setting_stay_reachable(self):
        self.create('no', '--rcon-external')
        with open(self.cfg, 'w') as f:
            f.write('RConPassword x\n')
        self.assertEqual(self.ports(), '2302-2305 27016')
        os.unlink(self.cfg)
        self.assertEqual(self.ports(), '2302-2305 27016')
        res = self.bash('switch_rcon_access s1 no', check=False)
        self.assertEqual(res.returncode, 1)
        self.assertIn('no RCON settings', res.stderr)

    def test_exported_passwords_do_not_start_an_install(self):
        self.create()
        res = subprocess.run(['bash', INSTALLER, '--rcon-access', 's1', 'external'], capture_output=True, text=True, stdin=subprocess.DEVNULL,
                             env=dict(os.environ, DAYZ_MANAGER='1', DAYZ_SERVERS_ROOT=self.root, DAYZ_STEAM_PASS='x', DAYZ_ADMIN_PASS='y'))
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertNotIn('RConIP', self.read(self.cfg))
        self.assertIn('mode=0', self.bash('DAYZ_STEAM_PASS=x; parse_args --rebuild-image s1; echo "mode=$CLI_MODE"').stdout)

    def test_bad_values_are_refused(self):
        self.create()
        self.assertIn('internal or external', self.bash('parse_args --rcon-access s1 open', check=False).stderr)
        self.assertIn('internal or external', self.bash('parse_args --rcon-access s1', check=False).stderr)
        self.assertEqual(self.bash('switch_rcon_access nope no', check=False).returncode, 1)

    def test_an_import_keeps_the_access_of_the_instance(self):
        self.create('no')
        src = os.path.join(self.root, 'transfer')
        os.makedirs(os.path.join(src, 'data', 'config'))
        with open(os.path.join(src, 'data', 'config', 'BEServer_x64.cfg'), 'w') as f:
            f.write('RConPassword imported\nRConPort 2305\n')
        self.bash(f'source "{ROOT}/lib/transfer.sh"; TRANSFER_DIR="{src}"; detect_docker() {{ :; }}; '
                  f'get_container_status() {{ echo STOPPED; }}; transfer_import s1')
        self.assertEqual(self.read(self.cfg), 'RConPassword imported\nRConPort 2305\n' + INTERNAL)
        self.assertEqual(self.published(), ['2302', '2303', '2304'])


if __name__ == '__main__':
    unittest.main()
