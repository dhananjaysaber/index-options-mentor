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
class FilterRuntime(Base):
    def auto(self):
        id=str(uuid.uuid4());return id,self.runtime.prepare(id,'SCALP',True)
    def test_defaults_all_off(self):
        s=self.runtime.settings();self.assertTrue(all(s[k] is False for k in filters.KEYS))
    def test_all_off_auto_entry_same_as_before(self):
        id,plan=self.auto();self.assertEqual(plan['lots'],2)
    def test_filter_blocks_auto_not_manual(self):
        self.ticket={**self.ticket,**S,'underlyingStop':25004,'underlyingEntry':25000}
        self.runtime.set_settings({'filterScalpStop':True})
        with self.assertRaisesRegex(ValueError,'ENTRY_FILTER_BLOCKED'):self.auto()
        self.assertEqual(self.broker.calls(),0)
        id=str(uuid.uuid4());self.runtime.prepare(id,'SCALP')
    def test_tag_saved_on_ticket(self):
        import json
        self.ticket={**self.ticket,**S,'underlyingStop':25100}
        self.runtime.set_settings({'filterScalpCandle':True});id,_=self.auto()
        with self.orders.transaction() as db:t=json.loads(db.execute('SELECT ticket FROM live_requests WHERE id=?',(id,)).fetchone()[0])
        self.assertEqual(t['entryFilters'],['Scalp · strong candle']);self.assertEqual(t['entryFilterReadings']['bodyRatio'],.7)
    def test_real_still_one_order_with_filters_on(self):
        self.runtime.set_settings({k:True for k in filters.KEYS})
        a=str(uuid.uuid4());self.runtime.prepare(a,'SCALP');self.runtime.submit(a)
        b=str(uuid.uuid4())
        with self.assertRaises(ValueError):self.runtime.prepare(b,'SCALP');self.runtime.submit(b)
    def test_bad_filter_value_rejected(self):
        with self.assertRaisesRegex(ValueError,'INVALID_SETTINGS'):self.runtime.set_settings({'filterCoreRoom':'yes'})
for n in [n for n in dir(Base) if n.startswith('test_')]:setattr(FilterRuntime,n,None)
if __name__=='__main__':unittest.main()
