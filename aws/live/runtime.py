"""One serial owner for real intents, shared exits and restart protection.

All broker mutations still require the separately configured host's send gate.
The browser supplies actions and budget only; never contract/quote/stop decisions.
"""
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
from decimal import ROUND_FLOOR
import json
import re
import sqlite3
import threading
import time
import uuid
import filters
from orders import TERMINAL,encoded
from planner import FundsShort,LotLimit,decimal
from notify import funds_message
from protection import RESEND_AFTER

TZ=ZoneInfo('Asia/Kolkata')
# Owner decision 27 Nov 2026: whatever is still open is sold from 15:18 IST.
FORCED_CLOSE=(15,18)
STALE_READING_ALERT_SECONDS=15
# A second manual tap for the same strategy this soon is treated as a mistake.
DOUBLE_TAP_SECONDS=3
REASON=re.compile(r'[A-Z_]{3,60}')
# Sales for these reasons say nothing about whether a strategy exit works.
# What the app is shown about an open trade: chart levels and profit protection.
DETAILS=('side','openedAt','underlyingEntry','underlyingStop','underlyingTarget','scalpMaxHoldMinutes',
         'scalpTrailingActive','scalpTrailingFloorR','optionTrailingActive','optionTrailingFloorPnl',
         'coreOptionTrailingActive','coreOptionTrailingFloorPnl','coreTargetIndexTrailActive',
         'coreTargetIndexTrailStop','peakUnrealizedPnl','optionTrailingArmAtGrossPnl','trailStyle','bestR')
CLOSED_SHOWN=6
NOT_STRATEGY_EXITS={'USER_EXIT','END_OF_DAY','PROTECTION_FAILED','PROTECTION_LOST','STOP_NOT_FILLED','STOP_PART_FILLED','CLOSED_OUTSIDE_APP'}

# Owner request 1 Dec 2026: manual buys were refused by tiny price rises between the
# screen and the tap. A one-tap buy may pay up to 1% above the price shown, never more
# lots than shown and never more than the Trade amount. Automatic buying is unchanged.
PRICE_ALLOWANCE=decimal('0.01')


