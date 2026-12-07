"""Spread practice: a bull call spread or a bear put spread, with pretend money only.

It is kept apart from the real order code on purpose. A spread is two options held and closed
together, which the one-option trade handling does not describe. This class never talks to FYERS
for orders: it reads fresh prices, keeps its own small record, and writes Journal entries that are
clearly marked as server practice. Real money cannot reach it.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
import json
import sqlite3
import threading
import time
import uuid

TZ = ZoneInfo('Asia/Kolkata')
FORCED_CLOSE = (15, 18)      # both legs are closed from here, as for the other strategies
TARGET_SHARE = 0.6           # take profit at this share of the most the spread can make
STOP_SHARE = 0.5             # stop at this share of the cost paid
MIN_EXIT_VALUE = 0.05        # the Journal needs a positive exit price, so a worthless spread is booked at one tick
NOTE = 'Server practice: pretend money. No order was sent to FYERS. Result is before charges.'
CHECK_NOTE = ('Server practice, NEEDS CHECKING: this pretend spread was not closed on the day it was opened. '
              'No exit price or profit and loss is recorded.')


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True)


def iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat().replace('+00:00', 'Z')


class SpreadPractice:
    def __init__(self, file, market, feed, journal, sizer, *, clock=time.time, day_clock=None):
        """sizer() -> (amount, min_lots, max_lots): the Practice settings, read at the moment of each buy."""
        self.file, self.market, self.feed, self.journal, self.sizer = file, market, feed, journal, sizer
        self.clock = clock
        self.day_clock = day_clock or clock
        self.lock = threading.RLock()
        self.signal = None
        self.last_problem = None
        with self._db() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS spread_trades (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS spread_settings (id INTEGER PRIMARY KEY CHECK(id=1), auto INTEGER NOT NULL);
                INSERT OR IGNORE INTO spread_settings VALUES (1,0);
                CREATE TABLE IF NOT EXISTS spread_outbox (id TEXT PRIMARY KEY, payload TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0);''')

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.file, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    # ---- settings -------------------------------------------------------------------------
    def auto(self):
        with self._db() as db:
            return bool(db.execute('SELECT auto FROM spread_settings WHERE id=1').fetchone()[0])

    def set_settings(self, payload):
        if not isinstance(payload, dict) or set(payload) - {'spreadAutoOpen'} or type(payload.get('spreadAutoOpen')) is not bool:
            raise ValueError('INVALID_SETTINGS')
        with self._db() as db:
            db.execute('UPDATE spread_settings SET auto=? WHERE id=1', (int(payload['spreadAutoOpen']),))
        return {'spreadAutoOpen': payload['spreadAutoOpen']}

    # ---- records --------------------------------------------------------------------------
    def _rows(self, state=None):
        with self._db() as db:
            rows = db.execute('SELECT * FROM spread_trades' + (' WHERE state=?' if state else '') + ' ORDER BY created', (state,) if state else ()).fetchall()
        return [{**json.loads(r['payload']), 'state': r['state']} for r in rows]

    def _save(self, trade):
        state = trade['state']
        body = {k: v for k, v in trade.items() if k != 'state'}
        with self._db() as db:
            db.execute('INSERT INTO spread_trades VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload',
                       (trade['id'], state, encoded(body), trade['created']))

    def open_trades(self):
        return self._rows('OPEN')

    def _today(self):
        return datetime.fromtimestamp(self.day_clock(), TZ).strftime('%Y-%m-%d')

    def closed_today(self):
        return [t for t in self._rows('CLOSED') + self._rows('NEEDS_CHECKING')
                if t.get('closedAt') and datetime.fromisoformat(t['closedAt'].replace('Z', '+00:00')).astimezone(TZ).strftime('%Y-%m-%d') == self._today()]

    def status(self):
        with self.lock:
            return {'settings': {'spreadAutoOpen': self.auto()}, 'signal': self.signal, 'problem': self.last_problem,
                    'open': [self._shown(t) for t in self.open_trades()], 'closedToday': self.closed_today()}

    def _shown(self, trade):
        """The open trade with its two live legs and combined profit and loss. Missing prices show as None, never a guess."""
        out = dict(trade)
        try:
            buy, sell = self.feed.quote(trade['legs']['buy']['symbol']), self.feed.quote(trade['legs']['sell']['symbol'])
            value = buy['bid'] - sell['ask']
            out['now'] = {'buy': buy['bid'], 'sell': sell['ask'], 'value': round(value, 2)}
            out['pnl'] = {'buy': round((buy['bid'] - trade['legs']['buy']['entry']) * trade['quantity'], 2),
                          'sell': round((trade['legs']['sell']['entry'] - sell['ask']) * trade['quantity'], 2),
                          'combined': round((value - trade['entry']) * trade['quantity'], 2)}
        except (ValueError, KeyError, OSError):
            out['now'] = out['pnl'] = None
        return out

    # ---- journal --------------------------------------------------------------------------
    def _journal(self, kind, trade, extra=None):
        record = {
            'id': 'practice:' + trade['id'], 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE', 'serverPractice': True,
            'brokerOrderPlaced': False, 'strategyFamily': 'SPREAD', 'strategyTier': 'SPREAD', 'strategyTierLabel': 'Spread',
            'spreadKind': trade['kind'], 'side': trade['side'],
            'symbol': trade['legs']['buy']['symbol'] + ' / ' + trade['legs']['sell']['symbol'],
            'spreadLegs': trade['legs'], 'netDebit': trade['entry'], 'maxLoss': trade['maxLoss'], 'maxProfit': trade['maxProfit'],
            'breakEven': trade['breakEven'], 'quantity': trade['quantity'], 'lots': trade['lots'], 'lotSize': trade['lotSize'],
            'entry': trade['entry'], 'openedAt': iso(trade['created']), 'status': 'OPEN', 'notes': NOTE, 'rulesFollowed': 'Spread rules',
            **(extra or {})}
        stamp = iso(self.clock())
        self._queue({'id': 'practice:' + trade['id'] + ':' + kind, 'type': kind, 'queuedAt': stamp, 'trade': record})

    def _queue(self, event):
        # Saved first, delivered after: a Journal that is briefly down never loses a Spread record.
        with self._db() as db:
            db.execute('INSERT OR IGNORE INTO spread_outbox(id,payload) VALUES (?,?)', (event['id'], encoded(event)))

    def _drain(self):
        with self._db() as db:
            waiting = db.execute('SELECT id,payload FROM spread_outbox WHERE delivered=0 ORDER BY rowid').fetchall()
        for row in waiting:
            result = self.journal.event(json.loads(row['payload']))
            if not isinstance(result, dict) or result.get('ok') is not True:
                raise ValueError('JOURNAL_NOT_ACKNOWLEDGED')
            with self._db() as db:
                db.execute('UPDATE spread_outbox SET delivered=1 WHERE id=?', (row['id'],))

    # ---- one pass -------------------------------------------------------------------------
    def cycle(self):
        with self.lock:
            self._end_old_days()
            try:
                data = self.market.current()
            except ValueError:
                data = None
            spread = data.get('spread') if data else None
            self.signal = spread
            symbols = set()
            for t in self.open_trades():
                symbols |= {t['legs']['buy']['symbol'], t['legs']['sell']['symbol']}
            if spread and spread.get('legs'):
                symbols |= {spread['legs']['buy']['symbol'], spread['legs']['sell']['symbol']}
            try:
                self.feed.subscriptions(symbols)
            except Exception:
                pass
            spot = None
            if data:
                try:
                    spot = float(data['snapshot']['market']['spot'])
                except (KeyError, TypeError, ValueError):
                    spot = None
            for trade in self.open_trades():
                self._manage(trade, spot)
            if self.auto() and spread and spread.get('eligible') and not self.open_trades() and self.market.session_open() and not self._already_traded(spread):
                self._open(spread)
            try:
                self._drain()
            except (ValueError, OSError):
                self.last_problem = 'JOURNAL_NOT_REACHED_WILL_RETRY'

    def _already_traded(self, spread):
        """The same setup (same kind at the same level, today) is taken once, so a stop never re-enters it at once."""
        today = self._today()
        for trade in self._rows():
            if trade.get('kind') == spread.get('kind') and trade.get('level') == spread.get('level') and \
                    datetime.fromtimestamp(trade['created'], TZ).strftime('%Y-%m-%d') == today:
                return True
        return False

    def _open(self, spread):
        legs = spread['legs']
        try:
            buy, sell = self.feed.quote(legs['buy']['symbol']), self.feed.quote(legs['sell']['symbol'])
            lot = self.market.contract(legs['buy']['symbol'])['lot_size']
            amount, min_lots, max_lots = self.sizer()
        except (ValueError, OSError) as error:
            self.last_problem = str(error)
            return
        entry = round(buy['ask'] - sell['bid'], 2)            # real prices: pay the ask, receive the bid
        width = abs(legs['sell']['strike'] - legs['buy']['strike'])
        if not 0 < entry < width:
            return
        lots = int(amount // (entry * lot))
        if max_lots is not None:
            lots = min(lots, max_lots)
        if min_lots is not None:
            lots = max(lots, min_lots)
        lots = max(1, lots)
        quantity = lots * lot
        trade = {'id': 'spread-' + uuid.uuid4().hex, 'state': 'OPEN', 'created': self.clock(), 'kind': spread['kind'], 'side': spread['side'],
                 'legs': {'buy': {**legs['buy'], 'entry': buy['ask']}, 'sell': {**legs['sell'], 'entry': sell['bid']}},
                 'entry': entry, 'quantity': quantity, 'lots': lots, 'lotSize': lot,
                 'maxLoss': round(entry * quantity, 2), 'maxProfit': round((width - entry) * quantity, 2),
                 'breakEven': round(legs['buy']['strike'] + entry if spread['side'] == 'CE' else legs['buy']['strike'] - entry, 2),
                 'underlyingStop': spread.get('underlyingStop'), 'level': spread.get('level'), 'width': width}
        self._save(trade)
        self.last_problem = None
        self._journal('TRADE_OPENED', trade)

    def _manage(self, trade, spot):
        local = datetime.fromtimestamp(self.day_clock(), TZ)
        reason = None
        try:
            buy, sell = self.feed.quote(trade['legs']['buy']['symbol']), self.feed.quote(trade['legs']['sell']['symbol'])
            value = buy['bid'] - sell['ask']             # what closing both legs would bring in now
        except (ValueError, OSError):
            buy = sell = value = None                    # no fresh price: nothing is closed on a guess
        if (local.hour, local.minute) >= FORCED_CLOSE:
            reason = 'SPREAD_END_OF_DAY'
        elif value is not None:
            gain = value - trade['entry']
            if gain >= TARGET_SHARE * (trade['width'] - trade['entry']):
                reason = 'SPREAD_TARGET'
            elif gain <= -STOP_SHARE * trade['entry']:
                reason = 'SPREAD_STOP'
            elif spot is not None and trade.get('underlyingStop') and (
                    (trade['side'] == 'CE' and spot <= trade['underlyingStop']) or (trade['side'] == 'PE' and spot >= trade['underlyingStop'])):
                reason = 'SPREAD_STRUCTURE_BROKEN'
        if trade.get('exitRequested') and value is not None:
            reason = 'SPREAD_MANUAL_EXIT'
        if reason and value is not None:
            self._close(trade, buy, sell, value, reason)
        elif reason == 'SPREAD_END_OF_DAY':
            pass  # no fresh price at the close: _end_old_days marks it as needing a check tomorrow

    def _close(self, trade, buy, sell, value, reason):
        exit_value = max(round(value, 2), MIN_EXIT_VALUE)
        pnl = round((exit_value - trade['entry']) * trade['quantity'], 2)
        legs = {'buy': {**trade['legs']['buy'], 'exit': buy['bid']}, 'sell': {**trade['legs']['sell'], 'exit': sell['ask']}}
        trade.update(state='CLOSED', exit=exit_value, pnl=pnl, legs=legs, closedAt=iso(self.clock()), exitReason=reason,
                     legPnl={'buy': round((buy['bid'] - trade['legs']['buy']['entry']) * trade['quantity'], 2),
                             'sell': round((trade['legs']['sell']['entry'] - sell['ask']) * trade['quantity'], 2)})
        self._save(trade)
        self._journal('TRADE_CLOSED', trade, {'exit': exit_value, 'pnl': pnl, 'grossPnl': pnl, 'status': 'CLOSED', 'closedAt': trade['closedAt'],
                                              'closedBy': 'SERVER_PRACTICE', 'exitReason': reason, 'legPnl': trade['legPnl']})

    def request_exit(self, trade_id):
        """Sell both legs: the next pass closes them together at fresh prices. Never one leg alone."""
        with self.lock:
            trade = next((t for t in self.open_trades() if t['id'] == trade_id), None)
            if not trade:
                raise ValueError('NO_OPEN_SPREAD')
            trade['exitRequested'] = True
            self._save(trade)
            self._manage(trade, None)
            return {'id': trade_id, 'state': next((t['state'] for t in self._rows() if t['id'] == trade_id), 'OPEN')}

    def _end_old_days(self):
        """A spread left over from an earlier day gets no made-up exit price."""
        today = self._today()
        for trade in self.open_trades():
            day = datetime.fromtimestamp(trade['created'], TZ).strftime('%Y-%m-%d')
            if day >= today:
                continue
            trade.update(state='NEEDS_CHECKING', closedAt=iso(self.clock()), exitReason='SPREAD_NOT_CLOSED_SAME_DAY')
            self._save(trade)
            self._queue({'id': 'practice:' + trade['id'] + ':CHECK', 'type': 'POSITION_CHECKPOINT', 'queuedAt': iso(self.clock()),
                                'trade': {'id': 'practice:' + trade['id'], 'strategyFamily': 'SPREAD', 'serverPractice': True, 'needsChecking': True,
                                          'notes': CHECK_NOTE, 'exitReason': 'SPREAD_NOT_CLOSED_SAME_DAY', 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE'}})
