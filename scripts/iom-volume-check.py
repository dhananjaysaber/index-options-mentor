#!/usr/bin/env python3
"""Read-only: asks FYERS for the Nifty futures 3-minute volume and shows what the Volume spike filter would see. Sends no orders."""
import glob,os,sys,time
from datetime import datetime,timedelta,timezone
rel=sorted(glob.glob('/opt/index-options-mentor/**/aws/live/order_host.py',recursive=True),key=os.path.getmtime)
if not rel:sys.exit('Could not find the installed order host.')
sys.path.insert(0,os.path.dirname(rel[-1]));sys.path.insert(0,os.path.dirname(os.path.dirname(os.path.dirname(rel[-1]))))
import order_host as h,market
from fyers_rest import FyersRest
from trading_login import TradingLogin
cfg=h.secure_json(h.ACCOUNT);secret=h.secure_json('/etc/index-options-journal.json')['secret']
account=TradingLogin(cfg,secret,h.DATA,lambda:h.secure_json(h.TRADING_APP)).account()
client=FyersRest(account['appId'],account['accessToken'],send_enabled=False)
now=int(time.time());sym=market.futures_symbol(now);today=datetime.now(timezone(timedelta(hours=5,minutes=30))).strftime('%Y-%m-%d')
print('Futures symbol asked for:',sym)
r=client.market('/history',{'symbol':sym,'resolution':'3','date_format':'1','range_from':(datetime.now()-timedelta(days=8)).strftime('%Y-%m-%d'),'range_to':today,'cont_flag':'1'})
rows=r.get('candles',[]) if isinstance(r,dict) else []
print('FYERS answer status:',r.get('s') if isinstance(r,dict) else type(r).__name__,'| candles returned:',len(rows))
if not rows:print('RESULT: NO VOLUME DATA. Volume spike would block every buy.',r if not isinstance(r,dict) else {k:v for k,v in r.items() if k!='candles'});sys.exit()
ist=timezone(timedelta(hours=5,minutes=30))
for x in rows[-4:]:print(' ',datetime.fromtimestamp(int(x[0]),ist).strftime('%d %b %H:%M'),'volume',x[5])
last=int(rows[-2][0]);ratio=market.candle_volume_ratio(rows,last)
print('Volume ratio of the last completed candle vs the 20 before it:',None if ratio is None else round(ratio,2),'(filter needs 1.2 or more)')
print('RESULT:','VOLUME READING WORKS' if ratio is not None else 'RATIO NOT AVAILABLE. Volume spike would block every buy.')
