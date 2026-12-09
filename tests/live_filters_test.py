import sys,unittest,uuid
from pathlib import Path
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'aws/live'));sys.path.insert(0,str(ROOT/'tests'))
import filters
from live_runtime_test import RuntimeTests as Base
from zoneinfo import ZoneInfo
def at(h,m):return datetime(2026,12,4,h,m,tzinfo=ZoneInfo('Asia/Kolkata')).timestamp()
S={'underlyingEntry':25000,'underlyingStop':25010,'scalpAtrAtEntry':10,'scalpBodyRatioAtEntry':.7}
class FilterUnit(unittest.TestCase):
    def test_all_off_is_standard_and_passes(self):
        r=filters.check({},'SCALP',{},None,at(15,30));self.assertTrue(r['ok']);self.assertEqual(r['tags'],['Scalp · standard'])
    def test_scalp_stop(self):
        on={'filterScalpStop':True}
        self.assertTrue(filters.check(on,'SCALP',S,None,0)['ok'])
        self.assertEqual(filters.check(on,'SCALP',{**S,'underlyingStop':25004},None,0)['reason'],'ENTRY_FILTER_STOP')
        self.assertFalse(filters.check(on,'SCALP',{},None,0)['ok'])
    def test_scalp_candle(self):
        on={'filterScalpCandle':True}
        self.assertTrue(filters.check(on,'SCALP',S,None,0)['ok'])
        self.assertFalse(filters.check(on,'SCALP',{**S,'scalpBodyRatioAtEntry':.5},None,0)['ok'])
    def test_core_room(self):
        on={'filterCoreRoom':True}
        self.assertTrue(filters.check(on,'CORE',{},{'structure':{'roomPoints':75}},0)['ok'])
        self.assertFalse(filters.check(on,'CORE',{},{'structure':{'roomPoints':74}},0)['ok'])
        self.assertFalse(filters.check(on,'CORE',{},None,0)['ok'])
    def test_core_time(self):
        on={'filterCoreTime':True}
        for h,m,ok in [(12,29,True),(12,30,False),(12,59,False),(13,0,True),(14,59,True),(15,0,False)]:
            self.assertEqual(filters.check(on,'CORE',{},None,at(h,m))['ok'],ok,(h,m))
    def test_switch_only_affects_its_strategy(self):
        self.assertEqual(filters.check({'filterCoreTime':True},'SCALP',{},None,at(15,30))['tags'],['Scalp · standard'])
class VolumeAndRetest(unittest.TestCase):
    def test_volume_filter(self):
        on={'filterScalpVolume':True}
        self.assertTrue(filters.check(on,'SCALP',{},None,0,{'volumeRatio':1.2})['ok'])
        self.assertEqual(filters.check(on,'SCALP',{},None,0,{'volumeRatio':1.19})['reason'],'ENTRY_FILTER_VOLUME')
        self.assertEqual(filters.check(on,'SCALP',{},None,0,{})['reason'],'ENTRY_FILTER_VOLUME')
        self.assertEqual(filters.check(on,'SCALP',{},None,0,{'volumeRatio':float('nan')})['reason'],'ENTRY_FILTER_VOLUME')
    def test_retest_filter(self):
        on={'filterScalpRetest':True}
        self.assertTrue(filters.check(on,'SCALP',{},None,0,{'retest':{'ok':True}})['ok'])
        self.assertEqual(filters.check(on,'SCALP',{},None,0,{'retest':{'ok':False}})['reason'],'ENTRY_FILTER_RETEST')
        self.assertEqual(filters.check(on,'SCALP',{},None,0,None)['reason'],'ENTRY_FILTER_RETEST')
    def test_switches_off_means_no_check(self):
        self.assertTrue(filters.check({},'SCALP',{},None,0,{})['ok'])
        self.assertTrue(filters.check({'filterScalpVolume':True},'CORE',{},None,0,{})['ok'])
class MarketReadings(unittest.TestCase):
    def test_futures_symbol_rolls_after_last_tuesday_expiry(self):
        from market import futures_symbol
        f=lambda y,m,d:futures_symbol(datetime(y,m,d,12,0,tzinfo=ZoneInfo('Asia/Kolkata')).timestamp())
        self.assertEqual(f(2026,12,9),'NSE:NIFTY26DECFUT');self.assertEqual(f(2026,12,29),'NSE:NIFTY26DECFUT')
        self.assertEqual(f(2026,12,30),'NSE:NIFTY27JANFUT');self.assertEqual(f(2027,1,5),'NSE:NIFTY27JANFUT')
    def test_volume_ratio(self):
        from market import candle_volume_ratio
        B=1765000000
        rows=[[B+180*i,1,1,1,1,100] for i in range(21)];rows[20][5]=250
        self.assertEqual(candle_volume_ratio(rows,B+180*20),2.5)
        self.assertEqual(candle_volume_ratio(rows,(B+180*20)*1000),2.5)
        self.assertIsNone(candle_volume_ratio(rows,5));self.assertIsNone(candle_volume_ratio(rows[:3],B+180*2));self.assertIsNone(candle_volume_ratio([],B))
    def test_retest_reading(self):
        from market import Market
        m=Market.__new__(Market);import threading;m.lock=threading.RLock();m.futures=[];m.runs={}
        t={'side':'CE','scalpTrigger':25000,'scalpAtrAtEntry':30}
        m._observe({'snapshot':{'market':{'spot':25000.5}},'tickets':{'SCALP_MANUAL':t}})
        self.assertFalse(m.evidence(t,25000.5)['retest']['ok'])
        m._observe({'snapshot':{'market':{'spot':25008}},'tickets':{'SCALP_MANUAL':t}})
        self.assertFalse(m.evidence(t,25008)['retest']['ok'])
        self.assertTrue(m.evidence(t,25002)['retest']['ok'])
        self.assertFalse(m.evidence(t,24999)['retest']['ok'])
