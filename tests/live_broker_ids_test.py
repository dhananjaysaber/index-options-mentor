"""Regression: FYERS answers an order request with both `id` and a different `id_fyers`. The order id is `id`.

Uses a fake HTTP answer only. No broker request is made.
"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
from fyers_rest import FyersRest


class Answer:
    def __init__(self, body): self.body = json.dumps(body).encode()
    def __enter__(self): return self
    def __exit__(self, *args): return False
    def read(self, size=-1): return self.body


class Opener:
    def __init__(self, body): self.body = body
    def open(self, request, timeout=None): return Answer(self.body)


def client(body):
    return FyersRest('ABCD1234-200', 'x' * 30, send_enabled=True, opener=Opener(body))


class BrokerIdTests(unittest.TestCase):
    def test_two_different_numbers_use_the_order_id(self):
        for call in ('place_order', 'cancel_order', 'modify_order'):
            result = getattr(client({'s': 'ok', 'id': '26120400220345', 'id_fyers': 'abc-different-reference'}), call)(data={'id': '1'})
            self.assertEqual(result['id'], '26120400220345', call)

    def test_id_fyers_is_used_only_when_id_is_missing(self):
        self.assertEqual(client({'s': 'ok', 'id_fyers': 'only-this'}).place_order(data={})['id'], 'only-this')

    def test_an_error_answer_is_still_refused(self):
        with self.assertRaises(ValueError):
            client({'s': 'error', 'message': 'no'}).place_order(data={})


if __name__ == '__main__':
    unittest.main()
