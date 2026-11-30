"""Server practice: one trade at a time, and automatic buying uses the saved amount. Made-up prices only."""
import unittest
import uuid
from live_practice_test import Case, SYMBOL


class OneAtATimeTests(Case):
    def test_automatic_buying_uses_the_saved_amount(self):
        # 230 x 65 = 14,950 for one lot, so 20,000 buys one lot and 30,000 buys two.
        self.practice.set_settings({'tradeAmount': 20000, 'scalpAutoOpen': True})
        self.tick(230)
        self.assertEqual(self.practice.status()['positions'][0]['quantity'], 65)

    def test_an_open_manual_trade_blocks_automatic_buying_for_both_strategies(self):
        id, _ = self.buy('CORE'); before = len(self.rows())
        self.practice.set_settings({'mentorAutoOpen': True, 'scalpAutoOpen': True})
        self.market.current = lambda c=self.market.current(): {**c, 'tickets': {**c['tickets'],
            'CORE_AUTO': c['tickets']['CORE_MANUAL'], 'SCALP_AUTO': c['tickets']['SCALP_MANUAL']}}
        self.tick(230); self.tick(230)
        self.assertEqual(len(self.rows()), before)
        self.assertEqual([p['id'] for p in self.practice.status()['positions']], [id])

    def test_an_open_automatic_trade_blocks_a_manual_buy_for_both_strategies(self):
        shown = self.practice.preview(30000)['trades']
        self.practice.set_settings({'scalpAutoOpen': True})
        self.tick(230)
        (held,) = self.practice.status()['positions']; before = len(self.rows())
        for strategy in ('CORE', 'SCALP'):
            self.assertFalse(self.practice.preview(30000)['trades'][strategy]['available'])
            with self.assertRaises(ValueError):
                self.practice.buy(str(uuid.uuid4()), strategy, SYMBOL, 130, 230, 30000)
        self.assertEqual(len(self.rows()), before)
        self.assertEqual([p['id'] for p in self.practice.status()['positions']], [held['id']])


if __name__ == '__main__':
    unittest.main()