class FilterRuntime(Base):
    def auto(self):
        id=str(uuid.uuid4());return id,self.runtime.prepare(id,'SCALP',True)
    def test_defaults_all_off(self):
        s=self.runtime.settings();self.assertTrue(all(s[k] is False for k in filters.KEYS))
    def test_all_off_auto_entry_same_as_before(self):
        id,plan=self.auto();self.assertEqual(plan['lots'],2)
    def test_filter_on_blocks_auto_and_manual_with_the_reason(self):
        self.ticket={**self.ticket,**S,'underlyingStop':25004,'underlyingEntry':25000}
        self.runtime.set_settings({'filterScalpStop':True})
        with self.assertRaisesRegex(ValueError,'ENTRY_FILTER_STOP'):self.auto()
        with self.assertRaisesRegex(ValueError,'ENTRY_FILTER_STOP'):self.runtime.prepare(str(uuid.uuid4()),'SCALP')
        self.assertEqual(self.broker.calls(),0)
    def test_filter_off_manual_buy_goes_through_untouched(self):
        self.ticket={**self.ticket,**S,'underlyingStop':25004,'underlyingEntry':25000}
        id=str(uuid.uuid4());self.runtime.prepare(id,'SCALP')
        import json
        with self.orders.transaction() as db:t=json.loads(db.execute('SELECT ticket FROM live_requests WHERE id=?',(id,)).fetchone()[0])
        self.assertNotIn('entryFilters',t)
    def test_manual_buy_passes_when_its_filter_is_met_and_is_tagged(self):
        self.ticket={**self.ticket,**S,'underlyingStop':25100}
        self.runtime.set_settings({'filterScalpCandle':True})
        import json
        id=str(uuid.uuid4());self.runtime.prepare(id,'SCALP')
        with self.orders.transaction() as db:t=json.loads(db.execute('SELECT ticket FROM live_requests WHERE id=?',(id,)).fetchone()[0])
        self.assertEqual(t['entryFilters'],['Scalp · strong candle'])
    def test_volume_and_retest_block_when_there_is_no_reading(self):
        self.runtime.set_settings({'filterScalpVolume':True})
        with self.assertRaisesRegex(ValueError,'ENTRY_FILTER_VOLUME'):self.runtime.prepare(str(uuid.uuid4()),'SCALP')
        self.runtime.set_settings({'filterScalpVolume':False,'filterScalpRetest':True})
        with self.assertRaisesRegex(ValueError,'ENTRY_FILTER_RETEST'):self.runtime.prepare(str(uuid.uuid4()),'SCALP')
    def test_volume_and_retest_pass_with_good_readings(self):
        self.runtime.market.evidence=lambda ticket,spot:{'volumeRatio':1.6,'retest':{'ok':True,'ran':3,'now':1}}
        self.runtime.set_settings({'filterScalpVolume':True,'filterScalpRetest':True})
        id=str(uuid.uuid4());self.runtime.prepare(id,'SCALP')
    def test_tag_saved_on_ticket(self):
        import json
        self.ticket={**self.ticket,**S,'underlyingStop':25100}
        self.runtime.set_settings({'filterScalpCandle':True});id,_=self.auto()
        with self.orders.transaction() as db:t=json.loads(db.execute('SELECT ticket FROM live_requests WHERE id=?',(id,)).fetchone()[0])
        self.assertEqual(t['entryFilters'],['Scalp · strong candle']);self.assertEqual(t['entryFilterReadings']['bodyRatio'],.7)
    def test_real_still_one_order_with_filters_on(self):
        a=str(uuid.uuid4());self.runtime.prepare(a,'SCALP');self.runtime.submit(a)
        b=str(uuid.uuid4())
        with self.assertRaises(ValueError):self.runtime.prepare(b,'SCALP');self.runtime.submit(b)
    def test_bad_filter_value_rejected(self):
        with self.assertRaisesRegex(ValueError,'INVALID_SETTINGS'):self.runtime.set_settings({'filterCoreRoom':'yes'})
for n in [n for n in dir(Base) if n.startswith('test_')]:setattr(FilterRuntime,n,None)
if __name__=='__main__':unittest.main()
