"""The Paper / Real switch. Artificial brokers and made-up prices only: no order can leave."""
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
sys.path.insert(0,str(Path(__file__).resolve().parent));sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'aws/live'))
import live_lot_limit_test as lots_test
import live_practice_test as practice_test
from bridge import signature
from order_host import server
from planner import MoneyMode,RealArm
from runtime import MoneySwitch


def at(day,hour=11):return datetime(2026,12,day,hour,tzinfo=ZoneInfo('Asia/Kolkata')).timestamp()


class ModeTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        self.file=Path(temp.name)/'money.sqlite3';self.now=at(1)
        self.mode=MoneyMode(self.file,lambda:self.now)
    def test_paper_until_real_is_chosen_and_kept_after_a_restart(self):
        self.assertEqual(self.mode.get(),'PAPER');self.mode.set('REAL')
        self.assertEqual(MoneyMode(self.file,lambda:self.now).get(),'REAL')
    def test_real_lasts_for_that_india_day_only(self):
        self.mode.set('REAL');self.now=at(1,23);self.assertEqual(self.mode.get(),'REAL')
        self.now=at(2,0);self.assertEqual(self.mode.get(),'PAPER')
    def test_nothing_else_is_accepted(self):
        for bad in ('real','LIVE','',None,True):
            with self.assertRaisesRegex(ValueError,'INVALID_MONEY_MODE'):self.mode.set(bad)
        self.assertEqual(self.mode.get(),'PAPER')


