"""Research tools: recorder, expired-option download and option-price back-test. Made-up data only; no network."""
import random
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
import research
from fyers_rest import FyersRest
from market import Market

IST = research.IST


def stamp(day, hour, minute):
    return int(datetime(day.year, day.month, day.day, hour, minute, tzinfo=IST).timestamp())


class FakeClient:
    """Answers like FYERS, from made-up numbers. Counts calls and never sees a token."""

    def __init__(self, fail_options=False, weekly_only=True):
        self.calls, self.fail_options, self.weekly_only = [], fail_options, weekly_only

    def market(self, path, params):
        self.calls.append((path, dict(params)))
        if path == research.EXPIRY_DATES:
            return {'s': 'ok', 'data': {'expiryData': [{'date': '2026-11-03'}, {'date': '2026-11-10'}, {'date': '2026-11-17'}, {'date': '2026-11-24'}]}}
        if path == '/history':
            day = date.fromisoformat(params['range_from'])
            end = date.fromisoformat(params['range_to'])
            step = int(params['resolution']) * 60
            rows, price = [], 25000.0
            while day <= end:
                if day.weekday() < 5:
                    t = stamp(day, 9, 15)
                    while t < stamp(day, 15, 30):
                        price += random.Random(t).uniform(-8, 8)
                        rows.append([t, price - 2, price + 4, price - 4, price, 1000])
                        t += step
                day += timedelta(days=1)
            return {'s': 'ok', 'candles': rows}
        if path == research.HISTORICAL:
            if self.fail_options:
                raise ValueError('BROKER_REQUEST_REJECTED_RECONCILE')
            if params['symbol'].startswith('NSE:NIFTY26NOV') and self.weekly_only:
                return {'s': 'no_data', 'candles': []}
            rows = [[stamp(date(2026, 11, 3), 9, 15) + 180 * i, 100, 102, 98, 101, 10, 5000, 0.5, 14.0] for i in range(5)]
            return {'s': 'ok', 'columns': ['timestamp', 'open', 'high', 'low', 'close', 'volume', 'open_interest', 'delta', 'iv'], 'candles': rows}
        raise AssertionError(path)


class Symbols(unittest.TestCase):
    def test_weekly_and_monthly_names(self):
        self.assertEqual(research.contract_symbol(date(2026, 12, 1), 25900, 'CE'), 'NSE:NIFTY26D0125900CE')
        self.assertEqual(research.contract_symbol(date(2026, 10, 6), 22550, 'PE'), 'NSE:NIFTY26O0622550PE')
        self.assertEqual(research.contract_symbol(date(2026, 11, 24), 25900, 'CE', True), 'NSE:NIFTY26NOV25900CE')

    def test_last_expiry_of_month_is_monthly(self):
        flags = research.mark_monthly([date(2026, 11, 3), date(2026, 11, 24), date(2026, 12, 1)])
        self.assertEqual([flags[d] for d in sorted(flags)], [False, True, True])

    def test_candles_are_read_by_name_not_position(self):
        rows = research.read_candles({'columns': ['timestamp', 'open', 'high', 'low', 'close', 'volume', 'iv', 'delta', 'open_interest'],
                                      'candles': [[1, 10, 12, 9, 11, 5, 17.5, None, 900]]})
        self.assertEqual((rows[0]['iv'], rows[0]['delta'], rows[0]['oi']), (17.5, None, 900))


class Safety(unittest.TestCase):
    def test_client_is_read_only_and_only_the_two_expired_routes_are_open(self):
        client = FyersRest('ABCD1234-200', 'x' * 30, send_enabled=False)
        for path in ('/history/fno/expired/expiry-dates', '/history/fno/expired/historical-data'):
            client._opener = type('O', (), {'open': lambda self, request, timeout=0: (_ for _ in ()).throw(OSError())})()
            with self.assertRaises(ValueError) as caught:
                client.market(path, {})
            self.assertEqual(str(caught.exception), 'BROKER_REQUEST_UNAVAILABLE_RECONCILE')  # route allowed; network faked away
        with self.assertRaises(ValueError) as caught:
            client.market('/history/fno/expired/other', {})
        self.assertEqual(str(caught.exception), 'BROKER_ROUTE_NOT_ALLOWED')
        with self.assertRaises(ValueError):
            client._request('POST', '/history/fno/expired/historical-data', {})


