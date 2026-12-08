"""Durable owned-order coordinator. Not installed or enabled by this module."""
import hashlib
import json
import math
import re
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal

TERMINAL = {'FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'BLOCKED'}
# A broker that answers "refused" is believed only after the orderbook has had
# time to show otherwise. Timeouts are never treated as refusals.
REFUSALS = {'BROKER_REQUEST_REJECTED_RECONCILE'}
REFUSED_ENTRY_WAIT, REFUSED_EXIT_WAIT = 60, 10


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)


def stamp():
    return datetime.now(timezone.utc).isoformat()


class Orders:
    def __init__(self, file, broker, account_id, max_quantity=0, enabled=False):
        if not isinstance(account_id, str) or not account_id:
            raise ValueError('OWNER_REQUIRED')
        self.file, self.broker, self.account_id = file, broker, account_id
        self.max_quantity, self.enabled = max_quantity, enabled
        # `enabled` allows new buys. `exits_enabled` allows stops and sales of
        # quantity this ledger already owns, including while buying is off.
        self.exits_enabled = enabled
        self.clock = time.time
        with self.transaction() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS live_intents (
                    id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
                    tag TEXT UNIQUE NOT NULL, payload TEXT NOT NULL,
                    state TEXT NOT NULL, broker_id TEXT, filled_qty INTEGER DEFAULT 0,
                    average_price REAL, detail TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS live_external_closes (
                    entry_id TEXT PRIMARY KEY, quantity INTEGER NOT NULL, noticed_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS live_stop_resizes (
                    id TEXT PRIMARY KEY, quantity INTEGER NOT NULL, sent_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS live_controls (
                    id INTEGER PRIMARY KEY CHECK(id=1), stopped INTEGER NOT NULL
                );
                INSERT OR IGNORE INTO live_controls VALUES (1,0);
                CREATE TABLE IF NOT EXISTS live_meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS live_audit (
                    seq INTEGER PRIMARY KEY, intent_id TEXT NOT NULL,
                    observed_at TEXT NOT NULL, payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS live_journal_outbox (
                    id TEXT PRIMARY KEY, payload TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0
                );
            ''')
        with self.transaction() as db:
            columns = {r['name'] for r in db.execute('PRAGMA table_info(live_intents)')}
            for name, declaration in [('parent_id','TEXT'), ('created_at',"TEXT NOT NULL DEFAULT ''"), ('reserved_cash','REAL NOT NULL DEFAULT 0')]:
                if name not in columns:
                    db.execute(f'ALTER TABLE live_intents ADD COLUMN {name} {declaration}')
            db.execute("INSERT OR IGNORE INTO live_meta VALUES ('owner',?)", (account_id,))
            if db.execute("SELECT value FROM live_meta WHERE key='owner'").fetchone()[0] != account_id:
                raise ValueError('LEDGER_OWNER_MISMATCH')

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.file, timeout=15, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA synchronous=FULL')
        db.execute('BEGIN IMMEDIATE')
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def stop(self):
        # Blocks new entries, not protective exits of our own confirmed fills.
        with self.transaction() as db:
            db.execute('UPDATE live_controls SET stopped=1 WHERE id=1')

    def get(self, intent_id):
        with self.transaction() as db:
            row = db.execute('SELECT * FROM live_intents WHERE id=?', (intent_id,)).fetchone()
        return dict(row) if row else None

    def submit(self, intent_id, payload, cash_available=None, fee_reserve=0):
        return self._submit(intent_id, payload, cash_available=cash_available, fee_reserve=fee_reserve)

    def submit_exit(self, intent_id, entry_id, price, quantity):
        entry = self.get(entry_id)
        if not entry or entry['parent_id']:
            raise ValueError('UNKNOWN_ENTRY')
        payload = json.loads(entry['payload'])
        return self._submit(intent_id, {**payload, 'side': -1, 'qty': quantity, 'limitPrice': price}, entry_id)

    def submit_protection(self, intent_id, entry_id, stop_price, limit_price, quantity):
        entry=self.get(entry_id)
        if not entry or entry['parent_id']: raise ValueError('UNKNOWN_ENTRY')
        payload=json.loads(entry['payload'])
        return self._submit(intent_id,{**payload,'side':-1,'type':4,'stopPrice':stop_price,
                            'limitPrice':limit_price,'qty':quantity},entry_id,protection=True)

    def _submit(self, intent_id, payload, parent_id=None, cash_available=None, fee_reserve=0, protection=False):
        if str(uuid.UUID(intent_id)) != intent_id:
            raise ValueError('INVALID_INTENT_ID')
        quantity, price = payload.get('qty'), payload.get('limitPrice')
        allowed = {'symbol','qty','side','type','productType','limitPrice','validity','offlineOrder',
                   'stopPrice','disclosedQty','isSliceOrder'}
        if (set(payload) - allowed or
                not re.fullmatch(r'NSE:NIFTY[A-Z0-9]+(?:CE|PE)', str(payload.get('symbol',''))) or
                type(payload.get('side')) is not int or payload.get('side') != (-1 if parent_id else 1) or
                type(payload.get('type')) is not int or payload.get('type') != (4 if protection else 1) or payload.get('productType') != 'INTRADAY' or
                payload.get('validity') != 'DAY' or payload.get('offlineOrder') is not False or
                (not protection and payload.get('stopPrice', 0) != 0) or payload.get('disclosedQty', 0) != 0 or
                payload.get('isSliceOrder', False) is not False or
                type(quantity) is not int or quantity < 1 or
                isinstance(price, bool) or not isinstance(price, (int,float)) or
                not math.isfinite(price) or price <= 0):
            raise ValueError('INVALID_ENTRY_ORDER' if not parent_id else 'INVALID_EXIT_ORDER')
        if protection and (not parent_id or isinstance(payload.get('stopPrice'),bool) or not isinstance(payload.get('stopPrice'),(int,float)) or not math.isfinite(payload['stopPrice']) or payload['stopPrice'] <= price):
            raise ValueError('INVALID_PROTECTIVE_STOP')
        if getattr(self.broker,'send_enabled',True) is not True:
            raise ValueError('FYERS_SEND_DISABLED')
        body = encoded(payload)
        fingerprint = hashlib.sha256(encoded([payload,parent_id]).encode()).hexdigest()
        tag = 'IOM' + hashlib.sha256(intent_id.encode()).hexdigest()[:27]
        with self.transaction() as db:
            existing = db.execute('SELECT * FROM live_intents WHERE id=?', (intent_id,)).fetchone()
            if existing:
                # Also accept pre-upgrade fingerprints without changing old reservations.
                legacy = hashlib.sha256(body.encode()).hexdigest() if not parent_id else ''
                if existing['fingerprint'] not in (fingerprint, legacy) or existing['parent_id'] != parent_id:
                    raise ValueError('INTENT_REUSED_WITH_DIFFERENT_ORDER')
                return dict(existing)
            allowed = self.enabled is True or (parent_id is not None and self.exits_enabled is True)
            if not allowed or type(self.max_quantity) is not int or quantity > self.max_quantity:
                raise ValueError('LIVE_EXECUTION_DISABLED_OR_LIMIT_UNSET')
            if parent_id:
                entry = db.execute('SELECT * FROM live_intents WHERE id=?', (parent_id,)).fetchone()
                if (not entry or entry['parent_id'] or entry['state'] not in TERMINAL or
                        json.loads(entry['payload'])['symbol'] != payload['symbol']):
                    raise ValueError('ENTRY_NOT_SETTLED')
                reserved = 0
                for exit_order in db.execute('SELECT * FROM live_intents WHERE parent_id=?', (parent_id,)):
                    reserved += exit_order['filled_qty'] if exit_order['state'] in TERMINAL else json.loads(exit_order['payload'])['qty']
                gone = db.execute('SELECT quantity FROM live_external_closes WHERE entry_id=?', (parent_id,)).fetchone()
                if quantity > entry['filled_qty'] - reserved - (gone['quantity'] if gone else 0):
                    raise ValueError('EXIT_EXCEEDS_OWNED_QUANTITY')
            elif db.execute('SELECT stopped FROM live_controls WHERE id=1').fetchone()[0]:
                raise ValueError('NEW_ORDERS_STOPPED')
            # Lot limit: no second buy while any app buy is waiting or held.
            # Checked in the same transaction that records the new order, so two
            # buys arriving together cannot both pass. Sales and stops skip this.
            elif self._buy_in_use(db):
                raise ValueError('LOT_LIMIT_IN_USE')
            reserve = Decimal('0')
            if not parent_id and cash_available is not None:
                available, fee = Decimal(str(cash_available)), Decimal(str(fee_reserve))
                if not available.is_finite() or not fee.is_finite() or min(available,fee) < 0:
                    raise ValueError('INVALID_FUNDS')
                reserve = Decimal(str(price))*quantity+fee
                pending = sum((max(Decimal(str(r['reserved_cash'])),Decimal(str(json.loads(r['payload'])['limitPrice']))*json.loads(r['payload'])['qty']) for r in db.execute(
                    'SELECT reserved_cash,payload FROM live_intents WHERE parent_id IS NULL AND state NOT IN (?,?,?,?,?)',tuple(TERMINAL))),Decimal('0'))
                if pending+reserve > available:
                    raise ValueError('FUNDS_RESERVED_FOR_UNRESOLVED_ORDERS')
            db.execute('''INSERT INTO live_intents(id,fingerprint,tag,payload,state,parent_id,created_at,reserved_cash)
                          VALUES (?,?,?,?,?,?,?,?)''', (intent_id,fingerprint,tag,body,'SUBMITTING',parent_id,stamp(),float(reserve)))
            self._audit(db,intent_id)
        try:
            if self.broker.account_id() != self.account_id:
                self._update(intent_id, 'BLOCKED', detail='ACCOUNT_MISMATCH')
                return self.get(intent_id)
            with self.transaction() as db:
                if not parent_id and db.execute('SELECT stopped FROM live_controls WHERE id=1').fetchone()[0]:
                    db.execute("UPDATE live_intents SET state='BLOCKED',detail='NEW_ORDERS_STOPPED' WHERE id=?", (intent_id,))
                    self._audit(db,intent_id)
                    return dict(db.execute('SELECT * FROM live_intents WHERE id=?', (intent_id,)).fetchone())
            result = self.broker.place_order({**payload, 'orderTag': tag})
            if result.get('s') == 'ok' and isinstance(result.get('id'), str) and result['id']:
                self._update(intent_id, 'ACKNOWLEDGED', broker_id=result['id'])
            else:
                refused = result.get('s') == 'error' and not result.get('id')
                self._update(intent_id, 'UNKNOWN', detail='BROKER_REFUSED' if refused else 'RECONCILE_WITH_BROKER')
        except Exception as error:
            self._update(intent_id, 'UNKNOWN', detail='BROKER_REFUSED' if str(error) in REFUSALS else 'RECONCILE_WITH_BROKER')
            # Leave a short, safe note in the server log so the reason can be read later. It changes nothing else.
            try:
                import sys
                reason = str(error) if re.fullmatch(r'[A-Z_]{3,60}', str(error)) else type(error).__name__
                extra = re.sub(r'[^A-Za-z0-9 ,.:_/-]', '', str(getattr(getattr(self.broker,'client',None),'last_detail','') or ''))[:160]
                print('ORDER_SEND_PROBLEM reason=%s detail=%s' % (reason, extra), file=sys.stderr, flush=True)
            except Exception:
                pass
        return self.get(intent_id)

    def buy_in_use(self):
        with self.transaction() as db:
            return self._buy_in_use(db)

    @staticmethod
    def _buy_in_use(db):
        """True unless every earlier app buy, and its sales and stops, is finished."""
        for entry in db.execute('SELECT id,state,filled_qty FROM live_intents WHERE parent_id IS NULL').fetchall():
            children = db.execute('SELECT state,filled_qty FROM live_intents WHERE parent_id=?', (entry['id'],)).fetchall()
            if entry['state'] not in TERMINAL or any(c['state'] not in TERMINAL for c in children):
                return True
            outside = db.execute('SELECT quantity FROM live_external_closes WHERE entry_id=?', (entry['id'],)).fetchone()
            if entry['filled_qty'] - sum(c['filled_qty'] for c in children) - (outside['quantity'] if outside else 0) > 0:
                return True
        return False

    @staticmethod
    def _audit(db, intent_id):
        row = dict(db.execute('SELECT * FROM live_intents WHERE id=?',(intent_id,)).fetchone())
        db.execute('INSERT INTO live_audit(intent_id,observed_at,payload) VALUES (?,?,?)', (intent_id,stamp(),encoded(row)))

    def _update(self, intent_id, state, broker_id=None, detail=''):
        with self.transaction() as db:
            db.execute('UPDATE live_intents SET state=?,broker_id=COALESCE(?,broker_id),detail=? WHERE id=?',
                       (state, broker_id, detail, intent_id))
            self._audit(db,intent_id)

    def reconcile(self, intent_id):
        current = self.get(intent_id)
        if not current:
            raise ValueError('UNKNOWN_INTENT')
        if self.broker.account_id() != self.account_id:
            raise ValueError('ACCOUNT_MISMATCH')
        matches = self.broker.orders_by_tag('1:' + current['tag'])
        if len(matches) != 1:
            return self._release_refused(current) if not matches else current
        order, expected = matches[0], json.loads(current['payload'])
        # A stop may show the smaller quantity this app itself asked for, and no
        # other. It is adopted below only after every other check has passed.
        resized = None
        if expected['type']==4 and order.get('qty') != expected['qty']:
            with self.transaction() as db:
                asked = db.execute('SELECT quantity FROM live_stop_resizes WHERE id=?', (intent_id,)).fetchone()
            if asked and order.get('qty') == asked['quantity'] and asked['quantity'] < expected['qty']:
                resized = expected = {**expected, 'qty': asked['quantity']}
        if any(order.get(key) != expected[key] for key in ('symbol', 'qty', 'side')):
            raise ValueError('BROKER_ORDER_MISMATCH')
        if (order.get('orderTag') != '1:' + current['tag'] or not isinstance(order.get('id'),str) or
                not order['id'] or (current['broker_id'] and current['broker_id'] != order['id'])):
            raise ValueError('BROKER_ORDER_MISMATCH')
        if order.get('clientId',self.account_id) != self.account_id:
            raise ValueError('ACCOUNT_MISMATCH')
        # When a stop fires, FYERS shows the finished order as a plain Limit order at the
        # stop's own limit price. That is still our stop, but only once it is fully filled.
        # A stop this app moved up (profit protection) fires at the moved limit, so every
        # limit the app itself asked FYERS for is accepted, and no other.
        own_limits = [float(expected.get('limitPrice',-1))]
        if expected['type']==4:
            with self.transaction() as db:
                if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='live_stop_actions'").fetchone():
                    for row in db.execute("SELECT request FROM live_stop_actions WHERE target=? AND kind='MODIFY' AND state IN ('CONFIRMED','ACKNOWLEDGED','UNKNOWN')",(intent_id,)):
                        try: own_limits.append(float(json.loads(row['request'])['limitPrice']))
                        except (ValueError,KeyError,TypeError): pass
        fired = (order.get('type')==1 and order.get('status')==2 and order.get('filledQty')==expected['qty'] and
                 isinstance(order.get('limitPrice'),(int,float)) and not isinstance(order.get('limitPrice'),bool) and
                 any(abs(float(order['limitPrice'])-limit)<1e-9 for limit in own_limits))
        if expected['type']==4 and ((order.get('type')!=4 and not fired) or order.get('productType')!='INTRADAY'):
            raise ValueError('BROKER_PROTECTION_MISMATCH')
        filled, remaining, price = order.get('filledQty'), order.get('remainingQuantity'), order.get('tradedPrice')
        # FYERS may report 0 remaining on an order that ended unfilled (cancelled,
        # rejected, expired); the open-order rule filled+remaining==qty only applies
        # to orders still alive or filled.
        ended = order.get('status') in (1,5,7)
        if (type(filled) is not int or type(remaining) is not int or min(filled,remaining) < 0 or
                (filled+remaining != expected['qty'] and not (ended and remaining == 0 and filled <= expected['qty']))):
            raise ValueError('INVALID_BROKER_FILL')
        if filled and (isinstance(price,bool) or not isinstance(price,(int,float)) or not math.isfinite(price) or price <= 0):
            raise ValueError('INVALID_BROKER_FILL')
        status = order.get('status')
        if status == 2 and filled != expected['qty']:
            raise ValueError('INVALID_FILLED_STATUS')
        if type(status) is not int or status not in (1,2,4,5,6,7):
            raise ValueError('UNKNOWN_BROKER_STATUS')
        state = {1:'CANCELLED',2:'FILLED',4:'TRANSIT',5:'REJECTED',6:'PENDING',7:'EXPIRED'}[status]
        if filled and status in (4,6): state = 'PARTIALLY_FILLED'
        with self.transaction() as db:
            latest = db.execute('SELECT * FROM live_intents WHERE id=?', (intent_id,)).fetchone()
            if filled < latest['filled_qty'] or latest['state'] in TERMINAL:
                return dict(latest)
            db.execute('UPDATE live_intents SET state=?,broker_id=?,filled_qty=?,average_price=? WHERE id=?',
                       (state,order['id'],filled,price if filled else None,intent_id))
            if resized:
                db.execute('UPDATE live_intents SET payload=? WHERE id=?', (encoded(resized),intent_id))
            self._audit(db,intent_id)
            self._queue_close(db,current['parent_id'] or intent_id)
        return self.get(intent_id)

    def _queue_close(self, db, entry_id):
        entry = db.execute('SELECT * FROM live_intents WHERE id=?',(entry_id,)).fetchone()
        exits = list(db.execute('SELECT * FROM live_intents WHERE parent_id=?',(entry_id,)))
        qty = entry['filled_qty']
        gone = db.execute('SELECT quantity FROM live_external_closes WHERE entry_id=?', (entry_id,)).fetchone()
        sold = sum(r['filled_qty'] for r in exits)
        if entry['state'] not in TERMINAL or not qty or sold + (gone['quantity'] if gone else 0) != qty:
            return
        if gone:
            if sold: self._queue_part_outside_close(db, entry, exits, gone['quantity'])
            return
        now = stamp()
        value = sum(r['filled_qty']*(r['average_price'] or 0) for r in exits)
        plan = {}
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='live_plans'").fetchone():
            saved = db.execute('SELECT plan FROM live_plans WHERE id=?',(entry_id,)).fetchone()
            if saved: plan = json.loads(saved['plan'])
        symbol = json.loads(entry['payload'])['symbol']
        trade = {'strategyFamily':plan.get('strategyFamily','CORE'),'lotSize':plan.get('lotSize'),
                 'lots':qty/plan['lotSize'] if plan.get('lotSize') else None,
                 'side':symbol[-2:],'id':entry_id,'mode':'LIVE','executionMode':'REAL','status':'CLOSED',
                 'symbol':json.loads(entry['payload'])['symbol'],'quantity':qty,
                 'entry':entry['average_price'],'exit':value/qty,
                 'pnl':value-entry['average_price']*qty,'grossPnl':value-entry['average_price']*qty,
                 'openedAt':entry['created_at'],'closedAt':now,'closedBy':'AWS',
                 'exitReason':'BROKER_CONFIRMED_EXIT','brokerOrderPlaced':True,
                 'entryOrderId':entry['broker_id'], 'exitOrderIds':[r['broker_id'] for r in exits if r['filled_qty']]}
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='live_managed_positions'").fetchone():
            managed=db.execute('SELECT exit_reason,payload FROM live_managed_positions WHERE id=?',(entry_id,)).fetchone()
            if managed and managed['exit_reason']: trade['exitReason']=managed['exit_reason']
            elif any(json.loads(r['payload'])['type']==4 and r['filled_qty'] for r in exits): trade['exitReason']='BROKER_PROTECTIVE_STOP'
            if managed: trade.update(self._kept_during_trade(managed['payload'],trade))
        event = {'id':entry_id+':BROKER_CLOSED','type':'TRADE_CLOSED','queuedAt':now,'trade':trade}
        db.execute('INSERT OR IGNORE INTO live_journal_outbox(id,payload) VALUES (?,?)',(event['id'],encoded(event)))

    @staticmethod
    def _kept_during_trade(payload, trade):
        """What the app watched while the trade was open, copied onto its closing record.

        Only values that were really saved are copied; nothing is worked out from a guess."""
        try: seen=json.loads(payload)
        except (TypeError,ValueError): return {}
        def number(key):
            value=seen.get(key)
            return float(value) if isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value) else None
        kept={}
        for key in ('bestR','worstR','peakUnrealizedPnl','bestOptionPrice','worstOptionPrice'):
            if number(key) is not None: kept[key]=number(key)
        if number('currentR') is not None: kept['rAchieved']=round(number('currentR'),4)
        if number('underlyingCurrent'): kept['underlyingExit']=number('underlyingCurrent')
        floor=number('optionTrailingFloorPnl') if seen.get('strategyFamily')=='SCALP' else number('coreOptionTrailingFloorPnl')
        if floor is not None: kept['scalpOptionTrailFloorPnlAtExit' if seen.get('strategyFamily')=='SCALP' else 'coreOptionTrailFloorPnlAtExit']=floor
        for key,saved in (('lastOptionQuoteAtExit','lastOptionQuoteAt'),('lastUnderlyingQuoteAtExit','lastUnderlyingQuoteAt')):
            if isinstance(seen.get(saved),str): kept[key]=seen[saved]
        try:
            opened=datetime.fromisoformat(str(trade['openedAt']).replace('Z','+00:00')); closed=datetime.fromisoformat(str(trade['closedAt']).replace('Z','+00:00'))
            kept['heldMinutes']=max(0,round((closed-opened).total_seconds()/60))
        except (KeyError,TypeError,ValueError): pass
        peak=kept.get('peakUnrealizedPnl')
        if peak is not None and peak>0 and trade.get('pnl') is not None: kept['maxProfitGivebackPnl']=round(max(0.0,peak-trade['pnl']),2)
        return kept

    def external_quantity(self, entry_id):
        with self.transaction() as db:
            row = db.execute('SELECT quantity FROM live_external_closes WHERE entry_id=?', (entry_id,)).fetchone()
        return row['quantity'] if row else 0

    def _queue_part_outside_close(self, db, entry, exits, outside):
        """Part sold outside, the rest by the app: no whole-trade profit is known."""
        saved = db.execute('SELECT plan FROM live_plans WHERE id=?', (entry['id'],)).fetchone()
        plan = json.loads(saved['plan']) if saved else {}
        symbol = json.loads(entry['payload'])['symbol']
        sold = sum(r['filled_qty'] for r in exits)
        trade = {'id':entry['id'],'mode':'LIVE','executionMode':'REAL','symbol':symbol,'side':symbol[-2:],
                 'strategyFamily':plan.get('strategyFamily','CORE'),'quantity':entry['filled_qty'],
                 'entry':entry['average_price'],'openedAt':entry['created_at'],'entryOrderId':entry['broker_id'],
                 'brokerOrderPlaced':True,'exit':None,'pnl':None,'grossPnl':None,
                 'exitReason':'PART_CLOSED_OUTSIDE_APP','needsChecking':True,'noticedClosedAt':stamp(),
                 'closedOutsideQuantity':outside,'appSoldQuantity':sold,
                 'appAverageSalePrice':sum(r['filled_qty']*(r['average_price'] or 0) for r in exits)/sold,
                 'notes':'NEEDS CHECKING: part sold outside the app. That sale price and the total profit or loss are not recorded.'}
        event = {'id':entry['id']+':OUTSIDE_CLOSE','type':'POSITION_CHECKPOINT','queuedAt':stamp(),'trade':trade}
        db.execute('INSERT OR IGNORE INTO live_journal_outbox(id,payload) VALUES (?,?)', (event['id'],encoded(event)))

    def adopt_part_close(self, entry_id, outside, held):
        """Record a confirmed part sale so the app can manage what is left.

        Rupee figures kept for trailing are reduced in the same proportion as the
        quantity, so every trailing price level stays where it was."""
        with self.transaction() as db:
            position = json.loads(db.execute('SELECT payload FROM live_managed_positions WHERE id=?', (entry_id,)).fetchone()['payload'])
            share = held / position['quantity']
            for name in ('currentUnrealizedPnl','peakUnrealizedPnl','coreOptionTrailingFloorPnl','optionTrailingFloorPnl',
                         'coreOptionTrailArmAtGrossPnl','optionTrailingArmAtGrossPnl'):
                if position.get(name) is not None: position[name] *= share
            position['quantity'] = held
            db.execute('UPDATE live_managed_positions SET payload=? WHERE id=?', (encoded(position), entry_id))
            db.execute('''INSERT INTO live_external_closes VALUES (?,?,?)
                          ON CONFLICT(entry_id) DO UPDATE SET quantity=quantity+excluded.quantity''', (entry_id,outside,stamp()))
            db.execute('UPDATE live_part_sales SET confirmed=2 WHERE id=?', (entry_id,))
            db.execute('UPDATE live_outside_watch SET sale_seen=0,matched_since=NULL,tried_at=NULL,low_since=NULL,positions_at=NULL WHERE id=?', (entry_id,))

    def record_external_close(self, entry_id, quantity):
        """Close a trade sold outside the app. No sale price or profit is recorded."""
        now = stamp()
        with self.transaction() as db:
            entry = db.execute('SELECT * FROM live_intents WHERE id=?', (entry_id,)).fetchone()
            saved = db.execute('SELECT plan FROM live_plans WHERE id=?', (entry_id,)).fetchone()
            plan = json.loads(saved['plan']) if saved else {}
            symbol = json.loads(entry['payload'])['symbol']
            earlier = db.execute('SELECT quantity FROM live_external_closes WHERE entry_id=?', (entry_id,)).fetchone()
            total = quantity + (earlier['quantity'] if earlier else 0)
            trade = {'id':entry_id,'mode':'LIVE','executionMode':'REAL','symbol':symbol,'side':symbol[-2:],
                     'strategyFamily':plan.get('strategyFamily','CORE'),'quantity':entry['filled_qty'],
                     'entry':entry['average_price'],'openedAt':entry['created_at'],'entryOrderId':entry['broker_id'],
                     'brokerOrderPlaced':True,'exit':None,'pnl':None,'grossPnl':None,
                     'exitReason':'CLOSED_OUTSIDE_APP','needsChecking':True,'noticedClosedAt':now,
                     'closedOutsideQuantity':total,
                     'notes':'NEEDS CHECKING: closed outside the app. Sale price and profit or loss not recorded.'}
            # A checkpoint keeps it out of closed-trade totals, which need a price.
            event = {'id':entry_id+':OUTSIDE_CLOSE','type':'POSITION_CHECKPOINT','queuedAt':now,'trade':trade}
            db.execute('INSERT OR REPLACE INTO live_external_closes VALUES (?,?,?)', (entry_id,total,now))
            db.execute('INSERT OR IGNORE INTO live_journal_outbox(id,payload) VALUES (?,?)', (event['id'],encoded(event)))
            db.execute("UPDATE live_managed_positions SET state='CLOSED',exit_reason='CLOSED_OUTSIDE_APP' WHERE id=?", (entry_id,))

    def external_closes(self, limit=10):
        with self.transaction() as db:
            # A trade still being managed after a part sale is not listed yet.
            managed = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='live_managed_positions'").fetchone()
            still_open = "WHERE e.entry_id NOT IN (SELECT id FROM live_managed_positions WHERE state!='CLOSED')" if managed else ''
            rows = list(db.execute(f'''SELECT e.entry_id,e.quantity,e.noticed_at,i.payload FROM live_external_closes e
                                      JOIN live_intents i ON i.id=e.entry_id {still_open} ORDER BY e.noticed_at DESC LIMIT ?''', (limit,)))
        return [{'id':r['entry_id'],'quantity':r['quantity'],'noticedAt':r['noticed_at'],
                 'symbol':json.loads(r['payload'])['symbol']} for r in rows]

    def _release_refused(self, current):
        if current['state'] != 'UNKNOWN' or current['detail'] != 'BROKER_REFUSED':
            return current
        sent = datetime.fromisoformat(current['created_at'].replace('Z','+00:00')).timestamp()
        if self.clock()-sent < (REFUSED_EXIT_WAIT if current['parent_id'] else REFUSED_ENTRY_WAIT):
            return current
        self._update(current['id'], 'REJECTED', detail='BROKER_REFUSED')
        return self.get(current['id'])

    def recover(self):
        with self.transaction() as db:
            ids = [r['id'] for r in db.execute('SELECT id FROM live_intents WHERE state NOT IN (?,?,?,?,?)', tuple(TERMINAL))]
        return [self.reconcile(i) for i in ids]

    def record_open(self,entry_id,ticket):
        # The durable broker ledger remains authoritative when the journal is down.
        with self.transaction() as db:
            entry=db.execute('SELECT * FROM live_intents WHERE id=?',(entry_id,)).fetchone()
            if not entry or entry['parent_id'] or entry['state'] not in TERMINAL or not entry['filled_qty']:raise ValueError('ENTRY_NOT_SETTLED')
            payload=json.loads(entry['payload'])
            saved=db.execute('SELECT plan FROM live_plans WHERE id=?',(entry_id,)).fetchone()
            plan=json.loads(saved['plan']) if saved else {}
            lot=plan.get('lotSize')
            trade={**ticket,'id':entry_id,'mode':'LIVE','executionMode':'REAL','status':'OPEN',
                'symbol':payload['symbol'],'entry':entry['average_price'],'quantity':entry['filled_qty'],
                'lotSize':lot,'lots':entry['filled_qty']/lot if lot else None,
                'premiumCost':entry['average_price']*entry['filled_qty'],
                'openedAt':entry['created_at'],'entryOrderId':entry['broker_id'],'brokerOrderPlaced':True}
            event={'id':entry_id+':BROKER_OPENED','type':'TRADE_OPENED','queuedAt':entry['created_at'],'trade':trade}
            db.execute('INSERT OR IGNORE INTO live_journal_outbox(id,payload) VALUES (?,?)',(event['id'],encoded(event)))

    def drain_journal(self, journal):
        with self.transaction() as db:
            events = list(db.execute('SELECT id,payload FROM live_journal_outbox WHERE delivered=0 ORDER BY rowid'))
        for event in events:
            result = journal.event(json.loads(event['payload']))
            if result.get('ok') is not True:
                raise ValueError('JOURNAL_NOT_ACKNOWLEDGED')
            with self.transaction() as db:
                db.execute('UPDATE live_journal_outbox SET delivered=1 WHERE id=?',(event['id'],))
        return len(events)
