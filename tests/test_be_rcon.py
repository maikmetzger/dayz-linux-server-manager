#!/usr/bin/env python3
"""Regression tests for lib/be_rcon.py (BattlEye RCON client)."""
import os
import sys
import json
import struct
import zlib
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib'))
import be_rcon  # noqa: E402


def cmd_packet(payload):
    """Build a BE command-response packet with sequence byte 0x01."""
    return be_rcon.BattlEyeRcon('127.0.0.1', 1, 'x').create_packet(be_rcon.BE_COMMAND, b'\x01' + payload)


class ResponseAssemblerTest(unittest.TestCase):
    def test_single_packet_reply(self):
        r = be_rcon.ResponseAssembler()
        self.assertTrue(r.feed(cmd_packet(b'hello')))
        self.assertEqual(r.text(), 'hello')

    def test_empty_ack_counts_as_reply(self):
        r = be_rcon.ResponseAssembler()
        self.assertTrue(r.feed(cmd_packet(b'')))
        self.assertTrue(r.started)
        self.assertEqual(r.text(), '')

    def test_multipart_is_joined_in_order_without_header_bytes(self):
        r = be_rcon.ResponseAssembler()
        # total=3, parts arrive out of order
        self.assertFalse(r.feed(cmd_packet(b'\x00\x03\x01' + b'BBB')))
        self.assertFalse(r.feed(cmd_packet(b'\x00\x03\x00' + b'AAA')))
        self.assertTrue(r.feed(cmd_packet(b'\x00\x03\x02' + b'CCC')))
        self.assertEqual(r.text(), 'AAABBBCCC')

    def test_server_messages_are_ignored(self):
        r = be_rcon.ResponseAssembler()
        chat = be_rcon.BattlEyeRcon('127.0.0.1', 1, 'x').create_packet(be_rcon.BE_MESSAGE, b'\x05(Global) hi')
        self.assertFalse(r.feed(chat))
        self.assertFalse(r.started)

    def test_short_garbage_is_ignored(self):
        r = be_rcon.ResponseAssembler()
        self.assertFalse(r.feed(b'BE'))
        self.assertFalse(r.started)

    def test_utf8_character_split_across_parts(self):
        r = be_rcon.ResponseAssembler()
        fire = '🔥'.encode('utf-8')
        self.assertFalse(r.feed(cmd_packet(b'\x00\x02\x00' + b'A' + fire[:2])))
        self.assertTrue(r.feed(cmd_packet(b'\x00\x02\x01' + fire[2:] + b'B')))
        self.assertEqual(r.text(), 'A🔥B')

    def test_incomplete_multipart_has_no_text(self):
        r = be_rcon.ResponseAssembler()
        self.assertFalse(r.feed(cmd_packet(b'\x00\x03\x00AAA')))
        self.assertTrue(r.started)
        self.assertFalse(r.complete)
        self.assertIsNone(r.text())

    def test_stale_sequence_is_ignored(self):
        r = be_rcon.ResponseAssembler(expected_seq=2)
        self.assertFalse(r.feed(cmd_packet(b'late reply to seq 1')))
        self.assertFalse(r.started)


class ActionResultTest(unittest.TestCase):
    """Actions must not claim success when the server never answered."""

    def _client(self, reply):
        c = be_rcon.BattlEyeRcon('127.0.0.1', 1, 'x')
        c.send_command = lambda cmd: reply
        return c

    def test_ban_fails_when_server_never_answers(self):
        r = json.loads(self._client(None).action_ban('Bob', 'abc'))
        self.assertFalse(r['success'])
        self.assertIsNotNone(r['error'])

    def test_ban_succeeds_on_empty_ack(self):
        r = json.loads(self._client('').action_ban('Bob', 'abc'))
        self.assertTrue(r['success'])
        self.assertIsNone(r['error'])

    def test_kick_reports_failure_without_reply(self):
        self.assertFalse(json.loads(self._client(None).action_kick('Bob'))['success'])

    def test_monitor_passes_reply_through(self):
        r = json.loads(self._client('FPS 42').action_monitor(1))
        self.assertTrue(r['success'])
        self.assertEqual(r['response'], 'FPS 42')


PLAYERS_REPLY = (
    "Players on server:\n"
    "[#] [IP Address]:[Port] [Ping] [GUID] [Name]\n"
    "--------------------------------------------------\n"
    "0   10.0.0.1:2304     45   0123456789abcdef0123456789abcdef(OK) Survivor One\n"
    "1   10.0.0.2:2304     -1   -(?) Lobby Guy (Lobby)\n"
    "2   10.0.0.3:2304     12   fedcba9876543210fedcba9876543210(OK) Jo\"hn 'Quote' O'Brien\n"
    "(3 players in total)"
)


class PlayerParsingTest(unittest.TestCase):
    def setUp(self):
        self.client = be_rcon.BattlEyeRcon('127.0.0.1', 1, 'x')

    def test_lobby_players_are_counted(self):
        r = json.loads(self.client.parse_players_response(PLAYERS_REPLY))
        self.assertEqual(r['count'], 3)
        lobby = r['players'][1]
        self.assertEqual(lobby['name'], 'Lobby Guy')
        self.assertEqual(lobby['status'], 'Lobby')
        self.assertEqual(lobby['guid'], '')
        self.assertEqual(lobby['ping'], -1)

    def test_verified_player_fields(self):
        r = json.loads(self.client.parse_players_response(PLAYERS_REPLY))
        p = r['players'][0]
        self.assertEqual((p['id'], p['ip'], p['ping'], p['status']), (0, '10.0.0.1', 45, 'OK'))
        self.assertEqual(p['guid'], '0123456789abcdef0123456789abcdef')

    def test_names_with_quotes_survive(self):
        r = json.loads(self.client.parse_players_response(PLAYERS_REPLY))
        self.assertEqual(r['players'][2]['name'], "Jo\"hn 'Quote' O'Brien")

    def test_no_reply_is_an_error(self):
        r = json.loads(self.client.parse_players_response(None))
        self.assertEqual(r['count'], 0)
        self.assertIsNotNone(r['error'])

    def test_header_and_footer_lines_are_ignored(self):
        r = json.loads(self.client.parse_players_response("Players on server:\n(0 players in total)"))
        self.assertEqual(r['count'], 0)


if __name__ == '__main__':
    unittest.main()


class SilentServerTest(unittest.TestCase):
    """Audit L6: a command without any reply printed nothing and exited 0."""

    def test_raw_command_without_reply_fails(self):
        import socket
        import subprocess
        import threading
        srv = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        srv.bind(('127.0.0.1', 0))
        port = srv.getsockname()[1]

        def serve():
            data, addr = srv.recvfrom(1024)  # login: accept it, then stay silent
            body = b'\xff\x00\x01'
            srv.sendto(b'BE' + struct.pack('<I', zlib.crc32(body) & 0xffffffff) + body, addr)
            srv.settimeout(5)
            try:
                srv.recvfrom(1024)
            except OSError:
                pass

        threading.Thread(target=serve, daemon=True).start()
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'lib', 'be_rcon.py')
        res = subprocess.run([sys.executable, script, '--host', '127.0.0.1', '--port', str(port),
                              '--password-env', 'PW', '--command', 'players'],
                             capture_output=True, text=True, env=dict(os.environ, PW='x'), timeout=20)
        srv.close()
        self.assertEqual(res.returncode, 2, res.stdout + res.stderr)
        self.assertIn('No answer from the server', res.stderr)
