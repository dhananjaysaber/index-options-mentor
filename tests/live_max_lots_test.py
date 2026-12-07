"""Maximum lots: the lower of it and the Trade amount, for new buys only. Artificial brokers only."""
import sys
import tempfile
from decimal import Decimal
import unittest
import uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent));sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'aws/live'))
import live_lot_limit_test as lots_test
import live_practice_test as practice_test
from planner import LotLimit
from runtime import Runtime


class RealTests(lots_test.LotLimitCase):
    """The real-order rules with the artificial broker. One lot is 65 and costs 14,950."""
    def setUp(self):
        super().setUp();self.execution.planner.max_amount=self.runtime.max_amount=Decimal(100000)
    def shown(self,amount=100000):return self.runtime.preview(amount)['trades']['SCALP']
    def limit(self,value):return self.runtime.set_settings({'maxLots':value})
    def tap(self,quantity,price=230,amount=100000):
        return self.runtime.buy(str(uuid.uuid4()),'SCALP',self.symbol,quantity,price,amount)

    def test_minimum_lots_lifts_a_small_amount_and_never_passes_maximum(self):
        self.assertIsNone(self.runtime.status()['settings']['minLots'])
        self.runtime.set_settings({'minLots':5})
        self.assertEqual(self.shown(30000)['lots'],5)
        self.assertEqual(self.shown(100000)['lots'],6)
        with self.assertRaises(ValueError): self.runtime.set_settings({'maxLots':3})
        self.runtime.set_settings({'minLots':None,'maxLots':3})
        with self.assertRaises(ValueError): self.runtime.set_settings({'minLots':4})
    def test_blank_by_default_and_the_amount_alone_decides(self):
        self.assertIsNone(self.runtime.status()['settings']['maxLots'])
        self.assertEqual((self.shown()['lots'],self.runtime.preview(100000)['maxLots']),(6,None))
    def test_the_lower_of_amount_and_maximum_lots(self):
        for maximum,amount,lots in ((1,100000,1),(4,100000,4),(6,100000,6),(500,100000,6),(4,30000,2),(2,30000,2)):
            self.limit(maximum)
            shown=self.shown(amount)
            self.assertEqual((shown['lots'],shown['quantity'],shown['premiumCost']),(lots,lots*65,lots*14950),(maximum,amount))
    def test_clearing_it_removes_the_separate_limit(self):
        self.limit(2);self.assertEqual(self.limit(None)['maxLots'],None);self.assertEqual(self.shown()['lots'],6)
    def test_a_maximum_never_makes_a_buy_the_amount_cannot_afford(self):
        self.limit(5);self.assertEqual(self.shown(100),{'available':False,'reason':'AMOUNT_CANNOT_BUY_ONE_LOT'})
    def test_only_whole_numbers_of_one_or_more_or_blank_are_saved(self):
        self.limit(3)
        for bad in (0,-1,1.5,2.0,'5','',True,False,10**30,[3]):
            with self.assertRaisesRegex(ValueError,'INVALID_MAX_LOTS',msg=repr(bad)):self.limit(bad)
        self.assertEqual(self.runtime.status()['settings']['maxLots'],3)
    def test_a_refused_change_saves_nothing(self):
        self.limit(3)
        with self.assertRaisesRegex(ValueError,'AMOUNT_LIMIT_EXCEEDED'):self.runtime.set_settings({'maxLots':5,'tradeAmount':10**9})
        self.assertEqual(self.runtime.lot_limit.get(),3)
    def test_other_saves_keep_it_and_it_stays_out_of_the_strategy_settings(self):
        self.limit(3);self.runtime.set_settings({'tradeAmount':50000,'scalpAutoOpen':False})
        self.assertEqual(self.runtime.status()['settings']['maxLots'],3)
        self.assertNotIn('maxLots',self.runtime.settings())
    def test_it_is_still_saved_after_a_restart(self):
        self.limit(3)
        again=Runtime(self.execution,self.runtime.manager,self.runtime.feed,self.market,max_amount=100000,clock=self.runtime.clock)
        self.assertEqual(again.lot_limit.get(),3)
    def test_a_manual_buy_takes_the_limited_quantity_and_protects_all_of_it(self):
        self.limit(4);self.tap(260)
        self.assertEqual(([r['qty'] for r in self.buys()],self.held(),[r['qty'] for r in self.stops()]),([260],260,[260]))
    def test_a_tap_for_more_than_the_maximum_buys_nothing(self):
        self.limit(4)
        with self.assertRaisesRegex(ValueError,'TRADE_CHANGED_LOOK_AGAIN'):self.tap(390)
        self.assertEqual(self.broker.calls(),0)
    def test_a_screen_made_before_the_maximum_was_raised_must_look_again(self):
        self.limit(8)
        with self.assertRaisesRegex(ValueError,'TRADE_CHANGED_LOOK_AGAIN'):self.tap(260)
        self.assertEqual(self.broker.calls(),0)
    def test_a_small_price_rise_still_buys_the_limited_lots(self):
        self.limit(4);self.tap(260,229)
        self.assertEqual(self.held(),260)
    def test_automatic_buying_uses_the_maximum(self):
        self.runtime.set_settings({'tradeAmount':100000,'maxLots':2,'scalpAutoOpen':True})
        for _ in range(4):self.cycle(230,1)
        self.assertEqual(([r['qty'] for r in self.buys()],self.held()),([130],130))
    def test_a_change_never_touches_an_open_trade(self):
        self.limit(4);self.tap(260);before=[dict(r) for r in self.broker._rows()]
        for value in (1,None,2):
            self.limit(value)
            for _ in range(3):self.cycle(230,1)
        self.assertEqual((self.held(),[r['qty'] for r in self.stops()],self.broker._rows()),(260,[260],before))
        self.tick(231,6);self.runtime.request_exit(self.runtime.status()['positions'][0]['id'])
        for _ in range(4):self.cycle(231)
        self.assertEqual((self.held(),[r['qty'] for r in self.sells() if r['orderTag']][-1]),(0,260))
    def test_a_plan_made_before_the_maximum_was_lowered_is_not_sent(self):
        id=self.prepared();self.limit(1)
        with self.assertRaisesRegex(ValueError,'MAX_LOTS_CHANGED_LOOK_AGAIN'):self.runtime.submit(id)
        self.assertEqual(self.broker.calls(),0)
    def test_one_buy_open_at_a_time_is_unchanged(self):
        self.limit(1);self.tap(65)
        self.assertEqual(self.runtime.preview(100000)['trades']['CORE'],{'available':False,'reason':'LOT_LIMIT_IN_USE'})
    def test_a_saved_value_that_cannot_be_read_buys_nothing(self):
        self.limit(2)
        with self.runtime.lot_limit.transaction() as db:db.execute("UPDATE live_lot_limit SET max_lots='many'")
        with self.assertRaisesRegex(ValueError,'INVALID_MAX_LOTS'):self.prepared()
        with self.assertRaisesRegex(ValueError,'INVALID_MAX_LOTS'):self.tap(130)
        self.runtime.lock.acquire();self.runtime.lock.release()
        self.assertEqual(self.broker.calls(),0)
        self.assertEqual(self.runtime.status()['settings']['maxLots'],0)
        self.limit(3);self.assertEqual(self.shown()['lots'],3)
    def test_an_unreadable_value_never_stops_an_open_trade_being_sold(self):
        self.tap(390)
        with self.runtime.lot_limit.transaction() as db:db.execute("INSERT INTO live_lot_limit VALUES (1,'many') ON CONFLICT(id) DO UPDATE SET max_lots='many'")
        self.tick(231,6);self.runtime.request_exit(self.runtime.status()['positions'][0]['id'])
        for _ in range(4):self.cycle(231)
        self.assertEqual(self.held(),0)


class PracticeTests(practice_test.Case):
    def test_practice_uses_it_for_manual_buys(self):
        self.assertIsNone(self.practice.status()['settings']['maxLots'])
        self.assertEqual(self.practice.set_settings({'maxLots':1})['maxLots'],1)
        shown=self.practice.preview(30000)['trades']['SCALP']
        self.assertEqual((shown['lots'],shown['quantity']),(1,65))
        self.assertEqual(self.practice.status()['settings']['maxLots'],1)


class SharedTests(unittest.TestCase):
    def test_one_saved_file_is_read_by_everything_that_holds_it(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);file=Path(temp.name)/'lot-limit.sqlite3'
        first,second=LotLimit(file),LotLimit(file)
        self.assertIsNone(second.get());first.set(7);self.assertEqual((second.get(),LotLimit(file).get()),(7,7))
        second.set(None);self.assertIsNone(first.get())


if __name__=='__main__':unittest.main()
