"""Spread practice: a bull call spread or a bear put spread, with pretend money only.

The strategy reads the market state, builds the spread that fits (up: bull call, down: bear put, choppy or
unclear: nothing), prices both legs on the real buy and sell prices, and only takes a pair that pays at least the
reward the person asked for. Every trade has a known most-it-can-lose. A confirmed turn closes the spread that is
now against us and, if flips are left, opens the opposite one. The person sets the limits; they never live in code.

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
FORCED_CLOSE = (15, 18)      # both legs are closed from here at the latest, as for the other strategies
DEFAULT_LIMITS = {'riskPerTrade': 3200, 'minRewardRisk': 2.0, 'flipsPerDay': 2, 'dailyLossLimit': 10000,
                  'noNewAfter': 14 * 60 + 30, 'closeAllBy': 15 * 60 + 15}   # times are minutes after midnight, India time
CONFIRM_SECONDS = 60         # a spread must stay ready this long before it is bought automatically, or before a turn closes the open one
REENTRY_PAUSE = 900          # the same kind of spread is not bought again within 15 minutes of its last close
LOG_KEEP_DAYS = 30
KINDS = ('BULL_CALL_SPREAD', 'BEAR_PUT_SPREAD')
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
        self.proposal = None
        self.blocked = None
        self.ready_since = {}      # kind -> when it first became ready; kept in memory, a restart simply starts the wait again
        self.last_log_minute = None
        with self._db() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS spread_trades (id TEXT PRIMARY KEY, state TEXT NOT NULL, payload TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS spread_settings (id INTEGER PRIMARY KEY CHECK(id=1), auto INTEGER NOT NULL);
                INSERT OR IGNORE INTO spread_settings VALUES (1,0);
                CREATE TABLE IF NOT EXISTS spread_limits (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS spread_log (minute INTEGER PRIMARY KEY, day TEXT NOT NULL, payload TEXT NOT NULL);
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

    # ---- limits ---------------------------------------------------------------------------
    def limits(self):
        with self._db() as db:
            row = db.execute('SELECT payload FROM spread_limits WHERE id=1').fetchone()
        saved = json.loads(row['payload']) if row else {}
        return {**DEFAULT_LIMITS, **{k: v for k, v in saved.items() if k in DEFAULT_LIMITS}}

    def set_limits(self, changes):
        """Only the six named limits, each a sensible number. A bad value changes nothing."""
        if not isinstance(changes, dict) or not changes or set(changes) - set(DEFAULT_LIMITS):
            raise ValueError('INVALID_SETTINGS')
        bounds = {'riskPerTrade': (500, 100000), 'minRewardRisk': (1, 5), 'flipsPerDay': (0, 10), 'dailyLossLimit': (500, 500000),
                  'noNewAfter': (9 * 60 + 30, 15 * 60), 'closeAllBy': (9 * 60 + 30, FORCED_CLOSE[0] * 60 + FORCED_CLOSE[1])}
        for key, value in changes.items():
            if type(value) not in (int, float) or isinstance(value, bool) or value != value or not bounds[key][0] <= value <= bounds[key][1]:
                raise ValueError('INVALID_SETTINGS')
            if key == 'flipsPerDay' and value != int(value):
                raise ValueError('INVALID_SETTINGS')
        merged = {**self.limits(), **changes}
        if merged['noNewAfter'] >= merged['closeAllBy']:
            raise ValueError('INVALID_SETTINGS')
        with self._db() as db:
            db.execute('INSERT INTO spread_limits VALUES (1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload', (encoded(merged),))
        return merged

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
            open_now = [self._shown(t) for t in self.open_trades()]
            closed = self.closed_today()
            realized = round(sum(t.get('pnl') or 0 for t in closed), 2)
            floating = round(sum(((t.get('pnl') or {}).get('combined') or 0) for t in open_now), 2)
            signal = self.signal or {}
            return {'settings': {'spreadAutoOpen': self.auto(), **{'spread' + k[0].upper() + k[1:]: v for k, v in self.limits().items()}},
                    'signal': self.signal, 'problem': self.last_problem, 'marketState': signal.get('marketState'),
                    'proposal': self.proposal, 'blocked': self.blocked, 'reasons': signal.get('reasons') or [],
                    'dayResult': round(realized + floating, 2), 'realized': realized,
                    'flips': self._flips(), 'tradesToday': len(self._today_trades()),
                    'open': open_now, 'closedToday': closed}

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
            **{k: trade[k] for k in ('spotAtEntry', 'level', 'underlyingStop', 'rewardRisk', 'width') if trade.get(k) is not None},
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

    # ---- what to buy ----------------------------------------------------------------------
    def _pick(self, spread, limits):
        """The first listed pair (nearest the money first) that pays at least the reward : risk the person set."""
        if not spread or not spread.get('eligible'):
            return None
        for pair in spread.get('candidates') or []:
            if pair['ratio'] >= limits['minRewardRisk']:
                return pair
        return None

    def _plan(self, spread, limits, pair):
        """Turn a pair into a proposal: lots sized so the most it can lose stays inside the risk limit. None when not even one lot fits."""
        lot = self.market.contract(pair['buy']['symbol'])['lot_size']
        _, _, max_lots = self.sizer()
        lots = int(limits['riskPerTrade'] // (pair['debit'] * lot))
        if max_lots is not None:
            lots = min(lots, max_lots)
        if lots < 1:
            return None
        quantity = lots * lot
        return {'kind': spread['kind'], 'side': spread['side'], 'buy': pair['buy'], 'sell': pair['sell'], 'debit': pair['debit'], 'width': pair['width'],
                'ratio': pair['ratio'], 'lots': lots, 'lotSize': lot, 'quantity': quantity, 'maxLoss': round(pair['debit'] * quantity, 2),
                'maxProfit': round((pair['width'] - pair['debit']) * quantity, 2), 'breakEven': pair['breakEven']}

    def _today_trades(self):
        today = self._today()
        return [t for t in self._rows() if datetime.fromtimestamp(t['created'], TZ).strftime('%Y-%m-%d') == today]

    def _flips(self):
        """A flip is a trade that is the opposite kind of the one before it today."""
        trades = self._today_trades()
        return sum(1 for before, after in zip(trades, trades[1:]) if before['kind'] != after['kind'])

    def _minute_of_day(self):
        local = datetime.fromtimestamp(self.day_clock(), TZ)
        return local.hour * 60 + local.minute

    def _realized_today(self):
        return round(sum(t.get('pnl') or 0 for t in self.closed_today()), 2)

    def _entry_state(self, spread, limits):
        """(proposal, reason). A reason is a plain code saying why nothing may be bought now. Never a guess."""
        pair = self._pick(spread, limits) if spread else None
        proposal = None
        problem = None
        if pair:
            try:
                proposal = self._plan(spread, limits, pair)
            except (ValueError, OSError, KeyError):
                proposal = None
            if proposal is None:
                problem = 'RISK_BUDGET_TOO_SMALL'
        trades = self._today_trades()
        if not self.market.session_open() or self._minute_of_day() >= limits['noNewAfter']:
            return proposal, 'OUTSIDE_TRADING_WINDOW'
        if proposal and any(t['legs']['buy']['symbol'] == proposal['buy']['symbol'] and t['legs']['sell']['symbol'] == proposal['sell']['symbol']
                            for t in self.open_trades()):
            return proposal, 'SPREAD_PAIR_ALREADY_OPEN'   # several spreads may be open together, never the same strike pair twice
        if self._realized_today() <= -limits['dailyLossLimit']:
            return proposal, 'DAILY_LOSS_LIMIT_REACHED'
        if not spread or not spread.get('eligible'):
            return proposal, 'NO_TRADE_PROPOSED'
        if not pair:
            return proposal, 'REWARD_RISK_TOO_LOW'
        if problem:
            return proposal, problem
        if len(trades) >= limits['flipsPerDay'] + 1:
            return proposal, 'NO_FLIPS_LEFT'
        last_same = [t for t in self._rows() if t['kind'] == spread['kind'] and t.get('closedAt')]
        if last_same and self.clock() - max(datetime.fromisoformat(t['closedAt'].replace('Z', '+00:00')).timestamp() for t in last_same) < REENTRY_PAUSE \
                and datetime.fromtimestamp(last_same[-1]['created'], TZ).strftime('%Y-%m-%d') == self._today():
            return proposal, 'SAME_SIDE_PAUSE'
        return proposal, None

    def _track(self, spread):
        """When did this kind first become ready, without a break? Anything else ready is forgotten."""
        kind = spread.get('kind') if spread and spread.get('eligible') else None
        self.ready_since = {kind: self.ready_since.get(kind, self.clock())} if kind else {}

    def _confirmed(self, kind):
        since = self.ready_since.get(kind)
        return since is not None and self.clock() - since >= CONFIRM_SECONDS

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
            limits = self.limits()
            self._track(spread)
            symbols = set()
            for t in self.open_trades():
                symbols |= {t['legs']['buy']['symbol'], t['legs']['sell']['symbol']}
            pair = self._pick(spread, limits)
            if pair:
                symbols |= {pair['buy']['symbol'], pair['sell']['symbol']}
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
                turned = bool(spread and spread.get('eligible') and spread.get('kind') != trade['kind'] and self._confirmed(spread['kind']))
                self._manage(trade, spot, limits, turned)
            self.proposal, self.blocked = self._entry_state(spread, limits)
            if self.auto() and self.proposal and not self.blocked and self._confirmed(spread['kind']):
                self._open(self.proposal, limits)
            self._log(spread)
            try:
                self._drain()
            except (ValueError, OSError):
                self.last_problem = 'JOURNAL_NOT_REACHED_WILL_RETRY'

    def _log(self, spread):
        """One short row a minute while the market is open, so a few weeks later the reasons can be counted."""
        minute = int(self.clock() // 60)
        if minute == self.last_log_minute or not self.market.session_open():
            return
        self.last_log_minute = minute
        spread = spread or {}
        ratios = [c['ratio'] for c in spread.get('candidates') or []]
        row = {'state': spread.get('marketState'), 'kind': spread.get('kind'), 'eligible': bool(spread.get('eligible')), 'rules': spread.get('rules'),
               'observed': spread.get('observed'), 'volumeRatio': spread.get('volumeRatio'), 'pairs': len(ratios), 'bestRatio': max(ratios) if ratios else None,
               'blocked': self.blocked, 'proposal': bool(self.proposal), 'open': bool(self.open_trades())}
        try:
            with self._db() as db:
                db.execute('INSERT OR REPLACE INTO spread_log VALUES (?,?,?)', (minute, self._today(), encoded(row)))
                if minute % 60 == 0:
                    keep = datetime.fromtimestamp(self.day_clock() - LOG_KEEP_DAYS * 86400, TZ).strftime('%Y-%m-%d')
                    db.execute('DELETE FROM spread_log WHERE day<?', (keep,))
        except sqlite3.Error:
            pass  # the record is a help, never a reason to stop trading

    def _open(self, proposal, limits, trade_id=None, manual=False):
        """Re-price both legs from the live feed. The trade is only made if it still pays the reward : risk asked for."""
        legs = proposal
        try:
            buy, sell = self.feed.quote(legs['buy']['symbol']), self.feed.quote(legs['sell']['symbol'])
            lot = self.market.contract(legs['buy']['symbol'])['lot_size']
            _, _, max_lots = self.sizer()
        except (ValueError, OSError) as error:
            self.last_problem = str(error)
            return self._refuse('PRICE_NOT_AVAILABLE', manual)
        entry = round(buy['ask'] - sell['bid'], 2)            # real prices: pay the ask, receive the bid
        width = abs(legs['sell']['strike'] - legs['buy']['strike'])
        if not 0 < entry < width:
            return self._refuse('PRICE_MOVED_REFRESH_PLAN', manual)
        if (width - entry) / entry < limits['minRewardRisk'] - 1e-9:
            self.blocked = 'REWARD_RISK_TOO_LOW'
            return self._refuse('REWARD_RISK_TOO_LOW', manual)
        lots = int(limits['riskPerTrade'] // (entry * lot))
        if max_lots is not None:
            lots = min(lots, max_lots)
        if lots < 1:
            self.blocked = 'RISK_BUDGET_TOO_SMALL'
            return self._refuse('RISK_BUDGET_TOO_SMALL', manual)
        quantity = lots * lot
        signal = self.signal or {}
        try:
            spot_now = float(self.market.current()['snapshot']['market']['spot'])
        except (KeyError, TypeError, ValueError):
            spot_now = None
        trade = {'id': trade_id or 'spread-' + uuid.uuid4().hex, 'manual': manual, 'state': 'OPEN', 'created': self.clock(), 'kind': legs['kind'], 'side': legs['side'],
                 'legs': {'buy': {**legs['buy'], 'entry': buy['ask']}, 'sell': {**legs['sell'], 'entry': sell['bid']}},
                 'entry': entry, 'quantity': quantity, 'lots': lots, 'lotSize': lot,
                 'maxLoss': round(entry * quantity, 2), 'maxProfit': round((width - entry) * quantity, 2),
                 'rewardRisk': round((width - entry) / entry, 2), 'riskLimit': limits['riskPerTrade'],
                 'breakEven': round(legs['buy']['strike'] + entry if legs['side'] == 'CE' else legs['buy']['strike'] - entry, 2),
                 'underlyingStop': signal.get('underlyingStop'), 'level': signal.get('level'), 'width': width, 'spotAtEntry': spot_now}
        self._save(trade)
        self.last_problem = None
        self._journal('TRADE_OPENED', trade)
        return trade

    @staticmethod
    def _refuse(code, manual):
        """A tapped buy says why nothing was bought; the automatic path just waits for the next pass."""
        if manual:
            raise ValueError(code)
        return None

    def manual_buy(self, intent_id, symbol, quantity, max_price, amount):
        """One tap, one practice spread, at most once per tap. A ValueError means nothing was bought."""
        with self.lock:
            if str(uuid.UUID(intent_id)) != intent_id:
                raise ValueError('INVALID_INTENT_ID')
            trade_id = 'spread-' + intent_id
            prior = next((t for t in self._rows() if t['id'] == trade_id), None)
            if prior:
                return {'id': trade_id, 'state': 'MANAGING' if prior['state'] == 'OPEN' else prior['state'], 'duplicate': True}
            limits = self.limits()
            try:
                data = self.market.current()
            except ValueError:
                raise ValueError('MARKET_DATA_NOT_READY') from None
            spread = data.get('spread') if data else None
            self.signal = spread
            proposal, blocked = self._entry_state(spread, limits)
            if blocked:
                raise ValueError(blocked)
            if proposal['buy']['symbol'] != symbol:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            if quantity != proposal['quantity']:
                raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
            if proposal['debit'] > float(max_price) * 1.01:
                raise ValueError('PRICE_MOVED_REFRESH_PLAN')
            self._open(proposal, limits, trade_id=trade_id, manual=True)
            return {'id': trade_id, 'state': 'MANAGING'}

    def _manage(self, trade, spot, limits=None, turned=False):
        local = datetime.fromtimestamp(self.day_clock(), TZ)
        reason = None
        try:
            buy, sell = self.feed.quote(trade['legs']['buy']['symbol']), self.feed.quote(trade['legs']['sell']['symbol'])
            value = buy['bid'] - sell['ask']             # what closing both legs would bring in now
        except (ValueError, OSError):
            buy = sell = value = None                    # no fresh price: nothing is closed on a guess
        limits = limits or self.limits()
        close_by = min(limits['closeAllBy'], FORCED_CLOSE[0] * 60 + FORCED_CLOSE[1])
        if local.hour * 60 + local.minute >= close_by:
            reason = 'SPREAD_END_OF_DAY'
        elif value is not None:
            gain = value - trade['entry']
            seen = round(gain * trade['quantity'], 2)
            if seen > trade.get('peakPnl', seen - 1) or seen < trade.get('worstPnl', seen + 1) or 'peakPnl' not in trade:
                trade['peakPnl'] = max(seen, trade.get('peakPnl', seen))
                trade['worstPnl'] = min(seen, trade.get('worstPnl', seen))
                self._save(trade)                      # only when a new best or worst is seen, not every half second
            others = round(sum(t.get('pnl') or 0 for t in self.closed_today() if t['id'] != trade['id']), 2)
            if others + gain * trade['quantity'] <= -limits['dailyLossLimit']:
                reason = 'SPREAD_DAILY_LOSS_LIMIT'
            elif gain >= TARGET_SHARE * (trade['width'] - trade['entry']):
                reason = 'SPREAD_TARGET'
            elif gain <= -STOP_SHARE * trade['entry']:
                reason = 'SPREAD_STOP'
            elif spot is not None and trade.get('underlyingStop') and (
                    (trade['side'] == 'CE' and spot <= trade['underlyingStop']) or (trade['side'] == 'PE' and spot >= trade['underlyingStop'])):
                reason = 'SPREAD_STRUCTURE_BROKEN'
            elif turned:
                reason = 'SPREAD_MARKET_TURNED'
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
        risk = trade.get('maxLoss') or 0
        peak, worst = max(trade.get('peakPnl', pnl), pnl), min(trade.get('worstPnl', pnl), pnl)
        shown = {}
        if risk > 0:       # R = result divided by the net cost paid, which is the most the spread can lose
            shown = {'rAchieved': round(pnl / risk, 2), 'bestR': round(peak / risk, 2), 'worstR': round(worst / risk, 2)}
        self._journal('TRADE_CLOSED', trade, {'exit': exit_value, 'pnl': pnl, 'grossPnl': pnl, 'status': 'CLOSED', 'closedAt': trade['closedAt'],
                                              'closedBy': 'SERVER_PRACTICE', 'exitReason': reason, 'legPnl': trade['legPnl'],
                                              'peakUnrealizedPnl': peak if peak > 0 else None, 'worstUnrealizedPnl': worst, **shown})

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
