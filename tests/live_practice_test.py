"""Server practice mode with made-up prices. No network, no FYERS, no real order possible."""
import ast
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(ROOT/'aws/live'))
from practice import Practice, PracticeJournal, PretendBroker, SharedFeed
from price_login import PriceSignIn, checked, link_in, CALLBACK
from order_host import server, WaitingForLogin
from orders import Orders
from diagnostic import journal_class
from bridge import signature

SYMBOL = 'NSE:NIFTYTEST25450PE'
OTHER = 'NSE:NIFTYTEST25500CE'
# 11:00 IST on the day the test runs, so records and the day clock agree.
MORNING = datetime.now(ZoneInfo('Asia/Kolkata')).replace(hour=11, minute=0, second=0, microsecond=0).timestamp()


class Prices:
    def __init__(self, case):
        self.case = case; self.bid = 229.0; self.ask = 230.0; self.last = 229.5; self.nifty = 25000.0; self.dead = False; self.subscribed = set()
    def _check(self):
        if self.dead: raise ValueError('FEED_DISCONNECTED_OR_STALE')
    def at(self, price):
        self.bid, self.ask, self.last = price, price, price
    def subscriptions(self, symbols): self.subscribed = set(symbols)
    def quote(self, symbol):
        self._check(); return {'symbol': symbol, 'bid': self.bid, 'ask': self.ask, 'at': self.case.now}
    def pair(self, symbol):
        self._check(); return {'optionSymbol': symbol, 'optionPrice': self.last, 'nifty': self.nifty,
                               'at': datetime.fromtimestamp(self.case.now, timezone.utc).isoformat()}


class FakeMarket:
    def __init__(self, case):
        self.case = case; self.open = True
        self.ticket = {'symbol': SYMBOL, 'strategyFamily': 'SCALP', 'side': 'PE', 'underlyingEntry': 25000, 'underlyingStop': 25100,
                       'underlyingTarget': 24900, 'hardOptionStop': 220, 'rr': 1, 'score': 90, 'setupId': 'SETUP1',
                       'mode': 'LIVE', 'executionMode': 'REAL', 'initiatedBy': 'USER'}
    def contract(self, symbol):
        return {'symbol': symbol, 'active': True, 'lot_size': 65, 'max_quantity': 1755, 'tick_size': .05,
                'checked_at': self.case.now, 'expires_at': self.case.now + 7*86400}
    def session_open(self): return self.open
    def current(self):
        return {'tickets': {'SCALP_MANUAL': self.ticket, 'SCALP_AUTO': self.ticket,
                            'CORE_MANUAL': {**self.ticket, 'strategyFamily': 'CORE'}, 'CORE_AUTO': None}, 'snapshot': {}}


