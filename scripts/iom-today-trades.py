import sqlite3,json,glob,datetime,sys
p='/var/lib/index-options-mentor/journal/journal.sqlite3'
db=sqlite3.connect('file:'+p+'?mode=ro',uri=True)
day=sys.argv[1] if len(sys.argv)>1 else datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5.5))).strftime('%Y-%m-%d')
for (pl,) in db.execute('select payload from trades where closed=1 order by event_at'):
    t=json.loads(pl)
    if day!='all' and str(t.get('openedAt',''))[:10]!=day and str(t.get('closedAt',''))[:10]!=day: continue
    risk=None
    try: risk=round(abs(float(t['underlyingEntry'])-float(t['underlyingStop'])),1)
    except Exception: pass
    print(str(t.get('openedAt'))[:10],t.get('executionMode'),t.get('paperVariant') or '-',t.get('initiatedBy') or '-',t.get('strategyFamily'),'|',str(t.get('openedAt'))[11:19],'->',str(t.get('closedAt'))[11:19],'| entry',t.get('entry'),'exit',t.get('exit'),'| pnl',t.get('pnl'),'| nifty stop pts',risk,'| exit',t.get('exitReason'),'| bestR',t.get('bestR'),'rR',t.get('rAchieved'))
