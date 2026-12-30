"""No Rule practice, with a made-up feed and market. No network, no orders, no Journal."""
import sys, tempfile, time, unittest, uuid, json, sqlite3
from datetime import datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
from norule import NoRulePractice, TZ

CE, PE = 'NSE:NIFTY26DEC25400CE', 'NSE:NIFTY26DEC25400PE'


class Feed:
    def __init__(self): self.q = {}; self.subs = set(); self.calls = 0
    def quote(self, symbol):
        if symbol not in self.q: raise ValueError('FRESH_BID_ASK_REQUIRED')
        bid, ask = self.q[symbol]; return {'symbol': symbol, 'at': time.time(), 'bid': bid, 'ask': ask}
    def subscriptions(self, symbols): self.calls += 1; self.subs = set(symbols)


class Market:
    def __init__(self): self.open = True; self.stale = False; self.data = {'snapshot': {'market': {'spot': 25392.0}},
        'noRule': {'CE': {'symbol': CE, 'strike': 25400, 'ask': 91.0, 'bid': 90.0}, 'PE': {'symbol': PE, 'strike': 25400, 'ask': 63.0, 'bid': 62.0}}}
    def current(self):
        if self.stale: raise ValueError('STRATEGY_STALE')
        return self.data
    def session_open(self): return self.open
    def contract(self, symbol): return {'lot_size': 65}


class NoRuleTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.feed, self.market = Feed(), Market()
        self.now = datetime(2026, 12, 30, 11, 0, tzinfo=TZ).timestamp()
        self.sizes = (30000, None, None)
        self.file = Path(self.dir.name) / 'norule.sqlite3'
        self.nr = NoRulePractice(self.file, self.market, self.feed, lambda: self.sizes, clock=lambda: self.now)
        self.feed.q = {CE: (90.0, 91.0), PE: (62.0, 63.0)}
    def tearDown(self): self.dir.cleanup()
    def buy(self, symbol=CE, price=91.0):
        picks = self.nr.status()['picks']; side = 'CE' if symbol == CE else 'PE'
        return self.nr.manual_buy(str(uuid.uuid4()), symbol, picks[side]['quantity'], price, 30000)
    def at(self, h, m, s=0): self.now = datetime(2026, 12, 30, h, m, s, tzinfo=TZ).timestamp()

    def test_status_shows_both_picks_with_whole_lots_at_the_ask(self):
        picks = self.nr.status()['picks']
        self.assertEqual((picks['CE']['symbol'], picks['CE']['price'], picks['CE']['lots'], picks['CE']['quantity']), (CE, 91.0, 5, 325))   # 30,000 / (91*65) = 5
        self.assertEqual((picks['PE']['lots'], picks['PE']['cost']), (7, round(63.0 * 65 * 7, 2)))
    def test_lot_limits_apply(self):
        self.sizes = (100000, None, 2); self.assertEqual(self.nr.status()['picks']['CE']['lots'], 2)
        self.sizes = (1000, 3, None); self.assertEqual(self.nr.status()['picks']['CE']['lots'], 3)
    def test_no_reading_means_no_picks_not_a_guess(self):
        self.market.stale = True; self.assertEqual(self.nr.status()['picks'], {'CE': None, 'PE': None})
        self.market.stale = False; self.market.data['noRule']['PE'] = None; self.assertIsNone(self.nr.status()['picks']['PE'])
    def test_buy_opens_at_the_ask_and_many_can_be_open(self):
        self.buy(CE); self.buy(PE); self.buy(CE)
        trades = self.nr.open_trades(); self.assertEqual(len(trades), 3)
        self.assertEqual(sorted(t['symbol'] for t in trades), sorted([CE, PE, CE]))
        self.assertEqual(trades[0]['entry'], 91.0)
    def test_one_tap_is_one_trade(self):
        intent = str(uuid.uuid4()); q = self.nr.status()['picks']['CE']['quantity']
        first = self.nr.manual_buy(intent, CE, q, 91.0, 30000); second = self.nr.manual_buy(intent, CE, q, 91.0, 30000)
        self.assertTrue(second['duplicate']); self.assertEqual(len(self.nr.open_trades()), 1); self.assertEqual(first['id'], second['id'])
    def test_buy_is_refused_when_unsafe(self):
        q = self.nr.status()['picks']['CE']['quantity']
        self.market.open = False
        with self.assertRaisesRegex(ValueError, 'ENTRY_SESSION_CLOSED'): self.nr.manual_buy(str(uuid.uuid4()), CE, q, 91.0, 30000)
        self.market.open = True
        with self.assertRaisesRegex(ValueError, 'TRADE_CHANGED_LOOK_AGAIN'): self.nr.manual_buy(str(uuid.uuid4()), 'NSE:NIFTY26DEC25500CE', q, 91.0, 30000)
        with self.assertRaisesRegex(ValueError, 'TRADE_CHANGED_LOOK_AGAIN'): self.nr.manual_buy(str(uuid.uuid4()), CE, q + 65, 91.0, 30000)
        with self.assertRaisesRegex(ValueError, 'PRICE_MOVED_REFRESH_PLAN'): self.nr.manual_buy(str(uuid.uuid4()), CE, q, 80.0, 30000)
        self.feed.q = {}
        with self.assertRaisesRegex(ValueError, 'PRICE_NOT_AVAILABLE'): self.nr.manual_buy(str(uuid.uuid4()), CE, q, 91.0, 30000)
        with self.assertRaisesRegex(ValueError, 'INVALID_INTENT_ID'): self.nr.manual_buy('nope', CE, q, 91.0, 30000)
        self.assertEqual(self.nr.open_trades(), [])
    def test_sell_closes_at_the_bid_with_the_right_profit(self):
        trade_id = self.buy(CE)['id']; self.feed.q[CE] = (100.0, 101.0)
        self.assertEqual(self.nr.status()['open'][0]['pnl'], round((100.0 - 91.0) * 325, 2))
        result = self.nr.request_exit(trade_id); self.assertEqual(result['state'], 'CLOSED')
        closed, = self.nr.closed_today(); self.assertEqual((closed['exit'], closed['pnl'], closed['exitReason']), (100.0, 2925.0, 'NO_RULE_MANUAL_EXIT'))
        with self.assertRaisesRegex(ValueError, 'NO_OPEN_NO_RULE_TRADE'): self.nr.request_exit(trade_id)
    def test_sell_without_a_fresh_price_waits_and_never_guesses(self):
        trade_id = self.buy(CE)['id']; self.feed.q = {}
        self.assertEqual(self.nr.request_exit(trade_id)['state'], 'OPEN'); self.assertEqual(len(self.nr.open_trades()), 1)
        self.feed.q = {CE: (95.0, 96.0)}; self.now += 6; self.nr.cycle(); self.assertEqual(self.nr.open_trades(), [])
    def test_every_open_trade_is_sold_from_3_15_pm_and_not_before(self):
        self.buy(CE); self.buy(PE); self.at(15, 14, 50); self.nr.cycle(); self.assertEqual(len(self.nr.open_trades()), 2)
        self.at(15, 15, 0); self.nr.cycle(); self.assertEqual(self.nr.open_trades(), [])
        reasons = {t['exitReason'] for t in self.nr.closed_today()}; self.assertEqual(reasons, {'NO_RULE_END_OF_DAY'})
    def test_3_15_close_waits_for_a_fresh_price(self):
        self.buy(CE); self.at(15, 16); self.feed.q = {}; self.nr.cycle(); self.assertEqual(len(self.nr.open_trades()), 1)
        self.feed.q = {CE: (80.0, 81.0)}; self.now += 6; self.nr.cycle(); self.assertEqual(self.nr.open_trades(), [])
    def test_a_trade_left_from_an_earlier_day_gets_no_made_up_result(self):
        self.buy(CE); self.now += 86400; self.nr.status(); self.nr.cycle()
        self.assertEqual(self.nr.open_trades(), []); old, = self.nr._rows('NEEDS_CHECKING')
        self.assertNotIn('pnl', old); self.assertEqual(old['exitReason'], 'NO_RULE_NOT_CLOSED_SAME_DAY')
        self.assertEqual(self.nr.history(), [])
    def test_history_lists_closed_trades_of_every_day_newest_first(self):
        a = self.buy(CE)['id']; self.nr.request_exit(a)
        self.now += 86400; b = self.buy(PE)['id']; self.nr.request_exit(b)
        rows = self.nr.history(); self.assertEqual([r['id'] for r in rows], [b, a]); self.assertEqual(len(self.nr.closed_today()), 1)
        self.assertNotIn('payload', rows[0]); self.assertEqual(set(rows[0]), {'id', 'symbol', 'side', 'strike', 'quantity', 'lots', 'entry', 'exit', 'pnl', 'openedAt', 'closedAt', 'exitReason'})
    def test_idle_and_unwatched_it_does_nothing(self):
        self.nr.cycle(); self.assertEqual(self.feed.calls, 0)        # no trade open, status never asked
        self.nr.cycle(); self.assertEqual(self.feed.calls, 0)
    def test_while_the_app_is_open_both_contracts_are_watched_for_price(self):
        self.nr.status(); self.nr.cycle(); self.assertEqual(self.feed.subs, {CE, PE})
        self.now += 31; self.nr.cycle(); self.assertEqual(self.feed.subs, {CE, PE})     # last set stays until something changes
    def test_it_keeps_a_record_apart_from_the_journal_and_real_orders(self):
        self.buy(CE)
        with sqlite3.connect(self.file) as db: names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertEqual(names, {'norule_trades'})
        self.assertFalse(hasattr(self.nr, 'journal'))
    def test_records_survive_a_restart(self):
        self.buy(CE); again = NoRulePractice(self.file, self.market, self.feed, lambda: self.sizes, clock=lambda: self.now)
        self.assertEqual(len(again.open_trades()), 1)

if __name__ == '__main__': unittest.main()