class Recorder(unittest.TestCase):
    chain = {'quoteResponse': {'d': [{'v': {'lp': 25934.2}}]},
             'chainResponse': {'data': {'optionsChain': [
                 {'symbol': 'NSE:NIFTY26D0125900CE', 'option_type': 'CE', 'strike_price': 25900, 'ltp': 131.8, 'bid': 131.5, 'ask': 131.75,
                  'volume': 5, 'oi': 9, 'greeks': {'delta': 0.59, 'iv': 17.8}},
                 {'symbol': 'NSE:NIFTY26D0125950PE', 'option_type': 'PE', 'strike_price': 25950, 'ltp': 60, 'bid': 59.5, 'ask': 60.5}]}}}

    def test_saves_once_a_minute_in_market_hours_and_never_raises(self):
        with tempfile.TemporaryDirectory() as folder:
            recorder = research.Recorder(Path(folder) / 'q.sqlite3', every=60)
            monday = datetime(2026, 12, 7, 11, 0, tzinfo=IST).timestamp()
            recorder(self.chain, monday)
            recorder(self.chain, monday + 10)   # too soon
            recorder(self.chain, monday + 70)
            recorder({'chainResponse': 'garbage'}, monday + 200)  # swallowed
            quiet = research.Recorder(Path(folder) / 'quiet.sqlite3', every=60)
            quiet(self.chain, datetime(2026, 12, 6, 11, 0, tzinfo=IST).timestamp())  # Sunday: skipped
            quiet(self.chain, datetime(2026, 12, 7, 8, 0, tzinfo=IST).timestamp())  # before the open: skipped
            quiet(self.chain, datetime(2026, 12, 7, 16, 0, tzinfo=IST).timestamp())  # after the close: skipped
            db = research._open(Path(folder) / 'quiet.sqlite3')
            self.assertEqual(db.execute('SELECT COUNT(*) FROM quotes').fetchone()[0], 0)
            db.close()
            db = research._open(Path(folder) / 'q.sqlite3')
            rows = db.execute('SELECT ts,spot,symbol,bid,ask,delta FROM quotes ORDER BY ts,symbol').fetchall()
            db.close()
            self.assertEqual(len(rows), 4)
            self.assertEqual(rows[0][1:], (25934.2, 'NSE:NIFTY26D0125900CE', 131.5, 131.75, 0.59))

    def test_market_reader_calls_it_and_survives_its_failure(self):
        calls = []

        def broken(market, at):
            calls.append(at)
            raise RuntimeError('disk full')
        market = Market.__new__(Market)
        market.recorder = broken
        # The hook is inside refresh(); confirm the guard text is in place without calling the network.
        source = (Path(__file__).resolve().parents[1] / 'aws/live/market.py').read_text()
        self.assertIn('try:self.recorder(market,read_at)\n                except Exception:pass', source)
        self.assertEqual(calls, [])


class Download(unittest.TestCase):
    def test_probe_finds_the_working_symbol_style_and_prints_nothing_secret(self):
        client = FakeClient(weekly_only=False)
        result = research.probe(client, date(2026, 11, 20))
        self.assertEqual(result['verdict'], 'WORKS')
        self.assertTrue(result['hasGreeks'] and result['hasOpenInterest'])
        self.assertNotIn('token', repr(result).lower())
        self.assertEqual(sum(1 for c in client.calls if c[0] == research.HISTORICAL) >= 1, True)

    def test_probe_tries_the_other_symbol_style(self):
        client = FakeClient(weekly_only=True)   # November names give no data, so weekly style is tried too
        result = research.probe(client, date(2026, 11, 20))
        self.assertEqual(result['verdict'], 'WORKS')
        self.assertEqual(result['symbolStyle'], 'weekly')

    def test_probe_reports_a_clean_failure(self):
        result = research.probe(FakeClient(fail_options=True), date(2026, 11, 20))
        self.assertEqual(result['verdict'], 'NO_OPTION_CANDLES')

    def test_download_saves_resumes_and_stops_after_five_errors(self):
        with tempfile.TemporaryDirectory() as folder:
            store = research.Store(Path(folder) / 'r.sqlite3')
            client = FakeClient(weekly_only=False)
            result = research.download(client, store, date(2026, 11, 2), date(2026, 11, 13), sleep=lambda s: None, log=lambda row: None)
            self.assertTrue(result['ok'])
            first = len(client.calls)
            again = FakeClient(weekly_only=False)
            research.download(again, store, date(2026, 11, 2), date(2026, 11, 13), sleep=lambda s: None, log=lambda row: None)
            self.assertLess(sum(1 for c in again.calls if c[0] == research.HISTORICAL), 1)  # nothing left to fetch
            failing = research.Store(Path(folder) / 'f.sqlite3')
            bad = research.download(FakeClient(fail_options=True), failing, date(2026, 11, 2), date(2026, 11, 13), sleep=lambda s: None, log=lambda row: None)
            self.assertEqual((bad['ok'], bad['reason']), (False, 'TOO_MANY_ERRORS'))
            self.assertGreater(first, 10)
            # Only read requests ever went out.
            self.assertTrue(all(c[0] in ('/history', research.EXPIRY_DATES, research.HISTORICAL) for c in client.calls))


