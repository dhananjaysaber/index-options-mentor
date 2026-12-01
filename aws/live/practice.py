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
from runtime import Runtime

TZ = ZoneInfo('Asia/Kolkata')
ACCOUNT = 'SERVER-PRACTICE'
NOTE = 'Server practice: pretend money. No order was sent to FYERS. Result is before charges.'
CHECK_NOTE = ('Server practice, NEEDS CHECKING: this pretend trade was not closed on the day it was opened. '
              'No sale price or profit and loss is recorded.')
SETTINGS = {'tradeAmount', 'maxLots', 'mentorAutoOpen', 'scalpAutoOpen'}
# What the app is shown about an open trade: chart levels and profit protection.
DETAILS = ('side', 'openedAt', 'underlyingEntry', 'underlyingStop', 'underlyingTarget', 'scalpMaxHoldMinutes',
           'scalpTrailingActive', 'scalpTrailingFloorR', 'optionTrailingActive', 'optionTrailingFloorPnl',
           'coreOptionTrailingActive', 'coreOptionTrailingFloorPnl', 'coreTargetIndexTrailActive',
           'coreTargetIndexTrailStop')
CLOSED_SHOWN = 6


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
            self.shared.wanted[self.name] = set(symbols)
            self.shared.feed.subscriptions(set().union(*self.shared.wanted.values()))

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

    def __init__(self, file, feed, funds, clock=time.time):
        self.file, self.feed, self.funds, self.clock = file, feed, funds, clock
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
        return ACCOUNT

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
        self._save({**payload, 'id': key, 'clientId': ACCOUNT, 'orderTag': '1:' + payload['orderTag'],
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
    def __init__(self, journal):
        self.journal = journal

    def event(self, event):
        trade = {key: value for key, value in event['trade'].items() if key not in ('entryOrderId', 'exitOrderIds')}
        check = trade.get('needsChecking') is True
        trade.update({'id': 'practice:' + trade['id'], 'mode': 'PAPER', 'executionMode': 'SERVER_PRACTICE',
                      'serverPractice': True, 'brokerOrderPlaced': False, 'notes': CHECK_NOTE if check else NOTE})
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
                 clock=time.time, day_clock=None, lot_limit=None):
        self.day_clock = day_clock or clock
        # Pretend funds: always enough for the largest allowed trade.
        self.broker = PretendBroker(file, feed, float(decimal(max_amount) + decimal(fee_reserve)), self.day_clock)
        orders = Orders(file, self.broker, ACCOUNT, max_quantity=max_quantity, enabled=True)
        orders.clock = clock
        planner = EntryPlanner(market.contract, feed.quote, market.session_open,
                               max_amount=max_amount, fee_reserve=fee_reserve, clock=clock)
        execution = Execution(orders, planner)
        self.runtime = Runtime(execution, Manager(execution, PracticeJournal(journal)), feed, market,
                               max_amount=max_amount, clock=clock, day_clock=self.day_clock, lot_limit=lot_limit)

    def status(self):
        runtime = self.runtime
        with runtime.lock:
            full = runtime.status()
            positions = []
            for row in full['positions']:
                if row['state'] == 'PREPARED':
                    continue
                item = dict(row)
                managed = runtime.manager.get(row['id'])
                if managed:
                    held = json.loads(managed['payload'])
                    stop = runtime.orders.get(managed['stop_intent'])
                    item.update({'quantity': held.get('quantity'), 'entry': held.get('entry'),
                                 'lastPrice': held.get('currentPrice'),
                                 'stop': json.loads(stop['payload']).get('stopPrice') if stop else None,
                                 'selling': bool(managed['exit_intent']),
                                 'details': {k: held[k] for k in DETAILS if held.get(k) is not None}})
                positions.append(item)
            return {'practice': True, 'settings': {k: full['settings'][k] for k in SETTINGS}, 'positions': positions,
                    'closedToday': self._closed_today(),
                    'attentionRequired': full['attentionRequired'], 'strategyReadingStale': full['strategyReadingStale'],
                    'needsChecking': full['needsChecking']}

    def _closed_today(self):
        """Today's latest finished trades, so the app can announce how each ended.

        Only a trade with a recorded pretend sale of every unit gets a result."""
        runtime, orders = self.runtime, self.runtime.orders
        today = day(self.day_clock())
        with orders.transaction() as db:
            rows = [dict(r) for r in db.execute(
                "SELECT id,strategy,created FROM live_requests WHERE state='CLOSED' ORDER BY created DESC LIMIT ?",
                (CLOSED_SHOWN,))]
        result = []
        for row in rows:
            entry, managed = orders.get(row['id']), runtime.manager.get(row['id'])
            if day(row['created']) != today or not entry or not managed:
                continue
            with orders.transaction() as db:
                sales = [dict(r) for r in db.execute(
                    'SELECT filled_qty,average_price FROM live_intents WHERE parent_id=? AND filled_qty>0', (row['id'],))]
            sold = sum(s['filled_qty'] for s in sales)
            if not sold or sold != entry['filled_qty']:
                continue
            value = sum(s['filled_qty'] * s['average_price'] for s in sales)
            result.append({'id': row['id'], 'strategy': row['strategy'],
                           'symbol': json.loads(entry['payload'])['symbol'], 'quantity': sold,
                           'entry': entry['average_price'], 'exit': round(value / sold, 2),
                           'pnl': round(value - entry['average_price'] * sold, 2),
                           'reason': managed['exit_reason'] or 'PRACTICE_STOP'})
        return result

    def set_settings(self, payload):
        if not isinstance(payload, dict) or set(payload) - SETTINGS:
            raise ValueError('INVALID_SETTINGS')
        value = self.runtime.set_settings(payload)
        return {k: value[k] for k in SETTINGS}

    def preview(self, amount):
        return self.runtime.preview(amount)

    def buy(self, *args):
        return self.runtime.buy(*args)

    def request_exit(self, entry_id):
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
        self.runtime.cycle()
