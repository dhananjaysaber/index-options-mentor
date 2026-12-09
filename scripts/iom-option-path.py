#!/usr/bin/env python3
"""Read-only: shows one option's 1-minute price path for today and what a simple stop and trailing exit would have done. Sends no orders.
Usage: sudo -u mentor python3 -I iom-option-path.py NSE:NIFTY26D1525800PE 103"""
import glob,os,sys
from datetime import datetime,timedelta,timezone
rel=sorted(glob.glob('/opt/index-options-mentor/**/aws/live/order_host.py',recursive=True),key=os.path.getmtime)
if not rel:sys.exit('Could not find the installed order host.')
sys.path.insert(0,os.path.dirname(rel[-1]))
import order_host as h
from fyers_rest import FyersRest
from trading_login import TradingLogin
sym=sys.argv[1] if len(sys.argv)>1 else 'NSE:NIFTY26D1525800PE';entry=float(sys.argv[2]) if len(sys.argv)>2 else 103.0
cfg=h.secure_json(h.ACCOUNT);secret=h.secure_json('/etc/index-options-journal.json')['secret']
account=TradingLogin(cfg,secret,h.DATA,lambda:h.secure_json(h.TRADING_APP)).account()
client=FyersRest(account['appId'],account['accessToken'],send_enabled=False)
ist=timezone(timedelta(hours=5,minutes=30));today=datetime.now(ist).strftime('%Y-%m-%d')
r=client.market('/history',{'symbol':sym,'resolution':'1','date_format':'1','range_from':today,'range_to':today,'cont_flag':'1'})
rows=r.get('candles',[]) if isinstance(r,dict) else []
print('Option:',sym,'| FYERS status:',r.get('s') if isinstance(r,dict) else '?','| 1-minute candles today:',len(rows))
if not rows:sys.exit('No candles returned: '+str({k:v for k,v in r.items() if k!='candles'}))
def t(x):return datetime.fromtimestamp(int(x[0]),ist).strftime('%H:%M')
print('\nTime   open   high    low  close   (every 5th minute, 11:00 to 14:00)')
for i,x in enumerate(rows):
    if '11:00'<=t(x)<='14:00' and i%5==0:print(f'{t(x)} {x[1]:6.1f} {x[2]:6.1f} {x[3]:6.1f} {x[4]:6.1f}')
peak=max(rows,key=lambda x:x[2]);print(f'\nDay high {peak[2]} at {t(peak)}; day low {min(x[3] for x in rows)}')
hit=[x for x in rows if x[3]<=entry<=x[2]]
print(f'Minutes when price traded through {entry}:',', '.join(t(x) for x in hit[:12]) or 'none')
def run(start_i,stop_pct,trail_pct,label):
    buy=entry;peak=buy;stop=buy*(1-stop_pct)
    for x in rows[start_i:]:
        if x[3]<=stop:return f'{label}: stopped at {stop:.1f} ({(stop/buy-1)*100:+.1f}%) at {t(x)}'
        peak=max(peak,x[2])
        if peak>=buy*1.05:stop=max(stop,peak*(1-trail_pct))
    last=rows[-1][4];return f'{label}: still open at {last:.1f} ({(last/buy-1)*100:+.1f}%)'
print('\nSimple exits if bought at the entry price at each time price crossed it (approximate, not our exact rules):')
seen=set()
for x in hit:
    i=rows.index(x)
    if t(x)[:4] in seen:continue
    seen.add(t(x)[:4]);print(' bought',t(x),'->',run(i,0.10,0.03,'10% stop, 3% trail after +5%'),'|',run(i,0.10,0.08,'10% stop, 8% trail after +5%'))
