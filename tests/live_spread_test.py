"""Spread practice, with a made-up feed, market and journal. No network and no orders."""
import sys, tempfile, time, unittest, uuid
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

BUY, SELL = 'NSE:NIFTY24550CE', 'NSE:NIFTY24650CE'
LOW_BUY, LOW_SELL = 'NSE:NIFTY24500CE', 'NSE:NIFTY24600CE'
PBUY, PSELL = 'NSE:NIFTY24500PE', 'NSE:NIFTY24400PE'

def pair(buy, sell, bs, ss, debit, kind='CE', ratio=None):
    width = abs(ss - bs)
    return {'buy': {'symbol': buy, 'strike': bs, 'optionType': kind, 'ask': 0, 'bid': 0, 'ltp': 0}, 'sell': {'symbol': sell, 'strike': ss, 'optionType': kind, 'ask': 0, 'bid': 0, 'ltp': 0},
            'debit': debit, 'width': width, 'ratio': ratio if ratio is not None else round((width - debit) / debit, 2),
            'maxProfitPerUnit': width - debit, 'breakEven': bs + debit if kind == 'CE' else bs - debit}

def signal(eligible=True, side='CE', candidates=None):
    bull = side == 'CE'
    default = [pair(LOW_BUY, LOW_SELL, 24500, 24600, 41), pair(BUY, SELL, 24550, 24650, 31)] if bull else [pair(PBUY, PSELL, 24500, 24400, 41, 'PE'), pair('NSE:NIFTY24450PE', 'NSE:NIFTY24350PE', 24450, 24350, 31, 'PE')]
    return {'eligible': eligible, 'kind': 'BULL_CALL_SPREAD' if bull else 'BEAR_PUT_SPREAD', 'side': side, 'underlyingStop': 24450 if bull else 24570, 'level': 24500,
            'marketState': 'UP' if bull else 'DOWN', 'rules': {'regime': True, 'trend': True, 'vwap': True, 'risk': True, 'legs': True},
            'observed': {'direction': True, 'location': False, 'confirmation': False, 'oiVeto': True}, 'volumeRatio': 1.2, 'reasons': [],
            'candidates': default if candidates is None else candidates}

class SpreadTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); self.feed, self.market, self.journal = Feed(), Market(), Journal()
        self.now = datetime(2026, 12, 8, 11, 0, tzinfo=TZ).timestamp()
        self.sizes = (30000, 5, None)
        self.spread = SpreadPractice(Path(self.dir.name) / 's.sqlite3', self.market, self.feed, self.journal, lambda: self.sizes, clock=lambda: self.now)
        self.feed.q = {BUY: (75, 76), SELL: (45, 46)}       # pays the ask 76, receives the bid 45: 31 a unit, 69 to make, 2.23 : 1
        self.market.data = {'spread': signal(), 'snapshot': {'market': {'spot': 24560}}}
    def tearDown(self): self.dir.cleanup()
    def wait(self, seconds=61):
        self.now += seconds; self.spread.cycle()
    def open(self):
        self.spread.set_settings({'spreadAutoOpen': True}); self.spread.cycle(); self.wait(); return self.spread.open_trades()

    # ---- buying -------------------------------------------------------------------------
    def test_off_by_default_so_nothing_opens(self):
        self.spread.cycle(); self.wait(); self.assertEqual(self.spread.open_trades(), [])
    def test_it_waits_a_minute_before_buying(self):
        self.spread.set_settings({'spreadAutoOpen': True}); self.spread.cycle(); self.assertEqual(self.spread.open_trades(), [])
        self.wait(30); self.assertEqual(self.spread.open_trades(), []); self.wait(31); self.assertEqual(len(self.spread.open_trades()), 1)
    def test_the_first_pair_that_pays_the_asked_reward_is_picked_not_the_nearest(self):
        trade, = self.open(); self.assertEqual((trade['legs']['buy']['symbol'], trade['legs']['sell']['symbol']), (BUY, SELL))   # the nearer pair pays only 1.44 : 1
        self.assertEqual((trade['entry'], trade['rewardRisk']), (31.0, 2.23))
    def test_risk_limit_decides_lots_not_the_old_amount(self):
        trade, = self.open(); self.assertEqual((trade['lots'], trade['quantity'], trade['maxLoss'], trade['maxProfit']), (1, 65, 2015.0, 4485.0))   # 3,200 holds one 2,015 lot, never two
        self.assertLessEqual(trade['maxLoss'], 3200)
    def test_a_bigger_risk_limit_buys_more_lots_and_the_maximum_lots_still_caps(self):
        self.spread.set_limits({'riskPerTrade': 9000}); trade, = self.open(); self.assertEqual(trade['lots'], 4)
    def test_maximum_lots_caps(self):
        self.spread.set_limits({'riskPerTrade': 9000}); self.sizes = (30000, None, 2); trade, = self.open(); self.assertEqual(trade['lots'], 2)
    def test_a_risk_limit_too_small_for_one_lot_buys_nothing_and_says_so(self):
        self.spread.set_limits({'riskPerTrade': 1500}); self.assertEqual(self.open(), []); self.assertEqual(self.spread.blocked, 'RISK_BUDGET_TOO_SMALL')
    def test_no_pair_pays_enough_means_no_trade(self):
        self.market.data['spread'] = signal(candidates=[pair(LOW_BUY, LOW_SELL, 24500, 24600, 41)]); self.assertEqual(self.open(), [])
        self.assertEqual(self.spread.blocked, 'REWARD_RISK_TOO_LOW')
    def test_the_live_price_is_checked_again_and_a_pair_that_got_dearer_is_refused(self):
        self.feed.q = {BUY: (88, 90), SELL: (45, 46)}   # 44 a unit now: 1.27 : 1
        self.assertEqual(self.open(), []); self.assertEqual(self.spread.blocked, 'REWARD_RISK_TOO_LOW')
    def test_not_eligible_means_no_trade(self):
        self.market.data['spread'] = signal(eligible=False); self.assertEqual(self.open(), []); self.assertEqual(self.spread.blocked, 'NO_TRADE_PROPOSED')
    def test_session_closed_and_after_the_last_entry_time_mean_no_new_spread(self):
        self.market.open = False; self.assertEqual(self.open(), [])
        self.market.open = True; self.now = datetime(2026, 12, 8, 14, 31, tzinfo=TZ).timestamp(); self.spread.cycle(); self.wait()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread.blocked, 'OUTSIDE_TRADING_WINDOW')
    def test_one_spread_at_a_time_and_both_legs_are_subscribed(self):
        self.open(); self.wait(); self.assertEqual(len(self.spread.open_trades()), 1); self.assertEqual(self.feed.subs, {BUY, SELL})

    # ---- limits -------------------------------------------------------------------------
    def test_limits_start_at_the_agreed_values_and_only_sensible_changes_are_kept(self):
        self.assertEqual(self.spread.limits(), {'riskPerTrade': 3200, 'minRewardRisk': 2.0, 'flipsPerDay': 2, 'dailyLossLimit': 10000, 'noNewAfter': 870, 'closeAllBy': 915})
        for bad in ({'riskPerTrade': -1}, {'minRewardRisk': 0.5}, {'flipsPerDay': 1.5}, {'nonsense': 1}, {'noNewAfter': 930}, {'riskPerTrade': True}, {'riskPerTrade': 'a'}, {}):
            with self.assertRaises(ValueError): self.spread.set_limits(bad)
        self.assertEqual(self.spread.limits()['riskPerTrade'], 3200)
        self.assertEqual(self.spread.set_limits({'minRewardRisk': 2.5})['minRewardRisk'], 2.5)
    def test_a_higher_reward_asked_for_skips_the_pair_that_paid_enough_before(self):
        self.spread.set_limits({'minRewardRisk': 3}); self.assertEqual(self.open(), [])
    def test_the_daily_loss_limit_stops_new_spreads(self):
        self.spread.set_limits({'dailyLossLimit': 500}); self.open(); self.feed.q = {BUY: (50, 52), SELL: (45, 46)}; self.spread.cycle()
        done, = self.spread.closed_today(); self.assertLess(done['pnl'], -500)
        self.feed.q = {BUY: (75, 76), SELL: (45, 46)}; self.now += 2000; self.spread.cycle(); self.wait()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread.blocked, 'DAILY_LOSS_LIMIT_REACHED')
    def test_an_open_spread_is_closed_when_the_day_hits_the_loss_limit(self):
        self.spread.set_limits({'dailyLossLimit': 500}); self.open(); self.feed.q = {BUY: (60, 62), SELL: (45, 46)}   # worth 14: loses 17 x 65 = 1,105 (and the stop)
        self.market.data['snapshot']['market']['spot'] = 24560; self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_DAILY_LOSS_LIMIT')
    def test_flips_per_day_caps_the_number_of_spreads(self):
        self.spread.set_limits({'flipsPerDay': 0}); trade, = self.open(); self.spread.request_exit(trade['id']); self.now += 2000; self.spread.cycle(); self.wait()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread.blocked, 'NO_FLIPS_LEFT')
    def test_the_same_kind_waits_fifteen_minutes_after_it_closes(self):
        self.open(); self.feed.q = {BUY: (120, 122), SELL: (45, 46)}; self.spread.cycle()   # target: worth 74, gain 43
        self.feed.q = {BUY: (75, 76), SELL: (45, 46)}; self.wait(); self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread.blocked, 'SAME_SIDE_PAUSE')
        self.now += 900; self.spread.cycle(); self.wait(); self.assertEqual(len(self.spread.open_trades()), 1)

    # ---- the market turns ---------------------------------------------------------------
    def test_a_confirmed_turn_closes_the_spread_and_buys_the_opposite_one(self):
        self.open(); bear = signal(side='PE'); self.market.data['spread'] = bear
        self.feed.q = {BUY: (75, 76), SELL: (45, 46), PBUY: (88, 90), PSELL: (50, 51), 'NSE:NIFTY24450PE': (75, 76), 'NSE:NIFTY24350PE': (45, 46)}
        self.spread.cycle(); self.assertEqual(len(self.spread.open_trades()), 1)             # a flicker alone changes nothing
        self.wait(); done, = self.spread.closed_today(); self.assertEqual(done['exitReason'], 'SPREAD_MARKET_TURNED')
        opened, = self.spread.open_trades(); self.assertEqual(opened['kind'], 'BEAR_PUT_SPREAD'); self.assertEqual(self.spread.status()['flips'], 1)
    def test_a_flicker_that_goes_away_does_not_close_it(self):
        self.open(); self.market.data['spread'] = signal(side='PE'); self.spread.cycle(); self.now += 30
        self.market.data['spread'] = signal(eligible=False); self.spread.cycle(); self.market.data['spread'] = signal(side='PE'); self.wait(40)
        self.assertEqual(len(self.spread.open_trades()), 1)
    def test_in_manual_mode_a_turn_closes_but_nothing_is_bought_for_you(self):
        self.open(); self.spread.set_settings({'spreadAutoOpen': False}); self.market.data['spread'] = signal(side='PE')
        self.feed.q.update({'NSE:NIFTY24450PE': (75, 76), 'NSE:NIFTY24350PE': (45, 46)}); self.spread.cycle(); self.wait()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_MARKET_TURNED')

    # ---- manual buy ---------------------------------------------------------------------
    def test_manual_buy_takes_the_shown_proposal_once_per_tap(self):
        self.spread.cycle(); shown = self.spread.status()['proposal']; self.assertEqual(shown['buy']['symbol'], BUY)
        intent = str(uuid.uuid4()); done = self.spread.manual_buy(intent, shown['buy']['symbol'], shown['quantity'], shown['debit'], 3200)
        self.assertEqual(done['state'], 'MANAGING'); self.assertEqual(len(self.spread.open_trades()), 1)
        again = self.spread.manual_buy(intent, shown['buy']['symbol'], shown['quantity'], shown['debit'], 3200); self.assertTrue(again['duplicate']); self.assertEqual(len(self.spread.open_trades()), 1)
        self.assertTrue(self.spread.open_trades()[0]['manual'])
    def test_manual_buy_refuses_a_changed_trade_a_moved_price_or_a_blocked_entry(self):
        self.spread.cycle(); shown = self.spread.status()['proposal']
        for args, code in ((('NSE:OTHER', 65, 31), 'TRADE_CHANGED_LOOK_AGAIN'), ((BUY, 130, 31), 'TRADE_CHANGED_LOOK_AGAIN'), ((BUY, 65, 20), 'PRICE_MOVED_REFRESH_PLAN')):
            with self.assertRaises(ValueError) as caught: self.spread.manual_buy(str(uuid.uuid4()), *args, 3200)
            self.assertEqual(str(caught.exception), code)
        with self.assertRaises(ValueError): self.spread.manual_buy('not-a-uuid', BUY, 65, 31, 3200)
        self.market.data['spread'] = signal(eligible=False)
        with self.assertRaises(ValueError) as caught: self.spread.manual_buy(str(uuid.uuid4()), BUY, 65, 31, 3200)
        self.assertEqual(str(caught.exception), 'NO_TRADE_PROPOSED'); self.assertEqual(self.spread.open_trades(), [])
    def test_manual_buy_works_even_with_auto_off_and_never_the_same_strike_pair_twice(self):
        self.spread.cycle(); self.spread.manual_buy(str(uuid.uuid4()), BUY, 65, 31, 3200)
        with self.assertRaises(ValueError) as caught: self.spread.manual_buy(str(uuid.uuid4()), BUY, 65, 31, 3200)
        self.assertEqual(str(caught.exception), 'SPREAD_PAIR_ALREADY_OPEN'); self.assertEqual(len(self.spread.open_trades()), 1)

    # ---- several at once, and what is saved for the Journal ------------------------------
    def test_a_different_strike_pair_can_open_while_the_first_is_still_open(self):
        self.spread.set_limits({'flipsPerDay': 5}); first, = self.open()
        other = ('NSE:NIFTY24600CE', 'NSE:NIFTY24700CE'); self.feed.q[other[0]] = (60, 61); self.feed.q[other[1]] = (30, 31)
        self.market.data['spread'] = signal(candidates=[pair(other[0], other[1], 24600, 24700, 31)])
        self.wait(); self.wait()
        opened = self.spread.open_trades(); self.assertEqual(len(opened), 2)
        self.assertEqual({t['legs']['buy']['symbol'] for t in opened}, {BUY, other[0]})
        self.wait(); self.assertEqual(len(self.spread.open_trades()), 2)          # the same pair is never bought twice
        self.assertEqual(self.spread.status()['blocked'], 'SPREAD_PAIR_ALREADY_OPEN')
    def test_the_opened_record_carries_the_strike_story_and_nifty_at_entry(self):
        trade, = self.open()
        self.assertEqual((trade['spotAtEntry'], trade['level'], trade['underlyingStop']), (24560.0, 24500, 24450))
        record = next(e for e in self.journal.events if e['type'] == 'TRADE_OPENED')['trade']
        self.assertEqual((record['spotAtEntry'], record['level'], record['underlyingStop'], record['rewardRisk'], record['width']), (24560.0, 24500, 24450, 2.23, 100))
    def test_the_closed_record_carries_r_as_result_over_net_cost_with_best_and_worst(self):
        trade, = self.open()
        self.feed.q[BUY] = (80, 81); self.feed.q[SELL] = (40, 41); self.wait(5)          # worth 39 now (bid 80 less ask 41) against 31 paid: a gain of 8 a unit
        self.feed.q[BUY] = (70, 71); self.feed.q[SELL] = (47, 48); self.wait(5)          # worth 22: a loss of 9 a unit
        self.spread.request_exit(trade['id']); self.wait(1)
        closed = next(e for e in self.journal.events if e['type'] == 'TRADE_CLOSED')['trade']
        self.assertEqual(closed['pnl'], -585.0)                                          # (22 - 31) x 65
        self.assertEqual((closed['rAchieved'], closed['bestR'], closed['worstR']), (-0.29, 0.26, -0.29))   # over the 2,015 net cost
        self.assertEqual(closed['peakUnrealizedPnl'], 520.0); self.assertEqual(closed['worstUnrealizedPnl'], -585.0)

    # ---- leaving ------------------------------------------------------------------------
    def test_status_the_app_reads_is_plain_json_for_open_and_closed_spreads(self):
        import json
        self.open(); opened = json.loads(json.dumps(self.spread.status()))
        self.assertEqual(len(opened['open']), 1); self.assertEqual(opened['open'][0]['kind'], 'BULL_CALL_SPREAD')
        self.assertIn('combined', opened['open'][0]['pnl']); self.assertTrue(opened['settings']['spreadAutoOpen'])
        self.assertEqual(opened['settings']['spreadRiskPerTrade'], 3200); self.assertEqual(opened['marketState'], 'UP')
        self.feed.q = {BUY: (140, 142), SELL: (50, 52)}; self.spread.cycle()
        after = json.loads(json.dumps(self.spread.status())); closed = after['closedToday'][0]
        self.assertEqual(closed['exitReason'], 'SPREAD_TARGET'); self.assertEqual(set(closed['legPnl']), {'buy', 'sell'}); self.assertIsInstance(closed['pnl'], (int, float))
        self.assertEqual(after['dayResult'], closed['pnl'])
    def test_target_closes_both_legs_together_with_combined_and_leg_pnl(self):
        trade, = self.open(); self.feed.q = {BUY: (140, 142), SELL: (50, 52)}   # value 140-52 = 88; gain 57 >= 0.6*69
        self.spread.cycle(); self.assertEqual(self.spread.open_trades(), [])
        done, = self.spread.closed_today()
        self.assertEqual((done['exitReason'], done['exit'], done['pnl']), ('SPREAD_TARGET', 88.0, round((88 - 31) * trade['quantity'], 2)))
        self.assertAlmostEqual(done['legPnl']['buy'] + done['legPnl']['sell'], done['pnl'], places=1)
    def test_stop_at_half_the_cost(self):
        self.open(); self.feed.q = {BUY: (60, 62), SELL: (45, 46)}  # value 60-46 = 14; loss 17 >= 15.5
        self.spread.cycle(); self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_STOP')
    def test_structure_broken_closes(self):
        self.open(); self.market.data['snapshot']['market']['spot'] = 24440
        self.feed.q = {BUY: (70, 72), SELL: (45, 46)}; self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_STRUCTURE_BROKEN')
    def test_no_fresh_price_means_no_close_on_a_guess(self):
        self.open(); self.feed.q = {}; self.now = datetime(2026, 12, 8, 15, 20, tzinfo=TZ).timestamp(); self.spread.cycle()
        self.assertEqual(len(self.spread.open_trades()), 1)
    def test_everything_is_closed_by_the_close_all_time_even_when_set_earlier(self):
        self.spread.set_limits({'closeAllBy': 14 * 60 + 45, 'noNewAfter': 14 * 60}); self.open()
        self.now = datetime(2026, 12, 8, 14, 46, tzinfo=TZ).timestamp(); self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_END_OF_DAY')
    def test_end_of_day_closes_when_prices_are_fresh(self):
        self.open(); self.now = datetime(2026, 12, 8, 15, 19, tzinfo=TZ).timestamp(); self.spread.cycle()
        self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_END_OF_DAY')
    def test_a_spread_left_over_from_yesterday_gets_no_made_up_price(self):
        self.open(); self.now += 86400; self.market.data['spread'] = signal(eligible=False); self.spread.cycle()
        self.assertEqual(self.spread.open_trades(), []); self.assertEqual(self.spread._rows('NEEDS_CHECKING')[0]['exitReason'], 'SPREAD_NOT_CLOSED_SAME_DAY')
    def test_manual_sell_closes_both_legs(self):
        trade, = self.open(); self.spread.request_exit(trade['id']); self.assertEqual(self.spread.closed_today()[0]['exitReason'], 'SPREAD_MANUAL_EXIT')
    def test_journal_gets_one_open_and_one_close_with_both_legs_as_server_practice(self):
        self.open(); self.feed.q = {BUY: (140, 142), SELL: (50, 52)}; self.spread.cycle()
        kinds = [e['type'] for e in self.journal.events]; self.assertEqual(kinds, ['TRADE_OPENED', 'TRADE_CLOSED'])
        closed = self.journal.events[1]['trade']
        self.assertEqual((closed['strategyFamily'], closed['serverPractice'], closed['brokerOrderPlaced'], closed['mode']), ('SPREAD', True, False, 'PAPER'))
        self.assertTrue(closed['entry'] > 0 and closed['exit'] > 0 and closed['quantity'] > 0)
    def test_a_journal_that_is_down_loses_nothing(self):
        self.journal.down = True; self.open(); self.assertEqual(self.journal.events, [])
        self.journal.down = False; self.spread.cycle(); self.assertEqual([e['type'] for e in self.journal.events], ['TRADE_OPENED'])

    # ---- the record for later ----------------------------------------------------------------
    def test_one_reason_row_a_minute_while_the_market_is_open_and_none_when_closed(self):
        import json
        self.spread.cycle(); self.spread.cycle(); self.wait(61)
        with self.spread._db() as db: rows = db.execute('SELECT payload FROM spread_log ORDER BY minute').fetchall()
        self.assertEqual(len(rows), 2); first = json.loads(rows[0]['payload'])
        self.assertEqual((first['state'], first['pairs'], first['bestRatio']), ('UP', 2, 2.23)); self.assertIn('observed', first)
        self.market.open = False; self.wait(61)
        with self.spread._db() as db: self.assertEqual(db.execute('SELECT COUNT(*) FROM spread_log').fetchone()[0], 2)

if __name__ == '__main__': unittest.main()
