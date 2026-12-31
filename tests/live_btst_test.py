"""BTST practice with a made-up feed, market and chain. No network, no orders, no Journal."""
import sys, tempfile, time, unittest, json, sqlite3
from datetime import datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
import btst
from btst import BtstPractice, choose, parse_chain, tick_up, TZ

def sym(strike, kind, tag='26D30'): return f'NSE:NIFTY{tag}{strike}{kind}'
def row(strike, kind, ltp, tag='26D30'):
    return {'option_type': kind, 'strike_price': strike, 'symbol': sym(strike, kind, tag), 'ltp': ltp, 'bid': ltp - 0.5, 'ask': ltp + 0.5}
CHAIN = [row(25600, 'CE', 38.0), row(25550, 'CE', 60.0), row(25500, 'CE', 79.3), row(25400, 'PE', 55.0), row(25450, 'PE', 68.4), row(25350, 'PE', 49.0)]
CE, PE = sym(25550, 'CE'), sym(25450, 'PE')


class Feed:
    def __init__(self): self.ltp = {}; self.spread = 0.5; self.nifty = 25500.0; self.subs = set(); self.sub_calls = 0; self.reads = 0; self.fail_subs = False
    def pair(self, symbol):
        self.reads += 1
        if symbol not in self.ltp: raise ValueError('FRESH_OPTION_AND_INDEX_REQUIRED')
        return {'optionSymbol': symbol, 'optionPrice': self.ltp[symbol], 'nifty': self.nifty}
    def quote(self, symbol):
        self.reads += 1
        if symbol not in self.ltp: raise ValueError('FRESH_BID_ASK_REQUIRED')
        p = self.ltp[symbol]; return {'symbol': symbol, 'at': time.time(), 'bid': p - self.spread, 'ask': p + self.spread}
    def subscriptions(self, symbols):
        if self.fail_subs: raise ValueError('INVALID_LIVE_SUBSCRIPTIONS')
        self.sub_calls += 1; self.subs = set(symbols)


class Client:
    def __init__(self, test): self.test = test
    def market(self, path, params):
        self.test.chain_calls.append(dict(params)); return self.test.chain_answer(params)


class Market:
    def __init__(self, test): self.open = True; self.client = Client(test)
    def session_open(self): return self.open
    def contract(self, symbol): return {'lot_size': 65}
    def current(self): return {'snapshot': {'market': {'spot': 25500.0}}}


class BtstTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.chain_calls = []
        self.expiry_day = False
        self.feed, self.market = Feed(), Market(self)
        self.now = datetime(2026, 12, 29, 9, 19, tzinfo=TZ).timestamp()    # Tuesday
        self.file = Path(self.dir.name) / 'btst.sqlite3'
        self.b = BtstPractice(self.file, self.market, self.feed, clock=lambda: self.now)
    def tearDown(self): self.dir.cleanup()
    def at(self, h, m, s=0, d=29): self.now = datetime(2026, 12, d, h, m, s, tzinfo=TZ).timestamp()
    def chain_answer(self, params):
        if params.get('timestamp'): return {'data': {'optionsChain': [row(r['strike_price'], r['option_type'], r['ltp'] + 1, '26D07') for r in CHAIN], 'expiryData': []}}
        first = {'date': '29-12-2026' if self.expiry_day else '31-12-2026', 'expiry': '111'}
        return {'data': {'optionsChain': CHAIN, 'expiryData': [first, {'date': '07-01-2027', 'expiry': '222'}]}}
    def go(self, h, m, d=29):
        self.at(h, m, d=d); self.b.next_check = 0; self.b.next_mark = 0; self.b.cycle()
    def mark_day(self):
        self.go(9, 20); self.feed.ltp = {CE: 60.0, PE: 68.4}; self.go(9, 21)

    # ---- the picking rule ----
    def test_nearest_to_62_5_within_50_to_75(self):
        self.assertEqual(choose(CHAIN, 'CE')['symbol'], CE)      # 60 is nearer 62.5 than 79.3 or 38
        self.assertEqual(choose(CHAIN, 'PE')['symbol'], PE)      # 68.4 is nearer than 55 or 49
    def test_nothing_in_range_means_no_trade_that_side(self):
        self.assertIsNone(choose([row(25500, 'CE', 77.0), row(25550, 'CE', 49.0)], 'CE'))    # the video's own example
        self.assertIsNone(choose([row(25500, 'CE', 76.0)], 'CE'))
        self.assertIsNotNone(choose([row(25500, 'CE', 50.0)], 'CE')); self.assertIsNotNone(choose([row(25500, 'CE', 75.0)], 'CE'))
    def test_a_row_without_a_real_bid_and_ask_is_never_picked(self):
        bad = dict(row(25550, 'CE', 62.0)); bad['bid'] = 0
        self.assertIsNone(choose([bad], 'CE')); self.assertIsNone(choose([{'option_type': 'CE'}, 'x', None], 'CE'))
    def test_tie_takes_the_cheaper_option(self):
        self.assertEqual(choose([row(1, 'CE', 65.0), row(2, 'CE', 60.0)], 'CE')['strike'], 2)
    def test_trigger_is_50_percent_up_on_the_tick(self):
        self.assertEqual(tick_up(60 * 1.5), 90.0); self.assertEqual(tick_up(62.5 * 1.5), 93.75); self.assertEqual(tick_up(__import__('decimal').Decimal('68.4') * btst.RISE), 102.6)
    def test_parse_chain_accepts_both_wrappers_and_rejects_junk(self):
        self.assertEqual(parse_chain({'optionsChain': [1]})[0], [1]); self.assertEqual(parse_chain({'data': {'optionsChain': [2]}})[0], [2])
        self.assertEqual(parse_chain(None), ([], [])); self.assertEqual(parse_chain({'data': 'x'}), ([], []))

    # ---- marking ----
    def test_marks_at_9_20_with_one_chain_read_and_not_before(self):
        self.go(9, 19); self.assertEqual(self.chain_calls, [])
        self.go(9, 20); self.assertEqual(len(self.chain_calls), 1)
        marks = self.b.status()['marks']
        self.assertEqual((marks['CE']['symbol'], marks['CE']['price'], marks['CE']['trigger'], marks['CE']['state']), (CE, 60.0, 90.0, 'WAITING'))
        self.assertEqual((marks['PE']['symbol'], marks['PE']['trigger']), (PE, tick_up(__import__('decimal').Decimal('68.4') * btst.RISE)))
        self.go(9, 22); self.go(9, 30); self.assertEqual(len(self.chain_calls), 1)            # one read, never again that day
    def test_expiry_day_uses_next_weeks_contract(self):
        self.expiry_day = True; self.go(9, 20)
        self.assertEqual(len(self.chain_calls), 2); self.assertEqual(self.chain_calls[1]['timestamp'], '222')
        self.assertIn('26D07', self.b.status()['marks']['CE']['symbol']); self.assertEqual(self.b.status()['marks']['CE']['expiry'], '07-01-2027')
    def test_no_mark_when_the_market_is_closed_or_after_9_35_or_on_a_weekend(self):
        self.market.open = False; self.go(9, 20); self.assertEqual(self.b.status()['marks'], {'CE': None, 'PE': None})
        self.market.open = True; self.go(9, 36); self.assertEqual(self.chain_calls, [])
        self.go(9, 20, d=26); self.assertEqual(self.chain_calls, [])                          # Saturday
    def test_an_unreadable_chain_is_retried_not_guessed(self):
        calls = []
        self.b.chain = lambda ts=None: calls.append(1) or {'data': {}}
        self.go(9, 20); self.assertEqual(self.b.status()['marks'], {'CE': None, 'PE': None}); self.assertEqual(self.b.last_problem, 'BTST_CHAIN_EMPTY')
        self.b.chain = lambda ts=None: {'data': {'optionsChain': CHAIN, 'expiryData': []}}
        self.go(9, 21); self.assertEqual(self.b.status()['marks']['CE']['state'], 'WAITING')
    def test_a_side_with_nothing_in_range_is_skipped_for_the_day(self):
        self.chain_answer = lambda p: {'data': {'optionsChain': [r for r in CHAIN if r['option_type'] == 'CE' and r['ltp'] != 60.0] + [row(25450, 'PE', 68.4)], 'expiryData': []}}
        self.go(9, 20); marks = self.b.status()['marks']
        self.assertEqual(marks['CE']['state'], 'SKIPPED'); self.assertEqual(marks['PE']['state'], 'WAITING')

    def test_status_names_the_lot_size_from_the_contract_not_a_fixed_number(self):
        self.assertIsNone(self.b.status()['lotSize']); self.mark_day(); self.assertEqual(self.b.status()['lotSize'], 65)
        self.market.contract = lambda symbol: {'lot_size': 75}; self.assertEqual(self.b.status()['lotSize'], 75)

    # ---- buying ----
    def test_buys_only_when_the_price_is_50_percent_up_at_the_ask_with_a_stop_50_percent_below(self):
        self.mark_day(); self.feed.ltp[CE] = 89.9; self.go(10, 0); self.assertEqual(self.b.open_trades(), [])
        self.feed.ltp[CE] = 90.0; self.go(10, 1)
        trade, = self.b.open_trades()
        self.assertEqual((trade['symbol'], trade['entry'], trade['stop'], trade['quantity'], trade['lots'], trade['marked'], trade['trigger']), (CE, 90.5, 45.25, 65, 1, 60.0, 90.0))
        self.assertEqual(trade['niftyAtEntry'], 25500.0); self.assertEqual(self.b.status()['marks']['CE']['state'], 'BOUGHT')
    def test_one_buy_per_side_per_day_and_never_again_after_a_stop(self):
        self.mark_day(); self.feed.ltp[CE] = 95.0; self.go(10, 0); self.assertEqual(len(self.b.open_trades()), 1)
        self.go(10, 5); self.assertEqual(len(self.b.open_trades()), 1)                        # still held: no second buy
        self.feed.ltp[CE] = 40.0; self.go(10, 30); self.assertEqual(self.b.open_trades(), [])  # stop hit, sold at the bid
        self.feed.ltp[CE] = 99.0; self.go(11, 0); self.assertEqual(self.b.open_trades(), [])  # climbs again: no re-entry
        closed = self.b.history()[0]; self.assertEqual(closed['exitReason'], 'BTST_STOP_HIT'); self.assertEqual(closed['exit'], 39.5)
        self.assertEqual(closed['pnl'], round((39.5 - 95.5) * 65, 2))
    def test_call_and_put_can_both_trade_the_same_day(self):
        self.mark_day(); self.feed.ltp[CE] = 95.0; self.go(10, 0); self.feed.ltp[PE] = 110.0; self.go(13, 0)
        self.assertEqual(sorted(t['side'] for t in self.b.open_trades()), ['CE', 'PE'])
    def test_no_buy_without_fresh_prices_or_after_3_29(self):
        self.mark_day(); self.feed.ltp = {}; self.go(10, 0); self.assertEqual(self.b.open_trades(), [])
        self.feed.ltp = {CE: 95.0}; self.go(15, 30); self.assertEqual(self.b.open_trades(), [])
        self.go(15, 29); self.assertEqual(len(self.b.open_trades()), 1)
    def test_lots_are_the_owners_setting_and_apply_to_new_buys_only(self):
        self.mark_day(); self.feed.ltp[CE] = 95.0; self.b.set_lots(3); self.go(10, 0)
        self.assertEqual((self.b.open_trades()[0]['lots'], self.b.open_trades()[0]['quantity']), (3, 195))
        self.b.set_lots(1); self.assertEqual(self.b.open_trades()[0]['lots'], 3)
        for bad in (0, 21, 1.5, '2', True, None): 
            with self.assertRaises(ValueError): self.b.set_lots(bad)

    # ---- holding and selling ----
    def hold(self):
        self.mark_day(); self.feed.ltp[CE] = 95.0; self.go(14, 0); return self.b.open_trades()[0]
    def test_nothing_is_sold_the_same_day_even_at_a_big_profit(self):
        self.hold(); self.feed.ltp[CE] = 400.0; self.go(15, 10); self.assertEqual(len(self.b.open_trades()), 1)
    def test_next_day_9_24_holds_and_9_25_sells_at_the_bid(self):
        trade = self.hold(); self.feed.ltp[CE] = 120.0
        self.go(9, 24, d=30); self.assertIn(trade['id'], [t['id'] for t in self.b.open_trades()])
        self.go(9, 25, d=30); self.assertNotIn(trade['id'], [t['id'] for t in self.b.open_trades()])
        done = next(t for t in self.b.history() if t['id'] == trade['id']); self.assertEqual((done['exit'], done['exitReason'], done['pnl']), (119.5, 'BTST_NEXT_DAY_EXIT', round((119.5 - trade['entry']) * 65, 2)))
    def test_the_stop_stays_live_overnight_and_a_gap_sells_at_the_bid_not_the_stop(self):
        self.hold(); self.feed.ltp[CE] = 20.0; self.go(9, 16, d=30)
        done = self.b.history()[0]; self.assertEqual((done['exit'], done['exitReason']), (19.5, 'BTST_STOP_HIT'))    # a gap below the stop is shown as it was
    def test_friday_buy_sells_monday_not_saturday(self):
        self.at(9, 19, d=25); self.b.next_check = 0
        self.go(9, 20, d=25); self.feed.ltp = {CE: 60.0, PE: 68.4}; self.go(9, 21, d=25); self.feed.ltp[CE] = 95.0; self.go(10, 0, d=25)   # Friday 25 Dec
        friday = self.b.open_trades()[0]['id']; self.go(9, 26, d=26); self.assertEqual([t['id'] for t in self.b.open_trades()], [friday])   # Saturday
        self.go(9, 26, d=28); self.assertNotIn(friday, [t['id'] for t in self.b.open_trades()])                                  # Monday: sold
    def test_no_price_means_no_sale_and_no_made_up_result(self):
        self.hold(); self.feed.ltp = {}; self.go(9, 30, d=30); self.assertEqual(len(self.b.open_trades()), 1)
    def test_manual_sell_works_any_time_with_a_price_and_fails_for_unknown_id(self):
        trade = self.hold(); self.b.request_exit(trade['id']); self.assertEqual(self.b.open_trades(), []); self.assertEqual(self.b.history()[0]['exitReason'], 'BTST_MANUAL_EXIT')
        with self.assertRaisesRegex(ValueError, 'NO_OPEN_BTST_TRADE'): self.b.request_exit('x')
    # ---- the closing price, and trading only until 3:30 pm ----
    def test_after_prices_stop_the_card_keeps_the_last_real_price_never_a_0(self):
        trade = self.hold(); self.feed.ltp[CE] = 80.0; self.feed.nifty = 25510.0
        self.go(15, 29); live, = self.b.status()['open']
        self.assertEqual((live['lastPrice'], live['priceIsLive']), (79.5, True))
        self.feed.ltp = {}; self.go(15, 31)                                   # the feed has gone quiet (after the close)
        shown, = self.b.status()['open']
        self.assertEqual((shown['lastPrice'], shown['priceIsLive'], shown['niftyNow']), (79.5, False, 25510.0))
        self.assertEqual(shown['pnl'], round((79.5 - trade['entry']) * 65, 2)); self.assertTrue(shown['priceAt'])
    def test_the_closing_price_survives_a_restart_and_marks_keep_theirs_too(self):
        self.mark_day(); self.feed.ltp[CE] = 80.0; self.go(15, 20); self.feed.ltp = {}; self.go(15, 31)
        again = BtstPractice(self.file, self.market, self.feed, clock=lambda: self.now)
        self.assertEqual(again.status()['marks']['CE']['now'], 80.0)
        self.assertEqual(again.seen[CE]['bid'], 79.5)
    def test_prices_read_until_3_45_are_kept_as_the_close(self):
        self.mark_day(); self.feed.ltp[CE] = 80.0; self.go(15, 44); self.feed.ltp[CE] = 81.0; self.go(15, 44); self.feed.ltp = {}; self.go(15, 46)
        self.assertEqual(self.b.status()['marks']['CE']['now'], 81.0)
    def test_nothing_is_sold_or_stopped_after_3_30_pm_only_the_price_is_kept(self):
        trade = self.hold(); self.feed.ltp[CE] = 20.0                         # far under the stop
        self.go(15, 31); self.assertEqual([t['id'] for t in self.b.open_trades()], [trade['id']])
        self.go(15, 29); self.assertEqual(self.b.open_trades(), [])           # but at 3:29 the stop still works
    def test_manual_sell_is_refused_outside_9_15_to_3_30_and_never_queued(self):
        trade = self.hold()
        self.at(15, 30)
        with self.assertRaisesRegex(ValueError, 'BTST_MARKET_CLOSED'): self.b.request_exit(trade['id'])
        self.at(8, 50, d=30)
        with self.assertRaisesRegex(ValueError, 'BTST_MARKET_CLOSED'): self.b.request_exit(trade['id'])
        self.at(10, 0, d=26)                                                  # a Saturday
        with self.assertRaisesRegex(ValueError, 'BTST_MARKET_CLOSED'): self.b.request_exit(trade['id'])
        self.assertFalse(self.b.open_trades()[0].get('exitRequested'))
    def test_manual_sell_without_a_live_price_is_refused_and_nothing_waits_for_later(self):
        trade = self.hold(); self.feed.ltp = {}; self.at(14, 30)
        with self.assertRaisesRegex(ValueError, 'BTST_NO_PRICE'): self.b.request_exit(trade['id'])
        self.assertFalse(self.b.open_trades()[0].get('exitRequested'))
        self.feed.ltp[CE] = 100.0; self.go(15, 0); self.assertEqual(len(self.b.open_trades()), 1)    # nothing sold behind the owner's back
    def test_status_says_whether_selling_is_open_now(self):
        self.mark_day(); self.go(14, 0); self.assertTrue(self.b.status()['canTrade'])
        self.at(15, 30); self.assertFalse(self.b.status()['canTrade'])
        self.at(9, 14, d=30); self.assertFalse(self.b.status()['canTrade'])

    def test_a_trade_left_open_for_days_is_flagged_not_priced(self):
        self.hold(); self.feed.ltp = {}; self.go(9, 30, d=30)
        self.at(10, 0, d=30); self.b.next_check = 0
        self.b.day_clock = lambda: datetime(2027, 1, 5, 10, 0, tzinfo=TZ).timestamp(); self.b.clock = self.b.day_clock; self.b.next_check = 0; self.b.cycle()
        self.assertEqual(self.b.open_trades(), []); self.assertEqual(self.b._trades('NEEDS_CHECKING')[0]['exitReason'], 'BTST_NOT_SOLD_IN_TIME'); self.assertEqual(self.b.history(), [])
    def test_records_survive_a_restart(self):
        self.hold(); again = BtstPractice(self.file, self.market, self.feed, clock=lambda: self.now)
        self.assertEqual(len(again.open_trades()), 1); self.assertEqual(again._marks('2026-12-29')['CE']['state'], 'BOUGHT')

    # ---- keeping the server light ----
    def test_idle_passes_read_and_save_nothing(self):
        self.go(7, 0); self.go(16, 0); self.go(12, 0, d=26)                                   # night, after hours, weekend
        self.go(9, 12)                                                                          # before 9:20 on a trading day
        self.assertEqual((self.feed.reads, self.feed.sub_calls, self.chain_calls), (0, 0, []))
    def test_after_the_day_is_done_and_nothing_is_held_passes_stay_quiet(self):
        self.mark_day(); self.go(9, 40)                                                          # both marks waiting: it does watch prices
        marks = self.b._marks('2026-12-29')
        for side, m in marks.items(): self.b._save_mark('2026-12-29', side, {**m, 'state': 'SKIPPED'})
        self.feed.reads = 0
        for minute in range(0, 50): self.go(11, minute)
        self.assertEqual(self.feed.reads, 0)
    def test_one_chain_read_per_day_and_few_price_subscriptions(self):
        self.mark_day(); self.feed.ltp[CE] = 95.0; self.feed.ltp[PE] = 110.0
        for minute in range(0, 60): self.go(10, minute)
        self.assertEqual(len(self.chain_calls), 1); self.assertLessEqual(len(self.feed.subs), 2)
        self.assertLessEqual(self.feed.sub_calls, 4)                                             # only when the set of options changes
    def test_a_refused_subscription_is_reported_and_never_raised(self):
        self.feed.fail_subs = True; self.go(9, 20); self.assertEqual(self.b.last_problem, 'BTST_PRICES_UNAVAILABLE')

    # ---- it never touches anything else ----
    def test_its_own_file_only_and_nothing_real(self):
        self.hold()
        with sqlite3.connect(self.file) as db: names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({'btst_marks', 'btst_trades', 'btst_settings'} <= names)
        src = Path(btst.__file__).read_text()
        for word in ('place_order', 'orders.sqlite3', 'journal', 'live_requests'): self.assertNotIn(word, src.replace('Journal', ''))

if __name__ == '__main__': unittest.main()
