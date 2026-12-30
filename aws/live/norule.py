"""No Rule practice: pretend trades the owner opens and closes by hand. There are no entry rules.

It is kept apart from the real order code on purpose, the same way Spread and J are. It never talks to FYERS for
orders and never writes to the Journal: it has its own small record, its own history and its own numbers, so these
trades never appear in Positions or the Journal. Real money cannot reach it.

Contract: the option nearest the Nifty price on each side (see src/engine/noRuleStrategy.js), priced on a real bid and ask.
Buy at the ask, sell at the bid. Any number of trades can be open. Every open trade is sold from 3:15 pm.
To stay light on the server it asks for no extra FYERS data: it reads what the market loop already holds, and it only
watches live prices while a trade is open or the app asked for its status in the last half minute.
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
FORCED_CLOSE = (15, 15)       # every open No Rule trade is sold from here
WATCH_SECONDS = 30            # the app counts as open for this long after it last asked for the status
CHECK_SECONDS = 5             # how often an idle pass looks at the saved trades
MIN_EXIT_PRICE = 0.05
HISTORY_LIMIT = 500
SIDES = ('CE', 'PE')


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True)


def iso(stamp):
    return datetime.fromtimestamp(stamp, timezone.utc).isoformat().replace('+00:00', 'Z')


class NoRulePractice:
    def __init__(self, file, market, feed, sizer, *, clock=time.time, day_clock=None):
        """sizer() -> (amount, min_lots, max_lots): the Practice settings, read at the moment of each buy."""
        self.file, self.market, self.feed, self.sizer = file, market, feed, sizer
        self.clock = clock
        self.day_clock = day_clock or clock
        self.lock = threading.RLock()
        self.viewed_at = None
        self.next_check = 0
        self.last_problem = None
        with self._db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS norule_trades (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL)')

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.file, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    # ---- records --------------------------------------------------------------------------
    def _rows(self, state=None):
        with self._db() as db:
            rows = db.execute('SELECT * FROM norule_trades' + (' WHERE state=?' if state else '') + ' ORDER BY created', (state,) if state else ()).fetchall()
        return [{**json.loads(r['payload']), 'state': r['state']} for r in rows]

    def _save(self, trade):
        body = {k: v for k, v in trade.items() if k != 'state'}
        with self._db() as db:
            db.execute('INSERT INTO norule_trades VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload',
                       (trade['id'], trade['state'], encoded(body), trade['created']))

    def open_trades(self):
        return self._rows('OPEN')

    def _day(self, stamp):
        return datetime.fromtimestamp(stamp, TZ).strftime('%Y-%m-%d')

    def _today(self):
        return self._day(self.day_clock())

    def _closed_day(self, trade):
        return self._day(datetime.fromisoformat(trade['closedAt'].replace('Z', '+00:00')).timestamp())

    def closed_today(self):
        today = self._today()
        return [t for t in self._rows('CLOSED') + self._rows('NEEDS_CHECKING') if t.get('closedAt') and self._closed_day(t) == today]

    def history(self):
        """Closed trades of every day, newest first. Compact rows only; a trade that was never closed has no result and is left out."""
        rows = [t for t in self._rows('CLOSED') if t.get('closedAt') and t.get('pnl') is not None]
        rows.sort(key=lambda t: t.get('closedAtStamp', 0), reverse=True)
        keep = ('id', 'symbol', 'side', 'strike', 'quantity', 'lots', 'entry', 'exit', 'pnl', 'openedAt', 'closedAt', 'exitReason')
        return [{k: t.get(k) for k in keep} for t in rows[:HISTORY_LIMIT]]

    # ---- what the page sees ---------------------------------------------------------------
    def _picks(self):
        """The two contracts nearest the Nifty price, with the lots, quantity and cost for the Practice amount. A missing price shows as None."""
        try:
            data = self.market.current()
        except ValueError:
            return {'CE': None, 'PE': None}, None
        spot = None
        try:
            spot = float(data['snapshot']['market']['spot'])
        except (KeyError, TypeError, ValueError):
            pass
        found = data.get('noRule') if isinstance(data.get('noRule'), dict) else {}
        picks = {}
        for side in SIDES:
            pick = found.get(side)
            if not isinstance(pick, dict) or not pick.get('symbol'):
                picks[side] = None
                continue
            try:
                lot = self.market.contract(pick['symbol'])['lot_size']
                saved, low, high = self.sizer()
                ask = float(pick['ask'])
                lots = int(saved // (ask * lot))
                if high is not None:
                    lots = min(lots, high)
                if low is not None:
                    lots = max(lots, low)
                lots = max(1, lots)
                picks[side] = {'symbol': pick['symbol'], 'strike': pick['strike'], 'side': side, 'price': ask, 'lotSize': lot, 'lots': lots,
                               'quantity': lots * lot, 'cost': round(ask * lot * lots, 2)}
            except (ValueError, OSError, KeyError, TypeError):
                picks[side] = None
        return picks, spot

    def status(self):
        with self.lock:
            self.viewed_at = self.clock()
            picks, spot = self._picks()
            return {'picks': picks, 'nifty': spot, 'problem': self.last_problem,
                    'open': [self._shown(t) for t in self.open_trades()], 'closedToday': self.closed_today()}

    def _shown(self, trade):
        """The open trade with its live price and profit and loss. A missing price shows as None, never a guess."""
        out = dict(trade)
        try:
            quote = self.feed.quote(trade['symbol'])
            out['now'] = {'bid': quote['bid'], 'ask': quote['ask']}
            out['lastPrice'] = quote['bid']
            out['pnl'] = round((quote['bid'] - trade['entry']) * trade['quantity'], 2)
        except (ValueError, KeyError, OSError, TypeError):
            out['now'] = out['lastPrice'] = out['pnl'] = None
        return out

    # ---- buying and selling ---------------------------------------------------------------
    def manual_buy(self, intent_id, symbol, quantity, max_price, amount):
        """One tap, one practice trade, at most once per tap. A ValueError means nothing was bought."""
        with self.lock:
            try:
                valid = str(uuid.UUID(intent_id)) == intent_id
            except (ValueError, AttributeError, TypeError):
                valid = False
            if not valid:
                raise ValueError('INVALID_INTENT_ID')
            trade_id = 'nr-' + intent_id
            prior = next((t for t in self._rows() if t['id'] == trade_id), None)
            if prior:
                return {'id': trade_id, 'state': 'MANAGING' if prior['state'] == 'OPEN' else prior['state'], 'duplicate': True}
            if not self.market.session_open():
                raise ValueError('ENTRY_SESSION_CLOSED')
            picks, spot = self._picks()
            pick = next((p for p in picks.values() if p and p['symbol'] == symbol), None)
            if not pick:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            try:
                quote = self.feed.quote(symbol)
                entry = float(quote['ask'])             # a real buyer pays the ask
            except (ValueError, OSError, KeyError, TypeError):
                raise ValueError('PRICE_NOT_AVAILABLE') from None
            if not entry > 0:
                raise ValueError('PRICE_NOT_AVAILABLE')
            if entry > float(max_price) * 1.01:
                raise ValueError('PRICE_MOVED_REFRESH_PLAN')
            if quantity != pick['quantity']:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            trade = {'id': trade_id, 'state': 'OPEN', 'created': self.clock(), 'side': pick['side'], 'symbol': symbol, 'strike': pick['strike'],
                     'entry': round(entry, 2), 'quantity': pick['quantity'], 'lots': pick['lots'], 'lotSize': pick['lotSize'],
                     'openedAt': iso(self.clock()), 'niftyAtEntry': spot}
            self._save(trade)
            self.last_problem = None
            try:
                self.feed.subscriptions({t['symbol'] for t in self.open_trades()})
            except Exception:
                pass
            return {'id': trade_id, 'state': 'MANAGING'}

    def request_exit(self, trade_id):
        """Sell now: closed at the bid in this pass if a fresh price is there, otherwise on the next one."""
        with self.lock:
            trade = next((t for t in self.open_trades() if t['id'] == trade_id), None)
            if not trade:
                raise ValueError('NO_OPEN_NO_RULE_TRADE')
            trade['exitRequested'] = True
            self._save(trade)
            self._manage(trade)
            return {'id': trade_id, 'state': next((t['state'] for t in self._rows() if t['id'] == trade_id), 'OPEN')}

    # ---- one pass -------------------------------------------------------------------------
    def cycle(self):
        with self.lock:
            now = self.clock()
            opened = self.viewed_at is not None and now - self.viewed_at < WATCH_SECONDS
            if now < self.next_check and not opened:
                return                                    # idle and unwatched: nothing to read or save
            self.next_check = now + CHECK_SECONDS
            self._end_old_days()
            trades = self.open_trades()
            symbols = {t['symbol'] for t in trades}
            if opened:
                picks, _ = self._picks()
                symbols |= {p['symbol'] for p in picks.values() if p}
            if symbols or trades:
                try:
                    self.feed.subscriptions(symbols)
                except Exception:
                    pass
            for trade in trades:
                self._manage(trade)

    def _manage(self, trade):
        local = datetime.fromtimestamp(self.day_clock(), TZ)
        bid = None
        try:
            bid = float(self.feed.quote(trade['symbol'])['bid'])
        except (ValueError, OSError, KeyError, TypeError):
            bid = None                                  # no fresh price: nothing is recorded or closed on a guess
        if bid is not None:
            self._track(trade, round((bid - trade['entry']) * trade['quantity'], 2))
        reason = None
        if (local.hour, local.minute) >= FORCED_CLOSE:
            reason = 'NO_RULE_END_OF_DAY'
        if trade.get('exitRequested'):
            reason = 'NO_RULE_MANUAL_EXIT'
        if reason and bid is not None:
            self._close(trade, bid, reason)

    def _track(self, trade, pnl_now):
        """Best and worst profit while the trade was open."""
        changed = False
        if pnl_now > trade.get('peakUnrealizedPnl', 0):
            trade.update(peakUnrealizedPnl=pnl_now, peakAt=iso(self.clock()))
            changed = True
        if pnl_now < trade.get('worstUnrealizedPnl', 0):
            trade.update(worstUnrealizedPnl=pnl_now, worstAt=iso(self.clock()))
            changed = True
        if changed:
            self._save(trade)

    def _close(self, trade, bid, reason):
        exit_price = max(round(bid, 2), MIN_EXIT_PRICE)
        pnl = round((exit_price - trade['entry']) * trade['quantity'], 2)
        trade.update(state='CLOSED', exit=exit_price, pnl=pnl, closedAt=iso(self.clock()), closedAtStamp=self.clock(), exitReason=reason)
        self._save(trade)

    def _end_old_days(self):
        """A trade left over from an earlier day gets no made-up exit price."""
        today = self._today()
        for trade in self.open_trades():
            if self._day(trade['created']) >= today:
                continue
            trade.update(state='NEEDS_CHECKING', closedAt=iso(self.clock()), exitReason='NO_RULE_NOT_CLOSED_SAME_DAY')
            self._save(trade)
