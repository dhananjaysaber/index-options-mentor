"""Read-only research tools: live option recorder, FYERS expired-option download, option-price back-test.

Nothing here can place, change or cancel an order. The download uses only FYERS read routes, and
nothing printed here contains a sign-in, a token or a key. The recorder runs inside the market
reader and can never delay or stop trading: every failure is swallowed.
"""
from datetime import date, datetime, timedelta, timezone
import collections
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import threading
import time

IST = timezone(timedelta(hours=5, minutes=30))
LOT = 65
STEP = 50
INDEX = 'NSE:NIFTY50-INDEX'
EXPIRY_DATES = '/history/fno/expired/expiry-dates'
HISTORICAL = '/history/fno/expired/historical-data'
MONTH_CODE = {1: '1', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: 'O', 11: 'N', 12: 'D'}
MONTH_NAME = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']


def _open(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(str(path), timeout=10)
    db.execute('PRAGMA journal_mode=WAL')
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return db


def number(value):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


# ---------------------------------------------------------------- recorder
class Recorder:
    """Saves the option chain the host already reads, about once a minute, in market hours."""

    def __init__(self, path, every=60, clock=time.time):
        self.path, self.every, self.clock = Path(path), every, clock
        self.last = 0
        self.lock = threading.Lock()
        with self.lock:
            db = _open(self.path)
            db.execute('CREATE TABLE IF NOT EXISTS quotes(ts INTEGER,spot REAL,symbol TEXT,strike REAL,kind TEXT,'
                       'ltp REAL,bid REAL,ask REAL,volume REAL,oi REAL,delta REAL,iv REAL,PRIMARY KEY(ts,symbol))')
            db.commit()
            db.close()

    def __call__(self, market, at):
        """Never raises. `market` is the same dict the strategy reads."""
        try:
            if at - self.last < self.every:
                return
            now = datetime.fromtimestamp(at, IST)
            if now.weekday() >= 5 or not 9 * 60 + 15 <= now.hour * 60 + now.minute <= 15 * 60 + 30:
                return
            quote = (market.get('quoteResponse') or {}).get('d') or [{}]
            spot = number(((quote[0] or {}).get('v') or {}).get('lp'))
            chain = ((market.get('chainResponse') or {}).get('data') or {}).get('optionsChain') or []
            ts = int(at // 60 * 60)
            rows = []
            for row in chain:
                symbol = row.get('symbol')
                kind = row.get('option_type')
                if kind not in ('CE', 'PE') or not isinstance(symbol, str):
                    continue
                greeks = row.get('greeks') or {}
                rows.append((ts, spot, symbol, number(row.get('strike_price')), kind, number(row.get('ltp')),
                             number(row.get('bid')), number(row.get('ask')), number(row.get('volume')),
                             number(row.get('oi')), number(greeks.get('delta')), number(greeks.get('iv'))))
            if not rows:
                return
            with self.lock:
                db = _open(self.path)
                db.executemany('INSERT OR REPLACE INTO quotes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', rows)
                db.commit()
                db.close()
            self.last = at
        except Exception:
            return


# ---------------------------------------------------------------- symbols
def contract_symbol(expiry, strike, kind, monthly=False):
    """NSE:NIFTY26D0125900CE (weekly) or NSE:NIFTY26DEC25900CE (monthly)."""
    yy = expiry.strftime('%y')
    middle = MONTH_NAME[expiry.month - 1] if monthly else MONTH_CODE[expiry.month] + expiry.strftime('%d')
    return 'NSE:NIFTY' + yy + middle + str(int(strike)) + kind


def find_dates(value, found=None):
    found = [] if found is None else found
    if isinstance(value, str):
        found += re.findall(r'\b(20\d\d-\d\d-\d\d)\b', value)
        found += [datetime.fromtimestamp(int(x), IST).strftime('%Y-%m-%d') for x in re.findall(r'^(1[5-9]\d{8})$', value)]
    elif isinstance(value, (int, float)) and 1.5e9 < value < 2.5e9:
        found.append(datetime.fromtimestamp(int(value), IST).strftime('%Y-%m-%d'))
    elif isinstance(value, dict):
        for item in value.values():
            find_dates(item, found)
    elif isinstance(value, list):
        for item in value:
            find_dates(item, found)
    return found


def mark_monthly(expiries):
    """The last expiry of each month is the monthly contract."""
    last = {}
    for e in sorted(expiries):
        last[(e.year, e.month)] = e
    return {e: last[(e.year, e.month)] == e for e in expiries}


def read_candles(response):
    """Rows by column NAME, never by position. Missing columns become None."""
    columns = [str(c).lower() for c in (response.get('columns') or [])]
    if not columns:
        columns = ['timestamp', 'open', 'high', 'low', 'close', 'volume', 'open_interest']
    out = []
    for row in response.get('candles') or []:
        if not isinstance(row, (list, tuple)):
            continue
        item = dict(zip(columns, row))
        stamp = number(item.get('timestamp', row[0] if row else None))
        if stamp is None:
            continue
        out.append({'t': int(stamp), 'o': number(item.get('open')), 'h': number(item.get('high')),
                    'l': number(item.get('low')), 'c': number(item.get('close')), 'v': number(item.get('volume')),
                    'oi': number(item.get('open_interest', item.get('oi'))),
                    'delta': number(item.get('delta')), 'iv': number(item.get('iv', item.get('implied_volatility')))})
    return out


# ---------------------------------------------------------------- store
class Store:
    def __init__(self, path):
        self.path = Path(path)
        db = _open(self.path)
        db.execute('CREATE TABLE IF NOT EXISTS idx(res TEXT,t INTEGER,o REAL,h REAL,l REAL,c REAL,v REAL,PRIMARY KEY(res,t))')
        db.execute('CREATE TABLE IF NOT EXISTS opt(symbol TEXT,t INTEGER,o REAL,h REAL,l REAL,c REAL,v REAL,oi REAL,delta REAL,iv REAL,PRIMARY KEY(symbol,t))')
        db.execute('CREATE TABLE IF NOT EXISTS done(symbol TEXT PRIMARY KEY,rows INTEGER,status TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS expiries(day TEXT PRIMARY KEY,monthly INTEGER)')
        db.commit()
        db.close()

    def run(self, sql, args=(), many=False):
        db = _open(self.path)
        try:
            (db.executemany if many else db.execute)(sql, args)
            db.commit()
        finally:
            db.close()

    def all(self, sql, args=()):
        db = _open(self.path)
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()


# ---------------------------------------------------------------- download
def ask(client, path, params):
    """One read request. Returns (response|None, short reason). Never prints anything secret."""
    try:
        return client.market(path, params), 'ok'
    except Exception as error:
        text = str(error)
        reason = text if re.fullmatch(r'[A-Z_]{3,80}', text) else type(error).__name__
        detail = getattr(client, 'last_detail', '')
        return None, reason + (' | ' + detail if detail else '')


def probe(client, day=None):
    """One expiry-dates request and one candle request. Safe to run any time."""
    day = day or (date.today() - timedelta(days=21))
    start, end = (day - timedelta(days=30)).isoformat(), day.isoformat()
    result = {'step': 'probe', 'readOnly': True}
    answer, why = ask(client, EXPIRY_DATES, {'symbol': INDEX, 'range_from': start, 'range_to': end, 'date_format': '1'})
    result['expiryDatesRequest'] = why
    dates = sorted(set(find_dates(answer))) if answer else []
    result['expiryDatesFound'] = len(dates)
    if answer:
        result['expiryDatesKeys'] = sorted(answer.keys())[:8]
    if not dates:
        result['verdict'] = 'NO_EXPIRY_DATES'
        return result
    expiry = datetime.strptime(dates[-1], '%Y-%m-%d').date()
    spot, why = ask(client, '/history', {'symbol': INDEX, 'resolution': '5', 'date_format': '1',
                                         'range_from': (expiry - timedelta(days=3)).isoformat(), 'range_to': expiry.isoformat(), 'cont_flag': '1'})
    closes = [r[4] for r in (spot or {}).get('candles', []) if len(r) > 4]
    result['indexRequest'] = why
    if not closes:
        result['verdict'] = 'NO_INDEX_CANDLES'
        return result
    atm = round(closes[0] / STEP) * STEP
    monthly = mark_monthly([datetime.strptime(d, '%Y-%m-%d').date() for d in dates]).get(expiry, False)
    for kind_monthly in (monthly, not monthly):
        symbol = contract_symbol(expiry, atm, 'CE', kind_monthly)
        answer, why = ask(client, HISTORICAL, {'symbol': symbol, 'resolution': '3', 'date_format': '1',
                                               'range_from': (expiry - timedelta(days=5)).isoformat(), 'range_to': expiry.isoformat(),
                                               'include_oi': '1', 'include_greeks': '1'})
        rows = read_candles(answer) if answer else []
        if rows:
            result.update({'candleRequest': 'ok', 'symbolStyle': 'monthly' if kind_monthly else 'weekly', 'candleRows': len(rows),
                           'columns': (answer.get('columns') or [])[:14], 'hasOpenInterest': any(r['oi'] is not None for r in rows),
                           'hasGreeks': any(r['delta'] is not None for r in rows), 'verdict': 'WORKS'})
            return result
        result['candleRequest'] = why
    result['verdict'] = 'NO_OPTION_CANDLES'
    return result


def plan_contracts(store, start, end):
    """The strikes the back-test could need: lowest low -150 to highest high +200 for each expiry week."""
    daily = collections.OrderedDict()
    for t, h, l in store.all("SELECT t,h,l FROM idx WHERE res='3' ORDER BY t"):
        d = datetime.fromtimestamp(t, IST).date()
        if start <= d <= end:
            x = daily.setdefault(d, [l, h])
            x[0], x[1] = min(x[0], l), max(x[1], h)
    expiries = [datetime.strptime(r[0], '%Y-%m-%d').date() for r in store.all('SELECT day FROM expiries ORDER BY day')]
    monthly = {datetime.strptime(r[0], '%Y-%m-%d').date(): bool(r[1]) for r in store.all('SELECT day,monthly FROM expiries')}
    span = {}
    for d, (lo, hi) in daily.items():
        later = [e for e in expiries if e >= d]
        if not later:
            continue
        e = later[0]
        x = span.setdefault(e, [lo, hi])
        x[0], x[1] = min(x[0], lo), max(x[1], hi)
    plan = []
    for e, (lo, hi) in sorted(span.items()):
        for strike in range(int(lo // STEP * STEP) - 3 * STEP, int(hi // STEP * STEP) + 4 * STEP + 1, STEP):
            for kind in ('CE', 'PE'):
                plan.append((contract_symbol(e, strike, kind, monthly.get(e, False)), e))
    return plan


def download(client, store, start, end, pause=0.4, log=print, sleep=time.sleep):
    """Index candles, expiry dates, then every needed option contract. Resumes where it stopped."""
    for res in ('3', '5'):
        cursor = start
        while cursor <= end:
            stop = min(end, cursor + timedelta(days=90))
            answer, why = ask(client, '/history', {'symbol': INDEX, 'resolution': res, 'date_format': '1', 'range_from': cursor.isoformat(),
                                                   'range_to': stop.isoformat(), 'cont_flag': '1'})
            if not answer:
                log({'step': 'index', 'resolution': res, 'error': why})
                return {'ok': False, 'stage': 'INDEX_CANDLES', 'reason': why}
            rows = [(int(r[0]), r[1], r[2], r[3], r[4], r[5] if len(r) > 5 else 0) for r in answer.get('candles', []) if len(r) >= 5]
            store.run('INSERT OR REPLACE INTO idx VALUES(?,?,?,?,?,?,?)', [(res,) + x for x in rows], many=True)
            cursor = stop + timedelta(days=1)
            sleep(pause)
    answer, why = ask(client, EXPIRY_DATES, {'symbol': INDEX, 'range_from': start.isoformat(),
                                             'range_to': min(end + timedelta(days=10), date.today() - timedelta(days=1)).isoformat(), 'date_format': '1'})
    dates = sorted({datetime.strptime(d, '%Y-%m-%d').date() for d in find_dates(answer)}) if answer else []
    if not dates:
        return {'ok': False, 'stage': 'EXPIRY_DATES', 'reason': why}
    flags = mark_monthly(dates)
    store.run('INSERT OR REPLACE INTO expiries VALUES(?,?)', [(d.isoformat(), int(flags[d])) for d in dates], many=True)
    plan = plan_contracts(store, start, end)
    finished = {r[0] for r in store.all('SELECT symbol FROM done')}
    todo = [p for p in plan if p[0] not in finished]
    log({'step': 'plan', 'contracts': len(plan), 'alreadyDone': len(plan) - len(todo)})
    errors = 0
    for n, (symbol, expiry) in enumerate(todo, 1):
        answer, why = ask(client, HISTORICAL, {'symbol': symbol, 'resolution': '3', 'date_format': '1',
                                               'range_from': (expiry - timedelta(days=9)).isoformat(), 'range_to': expiry.isoformat(),
                                               'include_oi': '1', 'include_greeks': '1'})
        if answer is None and 'HTTP 422' in why:
            # FYERS says this contract does not exist (strike never listed). Remember it and move on; it is not a fault.
            store.run('INSERT OR REPLACE INTO done VALUES(?,?,?)', (symbol, 0, 'not_listed'))
            sleep(pause)
            continue
        if answer is None:
            errors += 1
            if errors >= 5:
                return {'ok': False, 'stage': 'OPTION_CANDLES', 'reason': 'TOO_MANY_ERRORS', 'lastReason': why, 'saved': len(plan) - len(todo) + n - 1}
            sleep(pause * 4)
            continue
        errors = 0
        rows = read_candles(answer)
        store.run('INSERT OR REPLACE INTO opt VALUES(?,?,?,?,?,?,?,?,?,?)',
                  [(symbol, r['t'], r['o'], r['h'], r['l'], r['c'], r['v'], r['oi'], r['delta'], r['iv']) for r in rows], many=True)
        store.run('INSERT OR REPLACE INTO done VALUES(?,?,?)', (symbol, len(rows), 'ok' if rows else 'no_data'))
        if n % 25 == 0:
            log({'step': 'progress', 'done': n, 'of': len(todo)})
        sleep(pause)
    have = store.all("SELECT COUNT(*) FROM done WHERE status='ok'")[0][0]
    return {'ok': True, 'contractsPlanned': len(plan), 'contractsWithData': have}


# ---------------------------------------------------------------- back-test
def charges(buy_value, sell_value):
    """Rough NSE option costs in rupees for one round trip."""
    brokerage = 40.0 * 1.18
    stt = 0.001 * sell_value
    exchange = 0.0003503 * (buy_value + sell_value)
    stamp = 0.00003 * buy_value
    return brokerage + stt + exchange * 1.18 + stamp + 0.000001 * (buy_value + sell_value)


class Book:
    def __init__(self, store):
        self.store = store
        self.idx = {r: collections.OrderedDict() for r in ('3', '5')}
        for res, t, o, h, l, c, v in store.all('SELECT * FROM idx ORDER BY t'):
            self.idx[res][t] = [t, o, h, l, c, v]
        self.expiries = [datetime.strptime(r[0], '%Y-%m-%d').date() for r in store.all('SELECT day FROM expiries ORDER BY day')]
        self.monthly = {datetime.strptime(r[0], '%Y-%m-%d').date(): bool(r[1]) for r in store.all('SELECT day,monthly FROM expiries')}
        self.opt = collections.defaultdict(dict)
        for s, t, o, h, l, c, v, oi, d, iv in store.all('SELECT * FROM opt ORDER BY t'):
            self.opt[s][t] = (o, h, l, c, d)

    def sessions(self, res):
        out = collections.OrderedDict()
        for row in self.idx[res].values():
            d = datetime.fromtimestamp(row[0], IST)
            if 555 <= d.hour * 60 + d.minute < 930:
                out.setdefault(d.date(), []).append(row)
        return out


def atr_series(c5):
    trs, out = [], []
    for i, r in enumerate(c5):
        pc = c5[i - 1][4] if i else r[1]
        trs.append(max(r[2] - r[3], abs(r[2] - pc), abs(r[3] - pc)))
        out.append(sum(trs[-14:]) / len(trs[-14:]))
    return out


DEFAULTS = dict(target=1.0, hold=12, minbody=0.35, start=570, end=915, min_risk_k=0.12, max_risk_k=0.75, ext_k=0.35,
                trend=0.0, skip=(), amount=30000, max_lots=10, slip_pct=0.3, sides='both', stopmult=1.0)


def backtest(book, **options):
    """Scalp rules as written in the app, filled with real option candles. Index rules decide; option prices pay."""
    P = dict(DEFAULTS)
    P.update(options)
    S3, S5 = book.sessions('3'), book.sessions('5')
    trades, nodata = [], 0
    for day, c3 in S3.items():
        c5 = S5.get(day, [])
        if len(c3) < 3 or len(c5) < 6:
            continue
        a5 = atr_series(c5)
        pv = v_ = 0
        vw = []
        for r in c3:
            pv += (r[2] + r[3] + r[4]) / 3 * (r[5] or 0)
            v_ += r[5] or 0
            vw.append(pv / v_ if v_ else r[4])
        busy, used = -1, set()
        later = [e for e in book.expiries if e >= day]
        if not later:
            continue
        expiry = later[0]
        for i in range(1, len(c3) - 1):
            L, nxt = c3[i], c3[i + 1]
            stamp = datetime.fromtimestamp(nxt[0], IST)
            mins = stamp.hour * 60 + stamp.minute
            if not P['start'] <= mins <= P['end'] or nxt[0] < busy or any(a <= mins < b for a, b in P['skip']):
                continue
            ks = [j for j, r in enumerate(c5) if r[0] + 300 <= nxt[0]]
            if not ks or ks[-1] < 5:
                continue
            k = ks[-1]
            atr = a5[k]
            w = c5[max(0, k - 5):k + 1]
            eff = abs(w[-1][4] - w[0][1]) / max(1e-9, sum(r[2] - r[3] for r in w))
            if eff < P['trend']:
                continue
            for side in ('CE', 'PE'):
                if P['sides'] != 'both' and side != P['sides']:
                    continue
                body = abs(L[4] - L[1]) / max(0.01, L[2] - L[3])
                sign = 1 if side == 'CE' else -1
                if sign * (L[4] - L[1]) <= 0 or body < P['minbody']:
                    continue
                trig = L[2] if side == 'CE' else L[3]
                if not (nxt[2] > trig if side == 'CE' else nxt[3] < trig):
                    continue
                spot = (max(trig, nxt[1]) if side == 'CE' else min(trig, nxt[1]))
                stop = (L[3] - atr * 0.05) if side == 'CE' else (L[2] + atr * 0.05)
                if sign * (spot - vw[i]) <= 0:
                    continue
                risk = sign * (spot - stop)
                if not max(2, atr * P['min_risk_k']) <= risk <= max(6, atr * P['max_risk_k']) or abs(spot - trig) > atr * P['ext_k']:
                    continue
                sid = (day, side, L[0])
                if sid in used:
                    continue
                used.add(sid)
                risk *= P['stopmult']
                stp = spot - sign * risk
                tgt = spot + sign * risk * P['target']
                strike = math.floor(spot / STEP) * STEP if side == 'CE' else math.ceil(spot / STEP) * STEP
                symbol = contract_symbol(expiry, strike, side, book.monthly.get(expiry, False))
                series = book.opt.get(symbol)
                if not series or nxt[0] not in series:
                    nodata += 1
                    continue
                delta = series[nxt[0]][4] or 0.55
                entry = series[nxt[0]][0] + abs(delta) * sign * (spot - nxt[1])
                entry *= 1 + P['slip_pct'] / 100
                end_t = nxt[0] + P['hold'] * 60
                exit_t, why, ex_index = None, None, None
                for j in range(i + 1, len(c3)):
                    c = c3[j]
                    if j == i + 1:
                        if sign * (c[4] - stp) <= 0:
                            exit_t, why = c[0], 'stop'
                            break
                        continue
                    adverse, fav = (c[3], c[2]) if side == 'CE' else (c[2], c[3])
                    if sign * (adverse - stp) <= 0:
                        exit_t, why = c[0], 'stop'
                        break
                    if sign * (fav - tgt) >= 0:
                        exit_t, why = c[0], 'target'
                        break
                    if c[0] + 180 >= end_t:
                        exit_t, why = c[0], 'time'
                        break
                if exit_t is None or exit_t not in series:
                    nodata += 1
                    continue
                c = series[exit_t][3]
                exit_price = c * (1 - P['slip_pct'] / 100)
                lots = max(1, min(P['max_lots'], int(P['amount'] // (entry * LOT))))
                qty = lots * LOT
                gross = (exit_price - entry) * qty
                cost = charges(entry * qty, exit_price * qty)
                trades.append({'date': day, 't': mins, 'side': side, 'why': why, 'gross': gross, 'cost': cost, 'net': gross - cost,
                               'premium_pct': (exit_price / entry - 1) * 100, 'lots': lots, 'entry': entry})
                busy = nxt[0] + P['hold'] * 60
                break
    return trades, nodata


def report(trades, nodata, label='scalp'):
    n = len(trades)
    if not n:
        return {'label': label, 'trades': 0, 'noOptionData': nodata}
    net = [t['net'] for t in trades]
    eq = peak = dd = 0.0
    for x in net:
        eq += x
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
    hours = collections.defaultdict(lambda: [0, 0.0])
    for t in trades:
        h = hours[t['t'] // 60]
        h[0] += 1
        h[1] += t['net']
    why = collections.Counter(t['why'] for t in trades)
    return {'label': label, 'trades': n, 'noOptionData': nodata, 'winPct': round(100 * sum(x > 0 for x in net) / n),
            'grossRs': round(sum(t['gross'] for t in trades)), 'costsRs': round(sum(t['cost'] for t in trades)),
            'netRs': round(sum(net)), 'avgNetRs': round(sum(net) / n), 'worstDrawdownRs': round(dd),
            'exits': dict(why), 'byHour': {k: [v[0], round(v[1])] for k, v in sorted(hours.items())}}
