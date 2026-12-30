"""Server practice mode: live prices and the real trading rules, pretend money.

Owner decision 29 Nov 2026. Practice uses the same sizing, limits, stops, exits
and end-of-day selling as real trading, by running the same classes with its own
records and a pretend broker.

It can never send a real order: this module imports no FYERS order client, and
nothing here is given one. The pretend broker only reads the shared price file
and writes to the practice database.

What practice cannot show: whether FYERS would accept, fill or trigger an order
the same way, part fills, brokerage and charges, or a FYERS stop that keeps
working while this server or its price feed is down.
"""
import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime
from zoneinfo import ZoneInfo

from orders import Orders, TERMINAL, encoded
from planner import EntryPlanner, decimal
from execution import Execution
from manager import Manager
import filters
from runtime import Runtime

TZ = ZoneInfo('Asia/Kolkata')
ACCOUNT = 'SERVER-PRACTICE'
NOTE = 'Server practice: pretend money. No order was sent to FYERS. Result is before charges.'
CHECK_NOTE = ('Server practice, NEEDS CHECKING: this pretend trade was not closed on the day it was opened. '
              'No sale price or profit and loss is recorded.')
# Every entry filter is a Practice setting too. Built from the filter list so a new filter cannot be left out.
# The Spread limits are kept by the Spread module itself (its own table), so they are named here only to be accepted and passed on.
SPREAD_LIMITS = {'spreadRiskPerTrade': 'riskPerTrade', 'spreadMinRewardRisk': 'minRewardRisk', 'spreadFlipsPerDay': 'flipsPerDay',
                 'spreadDailyLossLimit': 'dailyLossLimit', 'spreadNoNewAfter': 'noNewAfter', 'spreadCloseAllBy': 'closeAllBy'}
OWN_SETTINGS = ('paperVariants', 'spreadAutoOpen', 'jAutoOpen', 'btstLots', *SPREAD_LIMITS)
SETTINGS = {'tradeAmount', 'maxLots', 'minLots', 'mentorAutoOpen', 'scalpAutoOpen', 'spreadAutoOpen',
            'paperVariants', 'jAutoOpen', 'btstLots'} | set(filters.KEYS) | set(SPREAD_LIMITS)


def day(stamp):
    return datetime.fromtimestamp(stamp, TZ).strftime('%Y-%m-%d')


class SharedFeed:
    """Real and practice both need prices. The feed gets everything either wants."""
    def __init__(self, feed):
        self.feed, self.wanted, self.lock = feed, {}, threading.Lock()

    def view(self, name):
        return FeedView(self, name)


class FeedView:
    def __init__(self, shared, name):
        self.shared, self.name = shared, name

    def subscriptions(self, symbols):
        with self.shared.lock:
            before = self.shared.wanted.get(self.name)
            self.shared.wanted[self.name] = set(symbols)
            try:
                self.shared.feed.subscriptions(set().union(*self.shared.wanted.values()))
            except ValueError:
                # Too many prices asked for in total: this view's request is dropped, so it cannot block every other view.
                if before is None:
                    self.shared.wanted.pop(self.name, None)
                else:
                    self.shared.wanted[self.name] = before
                raise

    def quote(self, symbol):
        return self.shared.feed.quote(symbol)

    def pair(self, symbol):
        return self.shared.feed.pair(symbol)