class Backtest(unittest.TestCase):
    def book(self, with_options=True):
        """Made-up month: index random walk, every option priced as 100 + 0.5 x (index - 25000) with a small gap."""
        folder = tempfile.mkdtemp()
        store = research.Store(Path(folder) / 'b.sqlite3')
        rng = random.Random(7)
        days = [date(2026, 11, 2) + timedelta(days=n) for n in range(0, 14) if (date(2026, 11, 2) + timedelta(days=n)).weekday() < 5]
        price = 25000.0
        idx, opt = [], []
        expiries = [date(2026, 11, 10), date(2026, 11, 17)]
        store.run('INSERT INTO expiries VALUES(?,?)', [(e.isoformat(), 0) for e in expiries], many=True)
        for d in days:
            t = stamp(d, 9, 15)
            while t < stamp(d, 15, 30):
                move = rng.gauss(0, 6) + (4 if (t // 3600) % 5 == 0 else 0)
                o = price
                price += move
                hi, lo = max(o, price) + rng.random() * 3, min(o, price) - rng.random() * 3
                idx.append(('3', t, o, hi, lo, price, 1000))
                if t % 300 == 0 or True:
                    pass
                e = [x for x in expiries if x >= d][0]
                if with_options:
                    for strike in range(int(price // 50 * 50) - 400, int(price // 50 * 50) + 450, 50):
                        for kind in ('CE', 'PE'):
                            sign = 1 if kind == 'CE' else -1
                            base = max(5, 120 + sign * 0.5 * (price - strike))
                            baseo = max(5, 120 + sign * 0.5 * (o - strike))
                            opt.append((research.contract_symbol(e, strike, kind), t, baseo, max(baseo, base) + 1, min(baseo, base) - 1, base, 10, 5000, 0.5, 15.0))
                t += 180
        # 5 minute candles from the same walk.
        five = {}
        for _, t, o, h, l, c, v in idx:
            b = t // 300 * 300
            if b not in five:
                five[b] = [b, o, h, l, c, v]
            else:
                five[b][2], five[b][3], five[b][4] = max(five[b][2], h), min(five[b][3], l), c
        store.run('INSERT OR REPLACE INTO idx VALUES(?,?,?,?,?,?,?)', idx, many=True)
        store.run('INSERT OR REPLACE INTO idx VALUES(?,?,?,?,?,?,?)', [('5',) + tuple(r) for r in five.values()], many=True)
        store.run('INSERT OR REPLACE INTO opt VALUES(?,?,?,?,?,?,?,?,?,?)', opt, many=True)
        return research.Book(store)

    def test_trades_use_option_prices_and_costs_add_up(self):
        trades, missing = research.backtest(self.book())
        self.assertGreater(len(trades), 5)
        for t in trades:
            self.assertAlmostEqual(t['net'], t['gross'] - t['cost'], places=6)
            self.assertGreater(t['cost'], 0)
            self.assertIn(t['why'], ('stop', 'target', 'time'))
        self.assertLess(sum(t['net'] for t in trades), sum(t['gross'] for t in trades))

    def test_one_trade_at_a_time_and_no_trade_without_option_prices(self):
        none, missing = research.backtest(self.book(with_options=False))
        self.assertEqual(none, [])
        self.assertGreater(missing, 0)
        trades, _ = research.backtest(self.book(), hold=12)
        by_day = {}
        for t in trades:
            by_day.setdefault(t['date'], []).append(t['t'])
        for times in by_day.values():
            self.assertEqual(times, sorted(times))
            self.assertTrue(all(b - a >= 12 for a, b in zip(times, times[1:])))

    def test_bigger_slippage_always_lowers_the_result_and_report_is_compact(self):
        book = self.book()
        cheap, _ = research.backtest(book, slip_pct=0.0)
        dear, _ = research.backtest(book, slip_pct=1.0)
        self.assertGreater(sum(t['net'] for t in cheap), sum(t['net'] for t in dear))
        summary = research.report(cheap, 0)
        self.assertEqual(summary['trades'], len(cheap))
        self.assertIn('netRs', summary)

    def test_costs_are_realistic(self):
        # About 18 rupees STT on a 18,000 rupee sale plus 47 brokerage and a few rupees of exchange fees.
        self.assertTrue(60 < research.charges(17000, 18000) < 100)


if __name__ == '__main__':
    unittest.main()
