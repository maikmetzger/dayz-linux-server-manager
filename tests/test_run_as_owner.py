#!/usr/bin/env python3
"""Docker Desktop: the manager starts as root and continues as DAYZ_RUN_AS,
either through the socket's group or through a socat relay it owns."""
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import unittest

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SOURCE = f'SCRIPT_DIR="{ROOT}"; for l in colors utils docker stack; do source "{ROOT}/lib/$l.sh"; done; '
OWNER = '1000:1000'


def bash(script, **env):
    return subprocess.run(['bash', '-c', SOURCE + script], capture_output=True, text=True,
                          env=dict(os.environ, **env), timeout=30)


@unittest.skipUnless(os.geteuid() == 0 and shutil.which('setpriv'), 'needs root and setpriv')
class RunAsOwnerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        os.chmod(self.tmp, 0o755)
        self.sock = os.path.join(self.tmp, 'docker.sock')

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def fake_socket(self, group, mode):
        open(self.sock, 'w').close()
        os.chown(self.sock, 0, group)
        os.chmod(self.sock, mode)

    def test_group_with_write_access_is_found(self):
        self.fake_socket(4242, 0o660)
        res = bash(f'socket_access_group "{self.sock}" 1000 1000')
        self.assertEqual(res.stdout.strip(), '4242', res.stderr)

    def test_socket_only_root_can_write_has_no_group(self):
        self.fake_socket(0, 0o755)
        res = bash(f'socket_access_group "{self.sock}" 1000 1000')
        self.assertNotEqual(res.returncode, 0)
        self.assertEqual(res.stdout, '')

    def test_exec_as_owner_keeps_the_socket_group(self):
        self.fake_socket(4242, 0o660)
        res = bash('exec_as_owner bash -c \'echo "$(id -u):$(id -g) $(id -G) ${DAYZ_RUN_AS:-unset}"\'',
                   DAYZ_RUN_AS=OWNER, DAYZ_DOCKER_SOCK=self.sock)
        self.assertEqual(res.stdout.strip(), '1000:1000 1000 4242 unset', res.stderr)

    def test_bad_ids_are_refused(self):
        res = bash('exec_as_owner true', DAYZ_RUN_AS='root', DAYZ_DOCKER_SOCK=self.sock)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('UID:GID', res.stdout + res.stderr)

    @unittest.skipUnless(shutil.which('socat'), 'needs socat')
    def test_root_only_socket_goes_through_a_relay_the_owner_can_use(self):
        server = socket.socket(socket.AF_UNIX)
        server.bind(self.sock)
        os.chmod(self.sock, 0o600)
        server.listen(1)

        def answer():
            conn, _ = server.accept()
            conn.sendall(b'pong:' + conn.recv(16))
            conn.close()
        threading.Thread(target=answer, daemon=True).start()
        relay = os.path.join(self.tmp, 'relay.sock')
        client = ('import os,socket; s=socket.socket(socket.AF_UNIX); s.connect(os.environ["DOCKER_HOST"][7:]); '
                  's.sendall(b"ping"); print(os.getuid(), s.recv(16).decode())')
        res = bash(f"exec_as_owner python3 -c '{client}'", DAYZ_RUN_AS=OWNER, DAYZ_DOCKER_SOCK=self.sock,
                   DAYZ_RELAY_SOCK=relay)
        subprocess.run(['pkill', '-f', f'UNIX-LISTEN:{relay}'])
        server.close()
        self.assertEqual(res.stdout.strip(), '1000 pong:ping', res.stderr)


if __name__ == '__main__':
    unittest.main()
