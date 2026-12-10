#!/usr/bin/env python3
"""Read-only: lists each practice/real trade's best profit and R from the order host's databases.

Changes nothing. Opens every database read-only, sends nothing anywhere, prints CSV to the screen.
Usage: sudo python3 export-trade-peaks.py [YYYY-MM-DD]   (default: today, India time)"""
import csv,json,re,sqlite3,sys
from datetime import datetime,timedelta,timezone
from pathlib import Path
ROOT=Path('/var/lib/index-options-mentor')
day=sys.argv[1] if len(sys.argv)>1 else datetime.now(timezone(timedelta(hours=5,minutes=30))).strftime('%Y-%m-%d')
WANT=re.compile(r'(entry|exit|price|symbol|side|quantity|peak|bestR|pnl|realized|opened|created|closed|stopLoss|reason|strategy|variant|trail|giveback|floor)',re.I)
SKIP=re.compile(r'(snapshot|ticket|readings|history|candles|payload$)',re.I)
rows=[];keys=[]
for path in sorted(ROOT.rglob('*.sqlite3')):
    try:
        db=sqlite3.connect(f'file:{path}?mode=ro',uri=True);db.row_factory=sqlite3.Row
        found=db.execute("SELECT name FROM sqlite_master WHERE name='live_managed_positions'").fetchone()
        if not found:db.close();continue
        for r in db.execute('SELECT * FROM live_managed_positions'):
            try:p=json.loads(r['payload'])
            except Exception:continue
            flat={}
            def walk(o,pre=''):
                for k,v in o.items():
                    name=pre+k
                    if isinstance(v,dict) and not SKIP.search(k) and len(pre)<20:walk(v,name+'.')
                    elif isinstance(v,(int,float,str,bool)) or v is None:
                        if WANT.search(name) and not SKIP.search(k):flat[name]=v
            walk(p)
            stamps=[str(v) for k,v in flat.items() if re.search(r'(opened|created|closed|At$|time)',k,re.I) and isinstance(v,str)]
            if stamps and not any(day in s or _ for s in stamps for _ in [False]):
                # ISO times are UTC; accept the neighbouring UTC day too, India time can differ
                nxt=(datetime.strptime(day,'%Y-%m-%d')-timedelta(days=1)).strftime('%Y-%m-%d')
                if not any(s.startswith(day) or s.startswith(nxt) for s in stamps):continue
            flat={'db':path.parent.name+'/'+path.name,'id':r['id'],'state':r['state'],'exit_reason':r['exit_reason'],**flat}
            rows.append(flat)
            for k in flat:
                if k not in keys:keys.append(k)
    except Exception as error:
        print('# could not read',path.name,type(error).__name__,file=sys.stderr)
w=csv.DictWriter(sys.stdout,fieldnames=keys,extrasaction='ignore');w.writeheader()
for r in rows:w.writerow(r)
print(f'# {len(rows)} rows',file=sys.stderr)
