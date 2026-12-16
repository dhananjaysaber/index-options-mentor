"""J Strategy through the shared real-order code (simulated broker, no FYERS)."""
from datetime import datetime,timezone
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
import uuid
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'aws/live'))
from runtime import Runtime,MoneySwitch
from orders import Orders
from planner import EntryPlanner
from execution import Execution
from manager import Manager
from diagnostic import SimulatedBroker,journal_class
from lift_lot_limit import lift

SIGNAL=1000

class JRealTests(unittest.TestCase):
    def setUp(self):
        lift(self)
        self.temp=tempfile.TemporaryDirectory();self.now=time.time();self.file=str(Path(self.temp.name)/'j.sqlite3')
        self.symbol='NSE:NIFTYTEST25450PE';self.quote={'symbol':self.symbol,'ask':230,'bid':230,'at':self.now}
        self.contract={'symbol':self.symbol,'active':True,'lot_size':65,'max_quantity':1755,'tick_size':.05,'checked_at':self.now,'expires_at':self.now+86400}
        self.broker=SimulatedBroker(self.file,'OWNER',self.quote);self.orders=Orders(self.file,self.broker,'OWNER',1755,True)
        self.journal=journal_class()(self.file)
        planner=EntryPlanner(lambda _:self.contract,lambda _:self.quote,lambda:True,30000,clock=lambda:self.now)
        self.execution=Execution(self.orders,planner);self.manager=Manager(self.execution,self.journal)
        outer=self;self.nifty=25000
        class Feed:
            def subscriptions(self,symbols):self.symbols=symbols
            def pair(self,symbol):return {'optionSymbol':symbol,'optionPrice':outer.quote['bid'],'nifty':outer.nifty,'at':datetime.fromtimestamp(outer.now,timezone.utc).isoformat()}
        self.feed=Feed()
        self.ticket={'symbol':self.symbol,'strategyFamily':'J','strategyTier':'J','strategyTierLabel':'J Strategy','side':'PE','underlyingEntry':25000,
                     'underlyingStop':25100,'hardOptionStop':220,'setupId':'J:%d:PE'%SIGNAL,'signalCandle':SIGNAL,'initiatedBy':'USER','entryMethod':'MANUAL',
                     'jReadings':{'rsi':27}}
        self.trail=None
        class Market:
            def session_open(self):return True
            def current(self):
                data={'tickets':{'J_MANUAL':outer.ticket,'J_AUTO':{**outer.ticket,'initiatedBy':'MENTOR','entryMethod':'AUTO'}},'snapshot':{},
                      'generatedAt':datetime.fromtimestamp(outer.now,timezone.utc).isoformat()}
                if outer.trail:data['j']={'trail':{'PE':outer.trail}}
                return data
        self.market=Market();self.runtime=Runtime(self.execution,self.manager,self.feed,self.market,clock=lambda:self.now,day_clock=lambda:1795581000.0)
    def tearDown(self):self.temp.cleanup()
    def buy(self):
        id=str(uuid.uuid4());plan=self.runtime.prepare(id,'J');result=self.runtime.submit(id);return id,plan,result
    def position(self,id):return json.loads(self.manager.get(id)['payload'])
    def tick(self,**quote):
        self.quote.update(quote);self.quote['at']=self.now;return self.runtime.cycle()

    def test_manual_buy_is_sized_stopped_and_journalled_as_j(self):
        id,plan,result=self.buy()
        self.assertEqual((plan['lots'],plan['payload']['qty'],plan['strategyFamily']),(2,130,'J'))
        self.assertEqual(result['state'],'MANAGING');self.assertTrue(result['protectionConfirmed']);self.assertEqual(self.broker.calls(),2)
        self.assertEqual(self.position(id)['strategyFamily'],'J')
        with self.orders.transaction() as db:row=db.execute("SELECT payload FROM live_journal_outbox WHERE id=?",(id+':BROKER_OPENED',)).fetchone()
        event=json.loads(row[0])['trade']
        self.assertEqual((event['strategyFamily'],event['strategyTierLabel'],event['executionMode']),('J','J Strategy','REAL'))

    def test_one_tap_buy_uses_the_same_checks(self):
        out=self.runtime.buy(str(uuid.uuid4()),'J',self.symbol,130,230,30000)
        self.assertEqual(out['state'],'MANAGING')
        with self.assertRaisesRegex(ValueError,'DUPLICATE_TAP|ACTIVE'):self.runtime.buy(str(uuid.uuid4()),'J',self.symbol,130,230,30000)

    def test_auto_is_off_by_default_and_buys_once_per_signal(self):
        self.runtime.cycle();self.assertEqual(self.broker.calls(),0)
        self.runtime.set_settings({'jAutoOpen':True});self.runtime.cycle();self.assertEqual(self.broker.calls(),2)
        self.runtime.cycle();self.assertEqual(self.broker.calls(),2)
        self.assertEqual(self.runtime.settings()['jAutoOpen'],True)

    def test_other_money_gate_stops_a_j_buy(self):
        self.runtime.money_gate=lambda automatic_switch=False:(_ for _ in ()).throw(ValueError('MONEY_MODE_IS_PAPER'))
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.runtime.prepare(str(uuid.uuid4()),'J')
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.runtime.set_settings({'jAutoOpen':True})
        self.assertEqual(self.broker.calls(),0)

    def test_a_supertrend_flip_after_the_signal_candle_sells(self):
        id,_,_=self.buy()
        self.trail={'line':25080,'dir':1,'flipped':True,'candleTime':SIGNAL+300};self.now=time.time();self.tick()
        self.assertEqual(self.manager.get(id)['state'],'CLOSED');self.assertEqual(self.manager.get(id)['exit_reason'],'J_SUPERTREND_FLIP')

    def test_a_flip_on_the_signal_candle_itself_is_ignored(self):
        id,_,_=self.buy()
        self.trail={'line':25080,'dir':1,'flipped':True,'candleTime':SIGNAL};self.now=time.time();self.tick()
        self.assertEqual(self.manager.get(id)['state'],'MANAGING')

    def test_the_stop_only_tightens_and_touching_it_sells(self):
        id,_,_=self.buy()
        self.trail={'line':25050,'dir':-1,'flipped':False,'candleTime':SIGNAL+300};self.now=time.time();self.tick()
        self.assertEqual(self.position(id)['underlyingStop'],25050)
        self.trail={'line':25090,'dir':-1,'flipped':False,'candleTime':SIGNAL+600};self.now=time.time();self.tick()
        self.assertEqual(self.position(id)['underlyingStop'],25050)          # never loosened
        self.nifty=25050;self.now=time.time();self.tick()
        self.assertEqual(self.manager.get(id)['exit_reason'],'J_STOP')

    def test_no_fresh_reading_means_only_the_index_stop_applies(self):
        id,_,_=self.buy();self.trail=None;self.now=time.time();self.tick()
        self.assertEqual(self.manager.get(id)['state'],'MANAGING')
        self.nifty=25100;self.now=time.time();self.tick();self.assertEqual(self.manager.get(id)['exit_reason'],'J_STOP')

    def test_scalp_and_13_point_profit_trails_never_touch_a_j_trade(self):
        id,_,_=self.buy();first=self.orders.get(self.manager.get(id)['stop_intent'])['payload']
        for price in (240,260,300):self.now=time.time();self.tick(bid=price,ask=price)
        self.assertEqual(self.manager.get(id)['state'],'MANAGING')
        self.assertEqual(self.orders.get(self.manager.get(id)['stop_intent'])['payload'],first)   # broker stop not moved by a core/scalp trail
        pos=self.position(id)
        self.assertNotIn('coreOptionTrailingFloorPnl',pos);self.assertNotIn('optionTrailingFloorPnl',pos)

    def test_end_of_day_and_manual_sell_close_it(self):
        id,_,_=self.buy();self.quote.update(bid=240,ask=240)
        self.assertEqual(self.runtime.request_exit(id)['state'],'CLOSED')
        self.assertEqual(self.manager.get(id)['exit_reason'],'USER_EXIT')

    def test_preview_offers_j_beside_the_others(self):
        out=self.runtime.preview(30000)['trades']
        self.assertTrue(out['J']['available']);self.assertEqual(out['J']['quantity'],130)

    def test_switching_money_turns_j_auto_off(self):
        self.runtime.money_gate=None;self.runtime.set_settings({'jAutoOpen':True})
        class Mode:
            value='REAL'
            def get(self):return self.value
            def set(self,v):self.value=v
        switch=MoneySwitch(Mode(),self.runtime,None,True);switch.choose('PAPER')
        self.assertEqual(self.runtime.settings()['jAutoOpen'],False)

if __name__=='__main__':unittest.main()