class Runtime:
    def __init__(self,execution,manager,feed,market,*,max_amount=30000,clock=time.time,day_clock=None,lot_limit=None):
        # Set by the host's Paper / Real switch. It raises when new buys belong to the other money.
        self.money_gate=None;self.lock_sync=None
        # Practice-only analysis version: also takes a Scalp setup the automatic rules rejected, and records why.
        # Never set on the real runtime.
        self.analysis_scalp=False
        # Practice-only looser profit rule for Scalp (later trail start, more profit kept). Never set on the real runtime.
        self.loose_trail=False
        self.early_lock=False
        self.execution,self.orders,self.manager,self.feed,self.market=execution,execution.orders,manager,feed,market
        self.day_clock=day_clock or clock;self.reading_missing_since=None;self.reading_stale=False
        self.alert=None;self.max_amount=decimal(max_amount);self.clock=clock;self.lock=threading.RLock();self.last_error=None;self.attention_detail=None;self.timings={}
        # Kept apart from the other settings: practice and real share it, the strategy
        # reading never sees it, and an earlier version still starts after a roll-back.
        self.lot_limit=lot_limit or LotLimit(self.orders.transaction)
        with self.orders.transaction() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS live_requests (
                id TEXT PRIMARY KEY, strategy TEXT NOT NULL, automatic INTEGER NOT NULL,
                ticket TEXT NOT NULL, stop REAL NOT NULL, state TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS live_runtime_settings (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS live_refusals (id INTEGER PRIMARY KEY AUTOINCREMENT,strategy TEXT NOT NULL,automatic INTEGER NOT NULL,
                    reason TEXT NOT NULL,setup_id TEXT NOT NULL,symbol TEXT,side TEXT,first_at REAL NOT NULL,last_at REAL NOT NULL,count INTEGER NOT NULL,
                    spot REAL,detail TEXT,ticket TEXT,UNIQUE(strategy,setup_id,reason));
                CREATE TABLE IF NOT EXISTS live_entry_cancels (id TEXT PRIMARY KEY,state TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS live_entry_cancel_times (id TEXT PRIMARY KEY,sent_at REAL NOT NULL);''')
            db.execute('INSERT OR IGNORE INTO live_runtime_settings VALUES (1,?)',(encoded({'tradeAmount':float(self.max_amount),'mentorAutoOpen':False,'scalpAutoOpen':False,'controlledResearch':True,'experimentalResearch':False}),))
    def settings(self):
        with self.orders.transaction() as db:return {**filters.DEFAULTS,**json.loads(db.execute('SELECT payload FROM live_runtime_settings WHERE id=1').fetchone()[0])}
    def shown_settings(self):
        # An unreadable limit shows as 0 (nothing is bought) and can be saved again.
        # Showing it never interrupts the watching of an open trade.
        try:max_lots=self.lot_limit.get()
        except (ValueError,sqlite3.Error):max_lots=0
        try:min_lots=self.lot_limit.get_min()
        except (ValueError,sqlite3.Error):min_lots=None
        return {**self.settings(),'maxLots':max_lots,'minLots':min_lots}
    def set_settings(self,payload):
        if set(payload)-{'tradeAmount','maxLots','minLots','mentorAutoOpen','scalpAutoOpen','jAutoOpen','controlledResearch','experimentalResearch',*filters.KEYS}:raise ValueError('INVALID_SETTINGS')
        payload=dict(payload);changes_lots='maxLots' in payload;max_lots=payload.pop('maxLots',None)
        changes_min='minLots' in payload;min_lots=payload.pop('minLots',None)
        if LotLimit.check(min_lots) is not None and min_lots>self.orders.max_quantity:raise ValueError('INVALID_MIN_LOTS')
        # The floor can never be above the ceiling that will be saved.
        ceiling=max_lots if changes_lots else self.lot_limit.get()
        floor=min_lots if changes_min else self.lot_limit.get_min()
        if floor is not None and ceiling is not None and floor>ceiling:raise ValueError('MIN_LOTS_ABOVE_MAX_LOTS')
        # A lot is at least one unit, so the exchange's largest order quantity bounds it.
        if LotLimit.check(max_lots) is not None and max_lots>self.orders.max_quantity:raise ValueError('INVALID_MAX_LOTS')
        with self.lock:
            # Real automatic buying can be switched on only while the switch is on Real.
            if any(payload.get(key) is True for key in ('mentorAutoOpen','scalpAutoOpen','jAutoOpen')):self._check_money(automatic_switch=True)
            prior=self.settings();value={**prior,**payload};amount=decimal(value['tradeAmount'])
            if not 0<amount<=self.max_amount:raise ValueError('AMOUNT_LIMIT_EXCEEDED')
            if any(type(value[k]) is not bool for k in value if k!='tradeAmount'):raise ValueError('INVALID_SETTINGS')
            value['tradeAmount']=float(amount)
            with self.orders.transaction() as db:db.execute('UPDATE live_runtime_settings SET payload=? WHERE id=1',(encoded(value),))
            if changes_lots:self.lot_limit.set(max_lots)
            if changes_min:self.lot_limit.set_min(min_lots)
            shown=self.shown_settings()
            return {**value,'maxLots':shown['maxLots'],'minLots':shown['minLots']}
    def _active(self):
        with self.orders.transaction() as db:
            return [dict(r) for r in db.execute("SELECT * FROM live_requests WHERE state NOT IN ('CLOSED','NO_FILL','EXPIRED')")]
    def _enabled(self):
        # The daily "Allow real money" lock is re-read first, so it closes itself at midnight.
        if self.lock_sync:self.lock_sync()
        return self.orders.enabled is True and getattr(self.orders.broker,'send_enabled',False) is True
    def _check_money(self,automatic_switch=False):
        """Stops a new buy that belongs to the other money. Sales and stops never ask."""
        if self.money_gate:self.money_gate(automatic_switch)
    def _exits_allowed(self):
        return ((self.orders.enabled is True or self.orders.exits_enabled is True)
                and getattr(self.orders.broker,'send_enabled',False) is True)
    def acceptance(self):
        from fyers_broker import FyersBroker
        from fyers_rest import FyersRest
        real=isinstance(self.orders.broker,FyersBroker) and isinstance(self.orders.broker.client,FyersRest)
        with self.orders.transaction() as db:
            managed=list(db.execute('SELECT * FROM live_managed_positions'))
            stops={r['id']:dict(r) for r in db.execute('SELECT * FROM live_intents WHERE parent_id IS NOT NULL')}
            delivered={r['id'] for r in db.execute('SELECT id FROM live_journal_outbox WHERE delivered=1')}
        stop_proof=real and any(json.loads(r['payload']).get('stopConfirmed') is True and r['exit_reason']!='PROTECTION_FAILED' and stops.get(r['stop_intent'],{}).get('state') in ('PENDING','FILLED','CANCELLED') for r in managed)
        verified=set()
        for row in managed:
            if real and row['state']=='CLOSED' and row['exit_reason'] and row['exit_reason'] not in NOT_STRATEGY_EXITS and row['id']+':BROKER_CLOSED' in delivered:
                verified.add(json.loads(row['payload'])['strategyFamily'])
        verified.discard('J')
        return {'brokerStopsVerified':bool(stop_proof),'webSocketExitStrategiesVerified':sorted(verified),
                'actualBrokerAcceptanceVerified':stop_proof and verified=={'CORE','SCALP'}}
    def status(self):
        with self.lock:
            rows=self._active()
            return {'ok':True,'mode':'OWNED_EXECUTION_HOST','actualLiveExecutionHostReleased':True,
                'realMoneyEnabled':self._enabled(),'exitsAllowed':self._exits_allowed(),'settings':self.shown_settings(),'positions':[self._position(r) for r in rows],
                'closedToday':self.closed_today(),'autoEntryReason':dict(self.__dict__.get('skips',{})),'fundsShort':self._fresh_funds_short(),'entryWhy':self._entry_why(),'filterWhy':self._filter_why(),
                'attentionRequired':self.last_error,'attentionDetail':self.attention_detail,'lastTimingsMs':{**self.timings,**self.manager.steps},'strategyReadingStale':self.reading_stale,
                'needsChecking':self.orders.external_closes(),'partSales':self.manager.outside.part_sales(),**self.acceptance()}
    def _position(self,row):
        item={'id':row['id'],'strategy':row['strategy'],'state':row['state'],'symbol':json.loads(row['ticket'])['symbol']}
        managed=self.manager.get(row['id'])
        if managed:
            held=json.loads(managed['payload'])
            stop=self.orders.get(managed['stop_intent'])
            item.update({'protected':managed['state']=='MANAGING','quantity':held.get('quantity'),'entry':held.get('entry'),'lastPrice':held.get('currentPrice'),
                         'stop':json.loads(stop['payload']).get('stopPrice') if stop else None,
                         'selling':bool(managed['exit_intent']),
                         'details':{k:held[k] for k in DETAILS if held.get(k) is not None}})
        return item
    def closed_today(self):
        """Today's latest finished trades, so the app can announce how each ended.

        Only a trade with a recorded sale of every unit gets a result."""
        orders=self.orders
        today=self._day(self.day_clock())
        with orders.transaction() as db:
            rows=[dict(r) for r in db.execute("SELECT id,strategy,created FROM live_requests WHERE state='CLOSED' ORDER BY created DESC LIMIT ?",(CLOSED_SHOWN,))]
        result=[]
        for row in rows:
            entry,managed=orders.get(row['id']),self.manager.get(row['id'])
            if self._day(row['created'])!=today or not entry or not managed:continue
            with orders.transaction() as db:
                sales=[dict(r) for r in db.execute('SELECT filled_qty,average_price FROM live_intents WHERE parent_id=? AND filled_qty>0',(row['id'],))]
            sold=sum(s['filled_qty'] for s in sales)
            if not sold or sold!=entry['filled_qty']:continue
            value=sum(s['filled_qty']*s['average_price'] for s in sales)
            result.append({'id':row['id'],'strategy':row['strategy'],'symbol':json.loads(entry['payload'])['symbol'],'quantity':sold,
                           'entry':entry['average_price'],'exit':round(value/sold,2),'pnl':round(value-entry['average_price']*sold,2),
                           'reason':managed['exit_reason'] or 'PRACTICE_STOP' if getattr(self.orders.broker,'is_pretend',False) else managed['exit_reason'] or 'BROKER_PROTECTIVE_STOP'})
        return result
    @staticmethod
    def _day(at):
        return datetime.fromtimestamp(at,TZ).strftime('%Y-%m-%d')
    def prepare(self,intent_id,strategy,automatic=False,quantity_cap=None):
        with self.lock:
            if strategy not in ('CORE','SCALP','J') or type(automatic) is not bool:raise ValueError('INVALID_STRATEGY')
            if str(uuid.UUID(intent_id))!=intent_id:raise ValueError('INVALID_INTENT_ID')
            with self.orders.transaction() as db:prior=db.execute('SELECT * FROM live_requests WHERE id=?',(intent_id,)).fetchone()
            if prior:
                if prior['strategy']!=strategy or bool(prior['automatic'])!=automatic:raise ValueError('INTENT_REUSED')
                return self.execution.prepare(intent_id,json.loads(prior['ticket'])['symbol'],self.settings()['tradeAmount'],strategy)
            self._check_money()
            if any(r['strategy']==strategy  for r in self._active()):raise ValueError('STRATEGY_POSITION_ALREADY_ACTIVE')
            if self.orders.buy_in_use():raise ValueError('LOT_LIMIT_IN_USE')
            if self.last_error:raise ValueError('RECONCILIATION_ATTENTION_REQUIRED')
            if self.market.session_open() is not True:raise ValueError('ENTRY_SESSION_CLOSED')
            data=self.market.current();ticket=data['tickets'].get(strategy+('_AUTO' if automatic else '_MANUAL'))
            analysis_pick=False
            if automatic and not isinstance(ticket,dict):
                ticket=self._analysis_ticket(data,strategy);analysis_pick=isinstance(ticket,dict)
            if not isinstance(ticket,dict):raise ValueError('MENTOR_ENTRY_NOT_READY')
            spot=None
            try:
                symbol=ticket['symbol'];pair=self.feed.pair(symbol);spot=pair.get('nifty')
                tick,stop=self._initial_stop(ticket)
                if not tick<stop<decimal(pair['optionPrice']):raise ValueError('VALID_INITIAL_BROKER_STOP_REQUIRED')
                # Revalidate structural stop against the current shared-socket index.
                direction=1 if ticket.get('side')=='CE' else -1
                if ticket.get('side') not in ('CE','PE') or direction*(decimal(pair['nifty'])-decimal(ticket.get('underlyingStop')))<=0:raise ValueError('STRUCTURAL_STOP_ALREADY_HIT')
                ticket={**ticket,'underlyingEntry':pair['nifty']}
                # Filters that are switched on stop a buy that fails them, automatic or by hand. With none on, nothing changes.
                evidence=self.market.evidence(ticket,pair['nifty']) if hasattr(self.market,'evidence') else None
                verdict=filters.check(self.settings(),strategy,ticket,data.get('snapshot'),self.clock(),evidence)
                if not verdict['ok']:raise ValueError(verdict['reason'] or 'ENTRY_FILTER_BLOCKED')
                if automatic or verdict['tags'] and not verdict['tags'][0].endswith('standard'):
                    ticket={**ticket,'entryFilters':verdict['tags'],'entryFilterReadings':verdict['readings']}
                if automatic and analysis_pick:ticket=self._analysis_mark(ticket,[t for t in verdict['tags'] if not t.endswith('standard')])
                if self.loose_trail and strategy=='SCALP':ticket={**ticket,'trailStyle':'LOOSE'}
                if self.early_lock and strategy=='SCALP':ticket={**ticket,'trailStyle':'EARLY_LOCK'}
                try:plan=self.execution.prepare(intent_id,symbol,self.settings()['tradeAmount'],strategy,quantity_cap,self.lot_limit.get(),self.lot_limit.get_min())
                except FundsShort as short:
                    self._funds_short(strategy,short.detail);raise
                self.__dict__.setdefault('funds_short',{}).pop(strategy,None)
                plan.update({'initialStop':float(stop),'underlyingStop':ticket['underlyingStop'],'strategyFamily':strategy})
                with self.orders.transaction() as db:
                    db.execute('INSERT INTO live_requests VALUES (?,?,?,?,?,?,?)',(intent_id,strategy,int(automatic),encoded(ticket),float(stop),'PREPARED',self.clock()))
            except ValueError as refused:
                if str(refused).isupper():self._record_refusal(strategy,automatic,str(refused),ticket if isinstance(ticket,dict) else {},getattr(refused,'detail',None),spot)
                raise
            return plan
    ANALYSIS_MIN_SCORE=70
    def _analysis_ticket(self,data,strategy):
        """The Scalp setup the automatic rules turned down, when this is the practice analysis version.

        Needs the basic conditions (the manual ticket exists) and the same score floor as automatic Scalp."""
        if not self.analysis_scalp or strategy!='SCALP':return None
        ticket=data['tickets'].get('SCALP_MANUAL')
        if not isinstance(ticket,dict) or not ticket.get('setupId'):return None
        try:score=float(ticket.get('score'))
        except (TypeError,ValueError):return None
        return ticket if score>=self.ANALYSIS_MIN_SCORE else None
    @staticmethod
    def _analysis_mark(ticket,extra_tags=()):
        evaluation=ticket.get('scalpEntryEvaluation') or {}
        readings={}
        stop=evaluation.get('riskPoints');atr=evaluation.get('atr');spot=evaluation.get('spot');trigger=evaluation.get('trigger')
        if isinstance(stop,(int,float)):readings['stopDistance']=round(stop,2)
        if isinstance(atr,(int,float)):readings['atr']=round(atr,2)
        if isinstance(spot,(int,float)) and isinstance(trigger,(int,float)):readings['pastTrigger']=round(abs(spot-trigger),2)
        why=ticket.get('scalpAutoRejectReason')
        readings['autoSkipReason']=why if isinstance(why,str) and why else 'Automatic Scalp rules were met.'
        return {**ticket,'initiatedBy':'MENTOR','openedByMentor':True,'entryMethod':'AUTO','manualResearch':False,'scalpManualOverride':False,
                'entryFilters':['Scalp · every setup',*extra_tags],'entryFilterReadings':{**readings,**(ticket.get('entryFilterReadings') or {})}}
    def _initial_stop(self,ticket):
        tick=decimal(self.execution.planner.validate_contract(ticket['symbol'])['tick_size'])
        return tick,(decimal(ticket.get('hardOptionStop'))/tick).to_integral_value(rounding=ROUND_FLOOR)*tick
    def preview(self,trade_amount):
        """What a Buy tap would ask for now. Saves nothing and sends nothing.

        An estimate only: every safety and price check runs again on the tap."""
        with self.lock:
            amount=decimal(trade_amount)
            if not 0<amount<=self.max_amount:raise ValueError('AMOUNT_LIMIT_EXCEEDED')
            max_lots=self.lot_limit.get();min_lots=self.lot_limit.get_min()
            trades={}
            for strategy in ('CORE','SCALP','J'):
                try:
                    self._check_money()
                    if any(r['strategy']==strategy for r in self._active() if r['state']!='PREPARED'):raise ValueError('STRATEGY_POSITION_ALREADY_ACTIVE')
                    if self.orders.buy_in_use():raise ValueError('LOT_LIMIT_IN_USE')
                    if self.last_error:raise ValueError('RECONCILIATION_ATTENTION_REQUIRED')
                    ticket=self.market.current()['tickets'].get(strategy+'_MANUAL')
                    if not isinstance(ticket,dict):raise ValueError('MENTOR_ENTRY_NOT_READY')
                    plan=self.execution.planner.size(ticket['symbol'],amount,max_lots=max_lots,min_lots=min_lots)
                    stop=self._initial_stop(ticket)[1]
                    trades[strategy]={'available':True,'symbol':ticket['symbol'],'quantity':plan['payload']['qty'],
                        'lots':plan['lots'],'buyPrice':plan['buyPrice'],'premiumCost':plan['premiumCost'],
                        'feeReserve':plan['feeReserve'],'initialStop':float(stop)}
                except Exception as error:
                    trades[strategy]={'available':False,'reason':self._reason(error,'PRICE_NOT_AVAILABLE')}
            return {'tradeAmount':float(amount),'maxLots':max_lots,'minLots':min_lots,'trades':trades}
    @staticmethod
    def _reason(error,fallback):
        text=str(error)
        return text if isinstance(error,ValueError) and REASON.fullmatch(text) else fallback
    def buy(self,intent_id,strategy,symbol,quantity,max_price,amount):
        """One tap: prepare and submit exactly what was on screen, at most once.

        A raised ValueError means no order was sent."""
        with self.lock:
            if strategy not in ('CORE','SCALP','J'):raise ValueError('INVALID_STRATEGY')
            if not isinstance(intent_id,str) or str(uuid.UUID(intent_id))!=intent_id:raise ValueError('INVALID_INTENT_ID')
            if not isinstance(symbol,str) or type(quantity) is not int or quantity<=0 or decimal(max_price)<=0:raise ValueError('INVALID_BUY')
            with self.orders.transaction() as db:prior=db.execute('SELECT * FROM live_requests WHERE id=?',(intent_id,)).fetchone()
            if prior:
                if prior['strategy']!=strategy or prior['automatic']:raise ValueError('INTENT_REUSED')
                return {**self._outcome(intent_id,prior['state']),'duplicate':True}
            if not self._enabled():raise ValueError('REAL_MONEY_DISABLED')
            # Checked before anything is saved: a tap for the other money changes nothing.
            self._check_money()
            with self.orders.transaction() as db:
                if db.execute("SELECT 1 FROM live_requests WHERE strategy=? AND automatic=0 AND state!='EXPIRED' AND created>?",
                              (strategy,self.clock()-DOUBLE_TAP_SECONDS)).fetchone():raise ValueError('DUPLICATE_TAP')
            self.set_settings({'tradeAmount':amount})
            try:
                plan=self.prepare(intent_id,strategy,quantity_cap=quantity)
                if plan['payload']['symbol']!=symbol:raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
                price,seen=decimal(plan['buyPrice']),decimal(max_price)
                if price>seen*(1+PRICE_ALLOWANCE):raise ValueError('PRICE_MOVED_REFRESH_PLAN')
                # The quantity shown must be what the amount and Maximum lots give at the
                # price shown. Fewer lots are accepted only when a small price rise means
                # they no longer fit.
                units=plan['lotSize'];bought=plan['payload']['qty']
                lots=int(decimal(amount)//(seen*units))
                if plan['maxLots'] is not None:lots=min(lots,plan['maxLots'])
                if plan.get('minLots') is not None:lots=max(lots,plan['minLots'])
                if quantity!=lots*units or (bought!=quantity and price<=seen):
                    raise ValueError('TRADE_CHANGED_LOOK_AGAIN')
                self.submit(intent_id)
            except Exception as error:
                if self.orders.get(intent_id):
                    return {'id':intent_id,'state':'UNCLEAR','symbol':symbol,'quantity':quantity}
                self._not_sent(intent_id,strategy)
                raise ValueError(self._reason(error,'BROKER_CHECK_FAILED_NO_ORDER')) from None
            with self.orders.transaction() as db:state=db.execute('SELECT state FROM live_requests WHERE id=?',(intent_id,)).fetchone()['state']
            return {**self._outcome(intent_id,state),'symbol':symbol,'quantity':quantity}
    def _not_sent(self,intent_id,strategy):
        # No order record: free the slot, and remember the tap so a late copy cannot buy.
        with self.orders.transaction() as db:
            db.execute("INSERT OR IGNORE INTO live_requests VALUES (?,?,?,?,?,?,?)",(intent_id,strategy,0,encoded({'symbol':''}),0.0,'EXPIRED',self.clock()))
            db.execute("UPDATE live_requests SET state='EXPIRED' WHERE id=?",(intent_id,))
    def _outcome(self,id,request_state):
        entry=self.orders.get(id)
        if not entry:return {'id':id,'state':'NOT_SENT'}
        managed=self.manager.get(id)
        if managed:
            state=managed['state']
            return {'id':id,'state':state,'protectionConfirmed':state=='MANAGING'}
        if request_state in ('NO_FILL','CLOSED'):return {'id':id,'state':request_state}
        return {'id':id,'state':'WAITING'}
    def submit(self,intent_id):
        began=time.monotonic()
        try:return self._submit(intent_id)
        finally:self.timings['buy']=int((time.monotonic()-began)*1000)
    def _submit(self,intent_id):
        with self.lock:
            if not self._enabled():raise ValueError('REAL_MONEY_DISABLED')
            with self.orders.transaction() as db:row=db.execute('SELECT * FROM live_requests WHERE id=?',(intent_id,)).fetchone()
            if not row:raise ValueError('UNKNOWN_PREPARED_ENTRY')
            if row['state'] in ('CLOSED','NO_FILL'):return {'id':intent_id,'state':row['state']}
            if row['state']=='EXPIRED':raise ValueError('PLAN_EXPIRED')
            existing=self.orders.get(intent_id)
            if existing:return self._entry_progress(intent_id)
            self._check_money()
            # Expired or changed strategy is not silently approved at submit time.
            data=self.market.current();ticket=json.loads(row['ticket'])
            current=data['tickets'].get(row['strategy']+('_AUTO' if row['automatic'] else '_MANUAL'))
            if not current and row['automatic']:current=self._analysis_ticket(data,row['strategy'])
            if not current or current.get('symbol')!=ticket['symbol'] or current.get('underlyingStop')!=ticket.get('underlyingStop'):raise ValueError('MENTOR_PLAN_CHANGED_REFRESH')
            pair=self.feed.pair(ticket['symbol'])
            direction=1 if ticket.get('side')=='CE' else -1
            if direction*(decimal(pair['nifty'])-decimal(ticket['underlyingStop']))<=0:raise ValueError('STRUCTURAL_STOP_ALREADY_HIT')
            if decimal(pair['optionPrice'])<=decimal(row['stop']):raise ValueError('INITIAL_STOP_ALREADY_HIT')
            # A buy not yet sent is a new buy: it must still fit the saved Maximum lots.
            max_lots=self.lot_limit.get()
            if max_lots is not None and self._planned_lots(intent_id)>max_lots:raise ValueError('MAX_LOTS_CHANGED_LOOK_AGAIN')
            with self.orders.transaction() as db:
                if db.execute("SELECT 1 FROM live_requests WHERE strategy=? AND id!=? AND state NOT IN ('PREPARED','CLOSED','NO_FILL','EXPIRED')",(row['strategy'],intent_id)).fetchone():raise ValueError('STRATEGY_POSITION_ALREADY_ACTIVE')
                db.execute("UPDATE live_requests SET state='SUBMIT_REQUESTED' WHERE id=?",(intent_id,))
            try:self.execution.submit(intent_id)
            except Exception as refused:
                if isinstance(refused,FundsShort):self._funds_short(row['strategy'],refused.detail)
                if isinstance(refused,ValueError) and str(refused).isupper():
                    try:self._record_refusal(row['strategy'],row['automatic'],str(refused),json.loads(row['ticket']),getattr(refused,'detail',None))
                    except Exception:pass
                # The order record is saved before anything is sent, so no
                # record means nothing reached the broker.
                if not self.orders.get(intent_id):self._state(intent_id,'NO_FILL')
                raise
            try:return self._entry_progress(intent_id)
            except Exception:
                self.last_error='OWNED_POSITION_REQUIRES_ATTENTION';raise
    def _with_j_trail(self,snapshot,data,managed):
        """A J trade is watched against the server's own Supertrend reading. Other trades get the snapshot unchanged."""
        try:position=json.loads(managed['payload'])
        except (TypeError,ValueError):return snapshot
        if position.get('strategyFamily')!='J' or not data:return snapshot
        trail=((data.get('j') or {}).get('trail') or {}).get(position.get('side'))
        if not isinstance(trail,dict):return snapshot
        return {**snapshot,'jTrail':{**trail,'at':data.get('generatedAt')}}
    def _planned_lots(self,intent_id):
        with self.orders.transaction() as db:plan=db.execute('SELECT plan FROM live_plans WHERE id=?',(intent_id,)).fetchone()
        if not plan:raise ValueError('UNKNOWN_PLAN')
        return json.loads(plan['plan'])['lots']
    def _state(self,id,state):
        with self.orders.transaction() as db:db.execute('UPDATE live_requests SET state=? WHERE id=?',(state,id))
    def _cancel_unfilled_entry(self,entry):
        if entry['state'] in TERMINAL:return entry
        if not entry['broker_id']:raise ValueError('ENTRY_OUTCOME_UNKNOWN_CHECK_BROKER')
        now=self.clock()
        with self.orders.transaction() as db:
            prior=db.execute('SELECT sent_at FROM live_entry_cancel_times WHERE id=?',(entry['id'],)).fetchone()
            send=not prior or now-prior['sent_at']>=RESEND_AFTER
            if send:
                db.execute('INSERT OR REPLACE INTO live_entry_cancels(id,state) VALUES (?,?)',(entry['id'],'SUBMITTING'))
                db.execute('INSERT OR REPLACE INTO live_entry_cancel_times VALUES (?,?)',(entry['id'],now))
        if send:
            try:self.orders.broker.cancel_order(entry['broker_id'])
            except Exception:pass
        # Acknowledgement is not enough; only a terminal orderbook result settles.
        entry=self.orders.reconcile(entry['id'])
        if entry['state'] not in TERMINAL:raise ValueError('ENTRY_CANCEL_NOT_CONFIRMED')
        return entry
    def _entry_progress(self,id):
        if not self.orders.get(id):
            self._state(id,'NO_FILL');return {'id':id,'state':'NO_FILL'}
        entry=self.orders.reconcile(id)
        with self.orders.transaction() as db:request=dict(db.execute('SELECT * FROM live_requests WHERE id=?',(id,)).fetchone())
        if entry['state'] not in TERMINAL:
            # Any partial fill triggers cancellation immediately; otherwise expire
            # the unfilled order after three seconds, without resubmitting it.
            if entry['filled_qty'] or self.clock()-datetime.fromisoformat(entry['created_at'].replace('Z','+00:00')).timestamp()>=3:entry=self._cancel_unfilled_entry(entry)
            else:return {'id':id,'state':entry['state'],'filledQuantity':entry['filled_qty']}
        if not entry['filled_qty']:
            self._state(id,'NO_FILL');return {'id':id,'state':'NO_FILL'}
        ticket=json.loads(request['ticket'])
        self.orders.record_open(id,ticket)
        try:tracked=self.manager.track(id,ticket,request['stop'])
        except Exception:
            with self.orders.transaction() as db:closed=sum(r['filled_qty'] for r in db.execute('SELECT filled_qty FROM live_intents WHERE parent_id=?',(id,)))
            if closed==entry['filled_qty']:
                self.orders.drain_journal(self.manager.journal);self._state(id,'CLOSED');return {'id':id,'state':'CLOSED'}
            raise
        self._state(id,'MANAGING' if tracked['state']!='CLOSED' else 'CLOSED')
        self.orders.drain_journal(self.manager.journal)
        return {'id':id,'state':tracked['state'],'filledQuantity':entry['filled_qty'],'protectionConfirmed':tracked['state']=='MANAGING'}
    def request_exit(self,entry_id):
        began=time.monotonic()
        try:return self._request_exit_now(entry_id)
        finally:self.timings['sell']=int((time.monotonic()-began)*1000)
    def _request_exit_now(self,entry_id):
        with self.lock:
            managed=self.manager.get(entry_id)
            if not managed:raise ValueError('UNKNOWN_OWNED_POSITION')
            if managed['state']=='CLOSED':return {'state':'CLOSED'}
            self.manager._request_exit(entry_id,'USER_EXIT')
            # A sale is priced from its own fresh bid check, not the paired feed.
            result=self.manager.pulse(entry_id,{},{})
            if result.get('state')=='CLOSED':self._state(entry_id,'CLOSED')
            return result
    def cycle(self,report=True):
        """One pass of the trade watcher. The background loops pass report=False: nobody reads the status they would build."""
        with self.lock:
            with self.orders.transaction() as db:db.execute("UPDATE live_requests SET state='EXPIRED' WHERE state='PREPARED' AND created<?",(self.clock()-15,))
            errors=[];rows=self._active();symbols=set()
            reading_ok=False
            try:
                data=self.market.current();snapshot=data.get('snapshot',{});reading_ok=True
                symbols.update(t['symbol'] for t in data['tickets'].values() if isinstance(t,dict))
            except Exception:snapshot={}
            if reading_ok or not any(self.manager.get(r['id']) for r in rows):self.reading_missing_since=None
            elif self.reading_missing_since is None:self.reading_missing_since=self.clock()
            self.reading_stale=self.reading_missing_since is not None and self.clock()-self.reading_missing_since>=STALE_READING_ALERT_SECONDS
            local=datetime.fromtimestamp(self.day_clock(),TZ);closing=(local.hour,local.minute)>=FORCED_CLOSE
            for row in rows:symbols.add(json.loads(row['ticket'])['symbol'])
            self.feed.subscriptions(symbols)
            for row in rows:
                if row['state']=='PREPARED':continue
                try:
                    managed=self.manager.get(row['id'])
                    if not managed:self._entry_progress(row['id']);managed=self.manager.get(row['id'])
                    if managed:
                        # Reconcile protective fills even without a fresh market tick.
                        polled=self.manager.poll(row['id'])
                        if polled['state']=='CLOSED':
                            self._state(row['id'],'CLOSED');continue
                        managed=self.manager.get(row['id'])
                        if closing and not managed['exit_intent']:managed=self.manager._request_exit(row['id'],'END_OF_DAY')
                        if managed['state']=='PROTECTING':managed=self.manager.try_protect(row['id'])
                        if managed['exit_intent']:pair={}
                        else:pair=self.feed.pair(json.loads(managed['payload'])['symbol'])
                        result=self.manager.pulse(row['id'],pair,self._with_j_trail(snapshot,data if reading_ok else None,managed))
                        if result.get('state')=='CLOSED':self._state(row['id'],'CLOSED')
                        elif self.manager.exit_overdue(row['id']):errors.append('EXIT_OVERDUE')
                        if self.manager.get(row['id'])['state']=='PROTECTING':errors.append('STOP_UNCONFIRMED')
                except Exception as error:
                    errors.append(type(error).__name__)
                    # Fixed reason codes only (e.g. STALE_EXIT_QUOTE), so the cause is visible.
                    self.attention_detail=str(error) if isinstance(error,ValueError) and str(error).isupper() else type(error).__name__
            self.last_error='OWNED_POSITION_REQUIRES_ATTENTION' if errors else None
            if not errors:self.attention_detail=None
            self.orders.drain_journal(self.manager.journal)
            if not self._enabled():self._skip('ALL','MONEY_SWITCH_OFF_FOR_THIS_SIDE')
            elif errors:self._skip('ALL','NEEDS_ATTENTION_'+'_'.join(sorted(set(errors))))
            if self._enabled() and not errors:
                settings=self.settings()
                for strategy,key in [('CORE','mentorAutoOpen'),('SCALP','scalpAutoOpen'),('J','jAutoOpen')]:
                    if settings.get(key) is not True:self._skip(strategy,'AUTO_OPEN_SWITCH_OFF');continue
                    if any(r['strategy']==strategy for r in self._active()):self._skip(strategy,'ALREADY_HAVE_OPEN_TRADE');continue
                    if self.orders.buy_in_use():self._skip(strategy,'ANOTHER_BUY_IN_PROGRESS');continue
                    try:
                        data_now=self.market.current()
                        if not data_now:self._skip(strategy,'MARKET_READING_NOT_READY');continue
                        ticket=data_now['tickets'].get(strategy+'_AUTO') or self._analysis_ticket(data_now,strategy)
                        if not ticket or not ticket.get('setupId'):self._skip(strategy,'NO_SETUP_NOW'+((': '+str((data_now.get('why') or {}).get('SCALP_AUTO'))) if strategy=='SCALP' and (data_now.get('why') or {}).get('SCALP_AUTO') else ''));continue
                        id=str(uuid.uuid5(uuid.NAMESPACE_URL,'iom-live:'+self.orders.account_id+':'+strategy+':'+ticket['setupId']))
                        if self.orders.get(id):continue
                        self.prepare(id,strategy,True);self.submit(id);self._skip(strategy,'OPENED')
                    except ValueError as skipped:self._skip(strategy,str(skipped) if str(skipped).isupper() else 'NOT_ALLOWED')
            return self.status() if report else None


    def _entry_why(self):
        try:
            why=(getattr(self.market,'latest',None) or {}).get('why') or {}
            return {'SCALP':why.get('SCALP_MANUAL'),'SCALP_AUTO':why.get('SCALP_AUTO')}
        except Exception:return {}
    def _filter_why(self):
        """Each strategy's entry filters read against the setup on screen now, so the app can say exactly what would stop a buy."""
        out={}
        try:
            data=getattr(self.market,'latest',None) or {}
            snapshot=data.get('snapshot');settings=self.settings()
            spot=((snapshot or {}).get('market') or {}).get('spot')
            for strategy in ('SCALP','CORE'):
                ticket=(data.get('tickets') or {}).get(strategy+'_MANUAL')
                evidence=self.market.evidence(ticket,spot) if isinstance(ticket,dict) and hasattr(self.market,'evidence') else None
                out[strategy]=filters.report(settings,strategy,ticket,snapshot,self.clock(),evidence)
        except Exception:
            return {}
        return out
    def _record_refusal(self,strategy,automatic,reason,ticket,detail=None,spot=None):
        """Keeps a buy that was refused: the strike, price and every reading the server had. One row for each setup and reason,
        with how many times it was tried. Only written for the record; nothing is sent and no setting changes."""
        try:
            now=self.clock();setup=str(ticket.get('setupId') or 'none')
            seen=self.__dict__.setdefault('refusal_written',{});key=(strategy,setup,reason)
            if key in seen and now-seen[key]<5:return           # a repeat within 5 seconds adds nothing
            seen[key]=now
            if len(seen)>500:seen.clear()
            with self.orders.transaction() as db:
                db.execute('INSERT INTO live_refusals (strategy,automatic,reason,setup_id,symbol,side,first_at,last_at,count,spot,detail,ticket) VALUES (?,?,?,?,?,?,?,?,1,?,?,?) '
                           'ON CONFLICT(strategy,setup_id,reason) DO UPDATE SET last_at=excluded.last_at,count=count+1,spot=excluded.spot,detail=excluded.detail',
                           (strategy,int(bool(automatic)),reason,setup,ticket.get('symbol'),ticket.get('side'),now,now,spot if isinstance(spot,(int,float)) else None,
                            encoded(detail) if detail else None,encoded(ticket)))
                db.execute('DELETE FROM live_refusals WHERE id NOT IN (SELECT id FROM live_refusals ORDER BY id DESC LIMIT 5000)')
        except Exception:pass                                   # a record that cannot be written must never stop or change a buy
    def _funds_short(self,strategy,detail):
        """Keeps what a funds refusal was about, writes one log line for it, and lets the app say it. Nothing is sent or changed."""
        now=self.clock()
        self.__dict__.setdefault('funds_short',{})[strategy]={**detail,'at':now}
        key=(detail.get('symbol'),detail.get('lots'),detail.get('price'))
        logged=self.__dict__.setdefault('funds_logged',{})
        if logged.get(strategy,(None,0))[0]!=key or now-logged[strategy][1]>=60:
            logged[strategy]=(key,now)
            print('FUNDS_SHORT %s %s'%(strategy,' '.join('%s=%s'%(k,detail.get(k)) for k in ('symbol','lots','quantity','price','cost','reserve','needed','available','short','amount','minLots','maxLots'))),flush=True)
            # One Telegram message for each strategy, then none for 30 minutes. The old rule asked "same strike, lots AND price", and the
            # option price moves every few seconds, so every new price looked like a new problem and sent another message.
            if self.alert and now-self.__dict__.setdefault('funds_alerted',{}).get(strategy,0)>=1800:
                self.funds_alerted[strategy]=now
                try:self.alert(funds_message(strategy,detail))
                except Exception:pass                          # an alert that cannot be sent must never change a buy
    def _fresh_funds_short(self):
        now=self.clock()
        return {k:v for k,v in dict(self.__dict__.get('funds_short',{})).items() if now-v['at']<=300}
    def _skip(self,strategy,reason):
        """Remembers why the last automatic entry did or did not happen, and logs it only when it changes."""
        seen=self.__dict__.setdefault('skips',{})
        if seen.get(strategy)!=reason:
            seen[strategy]=reason;print('AUTO_ENTRY %s %s'%(strategy,reason),flush=True)


class MoneySwitch:
    """The one Paper / Real switch. The server decides; the app only asks.

    Paper: only practice may start a new buy. Real: only real may, and only while the
    server's own real-money lock is open. Open trades are always watched and sold.
    """
    def __init__(self,mode,real,arm=None,config_enabled=False):
        self.mode,self.real,self.practice=mode,real,None
        # `arm` is the owner's daily "Allow real money" button. `config_enabled` is the older server-file switch.
        self.arm,self.config_enabled=arm,config_enabled is True
        real.money_gate=self._gate('REAL')
        if arm is not None:real.lock_sync=self._sync
    def _sync(self):
        """Opens or closes new real buys to match the button. Stops and sales are never closed."""
        try:wanted=self.config_enabled or self.arm.get()
        except sqlite3.Error:wanted=self.config_enabled
        orders=self.real.orders;broker=orders.broker
        orders.enabled=wanted
        if hasattr(broker,'entries_enabled'):broker.entries_enabled=wanted
        if wanted:
            # Once real orders are allowed, protective stops and sales stay possible until the server restarts.
            orders.exits_enabled=True
            for target in (broker,getattr(broker,'client',None)):
                if target is not None and hasattr(target,'send_enabled'):target.send_enabled=True
    def attach(self,practice_runtime):
        self.practice=practice_runtime
        practice_runtime.money_gate=self._gate('PAPER')
    def _gate(self,money):
        def check(automatic_switch=False):
            # Practice money never touches FYERS, so it runs whether Real money is on or off.
            if money=='PAPER':return
            try:current=self.mode.get()
            except (ValueError,sqlite3.Error):raise ValueError('MONEY_MODE_UNAVAILABLE') from None
            if current!='REAL':raise ValueError('MONEY_MODE_IS_PAPER')
        return check
    def status(self):
        try:current=self.mode.get()
        except (ValueError,sqlite3.Error):current=None
        status={'mode':current,'realAvailable':self.real._enabled(),'realOpen':self.real.orders.buy_in_use(),
                'paperOpen':bool(self.practice and self.practice.orders.buy_in_use())}
        if self.arm is not None:
            try:status['allowedToday']=self.arm.get()
            except sqlite3.Error:status['allowedToday']=False
            status['canAllow']=True
        return status
    def allow(self,value):
        """The owner's button. Opening it lets real buys through for today; closing it puts the switch on Paper."""
        if type(value) is not bool:raise ValueError('INVALID_ALLOW')
        if self.arm is None:raise ValueError('MONEY_MODE_UNAVAILABLE')
        with self.real.lock:
            if value:
                self.arm.arm();self._sync()
            else:
                # Closed first, so it holds even if a later step fails. Open real trades are still watched and sold.
                self.arm.disarm();self._sync()
                self.choose('PAPER')
        return self.status()
    def choose(self,value):
        if value not in ('PAPER','REAL'):raise ValueError('INVALID_MONEY_MODE')
        off={'mentorAutoOpen':False,'scalpAutoOpen':False,'jAutoOpen':False}
        # Both locks: when this returns, no buy of the other money is still starting.
        with self.real.lock,(self.practice.lock if self.practice else threading.RLock()):
            if value=='REAL':
                if not self.real._enabled():raise ValueError('REAL_MONEY_LOCKED')
                if self.mode.get()!='REAL':
                    # Nothing real buys by itself just because the switch moved.
                    self.real.set_settings(off);self.mode.set('REAL')
            else:
                # Paper is saved first, so it holds even if the next step fails.
                self.mode.set('PAPER');self.real.set_settings(off)
        return self.status()
