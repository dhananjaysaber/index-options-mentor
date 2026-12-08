"""Spread practice, with a made-up feed, market and journal. No network and no orders."""
import sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
from spread import SpreadPractice, TZ
from datetime import datetime

class Feed:
    def __init__(self): self.q = {}; self.subs = set()
    def quote(self, symbol):
        if symbol not in self.q: raise ValueError('FRESH_BID_ASK_REQUIRED')
        bid, ask = self.q[symbol]; return {'symbol': symbol, 'at': time.time(), 'bid': bid, 'ask': ask}
    def subscriptions(self, symbols): self.subs = set(symbols)
class Market:
    def __init__(self): self.data = None; self.open = True
    def current(self):
        if not self.data: raise ValueError('STRATEGY_NOT_LOADED')
        return self.data
    def session_open(self): return self.open
    def contract(self, symbol): return {'lot_size': 65}
class Journal:
    def __init__(self): self.events = []; self.down = False
    def event(self, e):
        if self.down: raise OSError('down')
        self.events.append(e); return {'ok': True}

BUY, SELL = 'NSE:NIFTY24500CE', 'NSE:NIFTY24600CE'
def signal(eligible=True, side='CE'):
    return {'eligible': eligible, 'kind': 'BULL_CALL_SPREAD', 'side': side, 'underlyingStop': 24450, 'level': 24500,
            'legs': {'buy': {'symbol': BUY, 'strike': 24500, 'optionType': 'CE'}, 'sell': {'symbol': SELL, 'strike': 24600, 'optionType': 'CE'}}}

class SpreadTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.feed, self.market, self.journal = Feed(), Market(), Journal()
        self.now = datetime(2026, 12, 8, 11, 0, tzinfo=TZ).timestamp()
        self.sizes = (30000, 5, None)
        self.spread = SpreadPractice(Path(self.dir.name) / 's.sqlite3', self.market, self.feed, self.journal, lambda: self.sizes, clock=lambda: self.now)
        self.feed.q = {BUY: (99, 101), SELL: (59, 61)}
        self.market.data = {'spread': signal(), 'snapshot': {'market': {'spot': 24510}}}
    def tearDown(self): self.dir.cleanup()
    def open(self):
        self.spread.set_settings({'spreadAutoOpen': True}); self.spread.cycle(); return self.spread.open_trades()

    def test_off_by_default_so_nothing_opens(self):
        self.spread.cycle(); self.assertEqual(self.spread.open_trades(), [])
    def test_opens_one_spread_at_real_prices_with_the_practice_minimum_lots(self):
        self.sizes = (10000, 5, None); trade, = self.open(); self.assertEqual((trade['lots'], trade['quantity']), (5, 325))   # 10,000 buys 3 lots; the minimum lifts it to 5
        self.assertEqual(trade['entry'], 42.0)   # pays the ask 101, receives the bid 59
    def test_amount_and_limits_decide_lots(self):
        self.sizes = (30000, None, None); trade, = self.open(); self.assertEqual(trade['lots'], 10)
    def test_maximum_lots_caps_and_minimum_lifts(self):
        self.sizes = (30000, None, 3); trade, = self.open(); self.assertEqual(trade['lots'], 3)
    def test_status_the_app_reads_is_plain_json_for_open_and_closed_spreads(self):
        import json
        self.open(); opened = json.loads(json.dumps(self.spread.status()))
        self.assertEqual(len(opened['open']), 1); self.assertEqual(opened['open'][0]['kind'], 'BULL_CALL_SPREAD')
        self.assertIn('combined', opened['open'][0]['pnl']); self.assertTrue(opened['settings']['spreadAutoOpen'])
        self.feed.q = {BUY: (140, 142), SELL: (50, 52)}; self.spread.cycle()
        closed = json.loads(json.dumps(self.spread.status()))['closedToday'][0]
        self.assertEqual(closed['exitReason'], 'SPREAD_TARGET'); self.assertEqual(set(closed['legPnl']), {'buy', 'sell'}); self.assertIsInstance(closed['pnl'], (int, float))
    def test_the_same_setup_is_not_re_entered_after_it_closes(self):
        self.open(); self.feed.q = {BUY: (140, 142), SELL: (50, 52)}; self.spread.cycle(); self.spread.cycle()
        self.assertEqual((len(self.spread.open_trades()), len(self.spread.closed_today())), (0, 1))
    def test_one_spread_at_a_time(self):
        self.open(); self.spread.cycle(); self.assertEqual(len(self.spread.open_trades()), 1)
    def test_both_legs_are_subscribed_and_nothing_real_is_called(self):
        self.open(); self.assertEqual(self.feed.subs, {BUY, SELL})
    def test_target_closes_both_legs_together_with_combined_and_leg_pnl(self):
        trade, = self.open(); self.feed.q = {BUY: (140, 142), SELL: (50, 52)}   # value 140-52 = 88; gain 46 >= 0.6*58
        self.spread.cycle(); self.assertEqual(self.spread.open_trades(), [])
        done, = self.spread.closed_today()
        self.assertEqual((done['exitReason'], done['exit'], done['pnl']), ('SPREAD_TARGET', 88.0, round((88-42)*trade['quantity'], 2)))
        self.assertAlmostEqual(done['legPnl']['buy'] + done['legPnl']['sell'], done['pnl'], places=1)
    def test_stop_at_half_the_cost(self):
        self.open(); self.feed.q = {BUY: (80, 82), SELL: (60, 62)}  # value 80-62 = 18; loss 24 >= 21
        self.spread.cycle(); self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_STOP')
    def test_structure_broken_closes(self):
        self.open(); self.market.data['snapshot']['market']['spot'] = 24440
        self.feed.q = {BUY: (95, 97), SELL: (58, 60)}; self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_STRUCTURE_BROKEN')
    def test_no_fresh_price_means_no_close_on_a_guess(self):
        self.open(); self.feed.q = {}; self.now = datetime(2026, 12, 8, 15, 20, tzinfo=TZ).timestamp(); self.spread.cycle()
        self.assertEqual(len(self.spread.open_trades()), 1)
    def test_end_of_day_closes_when_prices_are_fresh(self):
        self.open(); self.now = datetime(2026, 12, 8, 15, 19, tzinfo=TZ).timestamp(); self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_END_OF_DAY')
    def test_a_spread_left_over_from_yesterday_gets_no_made_up_price(self):
        self.open(); self.now += 86400; self.market.data['spread'] = signal(eligible=False); self.spread.cycle()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread._rows('NEEDS_CHECKING')[0]['exitReason'], 'SPREAD_NOT_CLOSED_SAME_DAY')
    def test_manual_sell_closes_both_legs(self):
        trade, = self.open(); self.spread.request_exit(trade['id']); self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_MANUAL_EXIT')
    def test_journal_gets_one_open_and_one_close_with_both_legs_as_server_practice(self):
        trade, = self.open(); self.feed.q = {BUY: (140, 142), SELL: (50, 52)}; self.spread.cycle()
        kinds = [e['type'] for e in self.journal.events]; self.assertEqual(kinds, ['TRADE_OPENED', 'TRADE_CLOSED'])
        closed = self.journal.events[1]['trade']
        self.assertEqual((closed['strategyFamily'], closed['serverPractice'], closed['brokerOrderPlaced'], closed['mode']), ('SPREAD', True, False, 'PAPER'))
        self.assertTrue(closed['entry'] > 0 and closed['exit'] > 0 and closed['quantity'] > 0)
    def test_a_journal_that_is_down_loses_nothing(self):
        self.journal.down = True; self.open(); self.assertEqual(self.journal.events, [])
        self.journal.down = False; self.spread.cycle(); self.assertEqual([e['type'] for e in self.journal.events], ['TRADE_OPENED'])
    def test_no_eligible_signal_means_no_trade(self):
        self.market.data['spread'] = signal(eligible=False); self.assertEqual(self.open(), [])
    def test_session_closed_means_no_new_spread(self):
        self.market.open = False; self.assertEqual(self.open(), [])

if __name__ == '__main__': unittest.main()
