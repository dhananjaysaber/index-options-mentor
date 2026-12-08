"""Paper variants: several pretend trades at once, never a real order."""
import json
import sys
import unittest
import uuid
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(ROOT/'aws/live'))
from live_practice_test import Case, SYMBOL
from practice import SharedFeed
from variants import Variants, VARIANTS


class VariantCase(Case):
    def setUp(self):
        super().setUp()
        self.market.ticket = {**self.market.ticket, 'scalpAtrAtEntry': 10, 'scalpBodyRatioAtEntry': .7}
        parts = {'journal': self.journal, 'max_amount': 30000, 'fee_reserve': 100, 'max_quantity': 1755, 'lot_limit': self.runtime.lot_limit}
        self.variants = Variants(Path(self.temp.name) / 'variants', SharedFeed(self.feed), parts, self.market,
                                 clock=lambda: self.now, day_clock=lambda: self.day_time)
        self.practice.variants = self.variants

    def held(self):
        return {item['key']: item['practice'].status()['positions'] for item in self.variants.members}

    def open_keys(self):
        return sorted(key for key, rows in self.held().items() if any(r['state'] in ('MANAGING', 'PROTECTING') for r in rows))


class VariantTests(VariantCase):
    def test_off_by_default_nothing_opens(self):
        self.assertFalse(self.variants.enabled())
        for _ in range(4):
            self.tick(230)
        self.assertEqual(self.open_keys(), [])

    def test_several_variants_hold_a_trade_at_the_same_time(self):
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        self.assertEqual(self.open_keys(), ['scalp-candle', 'scalp-every', 'scalp-loose', 'scalp-standard', 'scalp-stop'])
        ids = {r['id'] for rows in self.held().values() for r in rows}
        self.assertEqual(len(ids), 5)

    def test_a_filter_variant_skips_what_its_filter_blocks(self):
        self.market.ticket = {**self.market.ticket, 'underlyingStop': 25004, 'scalpBodyRatioAtEntry': .4}
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        self.assertEqual(self.open_keys(), ['scalp-every', 'scalp-loose', 'scalp-standard'])

    def test_tags_name_the_version_followed(self):
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        item = next(i for i in self.variants.members if i['key'] == 'scalp-candle')
        with item['practice'].runtime.orders.transaction() as db:
            ticket = json.loads(db.execute('SELECT ticket FROM live_requests').fetchone()[0])
        self.assertEqual(ticket['entryFilters'], ['Scalp · strong candle'])

    def test_main_practice_and_variants_do_not_block_each_other(self):
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        _, result = self.buy('SCALP')
        self.assertEqual(result['state'], 'MANAGING')
        self.assertEqual(len(self.open_keys()), 5)

    def test_sell_closes_only_that_variant(self):
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        mine = self.held()['scalp-stop'][0]['id']
        self.feed.at(231)
        result = self.practice.request_exit(mine)
        self.assertEqual(result['state'], 'CLOSED')
        self.assertEqual(self.open_keys(), ['scalp-candle', 'scalp-every', 'scalp-loose', 'scalp-standard'])

    def test_switching_off_stops_new_entries_but_open_trades_stay_watched(self):
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        self.variants.set_enabled(False)
        self.market.ticket = {**self.market.ticket, 'setupId': 'SETUP2'}
        self.tick(230); self.tick(230)
        self.assertEqual(len(self.open_keys()), 5)
        self.tick(210)  # price falls through every stop
        for _ in range(8):
            self.tick(210, seconds=1.5)
        self.assertEqual(self.open_keys(), [])

    def _auto_rejected(self, score):
        ticket = {**self.market.ticket, 'score': score, 'scalpAutoRejectReason': 'The 3-minute structural stop is either too tight or too wide for this scalp.',
                  'scalpEntryEvaluation': {'riskPoints': 43.8, 'atr': 30.41, 'spot': 26092.05, 'trigger': 26074.1}}
        self.market.current = lambda: {'tickets': {'SCALP_MANUAL': ticket, 'SCALP_AUTO': None, 'CORE_MANUAL': None, 'CORE_AUTO': None}, 'snapshot': {}}

    def test_every_setup_version_takes_a_scalp_the_automatic_rules_rejected(self):
        self._auto_rejected(100)
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        self.assertEqual(self.open_keys(), ['scalp-every'])
        item = next(i for i in self.variants.members if i['key'] == 'scalp-every')
        with item['practice'].runtime.orders.transaction() as db:
            ticket = json.loads(db.execute('SELECT ticket FROM live_requests').fetchone()[0])
        self.assertEqual(ticket['entryFilters'], ['Scalp · every setup'])
        self.assertEqual(ticket['entryMethod'], 'AUTO')
        self.assertEqual(ticket['entryFilterReadings']['stopDistance'], 43.8)
        self.assertEqual(ticket['entryFilterReadings']['pastTrigger'], 17.95)
        self.assertIn('too tight or too wide', ticket['entryFilterReadings']['autoSkipReason'])

    def test_every_setup_version_still_needs_the_score_floor(self):
        self._auto_rejected(65)
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        self.assertEqual(self.open_keys(), [])

    def test_only_the_every_setup_version_and_never_real_or_main_practice(self):
        self.assertFalse(self.runtime.analysis_scalp)
        self.assertFalse(self.practice.runtime.analysis_scalp)
        self.assertEqual([i['key'] for i in self.variants.members if i['practice'].runtime.analysis_scalp], ['scalp-every'])
        self._auto_rejected(100)
        for _ in range(6):
            self.tick(230)
        self.assertEqual(self.open_keys(), [])

    def test_looser_profit_rule_is_marked_only_on_its_own_version(self):
        self.assertFalse(self.runtime.loose_trail)
        self.assertFalse(self.practice.runtime.loose_trail)
        self.assertEqual([i['key'] for i in self.variants.members if i['practice'].runtime.loose_trail], ['scalp-loose'])
        self.variants.set_enabled(True)
        for _ in range(6):
            self.tick(230)
        styles = {}
        for item in self.variants.members:
            with item['practice'].runtime.orders.transaction() as db:
                rows = db.execute('SELECT ticket FROM live_requests').fetchall()
            styles[item['key']] = [json.loads(r[0]).get('trailStyle') for r in rows]
        self.assertEqual(styles['scalp-loose'], ['LOOSE'])
        self.assertEqual(styles['scalp-standard'], [None])
        loose = next(i for i in self.variants.members if i['key'] == 'scalp-loose')
        with loose['practice'].runtime.orders.transaction() as db:
            held = [json.loads(r[0]) for r in db.execute('SELECT payload FROM live_managed_positions')]
        self.assertEqual([p.get('trailStyle') for p in held], ['LOOSE'])

    def test_status_and_setting_are_reported(self):
        self.assertFalse(self.practice.status()['settings']['paperVariants'])
        self.assertEqual(self.practice.set_settings({'paperVariants': True})['paperVariants'], True)
        shown = self.practice.status()
        self.assertTrue(shown['settings']['paperVariants'])
        self.assertEqual([v['key'] for v in shown['variants']], [k for k, *_ in VARIANTS])
        with self.assertRaises(ValueError):
            self.practice.set_settings({'paperVariants': 'yes'})

    def test_variants_use_only_the_pretend_broker(self):
        for item in self.variants.members:
            self.assertTrue(getattr(item['practice'].broker, 'is_pretend', False))


if __name__ == '__main__':
    unittest.main()
