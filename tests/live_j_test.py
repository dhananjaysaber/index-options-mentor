"""J Strategy practice, with a made-up feed, market and journal. No network and no orders."""
import json, sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
from j_practice import JPractice, TZ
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

PE = 'NSE:NIFTY24600PE'
def j(candle=1000, eligible=True, side='PE', trail=None, stop=24650.0):
    plan = {'side': side, 'option': {'symbol': PE, 'strike': 24600, 'optionType': side}, 'stop': stop, 'exit': 'Supertrend flip', 'signalCandle': candle}
    return {'state': 'READY' if eligible else 'WAITING', 'side': side, 'score': 4 if eligible else 2, 'eligible': eligible, 'reasons': [],
            'readings': {'rsi': 20.0}, 'call': {'checks': [], 'score': 0}, 'put': {'checks': [], 'score': 4}, 'plan': plan if eligible else None,
            'candleTime': candle, 'close': 24560, 'generatedAt': 0, 'trail': trail or {'CE': None, 'PE': {'line': stop, 'dir': -1, 'flipped': False, 'candleTime': candle}}}

class JTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.feed, self.market, self.journal = Feed(), Market(), Journal()
        self.now = datetime(2026, 12, 8, 11, 0, tzinfo=TZ).timestamp()
        self.sizes = (30000, None, None)
        self.jp = JPractice(Path(self.dir.name) / 'j.sqlite3', self.market, self.feed, self.journal, lambda: self.sizes, clock=lambda: self.now)
        self.feed.q = {PE: (249, 251)}
        self.set(j())
    def tearDown(self): self.dir.cleanup()
    def set(self, signal, spot=24560): self.market.data = {'j': signal, 'snapshot': {'market': {'spot': spot}}}
    def open(self):
        self.jp.set_settings({'jAutoOpen': True}); self.jp.cycle(); return self.jp.open_trades()

    def test_off_by_default_so_nothing_opens(self):
        self.jp.cycle(); self.assertEqual(self.jp.open_trades(), [])
    def test_opens_one_option_at_the_ask_with_whole_lots(self):
        trade, = self.open(); self.assertEqual(trade['entry'], 251.0); self.assertEqual(trade['lots'], 1); self.assertEqual(trade['quantity'], 65)   # 30,000 / (251*65) = 1 lot
        self.assertEqual((trade['side'], trade['symbol']), ('PE', PE))
    def test_amount_and_lot_limits_decide_lots(self):
        self.sizes = (100000, None, 2); trade, = self.open(); self.assertEqual(trade['lots'], 2)
    def test_minimum_lots_lifts_and_at_least_one_lot(self):
        self.sizes = (1000, 3, None); trade, = self.open(); self.assertEqual(trade['lots'], 3)
    def test_nothing_opens_when_not_eligible_or_market_closed(self):
        self.set(j(eligible=False)); self.assertEqual(self.open(), [])
        self.set(j()); self.market.open = False; self.jp.cycle(); self.assertEqual(self.jp.open_trades(), [])
    def test_no_fresh_price_means_no_trade(self):
        self.feed.q = {}; self.assertEqual(self.open(), []); self.assertEqual(self.jp.last_problem, 'FRESH_BID_ASK_REQUIRED')
    def test_one_trade_at_a_time_and_one_per_signal_candle(self):
        self.open(); self.jp.cycle(); self.assertEqual(len(self.jp.open_trades()), 1)
        self.jp.request_exit(self.jp.open_trades()[0]['id']); self.now += 2000; self.jp.cycle()
        self.assertEqual(self.jp.open_trades(), [])     # the same signal candle is not taken twice
    def test_cooldown_after_a_close_then_a_new_candle_may_trade(self):
        self.open(); self.jp.request_exit(self.jp.open_trades()[0]['id'])
        self.set(j(candle=2000)); self.now += 300; self.jp.cycle(); self.assertEqual(self.jp.open_trades(), [])   # inside the pause
        self.now += 700; self.jp.cycle(); self.assertEqual(len(self.jp.open_trades()), 1)
    def test_supertrend_flip_on_a_later_closed_candle_closes_at_the_bid(self):
        self.open(); self.feed.q = {PE: (180, 182)}
        self.set(j(candle=1300, trail={'CE': None, 'PE': {'line': 24640.0, 'dir': 1, 'flipped': True, 'candleTime': 1300}}))
        self.jp.cycle(); self.assertEqual(self.jp.open_trades(), [])
        closed, = self.jp.closed_today(); self.assertEqual(closed['exitReason'], 'J_SUPERTREND_FLIP'); self.assertEqual(closed['exit'], 180.0); self.assertEqual(closed['pnl'], round((180 - 251) * 65, 2))
    def test_a_flip_on_the_signal_candle_itself_is_ignored(self):
        self.open(); self.set(j(trail={'CE': None, 'PE': {'line': 24640.0, 'dir': 1, 'flipped': True, 'candleTime': 1000}})); self.jp.cycle(); self.assertEqual(len(self.jp.open_trades()), 1)
    def test_live_price_touching_the_trailing_line_stops_the_trade(self):
        self.open(); self.feed.q = {PE: (200, 202)}; self.set(j(), spot=24651); self.jp.cycle()
        self.assertEqual(self.jp.closed_today()[0]['exitReason'], 'J_STOP')
    def test_the_line_trails_with_the_trade_and_never_against_it(self):
        self.open()
        self.set(j(candle=1300, trail={'CE': None, 'PE': {'line': 24630.0, 'dir': -1, 'flipped': False, 'candleTime': 1300}})); self.jp.cycle()
        self.assertEqual(self.jp.open_trades()[0]['stop'], 24630.0)
        self.set(j(candle=1600, trail={'CE': None, 'PE': {'line': 24700.0, 'dir': -1, 'flipped': False, 'candleTime': 1600}})); self.jp.cycle()
        self.assertEqual(self.jp.open_trades()[0]['stop'], 24630.0)
    def test_a_call_trail_only_moves_up(self):
        self.set(j(side='CE', stop=24500.0)); self.feed.q = {PE: (249, 251)}; self.open()
        self.set(j(side='CE', candle=1300, stop=24500.0, trail={'CE': {'line': 24540.0, 'dir': 1, 'flipped': False, 'candleTime': 1300}, 'PE': None})); self.jp.cycle()
        self.assertEqual(self.jp.open_trades()[0]['stop'], 24540.0)
    def test_end_of_day_closes_without_needing_the_strategy_reading(self):
        self.open(); self.market.data = None; self.now = datetime(2026, 12, 8, 15, 18, tzinfo=TZ).timestamp(); self.jp.cycle()
        self.assertEqual(self.jp.closed_today()[0]['exitReason'], 'J_END_OF_DAY')
    def test_no_fresh_price_at_exit_closes_nothing_on_a_guess(self):
        self.open(); self.feed.q = {}; self.set(j(), spot=24700); self.jp.cycle(); self.assertEqual(len(self.jp.open_trades()), 1)
    def test_manual_exit_sells_now(self):
        trade, = self.open(); result = self.jp.request_exit(trade['id']); self.assertEqual(result['state'], 'CLOSED')
        self.assertEqual(self.jp.closed_today()[0]['exitReason'], 'J_MANUAL_EXIT')
        with self.assertRaises(ValueError): self.jp.request_exit('nope')
    def test_an_old_open_trade_gets_no_made_up_exit(self):
        self.open(); self.now += 86400 * 2; self.market.data = None; self.jp.cycle()
        self.assertEqual(self.jp.open_trades(), [])
        self.assertTrue(any(e['trade'].get('needsChecking') for e in self.journal.events))
    def test_journal_records_are_marked_practice_and_j(self):
        trade, = self.open(); opened = [e for e in self.journal.events if e['type'] == 'TRADE_OPENED'][0]['trade']
        self.assertEqual((opened['strategyFamily'], opened['strategyTierLabel'], opened['executionMode'], opened['brokerOrderPlaced']), ('J', 'J Strategy', 'SERVER_PRACTICE', False))
        self.assertEqual(opened['mode'], 'PAPER'); self.assertTrue(opened['id'].startswith('practice:j-'))
        self.jp.request_exit(trade['id']); self.jp.cycle(); closed = [e for e in self.journal.events if e['type'] == 'TRADE_CLOSED'][0]['trade']
        self.assertEqual((closed['closedBy'], closed['status']), ('SERVER_PRACTICE', 'CLOSED'))
    def test_a_journal_that_is_down_loses_nothing(self):
        self.journal.down = True; self.open(); self.assertEqual(self.jp.last_problem, 'JOURNAL_NOT_REACHED_WILL_RETRY')
        self.journal.down = False; self.jp.cycle(); self.assertTrue(any(e['type'] == 'TRADE_OPENED' for e in self.journal.events))
    def test_status_is_plain_json_and_carries_the_signal_and_reading_age(self):
        self.open(); s = json.loads(json.dumps(self.jp.status()))
        self.assertTrue(s['settings']['jAutoOpen']); self.assertEqual(s['signal']['score'], 4); self.assertNotIn('trail', s['signal']); self.assertIsNotNone(s['readingAgeSeconds'])
        self.assertEqual(len(s['open']), 1); self.assertIsInstance(s['open'][0]['pnl'], (int, float))
    def test_option_is_subscribed_and_nothing_real_is_called(self):
        self.open(); self.assertEqual(self.feed.subs, {PE})
    def test_settings_reject_anything_but_a_boolean(self):
        for bad in ({'jAutoOpen': 1}, {'x': True}, {}, None): 
            with self.assertRaises(ValueError): self.jp.set_settings(bad)
    def test_a_stale_strategy_reading_never_breaks_the_pass(self):
        self.market.data = None; self.jp.set_settings({'jAutoOpen': True}); self.jp.cycle(); self.assertEqual(self.jp.open_trades(), [])
        self.assertIsNone(self.jp.status()['signal'])

    # ---- manual buy (same tap rules as the other strategies) ---------------------------------
    def tap(self, **over):
        import uuid
        args = dict(intent_id=str(uuid.uuid4()), symbol=PE, quantity=65, max_price=251.0, amount=30000)
        args.update(over); return self.jp.manual_buy(args['intent_id'], args['symbol'], args['quantity'], args['max_price'], args['amount'])
    def test_preview_matches_what_a_tap_will_buy(self):
        self.jp.cycle(); p = self.jp.preview(30000); self.assertTrue(p['available']); self.assertEqual((p['symbol'], p['quantity'], p['buyPrice']), (PE, 65, 251.0))
        self.market.open = False; self.assertEqual(self.jp.preview(30000), {'available': False, 'reason': 'ENTRY_SESSION_CLOSED'})
    def test_manual_buy_works_with_auto_off_and_is_marked_manual(self):
        self.jp.cycle(); self.assertEqual(self.tap()['state'], 'MANAGING')
        trade, = self.jp.open_trades(); self.assertTrue(trade['manual']); self.jp.cycle()
        self.assertEqual(self.journal.events[-1]['trade']['entryMethod'], 'MANUAL'); self.assertEqual(self.journal.events[-1]['trade']['initiatedBy'], 'USER')
    def test_manual_buy_refusals_send_nothing(self):
        self.jp.cycle()
        for over, code in [(dict(symbol='NSE:OTHER'), 'TRADE_CHANGED_LOOK_AGAIN'), (dict(quantity=130), 'TRADE_CHANGED_LOOK_AGAIN'), (dict(max_price=200.0), 'PRICE_MOVED_REFRESH_PLAN')]:
            with self.assertRaisesRegex(ValueError, code): self.tap(**over)
        self.set(j(eligible=False)); self.jp.cycle()
        with self.assertRaisesRegex(ValueError, 'MENTOR_ENTRY_NOT_READY'): self.tap()
        self.assertEqual(self.jp.open_trades(), [])
    def test_manual_buy_twice_with_the_same_tap_buys_once_and_second_trade_is_refused(self):
        import uuid
        self.jp.cycle(); i = str(uuid.uuid4()); self.tap(intent_id=i); again = self.tap(intent_id=i)
        self.assertTrue(again['duplicate']); self.assertEqual(len(self.jp.open_trades()), 1)
        with self.assertRaisesRegex(ValueError, 'STRATEGY_POSITION_ALREADY_ACTIVE'): self.tap()

    def test_records_best_and_worst_profit_and_the_exit_evidence(self):
        trade, = self.open()                                   # bought at 251, stop 24650, spot 24560
        self.feed.q = {PE: (300, 302)}; self.now += 60; self.jp.cycle()      # profit 49 x 65 = 3185 at the bid
        self.feed.q = {PE: (240, 242)}; self.now += 60; self.set(j(), spot=24640); self.jp.cycle()   # dips below entry
        self.feed.q = {PE: (270, 272)}; self.now += 60; self.set(j(), spot=24651); self.jp.cycle()   # spot touches the stop: sold at 270
        row = self.jp.closed_today()[0]
        self.assertEqual(row['exitReason'], 'J_STOP'); self.assertEqual(row['peakUnrealizedPnl'], 3185.0); self.assertEqual(row['worstUnrealizedPnl'], -715.0)
        self.assertEqual(row['maxProfitGivebackPnl'], round(3185.0 - row['pnl'], 2)); self.assertEqual(row['exitNifty'], 24651); self.assertEqual(row['jStopAtExit'], 24650.0)
        self.assertEqual(row['stopTouchedNifty'], 24651); self.assertTrue(row['stopTouchedAt']); self.assertTrue(row['peakAt'])
        sent = [e['trade'] for e in self.journal.events if e['type'] == 'TRADE_CLOSED'][0] if self.jp._drain() is None else None
        self.assertEqual(sent['peakUnrealizedPnl'], 3185.0); self.assertEqual(sent['exitNifty'], 24651); self.assertEqual(sent['jStop'], 24650.0)   # starting stop kept
    def test_stop_touched_time_is_kept_when_the_sale_waits_for_a_price(self):
        self.open(); self.feed.q = {}; self.now += 60; self.set(j(), spot=24651); self.jp.cycle()
        self.assertEqual(len(self.jp.open_trades()), 1); first = self.jp.open_trades()[0]['triggerAt']
        self.feed.q = {PE: (260, 262)}; self.now += 30; self.jp.cycle()
        row = self.jp.closed_today()[0]; self.assertEqual(row['stopTouchedAt'], first); self.assertNotEqual(row['closedAt'], first)
    def test_trigger_is_cleared_if_the_price_comes_back(self):
        self.open(); self.feed.q = {}; self.now += 60; self.set(j(), spot=24651); self.jp.cycle()
        self.feed.q = {PE: (255, 257)}; self.now += 30; self.set(j(), spot=24600); self.jp.cycle()
        self.assertNotIn('triggerAt', self.jp.open_trades()[0])

if __name__ == '__main__': unittest.main()
