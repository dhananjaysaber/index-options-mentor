"""Server-only strategy inputs; no client-supplied qualification, symbols or quotes."""
from datetime import datetime,timedelta
from decimal import Decimal
import json
import codecs
from pathlib import Path
import re
import subprocess
import threading
import time
from zoneinfo import ZoneInfo
import urllib.request
from account_connect import NoRedirect

TZ=ZoneInfo('Asia/Kolkata')
# 3 and 5 minute candles both start from 09:15 IST, which falls on these marks.
CANDLE_SECONDS=(180,300)
# FYERS is given this long to finish a candle before it is asked for.
CANDLE_SETTLE_SECONDS=2


MONTHS=('JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC')


def futures_symbol(stamp):
    """The NIFTY futures contract in use: this month's until its last-Tuesday expiry, then next month's."""
    day=datetime.fromtimestamp(stamp,TZ).date()
    def last_tuesday(year,month):
        nxt=datetime(year+(month==12),month%12+1,1).date()
        last=nxt-timedelta(days=1)
        return last-timedelta(days=(last.weekday()-1)%7)
    year,month=day.year,day.month
    if day>last_tuesday(year,month):year,month=year+(month==12),month%12+1
    return 'NSE:NIFTY%02d%sFUT'%(year%100,MONTHS[month-1])


def candle_volume_ratio(rows,stamp,lookback=20):
    """Volume of the candle starting at `stamp` against the average of the candles just before it."""
    try:
        stamp=int(stamp)
        if stamp>10**12:stamp//=1000
        rows=[r for r in rows if isinstance(r,(list,tuple)) and len(r)>=6]
        index=next(i for i,r in enumerate(rows) if int(r[0])==stamp)
        earlier=[float(r[5]) for r in rows[max(0,index-lookback):index]]
        if len(earlier)<5 or float(rows[index][5])<0:return None
        average=sum(earlier)/len(earlier)
        return float(rows[index][5])/average if average>0 else None
    except (StopIteration,TypeError,ValueError):
        return None


