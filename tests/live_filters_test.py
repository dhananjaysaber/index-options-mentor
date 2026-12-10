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
class NewScalpFilters(unittest.TestCase):
    def test_min_stop_ten_points(self):
        on={'filterScalpMinStop':True}
        self.assertTrue(filters.check(on,'SCALP',{'underlyingEntry':25000,'underlyingStop':25010},None,0)['ok'])
        self.assertTrue(filters.check(on,'SCALP',{'underlyingEntry':25000,'underlyingStop':24990},None,0)['ok'])
        r=filters.check(on,'SCALP',{'underlyingEntry':25000,'underlyingStop':25009.9},None,0)
        self.assertFalse(r['ok']);self.assertEqual(r['reason'],'ENTRY_FILTER_MIN_STOP');self.assertEqual(r['tags'],['Scalp · minimum stop'])
        self.assertEqual(filters.check(on,'SCALP',{},None,0)['reason'],'ENTRY_FILTER_MIN_STOP')   # no reading is a fail
    def test_cutoff_from_two_thirty(self):
        on={'filterScalpCutoff':True}
        for h,m,ok in [(9,30,True),(14,29,True),(14,30,False),(14,31,False),(15,10,False)]:
            self.assertEqual(filters.check(on,'SCALP',{},None,at(h,m))['ok'],ok,(h,m))
        self.assertEqual(filters.check(on,'SCALP',{},None,at(14,45))['reason'],'ENTRY_FILTER_CUTOFF')
    def test_switched_off_never_counts(self):
        late_and_tiny={'underlyingEntry':25000,'underlyingStop':25003}
        for off in ({},{'filterScalpMinStop':False,'filterScalpCutoff':False}):
            r=filters.check(off,'SCALP',late_and_tiny,None,at(15,0));self.assertTrue(r['ok']);self.assertEqual(r['tags'],['Scalp · standard'])
        r=filters.check({'filterScalpMinStop':True},'SCALP',{'underlyingEntry':25000,'underlyingStop':25012},None,at(15,0))
        self.assertTrue(r['ok'])   # cutoff is off, so 3 pm does not block
        r=filters.check({'filterScalpCutoff':True},'SCALP',late_and_tiny,None,at(11,0))
        self.assertTrue(r['ok'])   # minimum stop is off, so a 3-point stop does not block
    def test_only_scalp(self):
        self.assertTrue(filters.check({'filterScalpCutoff':True,'filterScalpMinStop':True},'CORE',{},None,at(15,0))['ok'])
    def test_report_shows_off_state(self):
        rep=filters.report({},'SCALP',{'underlyingEntry':25000,'underlyingStop':25003},None,at(15,0))
        by={r['key']:r for r in rep['rows']}
        self.assertEqual(by['filterScalpMinStop']['state'],'off');self.assertFalse(by['filterScalpMinStop']['would'])
        self.assertEqual(by['filterScalpCutoff']['state'],'off');self.assertIsNone(rep['blocked'])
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
class CoreVolumeReading(unittest.TestCase):
    def test_13_point_reads_the_last_finished_futures_candle(self):
        from market import Market
        import threading
        B=180*9805555
        rows=[[B+180*i,1,1,1,1,100] for i in range(21)];rows[20][5]=260
        m=Market.__new__(Market);m.lock=threading.RLock();m.futures=rows;m.runs={}
        m.clock=lambda:B+180*21+30       # candle 20 has just finished
        self.assertEqual(m.evidence({},25000)['volumeRatio'],2.6)
        m.clock=lambda:B+180*40          # no futures candle for that time: no reading, so the filter would block
        self.assertIsNone(m.evidence({},25000)['volumeRatio'])
class FilterRuntime(Base):
    def test_status_reports_every_filter_for_both_strategies(self):
        out=self.runtime.status()['filterWhy']
        self.assertEqual({r['key'] for r in out['SCALP']['rows']},{'filterScalpStop','filterScalpCandle','filterScalpVolume','filterScalpRetest','filterScalpMinStop','filterScalpCutoff'})
        self.assertEqual({r['key'] for r in out['CORE']['rows']},{'filterCoreRoom','filterCoreTime','filterCoreVolume'})
        self.assertTrue(all(r['on'] is False for r in out['SCALP']['rows']))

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


class FilterReportTests(unittest.TestCase):
    """The screen's reason panel: every filter of the strategy, in plain words."""
    def test_report_names_the_failing_filter_and_shows_off_ones(self):
        ticket={'underlyingEntry':25915,'underlyingStop':25930,'scalpAtrAtEntry':20,'scalpBodyRatioAtEntry':0.71}
        settings={'filterScalpStop':True,'filterScalpVolume':True}
        out=filters.report(settings,'SCALP',ticket,None,0,{'volumeRatio':0.69,'retest':{'ok':False,'ran':None,'now':None}})
        by={r['key']:r for r in out['rows']}
        self.assertEqual(out['blocked'],'filterScalpVolume')
        self.assertEqual(out['reason'],'ENTRY_FILTER_VOLUME')
        self.assertEqual(by['filterScalpVolume']['state'],'fail')
        self.assertIn('0.69x',by['filterScalpVolume']['text'])
        self.assertEqual(by['filterScalpStop']['state'],'pass')
        self.assertEqual(by['filterScalpRetest']['state'],'off')   # switched off: never blocks
        self.assertFalse(by['filterScalpRetest']['would'])         # but shows what it would have done

    def test_report_with_nothing_on_never_blocks(self):
        out=filters.report({},'SCALP',{'underlyingEntry':1,'underlyingStop':1},None,0,{})
        self.assertIsNone(out['blocked'])

    def test_report_without_a_setup_says_unchecked(self):
        out=filters.report({'filterScalpStop':True},'SCALP',None,None,0,None)
        self.assertFalse(out['hasSetup'])
        self.assertTrue(all(r['state']=='unchecked' or r['state']=='off' for r in out['rows']))
        self.assertIsNone(out['blocked'])

    def test_report_and_check_agree(self):
        ticket={'underlyingEntry':25915,'underlyingStop':25924,'scalpAtrAtEntry':20,'scalpBodyRatioAtEntry':0.5}
        settings={'filterScalpStop':True,'filterScalpCandle':True,'filterScalpVolume':True,'filterScalpRetest':True}
        ev={'volumeRatio':1.5,'retest':{'ok':True,'ran':3,'now':1}}
        self.assertEqual(filters.check(settings,'SCALP',ticket,None,0,ev)['reason'],filters.report(settings,'SCALP',ticket,None,0,ev)['reason'])

    def test_13_point_volume_spike_blocks_without_a_reading_and_passes_with_one(self):
        on={'filterCoreVolume':True}
        self.assertEqual(filters.check(on,'CORE',{},None,0,{'volumeRatio':None})['reason'],'ENTRY_FILTER_VOLUME')
        self.assertEqual(filters.check(on,'CORE',{},None,0,{'volumeRatio':0.9})['reason'],'ENTRY_FILTER_VOLUME')
        self.assertTrue(filters.check(on,'CORE',{},None,0,{'volumeRatio':1.3})['ok'])
        self.assertTrue(filters.check({'filterCoreVolume':True},'SCALP',{},None,0,{})['ok'])   # 13-point filter never touches Scalp
        self.assertIn('filterCoreVolume',filters.KEYS)