class PretendBroker:
    """A made-up order book filled from live prices. It has no network access.

    A buy fills at the live ask once the ask is at or below its limit. A sale
    fills at the live bid once the bid is at or above its limit. A stop waits
    until the option trades at or below its trigger, then becomes such a sale.
    There are no part fills.
    """
    is_pretend = True
    send_enabled = True

    def __init__(self, file, feed, funds, clock=time.time, account=ACCOUNT):
        self.file, self.feed, self.funds, self.clock, self.account = file, feed, funds, clock, account
        with self._db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS pretend_orders (id TEXT PRIMARY KEY, payload TEXT NOT NULL)')

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.file, timeout=15)
        try:
            with db:
                yield db
        finally:
            db.close()

    def account_id(self):
        return self.account

    def available_funds(self):
        return self.funds

    def _rows(self):
        with self._db() as db:
            return [json.loads(r[0]) for r in db.execute('SELECT payload FROM pretend_orders ORDER BY rowid')]

    def _save(self, row):
        with self._db() as db:
            db.execute('INSERT INTO pretend_orders VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
                       (row['id'], encoded(row)))

    def _find(self, order_id):
        return next(r for r in self._rows() if r['id'] == order_id)

    @staticmethod
    def _fill(row, price):
        row.update(status=2, filledQty=row['qty'], remainingQuantity=0, tradedPrice=price)

    def _match(self, row):
        if row['status'] != 6:
            return row
        if row['placedDay'] != day(self.clock()):
            row['status'] = 7  # A day order ends with the day.
            self._save(row)
            return row
        try:
            if row['type'] == 4 and not row.get('triggered'):
                if self.feed.pair(row['symbol'])['optionPrice'] > row['stopPrice']:
                    return row
                row['triggered'] = True
                self._save(row)
            quote = self.feed.quote(row['symbol'])
        except (ValueError, OSError):
            return row  # No fresh price: nothing happens.
        if row['side'] == 1 and quote['ask'] <= row['limitPrice']:
            self._fill(row, quote['ask'])
        elif row['side'] == -1 and quote['bid'] >= row['limitPrice']:
            self._fill(row, quote['bid'])
        else:
            return row
        self._save(row)
        return row

    def place_order(self, payload):
        key = 'PRACTICE-' + str(uuid.uuid4())
        self._save({**payload, 'id': key, 'clientId': self.account, 'orderTag': '1:' + payload['orderTag'],
                    'status': 6, 'filledQty': 0, 'remainingQuantity': payload['qty'], 'tradedPrice': 0,
                    'placedDay': day(self.clock())})
        return {'s': 'ok', 'id': key}

    def orders_by_tag(self, tag):
        # The only place a pretend order fills: the caller records it at once.
        return [self._match(r) for r in self._rows() if r['orderTag'] == tag]

    def orders_for_symbol(self, symbol):
        return [r for r in self._rows() if r['symbol'] == symbol]

    def net_quantity(self, symbol):
        return sum(r['side'] * r['filledQty'] for r in self.orders_for_symbol(symbol))

    def position_rows(self, symbol):
        return [{'netQty': self.net_quantity(symbol)}] if self.orders_for_symbol(symbol) else []

    def cancel_order(self, order_id):
        row = self._find(order_id)
        if row['status'] == 6:
            row['status'] = 1
            self._save(row)
        return {'s': 'ok', 'id': order_id}

    def modify_stop(self, order_id, stop_price, limit_price, quantity):
        row = self._find(order_id)
        if row['status'] != 6 or row.get('triggered'):
            return {'s': 'error'}
        row.update(stopPrice=stop_price, limitPrice=limit_price, qty=quantity, remainingQuantity=quantity)
        self._save(row)
        return {'s': 'ok', 'id': order_id}


class PracticeJournal:
    """Every practice record is relabelled here, so none can look like real money."""
    def __init__(self, journal, variant=None):
        self.journal, self.variant = journal, variant

    def event(self, event):
        trade = {key: value for key, value in event['trade'].items() if key not in ('entryOrderId', 'exitOrderIds')}
        check = trade.get('needsChecking') is True
        trade.update({'id': 'practice:' + trade['id'], 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE',
                      'serverPractice': True, 'brokerOrderPlaced': False, 'notes': CHECK_NOTE if check else NOTE})
        if self.variant:
            trade['paperVariant'] = self.variant
        if trade.get('closedBy'):
            trade['closedBy'] = 'SERVER_PRACTICE'
        if trade.get('exitReason') == 'BROKER_CONFIRMED_EXIT':
            trade['exitReason'] = 'PRACTICE_EXIT'
        elif trade.get('exitReason') == 'BROKER_PROTECTIVE_STOP':
            trade['exitReason'] = 'PRACTICE_STOP'
        elif check:
            trade['exitReason'] = 'PRACTICE_NOT_CLOSED_SAME_DAY'
        return self.journal.event({**event, 'id': 'practice:' + event['id'], 'trade': trade})