def last_candle_close(stamp):
    return max(int(stamp//size)*size for size in CANDLE_SECONDS)


def candles_cover(fetched_at,stamp):
    """True when candles asked for at fetched_at hold every candle closed by stamp.

    A copy asked for earlier still holds the last candle half built, which the
    strategies would wrongly read as finished."""
    return fetched_at>=last_candle_close(stamp)+CANDLE_SETTLE_SECONDS


def read_nifty_master(stream, *, max_bytes=256*1024*1024, chunk_size=65536, max_record=1024*1024):
    """Stream FYERS' full F&O object and retain only NIFTY option records.

    Memory is bounded by one input chunk, one record and the retained contracts;
    the many stock-option records are discarded immediately after decoding.
    """
    decoder=json.JSONDecoder();utf8=codecs.getincrementaldecoder('utf-8')()
    buffer='';pos=0;total=0;eof=False;result={}
    def more():
        nonlocal buffer,pos,total,eof
        if eof:return False
        buffer=buffer[pos:];pos=0
        if len(buffer)>max_record:raise ValueError('CONTRACT_MASTER_RECORD_TOO_LARGE')
        raw=stream.read(chunk_size);total+=len(raw)
        if total>max_bytes:raise ValueError('CONTRACT_MASTER_TOO_LARGE')
        eof=not raw
        try:buffer+=utf8.decode(raw,final=eof)
        except UnicodeDecodeError:raise ValueError('CONTRACT_MASTER_INVALID_ENCODING') from None
        return bool(raw)
    def space():
        nonlocal pos
        while True:
            while pos<len(buffer) and buffer[pos].isspace():pos+=1
            if pos<len(buffer) or eof:return
            more()
    def token(expected):
        nonlocal pos
        space()
        if pos>=len(buffer) or buffer[pos]!=expected:raise ValueError('CONTRACT_MASTER_INVALID')
        pos+=1
    def value():
        nonlocal pos
        space()
        while True:
            try:
                item,end=decoder.raw_decode(buffer,pos)
                # Numeric values may end at a chunk boundary; read the delimiter
                # before accepting so a split number cannot be parsed partially.
                if end==len(buffer) and not eof:
                    if not more():continue
                    continue
                pos=end
                return item
            except json.JSONDecodeError:
                if eof:raise ValueError('CONTRACT_MASTER_INVALID') from None
                more()
    token('{');first=True
    while True:
        space()
        if pos<len(buffer) and buffer[pos]=='}':pos+=1;break
        if not first:token(',')
        symbol=value()
        if not isinstance(symbol,str):raise ValueError('CONTRACT_MASTER_INVALID')
        token(':');record=value()
        if re.fullmatch(r'NSE:NIFTY[A-Z0-9]+(?:CE|PE)',symbol):
            if not isinstance(record,dict) or symbol in result:raise ValueError('CONTRACT_MASTER_INVALID_NIFTY_RECORD')
            result[symbol]=record
        first=False
    space()
    if pos<len(buffer):raise ValueError('CONTRACT_MASTER_TRAILING_DATA')
    if not result:raise ValueError('NO_NIFTY_CONTRACTS')
    return result

class Market:
    def __init__(self,client,settings,clock=time.time,sleep=time.sleep):
        self.client,self.settings,self.clock,self.sleep=client,settings,clock,sleep
        self.lock=threading.RLock();self.master={};self.master_at=0;self.history={};self.history_at=0
        self.latest=None;self.last_error='STRATEGY_NOT_LOADED';self.refresh_lock=threading.Lock();self.recorder=None
        self.futures=[];self.runs={}
    def session_open(self):
        now=datetime.fromtimestamp(self.clock(),TZ)
        if now.weekday()>=5 or not 9*60+15 <= now.hour*60+now.minute <= 15*60+15:return False
        data=self.client.market_status().get('marketStatus',[])
        return any(
            isinstance(row, dict)
            and row.get('exchange') == 10
            and row.get('segment') == 11
            and row.get('market_type') == 'NORMAL'
            and row.get('status') == 'OPEN'
            for row in data
        )
    def refresh_master(self):
        if self.clock()-self.master_at<21600 and self.master:return
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
        with opener.open('https://public.fyers.in/sym_details/NSE_FO_sym_master.json',timeout=12) as response:
            result=read_nifty_master(response)
        with self.lock:self.master,self.master_at=result,self.clock()
    def contract(self,symbol):
        with self.lock:
            if self.clock()-self.master_at>86400:raise ValueError('CONTRACT_MASTER_STALE')
            row=self.master.get(symbol,{})
            # No fallback lot size, tick size, expiry or freeze quantity.
            lot,freeze=row.get('minLotSize'),row.get('qtyFreeze')
            if isinstance(freeze,str) and freeze.isdigit():freeze=int(freeze)
            if type(lot) is not int or type(freeze) is not int:raise ValueError('CONTRACT_LIMITS_UNVERIFIED')
            return {'symbol':symbol,'active':row.get('tradeStatus')==1,'lot_size':lot,'max_quantity':freeze,
                    'tick_size':row.get('tickSize'),'expires_at':row.get('expiryDate'),'checked_at':self.master_at}
    def refresh(self):
        # Readers keep using the last result while the next one loads.
        with self.refresh_lock:
            now=datetime.fromtimestamp(self.clock(),TZ);today=now.strftime('%Y-%m-%d')
            self.refresh_master()
            asked_at=self.clock()
            if asked_at-self.history_at>60 or not self.history or not candles_cover(self.history_at,asked_at):
                # Just after a candle closes, give FYERS a moment first. A short
                # wait keeps the last reading from running out meanwhile.
                if not candles_cover(asked_at,asked_at):
                    self.sleep(last_candle_close(asked_at)+CANDLE_SETTLE_SECONDS-asked_at)
                    asked_at=self.clock()
                histories={}
                for resolution in ('5','3'):
                    histories[resolution]=self.client.market('/history',{'symbol':'NSE:NIFTY50-INDEX','resolution':resolution,'date_format':'1','range_from':(now-timedelta(days=8)).strftime('%Y-%m-%d'),'range_to':today,'cont_flag':'1'})
                # Timed from when it was asked for, not when the answer arrived.
                # Futures volume for the Volume spike filter. It can never stop the strategy readings:
                # if FYERS does not answer, the filter simply has no reading and so blocks.
                try:
                    fut=self.client.market('/history',{'symbol':futures_symbol(asked_at),'resolution':'3','date_format':'1','range_from':(now-timedelta(days=8)).strftime('%Y-%m-%d'),'range_to':today,'cont_flag':'1'})
                    self.futures=fut.get('candles',[]) if isinstance(fut,dict) else []
                except Exception:
                    self.futures=[]
                self.history,self.history_at=histories,asked_at
            market={'quoteResponse':self.client.market('/quotes',{'symbols':'NSE:NIFTY50-INDEX'}),
                    'historyResponse':self.history['5'],'futuresCandles':list(self.futures),
                    'chainResponse':self.client.market('/options-chain-v3',{'symbol':'NSE:NIFTY50-INDEX','strikecount':12,'greeks':'1'})}
            read_at=self.clock()
            # Research only: saves the option chain. It can never raise or change anything.
            if self.recorder:
                try:self.recorder(market,read_at)
                except Exception:pass
            # A candle may have closed while prices were loading.
            if not candles_cover(self.history_at,read_at):return None
            data={'market':market,'threeMinute':self.history['3'].get('candles',[]),'settings':self.settings(), 'nowMs':read_at*1000,'masterAt':self.master_at*1000,'symbolLots':{s:{'minLotSize':r.get('minLotSize')} for s,r in self.master.items()}}
            proc=subprocess.run(['node',str(Path(__file__).with_name('entrySignals.mjs'))],input=json.dumps(data),text=True,capture_output=True,check=True,timeout=20)
            value=json.loads(proc.stdout)
            if not isinstance(value.get('tickets'),dict):raise ValueError('INVALID_STRATEGY_RESULT')
            with self.lock:self.latest=value;self.last_error=None
            self._observe(value)
            return value
    def current(self):
        with self.lock:
            data=self.latest
            if not data:raise ValueError('STRATEGY_NOT_LOADED')
            at=datetime.fromisoformat(data['generatedAt'].replace('Z','+00:00')).timestamp()
            if not -1<=self.clock()-at<=12:raise ValueError('STRATEGY_STALE')
            return data
    def _observe(self,value):
        """Remembers how far price ran past each Scalp break level, for the Retest first filter."""
        try:
            spot=float((value.get('snapshot') or {}).get('market',{}).get('spot'))
            for name in ('SCALP_MANUAL','SCALP_AUTO'):
                ticket=value['tickets'].get(name)
                if not isinstance(ticket,dict):continue
                trigger=float(ticket.get('scalpTrigger'));side=ticket.get('side')
                if side not in ('CE','PE'):continue
                key=(side,trigger);beyond=(spot-trigger) if side=='CE' else (trigger-spot)
                with self.lock:
                    if len(self.runs)>50:self.runs={k:v for k,v in list(self.runs.items())[-10:]}
                    self.runs[key]=max(self.runs.get(key,0.0),beyond)
        except (TypeError,ValueError,KeyError,AttributeError):
            pass
    def evidence(self,ticket,spot):
        """What the server measured about this Scalp setup, for the entry filters."""
        result={'volumeRatio':None,'retest':{'ok':False,'ran':None,'now':None}}
        try:
            with self.lock:rows=list(self.futures)
            # 13-point has no 3-minute candle of its own, so it reads the last candle that has finished.
            stamp=ticket.get('scalpLatestCompletedCandleTime') or (int(self.clock()//180)*180-180)
            result['volumeRatio']=candle_volume_ratio(rows,stamp)
        except Exception:
            pass
        try:
            trigger=float(ticket.get('scalpTrigger'));atr=float(ticket.get('scalpAtrAtEntry'));spot=float(spot);side=ticket.get('side')
            beyond=(spot-trigger) if side=='CE' else (trigger-spot)
            with self.lock:ran=self.runs.get((side,trigger),0.0)
            from filters import RETEST_RAN_ATR,RETEST_BAND_ATR
            result['retest']={'ok':atr>0 and ran>=RETEST_RAN_ATR*atr and 0<=beyond<=RETEST_BAND_ATR*atr,'ran':round(ran,2),'now':round(beyond,2)}
        except (TypeError,ValueError):
            pass
        return result
