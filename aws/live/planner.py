"""Server-owned amount sizing. All readers are injected; no browser quote is trusted."""
from contextlib import contextmanager
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_CEILING, ROUND_FLOOR
import re
import sqlite3
import time
from zoneinfo import ZoneInfo

# Owner decision 1 Dec 2026: a new buy takes the whole lots that fit the saved Trade
# amount, and no more than the owner's saved Maximum lots, for practice and real.
# A blank Maximum lots means no separate lot limit. The owner chooses the number;
# none is built in. One buy open at a time still applies (see orders.py).


def decimal(value):
    try:
        if isinstance(value,bool): raise ValueError('INVALID_NUMBER')
        number = Decimal(str(value))
        if not number.is_finite(): raise ValueError('INVALID_NUMBER')
        return number
    except InvalidOperation as error:
        raise ValueError('INVALID_NUMBER') from error


def transactions(store):
    """`store` is a file path, or already a function giving a database transaction."""
    if callable(store):return store
    @contextmanager
    def transaction():
        db = sqlite3.connect(store, timeout=15)
        try:
            with db: yield db
        finally: db.close()
    return transaction


class FundsShort(ValueError):
    """INSUFFICIENT_AVAILABLE_FUNDS, carrying the numbers so the log and the app can say what was tried."""
    def __init__(self, detail):
        super().__init__('INSUFFICIENT_AVAILABLE_FUNDS')
        self.detail = detail


