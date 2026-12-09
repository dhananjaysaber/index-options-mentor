"""A candle counts as finished only when it was fetched after it closed.

Seen on 30 Nov 2026: a reading just after a 3 minute close used a copy fetched
while that candle was still forming. Fake prices only; no orders.
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
import market as market_module
from market import Market, candles_cover, last_candle_close

# A moment that starts both a 3 and a 5 minute candle (12:45:00 IST, 30 Nov 2026).
CLOSE = 1796022900


class Client:
    def __init__(self, world):
        self.world, self.history_asked = world, []

    def market(self, path, params):
        if path == '/history':
            self.history_asked.append(self.world.now)
            # The copy says when it was taken.
            return {'s': 'ok', 'candles': [[self.world.now, 1, 1, 1, 1, 1]]}
        self.world.now += self.world.quote_delay
        return {'s': 'ok'}


class World:
    now = 0.0
    quote_delay = 0.0


class CandleTimingTests(unittest.TestCase):
    def setUp(self):
        self.world = World()
        self.client = Client(self.world)
        def sleep(seconds):
            self.waited.append(seconds)
            self.world.now += seconds
        self.waited = []
        self.market = Market(self.client, lambda: {}, clock=lambda: self.world.now, sleep=sleep)
        self.sent = []

    def refresh(self, at):
        self.world.now = at
        self.market.master_at, self.market.master = at, {'SAMPLE': {}}

        def run(command, **kwargs):
            self.sent.append(json.loads(kwargs['input']))
            return subprocess.CompletedProcess(command, 0, stdout=json.dumps({'tickets': {}, 'generatedAt': 'x'}))
        with patch.object(market_module.subprocess, 'run', side_effect=run):
            return self.market.refresh()

    def test_marks_follow_both_candle_sizes(self):
        self.assertEqual(last_candle_close(CLOSE + 5), CLOSE)
        self.assertEqual(last_candle_close(CLOSE + 181), CLOSE + 180)
        self.assertEqual(last_candle_close(CLOSE + 301), CLOSE + 300)
        self.assertFalse(candles_cover(CLOSE - 1, CLOSE + 10))
        self.assertTrue(candles_cover(CLOSE + 2, CLOSE + 10))

    def test_a_copy_from_before_the_close_is_never_used_after_it(self):
        self.assertIsNotNone(self.refresh(CLOSE - 20))
        # Only 21 seconds old, but the candle has closed: wait, then fetch again.
        self.assertIsNotNone(self.refresh(CLOSE + 0.65))
        self.assertAlmostEqual(self.waited[0], 1.35, places=3)
        self.assertEqual(self.sent[-1]['threeMinute'][0][0], CLOSE + 2)
        self.assertEqual(self.sent[-1]['market']['historyResponse']['candles'][0][0], CLOSE + 2)

    def test_candles_are_not_fetched_again_while_still_complete(self):
        self.refresh(CLOSE + 10)
        self.refresh(CLOSE + 40)
        self.assertEqual(len(self.client.history_asked), 3)  # one 5 minute, one 3 minute and the futures volume

    def test_every_copy_used_was_fetched_after_the_latest_close(self):
        at = CLOSE - 400.0
        while at < CLOSE + 700:
            before = len(self.sent)
            self.refresh(at)
            if len(self.sent) > before:
                sent = self.sent[-1]
                self.assertTrue(candles_cover(sent['threeMinute'][0][0], sent['nowMs'] / 1000), at)
            at += 5.3

    def test_a_close_while_prices_load_publishes_nothing(self):
        self.refresh(CLOSE - 30)
        self.world.quote_delay = 2.0
        self.assertIsNone(self.refresh(CLOSE - 1))
        self.assertEqual(len(self.sent), 1)


if __name__ == '__main__':
    unittest.main()
