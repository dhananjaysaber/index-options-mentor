"""Regression: FYERS accepts orders only from the whitelisted IPv4 address, so the order host must never connect over IPv6.

Uses only a local test socket. No broker request is made.
"""
import socket
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
import fyers_rest
from fyers_rest import FyersRest


class IPv4OnlyTests(unittest.TestCase):
    def test_connects_over_ipv4_only(self):
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        listener.bind(('127.0.0.1', 0)); listener.listen(1)
        try:
            sock = fyers_rest._connect_ipv4(('localhost', listener.getsockname()[1]), 2)
            self.assertEqual(sock.family, socket.AF_INET)
            sock.close()
        finally:
            listener.close()

    def test_an_ipv6_only_address_is_refused(self):
        with self.assertRaises(OSError):
            fyers_rest._connect_ipv4(('::1', 9), 1)

    def test_default_transport_uses_the_ipv4_handler(self):
        client = FyersRest('ABCD1234-200', 'x' * 30)
        self.assertTrue(any(isinstance(h, fyers_rest._IPv4Https) for h in client._opener.handlers))


if __name__ == '__main__':
    unittest.main()