class Both(lots_test.LotLimitCase):
    """The real rules with an artificial broker, beside server practice, on one switch."""
    def setUp(self):
        super().setUp()
        self.side=practice_test.Case('run');self.side.setUp();self.addCleanup(self.side.tearDown)
        self.practice=self.side.practice
        folder=tempfile.TemporaryDirectory();self.addCleanup(folder.cleanup)
        self.today=time.time()
        self.mode=MoneyMode(Path(folder.name)/'money.sqlite3',lambda:self.today)
        self.switch=MoneySwitch(self.mode,self.runtime);self.switch.attach(self.practice.runtime)
    def real_tap(self,strategy='SCALP'):
        return self.runtime.buy(str(uuid.uuid4()),strategy,self.symbol,130,230,30000)
    def save_real_autos_on(self):
        value=json.dumps({**self.runtime.settings(),'scalpAutoOpen':True,'mentorAutoOpen':True})
        with self.runtime.orders.transaction() as db:db.execute('UPDATE live_runtime_settings SET payload=?',(value,))
    def practice_rows(self):return self.practice.broker._rows()

    def test_it_starts_on_paper_and_no_real_buy_of_any_kind_leaves(self):
        self.assertEqual(self.switch.status()['mode'],'PAPER')
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.real_tap()
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.prepared()
        self.assertEqual(self.runtime.preview(30000)['trades']['SCALP'],{'available':False,'reason':'MONEY_MODE_IS_PAPER'})
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.runtime.set_settings({'scalpAutoOpen':True})
        self.assertEqual(self.broker.calls(),0)
    def test_a_tap_on_the_wrong_money_changes_no_saved_setting(self):
        before=self.runtime.settings()
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):
            self.runtime.buy(str(uuid.uuid4()),'SCALP',self.symbol,65,230,20000)
        self.assertEqual(self.runtime.settings(),before)
    def test_real_automatic_switches_saved_earlier_never_buy_on_paper(self):
        self.save_real_autos_on()
        for _ in range(4):self.cycle(230,1)
        self.assertEqual(self.broker.calls(),0)
    def test_paper_buys_use_paper_money_only(self):
        _,result=self.side.buy()
        self.assertEqual(result['state'],'MANAGING');self.assertTrue(self.practice_rows());self.assertEqual(self.broker.calls(),0)
    def test_choosing_real_turns_real_automatic_buying_off_and_buys_nothing(self):
        self.save_real_autos_on()
        self.assertEqual(self.switch.choose('REAL')['mode'],'REAL')
        for _ in range(4):self.cycle(230,1)
        settings=self.runtime.settings()
        self.assertEqual((settings['scalpAutoOpen'],settings['mentorAutoOpen'],self.broker.calls()),(False,False,0))
    def test_choosing_real_again_keeps_an_automatic_switch_the_owner_turned_on(self):
        self.switch.choose('REAL');self.runtime.set_settings({'scalpAutoOpen':True});self.switch.choose('REAL')
        self.assertTrue(self.runtime.settings()['scalpAutoOpen'])
    def test_on_real_the_buy_is_real_and_practice_still_buys_with_pretend_money(self):
        self.switch.choose('REAL');self.real_tap()
        self.assertEqual((self.held(),len(self.buys()),self.practice_rows()),(130,1,[]))
        self.assertTrue(self.practice.preview(30000)['trades']['SCALP']['available'])
        self.side.buy()
        self.assertTrue(self.practice_rows())
        # The pretend buy sent nothing to FYERS: the one real order is still the only one.
        self.assertEqual((self.held(),len(self.buys())),(130,1))
    def test_practice_automatic_buying_keeps_running_on_real_and_on_paper(self):
        self.practice.set_settings({'scalpAutoOpen':True});self.switch.choose('REAL')
        for _ in range(4):self.side.tick(230)
        self.assertEqual(len([r for r in self.practice_rows() if r['side']==1]),1)
        self.assertEqual(self.broker.calls(),0)
        self.assertTrue(self.practice.set_settings({'scalpAutoOpen':True})['scalpAutoOpen'])
    def test_automatic_real_buying_works_only_after_the_owner_turns_it_on(self):
        self.switch.choose('REAL');self.runtime.set_settings({'scalpAutoOpen':True})
        for _ in range(4):self.cycle(230,1)
        self.assertEqual((len(self.buys()),self.held()),(1,130))
    def test_back_to_paper_stops_new_real_buys_but_the_open_trade_is_still_sold(self):
        self.switch.choose('REAL');self.runtime.set_settings({'scalpAutoOpen':True});self.real_tap()
        state=self.switch.choose('PAPER')
        self.assertEqual((state['mode'],state['realOpen'],self.runtime.settings()['scalpAutoOpen']),('PAPER',True,False))
        for _ in range(3):self.cycle(230,1)
        self.assertEqual((len(self.buys()),self.held(),[r['qty'] for r in self.stops()]),(1,130,[130]))
        # An open real trade never stops practice.
        self.assertTrue(self.practice.preview(30000)['trades']['SCALP']['available'])
        trade=self.runtime.status()['positions'][0]
        self.assertEqual((trade['quantity'],trade['entry'],trade['selling']),(130,230,False))
        self.tick(231,6);self.runtime.request_exit(trade['id'])
        for _ in range(4):self.cycle(231)
        self.assertEqual(self.held(),0)
        # The base case fixes its market hour on another date; finished trades are listed by day.
        self.runtime.day_clock=self.runtime.clock
        closed=self.runtime.status()['closedToday']
        self.assertEqual((len(closed),closed[0]['quantity']),(1,130))
        self.assertTrue(self.practice.preview(30000)['trades']['SCALP']['available'])
    def test_an_open_practice_trade_never_blocks_real(self):
        self.side.buy()
        self.assertEqual(self.switch.choose('REAL')['mode'],'REAL')
        self.real_tap()
        self.assertEqual((self.held(),len(self.buys())),(130,1))
    def test_real_stays_one_trade_at_a_time_whatever_practice_does(self):
        self.switch.choose('REAL');self.side.buy();self.real_tap()
        with self.assertRaises(ValueError):self.real_tap()
        self.assertEqual((self.held(),len(self.buys())),(130,1))
    def test_the_server_lock_decides_whether_real_can_be_chosen(self):
        self.runtime.orders.enabled=False
        with self.assertRaisesRegex(ValueError,'REAL_MONEY_LOCKED'):self.switch.choose('REAL')
        self.assertEqual(self.switch.status(),{'mode':'PAPER','realAvailable':False,'realOpen':False,'paperOpen':False})
        # A saved Real choice cannot get round the lock.
        self.mode.set('REAL')
        with self.assertRaisesRegex(ValueError,'REAL_MONEY_DISABLED'):self.real_tap()
        self.assertEqual(self.broker.calls(),0)
    def test_the_next_day_is_paper_again(self):
        self.switch.choose('REAL');self.today+=86400
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.real_tap()
        self.assertEqual(self.broker.calls(),0)
    def test_a_real_plan_prepared_before_the_change_to_paper_is_not_sent(self):
        self.switch.choose('REAL');id=self.prepared();self.switch.choose('PAPER')
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.runtime.submit(id)
        self.assertEqual(self.broker.calls(),0)
    def test_an_unreadable_switch_buys_nothing_real(self):
        with self.mode.store() as db:db.execute("INSERT OR REPLACE INTO live_money_mode VALUES (1,'??','x')")
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_UNAVAILABLE'):self.real_tap()
        self.assertTrue(self.practice.preview(30000)['trades']['SCALP']['available'])
        self.assertIsNone(self.switch.status()['mode']);self.assertEqual(self.broker.calls(),0)
        self.assertEqual(self.switch.choose('PAPER')['mode'],'PAPER')

    def with_button(self,already=False):
        """The same real rules, with the owner's "Allow real money" button and the lock closed."""
        self.runtime.orders.enabled=False
        folder=tempfile.TemporaryDirectory();self.addCleanup(folder.cleanup)
        self.arm=RealArm(Path(folder.name)/'arm.sqlite3',lambda:self.today)
        self.switch=MoneySwitch(self.mode,self.runtime,self.arm);self.switch.attach(self.practice.runtime)
        return self.switch
    def test_the_button_is_closed_until_pressed_and_closed_again_the_next_day(self):
        switch=self.with_button()
        self.assertEqual(switch.status(),{'mode':'PAPER','realAvailable':False,'realOpen':False,'paperOpen':False,'allowedToday':False,'canAllow':True})
        with self.assertRaisesRegex(ValueError,'REAL_MONEY_LOCKED'):switch.choose('REAL')
        self.assertEqual(self.broker.calls(),0)
        self.assertTrue(switch.allow(True)['realAvailable']);switch.choose('REAL');self.real_tap()
        self.assertEqual((len(self.buys()),self.held()),(1,130))
        self.today+=86400
        self.assertFalse(switch.status()['realAvailable']);self.assertFalse(self.runtime.orders.enabled)
        # Stops and sales stay possible after the lock closes.
        self.assertTrue(self.runtime._exits_allowed())
        with self.assertRaisesRegex(ValueError,'REAL_MONEY_DISABLED|MONEY_MODE_IS_PAPER'):self.real_tap()
        self.assertEqual(len(self.buys()),1)
    def test_pressing_the_button_off_closes_the_lock_puts_the_switch_on_paper_and_keeps_selling(self):
        switch=self.with_button();switch.allow(True);switch.choose('REAL')
        self.runtime.set_settings({'scalpAutoOpen':True});self.real_tap()
        state=switch.allow(False)
        self.assertEqual((state['mode'],state['realAvailable'],state['allowedToday'],state['realOpen']),('PAPER',False,False,True))
        self.assertFalse(self.runtime.settings()['scalpAutoOpen'])
        for _ in range(3):self.cycle(230,1)
        self.assertEqual((len(self.buys()),self.held(),[r['qty'] for r in self.stops()]),(1,130,[130]))
        trade=self.runtime.status()['positions'][0];self.tick(231,6);self.runtime.request_exit(trade['id'])
        for _ in range(4):self.cycle(231)
        self.assertEqual(self.held(),0)
    def test_the_button_alone_never_buys_and_only_a_true_or_false_is_accepted(self):
        switch=self.with_button()
        for bad in ('true',1,None,'yes'):
            with self.assertRaisesRegex(ValueError,'INVALID_ALLOW'):switch.allow(bad)
        switch.allow(True)
        # Allowed but still on Paper: no real buy of any kind.
        with self.assertRaisesRegex(ValueError,'MONEY_MODE_IS_PAPER'):self.real_tap()
        self.assertEqual(self.broker.calls(),0)
    def test_the_amount_and_the_maximum_lots_still_decide_the_size_when_the_button_is_on(self):
        from decimal import Decimal
        switch=self.with_button();switch.allow(True);switch.choose('REAL')
        self.execution.planner.max_amount=self.runtime.max_amount=Decimal(100000)
        shown=lambda:self.runtime.preview(100000)['trades']['SCALP']['lots']
        self.assertEqual(shown(),6)
        self.runtime.set_settings({'maxLots':3});self.assertEqual(shown(),3)
        self.runtime.set_settings({'maxLots':9});self.assertEqual(shown(),6)
        self.runtime.set_settings({'maxLots':2})
        self.runtime.buy(str(uuid.uuid4()),'SCALP',self.symbol,130,230,100000)
        self.assertEqual(([r['qty'] for r in self.buys()],self.held()),([130],130))
    def test_a_restart_on_the_same_day_keeps_the_button_open(self):
        switch=self.with_button();switch.allow(True)
        self.assertTrue(RealArm(self.arm.store,lambda:self.today).get())
        self.today+=86400
        self.assertFalse(RealArm(self.arm.store,lambda:self.today).get())


