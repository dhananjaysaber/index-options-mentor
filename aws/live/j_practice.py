"""J Strategy practice: one option bought on the four-indicator signal, with pretend money only.

It is kept apart from the real order code on purpose, the same way Spread is. It never talks to FYERS for
orders: it reads fresh prices, keeps its own small record, and writes Journal entries that are clearly marked as
server practice. Real money cannot reach it.

Entry: all four rules pass on the last closed 5-minute candle (see src/engine/jStrategy.js).
Stop and exit: the Supertrend line on the Nifty chart. The line trails the trade. The trade is closed when a closed
candle flips Supertrend against it, or when the live Nifty price touches the trailing line. No fixed profit target.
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
FORCED_CLOSE = (15, 18)      # closed from here, as for the other strategies
COOLDOWN_SECONDS = 900       # after a trade closes, no new J trade for three 5-minute candles
MIN_EXIT_PRICE = 0.05        # the Journal needs a positive exit price
NOTE = 'Server practice: pretend money. No order was sent to FYERS. Result is before charges.'
CHECK_NOTE = ('Server practice, NEEDS CHECKING: this pretend J trade was not closed on the day it was opened. '
              'No exit price or profit and loss is recorded.')


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True)


def iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat().replace('+00:00', 'Z')


class JPractice:
    def __init__(self, file, market, feed, journal, sizer, *, clock=time.time, day_clock=None):
        """sizer() -> (amount, min_lots, max_lots): the Practice settings, read at the moment of each buy."""
        self.file, self.market, self.feed, self.journal, self.sizer = file, market, feed, journal, sizer
        self.clock = clock
        self.day_clock = day_clock or clock
        self.lock = threading.RLock()
        self.signal = None
        self.signal_at = None
        self.last_problem = None
        with self._db() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS j_trades (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS j_settings (id INTEGER PRIMARY KEY CHECK(id=1), auto INTEGER NOT NULL);
                INSERT OR IGNORE INTO j_settings VALUES (1,0);
                CREATE TABLE IF NOT EXISTS j_outbox (id TEXT PRIMARY KEY, payload TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0);''')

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
            return bool(db.execute('SELECT auto FROM j_settings WHERE id=1').fetchone()[0])

    def set_settings(self, payload):
        if not isinstance(payload, dict) or set(payload) - {'jAutoOpen'} or type(payload.get('jAutoOpen')) is not bool:
            raise ValueError('INVALID_SETTINGS')
        with self._db() as db:
            db.execute('UPDATE j_settings SET auto=? WHERE id=1', (int(payload['jAutoOpen']),))
        return {'jAutoOpen': payload['jAutoOpen']}

    # ---- records --------------------------------------------------------------------------
    def _rows(self, state=None):
        with self._db() as db:
            rows = db.execute('SELECT * FROM j_trades' + (' WHERE state=?' if state else '') + ' ORDER BY created', (state,) if state else ()).fetchall()
        return [{**json.loads(r['payload']), 'state': r['state']} for r in rows]

    def _save(self, trade):
        body = {k: v for k, v in trade.items() if k != 'state'}
        with self._db() as db:
            db.execute('INSERT INTO j_trades VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload',
                       (trade['id'], trade['state'], encoded(body), trade['created']))

    def open_trades(self):
        return self._rows('OPEN')

    def _today(self):
        return datetime.fromtimestamp(self.day_clock(), TZ).strftime('%Y-%m-%d')

    def closed_today(self):
        return [t for t in self._rows('CLOSED') + self._rows('NEEDS_CHECKING')
                if t.get('closedAt') and datetime.fromisoformat(t['closedAt'].replace('Z', '+00:00')).astimezone(TZ).strftime('%Y-%m-%d') == self._today()]

    def status(self):
        with self.lock:
            age = None if self.signal_at is None else max(0, round(self.clock() - self.signal_at, 1))
            return {'settings': {'jAutoOpen': self.auto()}, 'signal': self.signal, 'readingAgeSeconds': age, 'problem': self.last_problem,
                    'open': [self._shown(t) for t in self.open_trades()], 'closedToday': self.closed_today()}

    def _shown(self, trade):
        """The open trade with its live price and profit and loss. A missing price shows as None, never a guess."""
        out = dict(trade)
        try:
            quote = self.feed.quote(trade['symbol'])
            out['now'] = {'bid': quote['bid'], 'ask': quote['ask']}
            out['pnl'] = round((quote['bid'] - trade['entry']) * trade['quantity'], 2)
        except (ValueError, KeyError, OSError):
            out['now'] = out['pnl'] = None
        return out

    # ---- journal --------------------------------------------------------------------------
    def _journal(self, kind, trade, extra=None):
        record = {
            'id': 'practice:' + trade['id'], 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE', 'serverPractice': True,
            'brokerOrderPlaced': False, 'entryMethod': 'MANUAL' if trade.get('manual') else 'AUTO', 'initiatedBy': 'USER' if trade.get('manual') else 'MENTOR', 'strategyFamily': 'J', 'strategyTier': 'J', 'strategyTierLabel': 'J Strategy',
            'side': trade['side'], 'optionType': trade['side'], 'symbol': trade['symbol'], 'strike': trade['strike'],
            'quantity': trade['quantity'], 'lots': trade['lots'], 'lotSize': trade['lotSize'], 'entry': trade['entry'],
            'jStop': trade.get('startStop', trade.get('stop')), 'jReadings': trade.get('readings'), 'signalCandle': trade.get('signalCandle'),
            'openedAt': iso(trade['created']), 'status': 'OPEN', 'notes': NOTE, 'rulesFollowed': 'J Strategy · 4 conditions',
            **(extra or {})}
        self._queue({'id': 'practice:' + trade['id'] + ':' + kind, 'type': kind, 'queuedAt': iso(self.clock()), 'trade': record})

    def _queue(self, event):
        # Saved first, delivered after: a Journal that is briefly down never loses a J record.
        with self._db() as db:
            db.execute('INSERT OR IGNORE INTO j_outbox(id,payload) VALUES (?,?)', (event['id'], encoded(event)))

    def _drain(self):
        with self._db() as db:
            waiting = db.execute('SELECT id,payload FROM j_outbox WHERE delivered=0 ORDER BY rowid').fetchall()
        for row in waiting:
            result = self.journal.event(json.loads(row['payload']))
            if not isinstance(result, dict) or result.get('ok') is not True:
                raise ValueError('JOURNAL_NOT_ACKNOWLEDGED')
            with self._db() as db:
                db.execute('UPDATE j_outbox SET delivered=1 WHERE id=?', (row['id'],))

    # ---- one pass -------------------------------------------------------------------------
    def cycle(self):
        with self.lock:
            self._end_old_days()
            try:
                data = self.market.current()
            except ValueError:
                data = None
            j = data.get('j') if data else None
            self.signal = self._trim(j)
            if data:
                self.signal_at = self.clock()
            symbols = {t['symbol'] for t in self.open_trades()}
            if j and j.get('plan'):
                symbols.add(j['plan']['option']['symbol'])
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
                self._manage(trade, j, spot)
            if self.auto() and j and j.get('eligible') and not self.open_trades() and self.market.session_open() and self._may_enter(j):
                self._open(j)
            try:
                self._drain()
            except (ValueError, OSError):
                self.last_problem = 'JOURNAL_NOT_REACHED_WILL_RETRY'

    @staticmethod
    def _trim(j):
        """What the app needs to draw the page. Candle rows and option chains are not sent."""
        if not isinstance(j, dict):
            return None
        return {k: j.get(k) for k in ('state', 'side', 'score', 'eligible', 'reasons', 'readings', 'call', 'put', 'plan', 'candleTime', 'close', 'generatedAt')}

    def _may_enter(self, j):
        """One trade per signal candle, and a short pause after any J trade closes."""
        today = self._today()
        for trade in self._rows():
            if datetime.fromtimestamp(trade['created'], TZ).strftime('%Y-%m-%d') != today:
                continue
            if trade.get('signalCandle') == j.get('candleTime'):
                return False
            if trade.get('closedAtStamp') and self.clock() - trade['closedAtStamp'] < COOLDOWN_SECONDS:
                return False
        return True

    def _size(self, plan, amount=None):
        """The buy price (the ask), the lot size and the lots for the chosen amount. Raises ValueError/OSError without a fresh price."""
        quote = self.feed.quote(plan['option']['symbol'])
        lot = self.market.contract(plan['option']['symbol'])['lot_size']
        saved, min_lots, max_lots = self.sizer()
        amount = saved if amount is None else amount
        entry = float(quote['ask'])                 # a real buyer pays the ask
        if not entry > 0:
            raise ValueError('PRICE_NOT_AVAILABLE')
        lots = int(amount // (entry * lot))
        if max_lots is not None:
            lots = min(lots, max_lots)
        if min_lots is not None:
            lots = max(lots, min_lots)
        return entry, lot, max(1, lots)

    def _ready_plan(self):
        j = self.signal
        if not j or not j.get('eligible') or not j.get('plan'):
            raise ValueError('MENTOR_ENTRY_NOT_READY')
        if not self.market.session_open():
            raise ValueError('ENTRY_SESSION_CLOSED')
        return j

    def preview(self, amount):
        """What a Buy tap would ask for now. Saves nothing. Same answer shape as the other strategies' preview."""
        try:
            with self.lock:
                if self.open_trades():
                    raise ValueError('STRATEGY_POSITION_ALREADY_ACTIVE')
                plan = self._ready_plan()['plan']
                entry, lot, lots = self._size(plan, amount)
                return {'available': True, 'symbol': plan['option']['symbol'], 'quantity': lots * lot, 'lots': lots, 'buyPrice': entry,
                        'premiumCost': round(entry * lot * lots, 2), 'feeReserve': 0, 'initialStop': None}
        except (ValueError, OSError, KeyError) as error:
            text = str(error)
            return {'available': False, 'reason': text if text.isupper() else 'PRICE_NOT_AVAILABLE'}

    def manual_buy(self, intent_id, symbol, quantity, max_price, amount):
        """One tap, one practice trade, at most once per tap. A ValueError means nothing was bought."""
        with self.lock:
            if str(uuid.UUID(intent_id)) != intent_id:
                raise ValueError('INVALID_INTENT_ID')
            trade_id = 'j-' + intent_id
            prior = next((t for t in self._rows() if t['id'] == trade_id), None)
            if prior:
                return {'id': trade_id, 'state': 'MANAGING' if prior['state'] == 'OPEN' else prior['state'], 'duplicate': True}
            if self.open_trades():
                raise ValueError('STRATEGY_POSITION_ALREADY_ACTIVE')
            j = self._ready_plan()
            plan = j['plan']
            if plan['option']['symbol'] != symbol:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            try:
                entry, lot, lots = self._size(plan, amount)
            except (ValueError, OSError):
                raise ValueError('PRICE_NOT_AVAILABLE') from None
            if entry > float(max_price) * 1.01:
                raise ValueError('PRICE_MOVED_REFRESH_PLAN')
            if quantity != lots * lot:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            self._open(j, trade_id=trade_id, amount=amount, manual=True)
            return {'id': trade_id, 'state': 'MANAGING'}

    def _open(self, j, trade_id=None, amount=None, manual=False):
        plan = j['plan']
        try:
            entry, lot, lots = self._size(plan, amount)
        except (ValueError, OSError) as error:
            self.last_problem = str(error)
            return
        trade = {'id': trade_id or 'j-' + uuid.uuid4().hex, 'manual': manual, 'state': 'OPEN', 'created': self.clock(), 'side': plan['side'],
                 'symbol': plan['option']['symbol'], 'strike': plan['option']['strike'], 'entry': round(entry, 2),
                 'quantity': lots * lot, 'lots': lots, 'lotSize': lot, 'stop': plan['stop'], 'startStop': plan['stop'],
                 'signalCandle': plan['signalCandle'], 'readings': j.get('readings')}
        self._save(trade)
        self.last_problem = None
        self._journal('TRADE_OPENED', trade)

    def _manage(self, trade, j, spot):
        local = datetime.fromtimestamp(self.day_clock(), TZ)
        side = trade['side']
        trail = ((j or {}).get('trail') or {}).get(side)
        if trail and trail.get('candleTime', 0) > trade['signalCandle'] and trail.get('line') is not None:
            # The line only ever moves with the trade: down for a put, up for a call.
            line = trail['line']
            moved = min(trade['stop'], line) if side == 'PE' else max(trade['stop'], line)
            if moved != trade['stop']:
                trade['stop'] = moved
                self._save(trade)
        bid = None
        try:
            bid = float(self.feed.quote(trade['symbol'])['bid'])
        except (ValueError, OSError, KeyError, TypeError):
            bid = None                               # no fresh price: nothing is recorded or closed on a guess
        if bid is not None:
            self._track(trade, round((bid - trade['entry']) * trade['quantity'], 2), spot)
        reason = None
        if (local.hour, local.minute) >= FORCED_CLOSE:
            reason = 'J_END_OF_DAY'
        elif trail and trail.get('candleTime', 0) > trade['signalCandle'] and trail.get('flipped'):
            reason = 'J_SUPERTREND_FLIP'
        elif spot is not None and ((side == 'CE' and spot <= trade['stop']) or (side == 'PE' and spot >= trade['stop'])):
            reason = 'J_STOP'
        if trade.get('exitRequested'):
            reason = 'J_MANUAL_EXIT'
        if not reason:
            if 'triggerAt' in trade:                  # the price came back: it was not a real exit moment
                for key in ('triggerAt', 'triggerNifty', 'triggerStop', 'triggerReason'):
                    trade.pop(key, None)
                self._save(trade)
            return
        if 'triggerAt' not in trade and reason != 'J_MANUAL_EXIT':
            # The first moment the exit rule was met, kept even if the sale has to wait for a fresh price.
            trade.update(triggerAt=iso(self.clock()), triggerNifty=spot, triggerStop=trade['stop'], triggerReason=reason)
            self._save(trade)
        if bid is None:
            return                                   # no fresh price: nothing is closed on a guess
        self._close(trade, bid, reason, spot)

    def _track(self, trade, pnl_now, spot):
        """Best and worst profit while the trade was open, with the time and Nifty level of the best."""
        changed = False
        if pnl_now > trade.get('peakUnrealizedPnl', 0):
            trade.update(peakUnrealizedPnl=pnl_now, peakAt=iso(self.clock()), peakNifty=spot)
            changed = True
        if pnl_now < trade.get('worstUnrealizedPnl', 0):
            trade.update(worstUnrealizedPnl=pnl_now, worstAt=iso(self.clock()))
            changed = True
        if changed:
            self._save(trade)

    def _close(self, trade, bid, reason, spot=None):
        exit_price = max(round(bid, 2), MIN_EXIT_PRICE)
        pnl = round((exit_price - trade['entry']) * trade['quantity'], 2)
        peak = trade.get('peakUnrealizedPnl', 0)
        evidence = {'exitNifty': spot, 'jStopAtExit': trade['stop'], 'stopTouchedAt': trade.get('triggerAt'), 'stopTouchedNifty': trade.get('triggerNifty'),
                    'peakUnrealizedPnl': peak, 'peakAt': trade.get('peakAt'), 'peakNifty': trade.get('peakNifty'),
                    'worstUnrealizedPnl': trade.get('worstUnrealizedPnl', 0), 'maxProfitGivebackPnl': round(max(0, peak - pnl), 2) if peak > 0 else 0}
        trade.update(state='CLOSED', exit=exit_price, pnl=pnl, closedAt=iso(self.clock()), closedAtStamp=self.clock(), exitReason=reason, **evidence)
        self._save(trade)
        self._journal('TRADE_CLOSED', trade, {'exit': exit_price, 'pnl': pnl, 'grossPnl': pnl, 'status': 'CLOSED', 'closedAt': trade['closedAt'],
                                              'closedBy': 'SERVER_PRACTICE', 'exitReason': reason, **evidence})

    def request_exit(self, trade_id):
        """Sell now: the next pass (or this one, if a fresh price is there) closes it at the bid."""
        with self.lock:
            trade = next((t for t in self.open_trades() if t['id'] == trade_id), None)
            if not trade:
                raise ValueError('NO_OPEN_J_TRADE')
            trade['exitRequested'] = True
            self._save(trade)
            self._manage(trade, None, None)
            return {'id': trade_id, 'state': next((t['state'] for t in self._rows() if t['id'] == trade_id), 'OPEN')}

    def _end_old_days(self):
        """A J trade left over from an earlier day gets no made-up exit price."""
        today = self._today()
        for trade in self.open_trades():
            day = datetime.fromtimestamp(trade['created'], TZ).strftime('%Y-%m-%d')
            if day >= today:
                continue
            trade.update(state='NEEDS_CHECKING', closedAt=iso(self.clock()), exitReason='J_NOT_CLOSED_SAME_DAY')
            self._save(trade)
            self._queue({'id': 'practice:' + trade['id'] + ':CHECK', 'type': 'POSITION_CHECKPOINT', 'queuedAt': iso(self.clock()),
                         'trade': {'id': 'practice:' + trade['id'], 'strategyFamily': 'J', 'serverPractice': True, 'needsChecking': True,
                                   'notes': CHECK_NOTE, 'exitReason': 'J_NOT_CLOSED_SAME_DAY', 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE'}})