class MoneyMode:
    """Which money new buys use: 'PAPER' (the default) or 'REAL'.

    Real is a choice for one India trading day. On any other day it reads as Paper.
    It never unlocks real money by itself: the server's own lock still applies.
    """
    def __init__(self,store,clock=time.time):
        self.store,self.clock=transactions(store),clock
        with self.store() as db:db.execute('CREATE TABLE IF NOT EXISTS live_money_mode (id INTEGER PRIMARY KEY CHECK(id=1), mode TEXT NOT NULL, day TEXT NOT NULL)')
    def _today(self):
        return datetime.fromtimestamp(self.clock(),ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
    def get(self):
        with self.store() as db:row=db.execute('SELECT mode,day FROM live_money_mode WHERE id=1').fetchone()
        if not row:return 'PAPER'
        if row[0] not in ('PAPER','REAL'):raise ValueError('MONEY_MODE_UNAVAILABLE')
        return 'REAL' if row[0]=='REAL' and row[1]==self._today() else 'PAPER'
    def set(self,mode):
        if mode not in ('PAPER','REAL'):raise ValueError('INVALID_MONEY_MODE')
        with self.store() as db:db.execute('INSERT OR REPLACE INTO live_money_mode VALUES (1,?,?)',(mode,self._today()))


class RealArm:
    """The owner's own "Allow real money" button: real buys are allowed for one India day.

    The next day it reads as closed again. It is kept on the server, so it survives a restart
    that happens on the same day."""
    def __init__(self,store,clock=time.time):
        self.store,self.clock=transactions(store),clock
        with self.store() as db:db.execute('CREATE TABLE IF NOT EXISTS live_real_arm (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL)')
    def _today(self):
        return datetime.fromtimestamp(self.clock(),ZoneInfo('Asia/Kolkata')).strftime('%Y-%m-%d')
    def get(self):
        with self.store() as db:row=db.execute('SELECT day FROM live_real_arm WHERE id=1').fetchone()
        return bool(row and row[0]==self._today())
    def arm(self):
        with self.store() as db:db.execute('INSERT OR REPLACE INTO live_real_arm VALUES (1,?)',(self._today(),))
    def disarm(self):
        with self.store() as db:db.execute('DELETE FROM live_real_arm')


class LotLimit:
    """The owner's one saved Maximum lots, shared by practice and real. None is blank.

    A saved value that cannot be read raises, so that nothing is bought."""
    def __init__(self, store):
        self.transaction = transactions(store)
        with self.transaction() as db:
            db.execute('CREATE TABLE IF NOT EXISTS live_lot_limit (id INTEGER PRIMARY KEY CHECK(id=1), max_lots INTEGER)')
            db.execute('CREATE TABLE IF NOT EXISTS live_min_lots (id INTEGER PRIMARY KEY CHECK(id=1), min_lots INTEGER)')

    @staticmethod
    def check(value):
        if value is not None and (type(value) is not int or value < 1): raise ValueError('INVALID_MAX_LOTS')
        return value

    def get(self):
        with self.transaction() as db:
            row = db.execute('SELECT max_lots FROM live_lot_limit WHERE id=1').fetchone()
        return self.check(row[0]) if row else None

    def set(self, value):
        self.check(value)
        with self.transaction() as db:
            db.execute('INSERT INTO live_lot_limit VALUES (1,?) ON CONFLICT(id) DO UPDATE SET max_lots=excluded.max_lots', (value,))

    # Minimum lots: a floor for new buys. None (blank) means no floor, which is how it always was.
    def get_min(self):
        with self.transaction() as db:
            row = db.execute('SELECT min_lots FROM live_min_lots WHERE id=1').fetchone()
        return self.check(row[0]) if row else None

    def set_min(self, value):
        self.check(value)
        with self.transaction() as db:
            db.execute('INSERT INTO live_min_lots VALUES (1,?) ON CONFLICT(id) DO UPDATE SET min_lots=excluded.min_lots', (value,))


class EntryPlanner:
    def __init__(self, contracts, quotes, market_open, max_amount=0, fee_reserve=0, clock=time.time):
        self.contracts,self.quotes,self.market_open = contracts,quotes,market_open
        self.max_amount,self.fee_reserve,self.clock = decimal(max_amount),decimal(fee_reserve),clock
        if self.fee_reserve < 0: raise ValueError('INVALID_FEE_RESERVE')

    def quote(self, symbol):
        quote = self.quotes(symbol)
        now = self.clock()
        at = decimal(quote.get('at'))
        ask = decimal(quote.get('ask'))
        if quote.get('symbol') != symbol or not Decimal('-1') <= decimal(now)-at <= 3 or ask <= 0:
            raise ValueError('STALE_OR_INVALID_OPTION_QUOTE')
        return ask

    def plan(self, symbol, amount, available_funds, quantity_cap=None, max_lots=None, min_lots=None):
        if self.market_open() is not True: raise ValueError('ENTRY_SESSION_CLOSED')
        plan = self.size(symbol, amount, quantity_cap, max_lots, min_lots)
        self.check_funds(available_funds,plan['premiumCost'],plan)
        return plan

    def size(self, symbol, amount, quantity_cap=None, max_lots=None, min_lots=None):
        """Price and lots for an amount and Maximum lots. Reads contract and quote only."""
        if not isinstance(symbol,str) or not re.fullmatch(r'NSE:NIFTY[A-Z0-9]+(?:CE|PE)',symbol):
            raise ValueError('INVALID_NIFTY_CONTRACT')
        amount = decimal(amount).quantize(Decimal('.01'),rounding=ROUND_FLOOR)
        if amount <= 0 or amount > self.max_amount: raise ValueError('AMOUNT_LIMIT_NOT_SET_OR_EXCEEDED')
        contract = self.validate_contract(symbol)
        units,freeze = contract['lot_size'],contract['max_quantity']
        tick = decimal(contract['tick_size'])
        ask = self.quote(symbol)
        limit = (ask/tick).to_integral_value(rounding=ROUND_CEILING)*tick
        lots = int(amount//(limit*units))
        # The lower of the two: what the amount buys, and Maximum lots if one is saved.
        if LotLimit.check(max_lots) is not None: lots = min(lots,max_lots)
        # Minimum lots lifts a small amount up to the floor. A one-tap quantity cap below still wins.
        if LotLimit.check(min_lots) is not None: lots = max(lots,min_lots)
        # A one-tap buy never takes more than the quantity that was on screen.
        if quantity_cap is not None: lots = min(lots,quantity_cap//units)
        qty = lots*units
        if qty < units: raise ValueError('AMOUNT_CANNOT_BUY_ONE_LOT')
        if qty > freeze: raise ValueError('EXCHANGE_QUANTITY_LIMIT')
        premium = limit*qty
        return {'amount':float(amount),'maxLots':max_lots,'minLots':min_lots,'lots':lots,'lotSize':units,'buyPrice':float(limit),
                'premiumCost':float(premium),'feeReserve':float(self.fee_reserve),
                'payload':{'symbol':symbol,'qty':qty,'side':1,'type':1,'limitPrice':float(limit),
                           'productType':'INTRADAY','validity':'DAY','offlineOrder':False,
                           'stopPrice':0,'disclosedQty':0,'isSliceOrder':False}}

    def validate_contract(self, symbol):
        contract = self.contracts(symbol)
        units,freeze = contract.get('lot_size'),contract.get('max_quantity')
        now = decimal(self.clock())
        if (contract.get('symbol') != symbol or contract.get('active') is not True or
                type(units) is not int or units <= 0 or type(freeze) is not int or freeze < units or
                not Decimal('-30') <= now-decimal(contract.get('checked_at')) <= 86400 or
                decimal(contract.get('expires_at')) <= now):
            raise ValueError('STALE_OR_INVALID_CONTRACT')
        tick = decimal(contract.get('tick_size'))
        if tick <= 0: raise ValueError('INVALID_TICK_SIZE')
        return contract

    def check_funds(self, available, premium, plan=None):
        if decimal(available) < decimal(premium)+self.fee_reserve:
            plan = plan or {}
            needed = decimal(premium)+self.fee_reserve
            raise FundsShort({'symbol':(plan.get('payload') or {}).get('symbol'),'lots':plan.get('lots'),'lotSize':plan.get('lotSize'),
                              'quantity':(plan.get('payload') or {}).get('qty'),'price':plan.get('buyPrice'),'cost':float(decimal(premium)),
                              'reserve':float(self.fee_reserve),'needed':float(needed),'available':float(decimal(available)),
                              'short':float(needed-decimal(available)),'amount':plan.get('amount'),'minLots':plan.get('minLots'),'maxLots':plan.get('maxLots')})