class RequestTests(Both):
    def serve(self):return self.serve_with(self.switch)
    def serve_with(self,money):
        http=server(self.runtime,'x'*40,'o'*64,0,practice=self.practice,money=money)
        threading.Thread(target=http.serve_forever,daemon=True).start()
        self.addCleanup(lambda:(http.shutdown(),http.server_close()))
        def call(action,payload):
            path='/monitor/orders/'+action;body=json.dumps(payload).encode();stamp=str(int(time.time()));nonce=uuid.uuid4().hex
            request=urllib.request.Request('http://127.0.0.1:%d%s'%(http.server_port,path),body,headers={'x-iom-time':stamp,'x-iom-nonce':nonce,'x-iom-owner':'o'*64,
                'x-iom-signature':signature('x'*40,stamp,nonce,'o'*64,path,body)})
            try:
                with urllib.request.urlopen(request,timeout=20) as response:return response.status,json.load(response)
            except urllib.error.HTTPError as error:return error.code,json.load(error)
        return call
    def test_the_switch_is_read_and_changed_through_the_signed_server_requests(self):
        call=self.serve()
        self.assertEqual(call('status',{})[1]['money']['mode'],'PAPER')
        self.assertEqual(call('practice-status',{})[1]['practiceStatus']['money'],{'mode':'PAPER','realAvailable':True,'realOpen':False,'paperOpen':False})
        self.assertEqual(call('money-mode',{'mode':'REAL'})[1]['money']['mode'],'REAL')
        self.assertEqual(call('status',{})[1]['money']['mode'],'REAL')
        self.assertEqual(call('money-mode',{'mode':'BOTH'})[1]['reason'],'INVALID_MONEY_MODE')
        for extra in ({},{'mode':'REAL','unlock':True},{'realMoneyEnabled':True}):
            self.assertEqual(call('money-mode',extra)[0],409)
    def test_the_choice_of_money_cannot_open_the_server_lock(self):
        self.runtime.orders.enabled=False;call=self.serve()
        code,value=call('money-mode',{'mode':'REAL'})
        self.assertEqual((code,value['reason'],value['realMoneyEnabled'],self.runtime.orders.enabled),(409,'REAL_MONEY_LOCKED',False,False))
    def test_only_the_allow_button_request_opens_it_and_it_is_signed_and_exact(self):
        self.with_button();call=self.serve_with(self.switch)
        for wrong in ({},{'allow':'true'},{'allow':True,'extra':1},{'realMoneyEnabled':True}):
            self.assertEqual(call('real-money-allow',wrong)[0],409)
        self.assertFalse(self.runtime.orders.enabled)
        code,value=call('real-money-allow',{'allow':True})
        self.assertEqual((code,value['money']['realAvailable'],value['money']['allowedToday'],value['realMoneyEnabled']),(200,True,True,True))
        self.assertEqual(call('money-mode',{'mode':'REAL'})[1]['money']['mode'],'REAL')
        code,value=call('real-money-allow',{'allow':False})
        self.assertEqual((value['money']['mode'],value['money']['realAvailable'],value['realMoneyEnabled']),('PAPER',False,False))


# The base classes' own tests run in their own files.
for name in [n for n in dir(lots_test.LotLimitCase) if n.startswith('test_')]:
    setattr(Both,name,None)
for name in [n for n in dir(Both) if n.startswith('test_') and getattr(Both,n)]:
    if name not in RequestTests.__dict__:setattr(RequestTests,name,None)
del name

if __name__=='__main__':unittest.main()