class Practice:
    """The real trading rules, run on practice records with the pretend broker."""
    def __init__(self, file, feed, market, journal, *, max_amount, fee_reserve, max_quantity,
                 clock=time.time, day_clock=None, lot_limit=None, account=ACCOUNT, variant=None):
        self.variants = None
        self.spread = None   # Spread practice: set by the host; optional
        self.j = None        # J Strategy practice: set by the host; optional
        self.btst = None     # BTST practice (own record, never in the Journal): set by the host; optional
        self.norule = None   # No Rule practice (own record, never in the Journal): set by the host; optional
        self.day_clock = day_clock or clock
        # Pretend funds: always enough for the largest allowed trade.
        self.broker = PretendBroker(file, feed, float(decimal(max_amount) + decimal(fee_reserve)), self.day_clock, account)
        orders = Orders(file, self.broker, account, max_quantity=max_quantity, enabled=True)
        orders.clock = clock
        planner = EntryPlanner(market.contract, feed.quote, market.session_open,
                               max_amount=max_amount, fee_reserve=fee_reserve, clock=clock)
        execution = Execution(orders, planner)
        self.runtime = Runtime(execution, Manager(execution, PracticeJournal(journal, variant)), feed, market,
                               max_amount=max_amount, clock=clock, day_clock=self.day_clock, lot_limit=lot_limit)

    def status(self):
        runtime = self.runtime
        with runtime.lock:
            full = runtime.status()
            positions = []
            for row in full['positions']:
                if row['state'] != 'PREPARED':
                    positions.append(row)
            settings = {k: full['settings'][k] for k in SETTINGS if k not in OWN_SETTINGS}
            result = {'practice': True, 'settings': {**settings, 'paperVariants': bool(self.variants and self.variants.enabled()), 'spreadAutoOpen': bool(self.spread and self.spread.auto()), 'jAutoOpen': bool(self.j and self.j.auto()), 'btstLots': self.btst.lots() if self.btst else None}, 'positions': positions,
                    'closedToday': full['closedToday'],
                    'attentionRequired': full['attentionRequired'], 'strategyReadingStale': full['strategyReadingStale'],
                    'needsChecking': full['needsChecking'], 'entryWhy': full.get('entryWhy'), 'filterWhy': full.get('filterWhy')}
            if self.variants:
                result['variants'] = self.variants.status()
            if self.spread:
                result['spread'] = self.spread.status()
            if self.j:
                result['j'] = self.j.status()
            if self.norule:
                result['norule'] = self.norule.status()
            if self.btst:
                result['btst'] = self.btst.status()
            return result

    def set_settings(self, payload):
        if not isinstance(payload, dict) or set(payload) - SETTINGS:
            raise ValueError('INVALID_SETTINGS')
        payload = dict(payload)
        if 'paperVariants' in payload:
            if not self.variants or type(payload['paperVariants']) is not bool:
                raise ValueError('INVALID_SETTINGS')
            self.variants.set_enabled(payload.pop('paperVariants'))
        if 'spreadAutoOpen' in payload:
            if not self.spread:
                raise ValueError('INVALID_SETTINGS')
            self.spread.set_settings({'spreadAutoOpen': payload.pop('spreadAutoOpen')})
        limits = {SPREAD_LIMITS[k]: payload.pop(k) for k in list(payload) if k in SPREAD_LIMITS}
        if limits:
            if not self.spread:
                raise ValueError('INVALID_SETTINGS')
            self.spread.set_limits(limits)
        if 'btstLots' in payload:
            if not self.btst:
                raise ValueError('INVALID_SETTINGS')
            self.btst.set_lots(payload.pop('btstLots'))
        if 'jAutoOpen' in payload:
            if not self.j:
                raise ValueError('INVALID_SETTINGS')
            self.j.set_settings({'jAutoOpen': payload.pop('jAutoOpen')})
        value = self.runtime.set_settings(payload) if payload else self.runtime.shown_settings()
        return {**{k: value[k] for k in SETTINGS if k not in OWN_SETTINGS}, 'paperVariants': bool(self.variants and self.variants.enabled()),
                'spreadAutoOpen': bool(self.spread and self.spread.auto()), 'jAutoOpen': bool(self.j and self.j.auto()), 'btstLots': self.btst.lots() if self.btst else None,
                **({'spread' + k[0].upper() + k[1:]: v for k, v in self.spread.limits().items()} if self.spread else {})}

    def preview(self, amount):
        value = self.runtime.preview(amount)
        # J Strategy is practice-only here and is priced by its own module. It never replaces another strategy's answer.
        if self.j:
            try:
                value['trades']['J'] = self.j.preview(amount)
            except Exception:
                value['trades']['J'] = {'available': False, 'reason': 'PRICE_NOT_AVAILABLE'}
        return value

    def buy(self, intent_id, strategy, *args):
        if strategy == 'J':
            if not self.j:
                raise ValueError('INVALID_STRATEGY')
            return self.j.manual_buy(intent_id, *args)
        if strategy == 'NORULE':
            if not self.norule:
                raise ValueError('INVALID_STRATEGY')
            return self.norule.manual_buy(intent_id, *args)
        if strategy == 'SPREAD':
            if not self.spread:
                raise ValueError('INVALID_STRATEGY')
            return self.spread.manual_buy(intent_id, *args)
        return self.runtime.buy(intent_id, strategy, *args)

    def request_exit(self, entry_id):
        if self.btst and any(t['id'] == entry_id for t in self.btst.open_trades()):
            return self.btst.request_exit(entry_id)
        if self.norule and any(t['id'] == entry_id for t in self.norule.open_trades()):
            return self.norule.request_exit(entry_id)
        if self.spread and any(t['id'] == entry_id for t in self.spread.open_trades()):
            return self.spread.request_exit(entry_id)
        if self.j and any(t['id'] == entry_id for t in self.j.open_trades()):
            return self.j.request_exit(entry_id)
        if self.variants:
            member = self.variants.owner(entry_id)
            if member:
                return member.runtime.request_exit(entry_id)
        return self.runtime.request_exit(entry_id)

    def end_old_days(self):
        """A practice trade left over from an earlier day gets no made-up price."""
        runtime, orders = self.runtime, self.runtime.orders
        with runtime.lock:
            today = day(self.day_clock())
            for row in runtime._active():
                if row['state'] == 'PREPARED' or day(row['created']) >= today:
                    continue
                entry = orders.get(row['id'])
                if not entry:
                    runtime._state(row['id'], 'NO_FILL')
                    continue
                with orders.transaction() as db:
                    ids = [r['id'] for r in db.execute('SELECT id FROM live_intents WHERE id=? OR parent_id=?',
                                                       (row['id'], row['id']))]
                for intent in ids:
                    if orders.get(intent)['state'] not in TERMINAL:
                        orders.reconcile(intent)
                entry = orders.get(row['id'])
                if entry['state'] not in TERMINAL:
                    continue
                if not entry['filled_qty']:
                    runtime._state(row['id'], 'NO_FILL')
                    continue
                remaining = runtime.manager._remaining(row['id'])
                if remaining > 0:
                    orders.record_external_close(row['id'], remaining)
                runtime._state(row['id'], 'CLOSED')

    def cycle(self):
        self.end_old_days()
        self.runtime.cycle(report=False)
        if self.variants:
            self.variants.cycle(self)
        if self.spread:
            try:
                self.spread.cycle()
            except Exception:
                self.spread.last_problem = 'SPREAD_REQUIRES_ATTENTION'
        if self.j:
            try:
                self.j.cycle()
            except Exception:
                self.j.last_problem = 'J_REQUIRES_ATTENTION'
        if self.btst:
            try:
                self.btst.cycle()
            except Exception:
                self.btst.last_problem = 'BTST_REQUIRES_ATTENTION'
        if self.norule:
            try:
                self.norule.cycle()
            except Exception:
                self.norule.last_problem = 'NO_RULE_REQUIRES_ATTENTION'
