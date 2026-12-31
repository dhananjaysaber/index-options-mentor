"""BTST (Buy Today, Sell Tomorrow) practice. Practice only: it never sends an order to FYERS and never writes to the Journal.

The rules come from the strategy video the owner supplied (Nifty weekly options, bought for the overnight move):
  * From 9:20 am, for each side (Call, Put), mark the option whose price is nearest 62.5. It counts only if that price is from 50 to 75.
  * Buy it when its price has risen 50% above the marked price, at any time that day (one buy per side per day, never a second one after a stop).
  * The stop is 50% below the buying price. There is no target. Everything is sold at 9:25 am on the next market day, stop or not.
  * On the weekly expiry day the next week's expiry is used, so nothing is bought that expires the same day.
The numbers are the video's; the owner chose to practise them as given. Buys at the ask and sells at the bid, so a gap shows up honestly.

It keeps the server light on purpose: no new market loop. It reads the option chain at most twice a day (once more on expiry day),
asks the price feed for at most the two marked options plus the options it holds, and an idle pass reads nothing and saves nothing.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from zoneinfo import ZoneInfo
import json
import sqlite3
import threading
import time
import uuid

TZ = ZoneInfo('Asia/Kolkata')
INDEX = 'NSE:NIFTY50-INDEX'
SIDES = ('CE', 'PE')
TARGET_PRICE = 62.5          # the video: the option priced nearest this
LOW, HIGH = 50.0, 75.0       # and only when it is priced from 50 to 75
RISE = Decimal('1.5')        # buy at 50% above the marked price
STOP_FRACTION = Decimal('0.5')   # stop 50% below the buying price
TICK = Decimal('0.05')
MARK_FROM = (9, 20)          # marking starts here
MARK_UNTIL = (9, 35)         # a mark is only made in this window, so it always means "the price at about 9:20"
BUY_UNTIL = (15, 29)         # no buy after this
EXIT_AT = (9, 25)            # the next market day
TRADE_FROM, TRADE_TO = (9, 15), (15, 30)   # buys, stops and sells happen only from 9:15 am up to (not including) 3:30 pm
WATCH_FROM, WATCH_TO = (9, 10), (15, 45)   # outside this window an idle pass does nothing at all. It reads prices to 3:45 so the last price of the day is kept
SEEN_SAVE_SECONDS = 30       # how often the last price of each watched option is written down while it is moving
SEEN_KEEP_DAYS = 10
CHECK_SECONDS = 2            # how often a pass with something to watch looks at prices
MARK_RETRY_SECONDS = 20
SAVE_PEAK_SECONDS = 15
STALE_AFTER_DAYS = 5         # a trade still open this long after it was bought gets no made-up price
MAX_SYMBOLS = 6              # price subscriptions this module may hold (marks plus open trades)
MIN_EXIT_PRICE = 0.05
HISTORY_SHOWN = 40
DEFAULT_LOTS, MAX_LOTS = 1, 20


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True)


def iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat().replace('+00:00', 'Z')


def tick_up(value):
    return float((Decimal(str(value)) / TICK).to_integral_value(rounding=ROUND_CEILING) * TICK)


def tick_near(value):
    return float((Decimal(str(value)) / TICK).to_integral_value(rounding=ROUND_HALF_UP) * TICK)


def number(value):
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out and abs(out) != float('inf') else None


def parse_chain(response):
    """(rows, expiries) from an options-chain answer, whichever way FYERS wraps it. Anything unreadable gives empty lists."""
    body = response.get('data') if isinstance(response, dict) and isinstance(response.get('data'), dict) else response
    if not isinstance(body, dict):
        return [], []
    rows = body.get('optionsChain')
    expiries = body.get('expiryData')
    return (rows if isinstance(rows, list) else []), (expiries if isinstance(expiries, list) else [])


def choose(rows, side):
    """The option nearest 62.5 on this side, only if priced 50 to 75 and with a real bid and ask. Otherwise None. A tie takes the cheaper one."""
    best = None
    for row in rows:
        if not isinstance(row, dict) or row.get('option_type') != side or not isinstance(row.get('symbol'), str):
            continue
        ltp, bid, ask, strike = number(row.get('ltp')), number(row.get('bid')), number(row.get('ask')), number(row.get('strike_price'))
        if not ltp or not bid or not ask or not strike or ltp <= 0 or bid <= 0 or ask < bid:
            continue
        key = (abs(ltp - TARGET_PRICE), ltp)
        if best is None or key < best[0]:
            best = (key, {'symbol': row['symbol'], 'strike': strike, 'side': side, 'price': ltp})
    if best is None or not LOW <= best[1]['price'] <= HIGH:
        return None
    return best[1]


class BtstPractice:
    def __init__(self, file, market, feed, *, chain=None, clock=time.time, day_clock=None):
        self.file, self.market, self.feed = file, market, feed
        self.clock = clock
        self.day_clock = day_clock or clock
        self.chain = chain or self._chain
        self.lock = threading.RLock()
        self.next_check = 0
        self.next_mark = 0
        self.last_problem = None
        self.last_saved = {}
        with self._db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS btst_settings (id INTEGER PRIMARY KEY CHECK (id=1), lots INTEGER NOT NULL)')
            db.execute('INSERT OR IGNORE INTO btst_settings VALUES (1,?)', (DEFAULT_LOTS,))
            db.execute('CREATE TABLE IF NOT EXISTS btst_marks (day TEXT NOT NULL, side TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (day, side))')
            db.execute('CREATE TABLE IF NOT EXISTS btst_trades (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL)')
            # The last price seen for each option, so the screen shows the closing price after the market stops, never an empty value or a 0.
            db.execute('CREATE TABLE IF NOT EXISTS btst_last_seen (symbol TEXT PRIMARY KEY, payload TEXT NOT NULL, saved REAL NOT NULL)')
            self.seen = {row['symbol']: json.loads(row['payload']) for row in db.execute('SELECT symbol, payload FROM btst_last_seen')}
        self.seen_dirty = set()
        self.seen_saved = 0

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.file, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def _chain(self, timestamp=None):
        params = {'symbol': INDEX, 'strikecount': 25}
        if timestamp:
            params['timestamp'] = timestamp
        return self.market.client.market('/options-chain-v3', params)

    # ---- settings -------------------------------------------------------------------------
    def lots(self):
        with self._db() as db:
            return int(db.execute('SELECT lots FROM btst_settings WHERE id=1').fetchone()['lots'])

    def set_lots(self, value):
        if type(value) is not int or not 1 <= value <= MAX_LOTS:
            raise ValueError('INVALID_SETTINGS')
        with self._db() as db:
            db.execute('UPDATE btst_settings SET lots=? WHERE id=1', (value,))
        return value

    # ---- time -----------------------------------------------------------------------------
    def _local(self):
        return datetime.fromtimestamp(self.day_clock(), TZ)

    @staticmethod
    def _at(local, pair):
        return (local.hour, local.minute) >= pair

    def _day(self, stamp):
        return datetime.fromtimestamp(stamp, TZ).strftime('%Y-%m-%d')

    # ---- records --------------------------------------------------------------------------
    def _trades(self, state=None):
        with self._db() as db:
            rows = db.execute('SELECT * FROM btst_trades' + (' WHERE state=?' if state else '') + ' ORDER BY created', (state,) if state else ()).fetchall()
        return [{**json.loads(r['payload']), 'state': r['state']} for r in rows]

    def _save(self, trade):
        body = {k: v for k, v in trade.items() if k != 'state'}
        with self._db() as db:
            db.execute('INSERT INTO btst_trades VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload',
                       (trade['id'], trade['state'], encoded(body), trade['created']))

    def open_trades(self):
        return self._trades('OPEN')

    def _marks(self, day):
        with self._db() as db:
            rows = db.execute('SELECT side,payload FROM btst_marks WHERE day=?', (day,)).fetchall()
        return {r['side']: json.loads(r['payload']) for r in rows}

    def _save_mark(self, day, side, mark):
        with self._db() as db:
            db.execute('INSERT INTO btst_marks VALUES (?,?,?) ON CONFLICT(day,side) DO UPDATE SET payload=excluded.payload', (day, side, encoded(mark)))

    def history(self):
        rows = [t for t in self._trades('CLOSED') if t.get('pnl') is not None]
        rows.sort(key=lambda t: t.get('closedAtStamp', 0), reverse=True)
        return rows[:HISTORY_SHOWN]

    # ---- what the page sees ---------------------------------------------------------------
    def _ltp(self, symbol):
        try:
            return float(self.feed.pair(symbol)['optionPrice'])
        except (ValueError, OSError, KeyError, TypeError):
            return None

    def _see(self, symbol):
        """Remember the latest real price of an option. When prices stop (market closed), the last one stays."""
        try:
            bid = float(self.feed.quote(symbol)['bid'])
            pair = self.feed.pair(symbol)
            ltp = float(pair['optionPrice'])
            nifty = number(pair.get('nifty'))
        except (ValueError, OSError, KeyError, TypeError):
            if symbol in self.seen_dirty:
                self._flush_seen()                       # prices just stopped: write the last one down now
            return
        self.seen[symbol] = {'bid': bid, 'ltp': ltp, 'nifty': nifty, 'at': iso(self.clock())}
        self.seen_dirty.add(symbol)
        if self.clock() - self.seen_saved >= SEEN_SAVE_SECONDS:
            self._flush_seen()

    def _flush_seen(self):
        if not self.seen_dirty:
            return
        now = self.clock()
        try:
            with self._db() as db:
                for symbol in sorted(self.seen_dirty):
                    db.execute('INSERT OR REPLACE INTO btst_last_seen VALUES (?,?,?)', (symbol, encoded(self.seen[symbol]), now))
                db.execute('DELETE FROM btst_last_seen WHERE saved < ?', (now - SEEN_KEEP_DAYS * 86400,))
            self.seen_dirty.clear()
            self.seen_saved = now
        except sqlite3.Error:
            self.seen_saved = now                        # try again later, never raise from here

    def _in_session(self, local):
        return local.weekday() < 5 and self._at(local, TRADE_FROM) and not self._at(local, TRADE_TO)

    def status(self):
        with self.lock:
            day = self._today()
            marks = self._marks(day)
            shown = {}
            for side in SIDES:
                mark = marks.get(side)
                shown[side] = None if mark is None else {**mark, 'now': self._ltp(mark['symbol']) if mark.get('symbol') and mark['state'] == 'WAITING' else None}
                if shown[side] and shown[side]['now'] is None and mark.get('symbol') and mark['state'] == 'WAITING':
                    shown[side]['now'] = (self.seen.get(mark['symbol']) or {}).get('ltp')
            spot = None
            try:
                spot = float(self.market.current()['snapshot']['market']['spot'])
            except (ValueError, KeyError, TypeError):
                pass
            lot_size = None
            for mark in marks.values():
                try:
                    lot_size = self.market.contract(mark['symbol'])['lot_size']
                    break
                except (ValueError, KeyError, OSError, TypeError):
                    continue
            return {'lots': self.lots(), 'lotSize': lot_size, 'nifty': spot, 'day': day, 'marks': shown, 'problem': self.last_problem,
                    'canTrade': self._in_session(self._local()), 'open': [self._shown(t) for t in self.open_trades()], 'history': self.history()}

    def _today(self):
        return self._day(self.day_clock())

    def _shown(self, trade):
        out = dict(trade)
        seen = self.seen.get(trade['symbol']) or {}
        try:
            bid = float(self.feed.quote(trade['symbol'])['bid'])
            live = True
        except (ValueError, OSError, KeyError, TypeError):
            bid, live = seen.get('bid'), False           # no live price: the last real one, marked as such, never a made-up 0
        out['lastPrice'] = bid
        out['pnl'] = None if bid is None else round((bid - trade['entry']) * trade['quantity'], 2)
        out['priceIsLive'] = live
        out['priceAt'] = None if live else seen.get('at')
        spot = None
        try:
            spot = float(self.feed.pair(trade['symbol'])['nifty'])
        except (ValueError, OSError, KeyError, TypeError):
            spot = seen.get('nifty')
        out['niftyNow'] = spot
        return out

    # ---- one pass -------------------------------------------------------------------------
    def request_exit(self, trade_id):
        with self.lock:
            trade = next((t for t in self.open_trades() if t['id'] == trade_id), None)
            if not trade:
                raise ValueError('NO_OPEN_BTST_TRADE')
            if not self._in_session(self._local()):
                raise ValueError('BTST_MARKET_CLOSED')       # selling is from 9:15 am to 3:30 pm, never at an old price
            try:
                float(self.feed.quote(trade['symbol'])['bid'])
            except (ValueError, OSError, KeyError, TypeError):
                raise ValueError('BTST_NO_PRICE')            # nothing is queued for later on a guess
            trade['exitRequested'] = True
            self._save(trade)
            self._manage(trade)
            return {'id': trade_id, 'state': next((t['state'] for t in self._trades() if t['id'] == trade_id), 'OPEN')}

    def cycle(self):
        with self.lock:
            now = self.clock()
            if now < self.next_check:
                return
            local = self._local()
            trades = self.open_trades()
            day = self._today()
            weekday = local.weekday() < 5
            inside = self._at(local, WATCH_FROM) and not self._at(local, (WATCH_TO[0], WATCH_TO[1] + 1))
            marking = self._at(local, MARK_FROM) and not self._at(local, (MARK_UNTIL[0], MARK_UNTIL[1] + 1))
            marks = self._marks(day) if weekday else {}
            waiting = [m for m in marks.values() if m.get('state') == 'WAITING']
            if not (trades and inside) and not (waiting and inside) and not (weekday and marking and len(marks) < len(SIDES)):
                self.next_check = now + 30             # nothing to watch: look again in half a minute
                self._flush_seen()
                return
            self.next_check = now + CHECK_SECONDS
            self._stale(trades, local)
            if weekday and marking and len(marks) < len(SIDES):
                self._mark(day, marks)
                marks = self._marks(day)
                waiting = [m for m in marks.values() if m.get('state') == 'WAITING']
            symbols = {t['symbol'] for t in self.open_trades()} | {m['symbol'] for m in waiting}
            self._subscribe(symbols)
            for symbol in symbols:
                self._see(symbol)
            for trade in self.open_trades():
                self._manage(trade)
            if weekday and not self._at(local, (BUY_UNTIL[0], BUY_UNTIL[1] + 1)):
                for side, mark in marks.items():
                    if mark.get('state') == 'WAITING':
                        self._maybe_buy(day, side, mark)

    def _subscribe(self, symbols):
        symbols = set(list(sorted(symbols))[:MAX_SYMBOLS]) if len(symbols) > MAX_SYMBOLS else set(symbols)
        if symbols == getattr(self, 'subscribed', None):
            return
        try:
            self.feed.subscriptions(symbols)
            self.subscribed = set(symbols)
            if self.last_problem == 'BTST_PRICES_UNAVAILABLE':
                self.last_problem = None
        except Exception:
            self.subscribed = None
            self.last_problem = 'BTST_PRICES_UNAVAILABLE'

    # ---- marking --------------------------------------------------------------------------
    def _mark(self, day, marks):
        """Reads the chain once (twice on expiry day) and saves a mark for each side that has none yet. Retried every 20 seconds until 9:35 only."""
        now = self.clock()
        if now < self.next_mark:
            return
        self.next_mark = now + MARK_RETRY_SECONDS
        try:
            if self.market.session_open() is not True:
                return
            rows, expiries = parse_chain(self.chain())
            expiry_date = None
            if expiries:
                first = expiries[0] if isinstance(expiries[0], dict) else {}
                expiry_date = first.get('date')
                if expiry_date == datetime.fromtimestamp(self.day_clock(), TZ).strftime('%d-%m-%Y') and len(expiries) > 1 and isinstance(expiries[1], dict):
                    rows, _ = parse_chain(self.chain(str(expiries[1].get('expiry'))))   # expiry day: next week's contract
                    expiry_date = expiries[1].get('date')
            if not rows:
                self.last_problem = 'BTST_CHAIN_EMPTY'
                return
            self.last_problem = None
            for side in SIDES:
                if side in marks:
                    continue
                pick = choose(rows, side)
                if pick is None:
                    mark = {'state': 'SKIPPED', 'reason': 'No option priced 50 to 75 near 62.5', 'markedAt': iso(self.clock())}
                else:
                    mark = {**pick, 'state': 'WAITING', 'trigger': tick_up(Decimal(str(pick['price'])) * RISE), 'expiry': expiry_date, 'markedAt': iso(self.clock())}
                self._save_mark(day, side, mark)
        except Exception:
            self.last_problem = 'BTST_MARK_FAILED'

    # ---- buying ---------------------------------------------------------------------------
    def _maybe_buy(self, day, side, mark):
        ltp = self._ltp(mark['symbol'])
        if ltp is None or ltp < mark['trigger']:
            return
        try:
            ask = float(self.feed.quote(mark['symbol'])['ask'])
            lot = self.market.contract(mark['symbol'])['lot_size']
        except (ValueError, OSError, KeyError, TypeError):
            return                                       # no fresh price now: it tries again on the next pass
        if not ask > 0:
            return
        lots = self.lots()
        entry = round(ask, 2)
        try:
            spot = float(self.feed.pair(mark['symbol'])['nifty'])
        except (ValueError, OSError, KeyError, TypeError):
            spot = None
        trade = {'id': 'bt-' + str(uuid.uuid4()), 'state': 'OPEN', 'created': self.clock(), 'day': day, 'side': side, 'symbol': mark['symbol'],
                 'strike': mark['strike'], 'expiry': mark.get('expiry'), 'marked': mark['price'], 'trigger': mark['trigger'], 'entry': entry,
                 'stop': tick_near(Decimal(str(entry)) * STOP_FRACTION), 'quantity': lots * lot, 'lots': lots, 'lotSize': lot,
                 'openedAt': iso(self.clock()), 'niftyAtEntry': spot, 'sellsAt': '9:25 am next market day'}
        self._save(trade)                                # the trade is saved before the mark is changed, so a crash can never lose it
        self._save_mark(day, side, {**mark, 'state': 'BOUGHT', 'tradeId': trade['id']})

    # ---- managing an open trade -----------------------------------------------------------
    def _manage(self, trade):
        local = self._local()
        if not self._at(local, (9, 15)) and not trade.get('exitRequested'):
            return                                       # nothing is judged on pre-open prices
        bid = ltp = None
        try:
            bid = float(self.feed.quote(trade['symbol'])['bid'])
        except (ValueError, OSError, KeyError, TypeError):
            bid = None                                   # no fresh price: nothing is recorded or closed on a guess
        ltp = self._ltp(trade['symbol'])
        if bid is not None:
            self._track(trade, round((bid - trade['entry']) * trade['quantity'], 2))
        reason = None
        if not self._in_session(local):
            return                                       # after 3:30 pm only the price is kept; nothing is judged or sold
        if ltp is not None and ltp <= trade['stop']:
            reason = 'BTST_STOP_HIT'
        if local.weekday() < 5 and self._day(self.day_clock()) > trade['day'] and self._at(local, EXIT_AT):
            reason = 'BTST_NEXT_DAY_EXIT'
        if trade.get('exitRequested'):
            reason = 'BTST_MANUAL_EXIT'
        if reason and bid is not None:
            self._close(trade, bid, reason)

    def _track(self, trade, pnl_now):
        changed = False
        if pnl_now > trade.get('peakUnrealizedPnl', 0):
            trade.update(peakUnrealizedPnl=pnl_now)
            changed = True
        if pnl_now < trade.get('worstUnrealizedPnl', 0):
            trade.update(worstUnrealizedPnl=pnl_now)
            changed = True
        if changed and self.clock() - self.last_saved.get(trade['id'], 0) >= SAVE_PEAK_SECONDS:
            self.last_saved[trade['id']] = self.clock()
            self._save(trade)

    def _close(self, trade, bid, reason):
        exit_price = max(round(bid, 2), MIN_EXIT_PRICE)
        try:
            spot = float(self.feed.pair(trade['symbol'])['nifty'])
        except (ValueError, OSError, KeyError, TypeError):
            spot = None
        trade.update(state='CLOSED', exit=exit_price, pnl=round((exit_price - trade['entry']) * trade['quantity'], 2), closedAt=iso(self.clock()),
                     closedAtStamp=self.clock(), exitReason=reason, niftyAtExit=spot)
        self._save(trade)
        if reason == 'BTST_STOP_HIT':
            marks = self._marks(trade['day'])
            if trade['side'] in marks:
                self._save_mark(trade['day'], trade['side'], {**marks[trade['side']], 'stopped': True})

    def _stale(self, trades, local):
        """A trade still open long after it should have been sold gets no made-up exit price."""
        today = self._day(self.day_clock())
        for trade in trades:
            held = (datetime.strptime(today, '%Y-%m-%d') - datetime.strptime(trade['day'], '%Y-%m-%d')).days
            if held >= STALE_AFTER_DAYS:
                trade.update(state='NEEDS_CHECKING', closedAt=iso(self.clock()), exitReason='BTST_NOT_SOLD_IN_TIME')
                self._save(trade)