class Case(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.now = time.time()
        # The strategy exit helper checks quote times against this clock.
        self.day_time = MORNING
        self.feed = Prices(self); self.market = FakeMarket(self)
        self.journal = journal_class()(Path(self.temp.name)/'journal.sqlite3')
        self.practice = self.make()
        self.runtime = self.practice.runtime; self.orders = self.runtime.orders
    def make(self):
        return Practice(Path(self.temp.name)/'practice.sqlite3', self.feed, self.market, self.journal, max_amount=30000,
                        fee_reserve=100, max_quantity=1755, clock=lambda: self.now, day_clock=lambda: self.day_time)
    def tearDown(self): self.temp.cleanup()
    def tick(self, price=None, seconds=1):
        self.now = max(self.now + .01, time.time()) if seconds == 1 else self.now + seconds
        if price is not None: self.feed.at(price)
        self.practice.cycle()
    def buy(self, strategy='SCALP', id=None):
        shown = self.practice.preview(30000)['trades'][strategy]
        id = id or str(uuid.uuid4())
        return id, self.practice.buy(id, strategy, shown['symbol'], shown['quantity'], shown['buyPrice'], 30000)
    def rows(self):
        return self.practice.broker._rows()
    def saved(self):
        with self.journal.connection() as db:
            return [json.loads(r[0]) for r in db.execute('SELECT payload FROM trades')]


class NeverRealTests(unittest.TestCase):
    def test_practice_code_cannot_reach_a_real_order_sender(self):
        tree = ast.parse((ROOT/'aws/live/practice.py').read_text())
        imported = {n.name for node in ast.walk(tree) if isinstance(node, ast.Import) for n in node.names}
        imported |= {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}
        self.assertEqual(imported & {'fyers_rest', 'fyers_broker', 'urllib', 'urllib.request', 'socket', 'http.client', 'account_connect', 'order_host'}, set())
        source = (ROOT/'aws/live/practice.py').read_text()
        for word in ('FyersRest', 'FyersBroker', 'accessToken', 'api-t1.fyers'):
            self.assertNotIn(word, source)
        host = (ROOT/'aws/live/order_host.py').read_text()
        parts = host[host.index('runtime.practice_parts='):].splitlines()[0]
        self.assertNotIn('broker', parts.lower().replace('practice_parts', '')); self.assertNotIn('client', parts)

    def test_loading_practice_does_not_load_the_fyers_order_client(self):
        import subprocess
        code = "import sys;sys.path.insert(0,sys.argv[1]);import practice;print(sorted({'fyers_rest','fyers_broker'}&set(sys.modules)))"
        out = subprocess.run([sys.executable, '-c', code, str(ROOT/'aws/live')], capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(out, '[]')


class SameRulesTests(Case):
    def test_buy_uses_the_same_sizing_limits_and_stop_and_is_labelled_practice(self):
        _, result = self.buy()
        self.assertEqual((result['state'], result['quantity']), ('MANAGING', 130))
        self.assertEqual([(r['type'], r['side'], r['status']) for r in self.rows()], [(1, 1, 2), (4, -1, 6)])
        self.assertTrue(all(r['id'].startswith('PRACTICE-') for r in self.rows()))
        (trade,) = self.saved()
        self.assertEqual((trade['mode'], trade['executionMode'], trade['brokerOrderPlaced'], trade['serverPractice']),
                         ('PAPER', 'SERVER_PRACTICE', False, True))
        self.assertTrue(trade['id'].startswith('practice:'))
        self.assertNotIn('entryOrderId', trade)
        position = self.practice.status()['positions'][0]
        self.assertEqual((position['quantity'], position['entry'], position['stop']), (130, 230, 220))

    def test_status_shows_chart_levels_then_how_the_trade_ended(self):
        id, _ = self.buy()
        status = self.practice.status()
        self.assertEqual(status['closedToday'], [])
        details = status['positions'][0]['details']
        self.assertEqual((details['side'], details['underlyingStop'], details['underlyingTarget']), ('PE', 25100, 24900))
        self.assertIn('openedAt', details)
        self.practice.request_exit(id); self.tick(); self.tick()
        status = self.practice.status()
        self.assertEqual(status['positions'], [])
        (closed,) = status['closedToday']
        self.assertEqual((closed['id'], closed['quantity'], closed['entry'], closed['reason']), (id, 130, 230, 'USER_EXIT'))
        self.assertEqual(closed['pnl'], round((closed['exit'] - 230) * 130, 2))
        self.day_time += 86400
        self.assertEqual(self.practice.status()['closedToday'], [])

    def test_two_lots_and_one_buy_open_at_a_time_across_strategies(self):
        self.buy()
        self.assertEqual(self.practice.preview(30000)['trades']['CORE'], {'available': False, 'reason': 'LOT_LIMIT_IN_USE'})
        with self.assertRaisesRegex(ValueError, 'AMOUNT_LIMIT'): self.practice.preview(30001)

    def test_no_new_buy_after_the_entry_window(self):
        shown = self.practice.preview(30000)['trades']['SCALP']
        self.market.open = False
        with self.assertRaisesRegex(ValueError, 'ENTRY_SESSION_CLOSED'):
            self.practice.buy(str(uuid.uuid4()), 'SCALP', shown['symbol'], 130, 230, 30000)
        self.assertEqual(self.rows(), [])

    def test_repeated_tap_buys_once(self):
        id, _ = self.buy(); before = len(self.rows())
        again = self.practice.buy(id, 'SCALP', SYMBOL, 130, 230, 30000)
        self.assertTrue(again['duplicate']); self.assertEqual(len(self.rows()), before)

    def test_buy_waits_then_is_cancelled_if_the_price_runs_away(self):
        real = self.practice.broker.place_order
        def moved(payload):
            if payload['side'] == 1: self.feed.ask = 231
            return real(payload)
        self.practice.broker.place_order = moved
        _, result = self.buy()
        self.assertEqual(result['state'], 'WAITING')
        self.tick(seconds=4)
        self.assertEqual([r['status'] for r in self.rows()], [1])
        self.assertEqual(self.runtime.status()['positions'], []); self.assertEqual(self.saved(), [])

    def test_exit_sells_at_the_live_bid_with_the_two_percent_limit(self):
        id, _ = self.buy(); self.feed.bid, self.feed.ask, self.feed.last = 240, 241, 240
        self.assertEqual(self.practice.request_exit(id)['state'], 'CLOSED')
        sale = self.rows()[-1]
        self.assertEqual((sale['type'], sale['side'], sale['status'], sale['tradedPrice'], sale['limitPrice']), (1, -1, 2, 240, 235.2))
        self.assertEqual([r['status'] for r in self.rows() if r['type'] == 4], [1])  # stop cancelled first
        (trade,) = self.saved()
        self.assertEqual((trade['status'], trade['exit'], trade['pnl'], trade['executionMode']), ('CLOSED', 240, 1300, 'SERVER_PRACTICE'))
        self.assertNotIn('REAL', json.dumps(trade).replace('SERVER_PRACTICE', '')); self.assertNotIn('"LIVE"', json.dumps(trade))

    def test_stop_fills_only_when_the_price_reaches_it_and_at_the_bid(self):
        self.buy()
        self.feed.bid, self.feed.ask, self.feed.last = 219.95, 220.05, 220
        self.practice.broker.orders_by_tag(self.rows()[1]['orderTag'])
        stop = self.rows()[1]
        self.assertEqual((stop['status'], stop['tradedPrice']), (2, 219.95))
        self.practice.cycle()
        self.assertEqual(self.runtime.status()['positions'], [])
        (trade,) = self.saved(); self.assertEqual(trade['exit'], 219.95)

    def test_a_price_that_jumps_past_the_stop_is_sold_by_the_same_backup_rule(self):
        self.buy()
        self.tick(210)
        for _ in range(8): self.tick(210, seconds=1.5)
        (trade,) = self.saved()
        self.assertEqual((trade['status'], trade['exit']), ('CLOSED', 210))
        self.assertEqual([r['status'] for r in self.rows() if r['type'] == 4], [1])

    def test_profit_protection_raises_the_stop_like_real(self):
        self.buy()
        self.tick(260)
        self.assertGreater(self.rows()[1]['stopPrice'], 230)
        self.tick(231)
        self.assertEqual(self.runtime.status()['positions'], [])
        (trade,) = self.saved(); self.assertEqual(trade['executionMode'], 'SERVER_PRACTICE')

    def test_forced_close_from_1518(self):
        self.buy()
        self.day_time = MORNING + 4*3600 + 18*60  # 15:18 IST
        self.runtime.orders.clock = lambda: self.now
        self.tick()
        self.assertEqual(self.runtime.status()['positions'], [])
        (trade,) = self.saved(); self.assertEqual(trade['exitReason'], 'END_OF_DAY')

    def test_stale_prices_fill_nothing_and_invent_nothing(self):
        self.buy(); before = self.rows()
        self.feed.dead = True; self.practice.cycle()
        self.assertEqual(self.rows(), before)
        self.assertEqual(self.saved()[0]['status'], 'OPEN')

    def test_left_over_from_an_earlier_day_needs_checking_with_no_price(self):
        id, _ = self.buy(); self.runtime._state(id, 'MANAGING')
        self.day_time = MORNING + 86400
        self.practice.cycle()
        status = self.practice.status()
        self.assertEqual(status['positions'], []); self.assertEqual(len(status['needsChecking']), 1)
        (trade,) = self.saved()
        self.assertEqual((trade['needsChecking'], trade['exit'], trade['pnl'], trade['exitReason'], trade['executionMode']),
                         (True, None, None, 'PRACTICE_NOT_CLOSED_SAME_DAY', 'SERVER_PRACTICE'))
        self.assertEqual(self.journal.list_trades()['trades'], [])  # not in any total
        self.assertTrue(self.practice.preview(30000)['trades']['SCALP']['available'])

    def test_practice_survives_a_restart(self):
        id, _ = self.buy()
        again = self.make()
        self.assertEqual([p['id'] for p in again.status()['positions']], [id])
        self.feed.at(240)
        self.assertEqual(again.request_exit(id)['state'], 'CLOSED')

    def test_every_entry_filter_can_be_switched_on_for_practice(self):
        import filters
        for key in filters.KEYS:
            self.practice.set_settings({key: True})
            self.assertIs(self.practice.status()['settings'][key], True, key)

    def test_automatic_practice_buys_are_off_until_switched_on_and_only_practice_settings_exist(self):
        self.tick(); self.assertEqual(self.rows(), [])
        with self.assertRaisesRegex(ValueError, 'INVALID_SETTINGS'): self.practice.set_settings({'controlledResearch': False})
        self.practice.set_settings({'scalpAutoOpen': True})
        self.tick(230)
        self.assertEqual([(r['type'], r['status']) for r in self.rows()], [(1, 2), (4, 6)])

    def test_practice_status_never_claims_a_verified_broker(self):
        self.buy(); self.assertNotIn('actualBrokerAcceptanceVerified', self.practice.status())
        self.assertFalse(self.runtime.acceptance()['actualBrokerAcceptanceVerified'])


class HostWiringTests(unittest.TestCase):
    def test_the_server_builds_practice_with_a_pretend_broker_and_real_buying_off(self):
        import order_host
        from fyers_broker import FyersBroker
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        sent = []
        class Client:
            def __init__(self, *a, **k): pass
            def get_profile(self): return {}
            def place_order(self, **k): sent.append(k)
        class Market:
            def __init__(self, client, settings): self.master = {SYMBOL: {'qtyFreeze': '1755'}}
            def refresh_master(self): pass
            def contract(self, symbol): return {}
            def session_open(self): return True
        class Journal:
            def __init__(self, secret): pass
            def health(self): return {'ok': True}
        saved = {name: getattr(order_host, name) for name in ('FyersRest', 'Market', 'JournalBridge', 'verify_owner', 'DATA', 'FEED_ROOT')}
        self.addCleanup(lambda: [setattr(order_host, k, v) for k, v in saved.items()])
        order_host.FyersRest, order_host.Market, order_host.JournalBridge = Client, Market, Journal
        order_host.verify_owner = lambda *a: 'OWNER'; order_host.DATA = Path(temp.name); order_host.FEED_ROOT = temp.name
        real = order_host.build({'version': 1, 'realMoneyEnabled': False, 'maxTradeAmount': 30000, 'feeReserve': 100},
                                {'appId': 'FAKE-200', 'accessToken': 'x'*30, 'ownerProof': 'o'}, 's'*40)
        practice = order_host.build_practice(real)
        self.assertIsInstance(real.orders.broker, FyersBroker); self.assertFalse(real._enabled())
        self.assertIsInstance(practice.broker, PretendBroker)
        self.assertIs(practice.runtime.orders.broker, practice.broker)
        self.assertNotEqual(practice.runtime.orders.file, real.orders.file)
        # One Maximum lots for both, blank until the owner saves a number.
        # Practice and real now keep their own minimum and maximum lots.
        self.assertIsNot(practice.runtime.lot_limit, real.lot_limit); self.assertIsNone(real.lot_limit.get()); self.assertIsNone(practice.runtime.lot_limit.get())
        practice.runtime.set_settings({'maxLots': 7, 'minLots': 5})
        self.assertEqual((real.lot_limit.get(), real.lot_limit.get_min()), (None, None))
        self.assertEqual((practice.runtime.lot_limit.get(), practice.runtime.lot_limit.get_min()), (7, 5))
        self.assertEqual((practice.runtime.max_amount, practice.runtime.orders.max_quantity), (real.max_amount, real.orders.max_quantity))
        self.assertEqual((practice.runtime.execution.planner.max_amount, practice.runtime.execution.planner.fee_reserve),
                         (real.execution.planner.max_amount, real.execution.planner.fee_reserve))
        # The server wires one Paper / Real switch into both, and it starts on Paper.
        self.assertIsNotNone(real.money_gate); self.assertIsNotNone(practice.runtime.money_gate)
        self.assertIs(real.money.practice, practice.runtime)
        self.assertEqual(real.money.status(), {'mode': 'PAPER', 'realAvailable': False, 'realOpen': False, 'paperOpen': False, 'allowedToday': False, 'canAllow': True})
        self.assertEqual(sent, [])


class SharedFeedTests(unittest.TestCase):
    def test_neither_side_removes_the_others_price_requests(self):
        class Raw:
            def subscriptions(self, symbols): self.last = set(symbols)
        raw = Raw(); shared = SharedFeed(raw); real = shared.view('real'); practice = shared.view('practice')
        real.subscriptions([SYMBOL]); practice.subscriptions([OTHER]); self.assertEqual(raw.last, {SYMBOL, OTHER})
        real.subscriptions([]); self.assertEqual(raw.last, {OTHER})


class SharedFeedLimitTests(unittest.TestCase):
    def test_one_view_asking_for_too_many_prices_cannot_block_the_others(self):
        class Raw:
            def __init__(self): self.last = None
            def subscriptions(self, symbols):
                if len(set(symbols)) > 3: raise ValueError('INVALID_LIVE_SUBSCRIPTIONS')
                self.last = set(symbols)
        raw = Raw(); shared = SharedFeed(raw); real = shared.view('real'); btst = shared.view('btst')
        real.subscriptions(['a', 'b']); btst.subscriptions(['c'])
        with self.assertRaises(ValueError): btst.subscriptions(['c', 'd', 'e'])          # too many in total: this request is dropped
        self.assertEqual(shared.wanted['btst'], {'c'}); self.assertEqual(shared.wanted['real'], {'a', 'b'})
        real.subscriptions(['a', 'b']); self.assertEqual(raw.last, {'a', 'b', 'c'})                                        # the other views still work


class BtstWiringTests(Case):
    def attach(self):
        from btst import BtstPractice
        self.practice.btst = BtstPractice(Path(self.temp.name)/'btst.sqlite3', self.market, SharedFeed(self.feed).view('btst'), clock=lambda: self.now, day_clock=lambda: self.day_time)
        return self.practice.btst
    def test_status_and_settings_carry_btst_and_lots_are_validated(self):
        btst = self.attach()
        self.assertEqual(self.practice.status()['btst']['lots'], 1)
        self.assertEqual(self.practice.set_settings({'btstLots': 3})['btstLots'], 3); self.assertEqual(btst.lots(), 3)
        self.assertEqual(self.practice.status()['settings']['btstLots'], 3)
        for bad in (0, 99, '2', 2.5, True):
            with self.assertRaises(ValueError): self.practice.set_settings({'btstLots': bad})
    def test_without_btst_nothing_changes_and_the_setting_is_refused(self):
        self.assertNotIn('btst', self.practice.status()); self.assertIsNone(self.practice.status()['settings']['btstLots'])
        with self.assertRaises(ValueError): self.practice.set_settings({'btstLots': 2})
    def test_a_btst_sell_is_routed_to_btst_and_a_broken_btst_never_stops_the_others(self):
        btst = self.attach()
        btst._save({'id': 'bt-1', 'state': 'OPEN', 'created': self.now, 'day': '2026-12-29', 'side': 'CE', 'symbol': SYMBOL, 'entry': 90.0, 'stop': 45.0, 'quantity': 65})
        self.assertEqual(self.practice.request_exit('bt-1')['id'], 'bt-1')
        btst.cycle = lambda: (_ for _ in ()).throw(RuntimeError('boom'))
        self.tick(230.0); self.assertEqual(btst.last_problem, 'BTST_REQUIRES_ATTENTION')


class SpyRuntime:
    """Stands for the real-money side: any order call fails the test."""
    def __init__(self, folder):
        self.orders = WaitingForLogin(folder).orders; self.calls = []
    def _enabled(self): return False
    def status(self): return {'ok': True, 'realMoneyEnabled': False}
    def __getattr__(self, name):
        def forbidden(*args, **kwargs):
            self.calls.append(name); raise AssertionError('real side called: ' + name)
        return forbidden


class HttpTests(Case):
    def serve(self, runtime, practice, prices=None):
        http = server(runtime, 'x'*40, 'o'*64, 0, practice=practice, prices=prices)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (http.shutdown(), http.server_close()))
        def call(action, payload):
            path = '/monitor/orders/' + action; body = json.dumps(payload).encode(); stamp = str(int(time.time())); nonce = uuid.uuid4().hex
            request = urllib.request.Request('http://127.0.0.1:%d%s' % (http.server_port, path), body, headers={
                'x-iom-time': stamp, 'x-iom-nonce': nonce, 'x-iom-owner': 'o'*64,
                'x-iom-signature': signature('x'*40, stamp, nonce, 'o'*64, path, body)})
            try:
                with urllib.request.urlopen(request, timeout=20) as response: return response.status, json.load(response)
            except urllib.error.HTTPError as error: return error.code, json.load(error)
        return call

    def test_every_practice_request_stays_on_the_practice_side(self):
        real = SpyRuntime(self.temp.name); call = self.serve(real, self.practice)
        code, shown = call('practice-preview', {'tradeAmount': 30000})
        self.assertEqual((code, shown['practice'], shown['realMoneyEnabled']), (200, True, False))
        plan = shown['preview']['trades']['SCALP']; id = str(uuid.uuid4())
        code, bought = call('practice-buy', {'intentId': id, 'strategy': 'SCALP', 'symbol': plan['symbol'], 'quantity': plan['quantity'], 'maxPrice': plan['buyPrice'], 'tradeAmount': 30000})
        self.assertEqual((code, bought['order']['state'], bought['practice'], bought['realMoneyEnabled']), (200, 'MANAGING', True, False))
        code, status = call('practice-status', {})
        self.assertEqual(status['practiceStatus']['positions'][0]['id'], id)
        self.assertEqual(call('practice-settings', {'settings': {'scalpAutoOpen': False}})[0], 200)
        self.feed.at(235)
        self.assertEqual(call('practice-exit', {'entryId': id})[1]['order']['state'], 'CLOSED')
        self.assertEqual(real.calls, [])
        for invented in ('practice-submit', 'practice-prepare', 'practice-stop', 'practice-login-finish'):
            self.assertEqual(call(invented, {})[0], 404)

    def test_missing_practice_never_falls_back_to_real(self):
        real = SpyRuntime(self.temp.name); call = self.serve(real, None)
        code, value = call('practice-buy', {'intentId': str(uuid.uuid4()), 'strategy': 'SCALP', 'symbol': SYMBOL, 'quantity': 130, 'maxPrice': 230, 'tradeAmount': 30000})
        self.assertEqual((code, value['reason']), (409, 'PRACTICE_NOT_AVAILABLE')); self.assertEqual(real.calls, [])

    def test_while_the_trading_sign_in_is_needed_only_price_sign_in_works(self):
        class Fake:
            def start(self): return {'priceLoginUrl': 'https://api-t1.fyers.in/api/v3/generate-authcode?x=1'}
            def summary(self): return {'receiving': False}
        call = self.serve(WaitingForLogin(self.temp.name), self.practice, Fake())
        code, value = call('prices-login', {}); self.assertEqual(code, 200); self.assertIn('priceLoginUrl', value)
        self.assertEqual(call('status', {})[1]['livePrices'], {'receiving': False})
        self.assertEqual(call('practice-status', {})[1]['reason'], 'TRADING_LOGIN_NEEDED')
        self.assertEqual(self.rows(), [])


GOOD = 'https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKEAPP-100&redirect_uri=https%3A%2F%2Fapi.optionsmentor.in%2Fapi%2Ffyers%2Fcallback&response_type=code&state=abc123'


class PriceSignInTests(unittest.TestCase):
    def test_accepts_a_redirect_json_or_bare_link(self):
        self.assertEqual(link_in(302, GOOD, b''), GOOD)
        self.assertEqual(link_in(200, None, json.dumps({'loginUrl': GOOD}).encode()), GOOD)
        self.assertEqual(link_in(200, None, (GOOD + '\n').encode()), GOOD)

    def test_accepts_the_format_made_by_the_fyers_library(self):
        # fyers-api-v3 builds the link with the return address not percent-encoded.
        link = ('https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKEAPP-100'
                '&redirect_uri=https://api.optionsmentor.in/api/fyers/callback&response_type=code&state=' + 'a1' * 32)
        self.assertEqual(link_in(200, None, link.encode()), link)

    def test_refuses_anything_else(self):
        for bad in (GOOD.replace('api-t1.fyers.in', 'evil.example'), GOOD.replace('https://', 'http://'),
                    GOOD.replace('api.optionsmentor.in', 'evil.example'), GOOD + '&secret=x', GOOD.replace('&state=abc123', ''),
                    GOOD.replace('generate-authcode', 'orders/sync'), GOOD + '#x', GOOD.replace('https://', 'https://user@')):
            with self.assertRaisesRegex(ValueError, 'NOT_RECOGNISED'): checked(bad)
        for body in (b'<html><a href="' + GOOD.encode() + b'">go</a></html>', b'{"message":"ok"}', b'', b'{bad'):
            with self.assertRaisesRegex(ValueError, 'NOT_RECOGNISED'): link_in(200, None, body)
        with self.assertRaisesRegex(ValueError, 'REFUSED'): link_in(403, None, b'no')
        # The live server answers this when it cannot start a sign-in (checked 29 Nov 2026).
        with self.assertRaisesRegex(ValueError, 'REFUSED'): link_in(409, None, b'Login unavailable or already pending')

    def test_reads_the_local_service_without_following_redirects(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from account_connect import NoRedirect
        import price_login
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_GET(self):
                self.send_response(302); self.send_header('Location', GOOD); self.end_headers()
        http = ThreadingHTTPServer(('127.0.0.1', 0), Handler); threading.Thread(target=http.serve_forever, daemon=True).start()
        old = price_login.LOCAL; price_login.LOCAL = 'http://127.0.0.1:%d/internal/fyers/login' % http.server_port
        try:
            self.assertEqual(PriceSignIn(None).start(), {'priceLoginUrl': GOOD})
        finally:
            http.shutdown(); http.server_close()
        try:
            with self.assertRaisesRegex(ValueError, 'NOT_REACHABLE'): PriceSignIn(None).start()
        finally:
            price_login.LOCAL = old

    def test_says_receiving_only_with_a_fresh_nifty_price(self):
        class Feed:
            rows = {}
            def _read(self):
                if self.rows is None: raise ValueError('FEED_DISCONNECTED_OR_STALE')
                return self.rows
        feed = Feed(); sign_in = PriceSignIn(feed)
        self.assertEqual(sign_in.summary(), {'receiving': False})
        feed.rows = {'NSE:NIFTY50-INDEX': {}}; self.assertEqual(sign_in.summary(), {'receiving': True})
        feed.rows = None; self.assertEqual(sign_in.summary(), {'receiving': False})


if __name__ == '__main__':
    unittest.main()
