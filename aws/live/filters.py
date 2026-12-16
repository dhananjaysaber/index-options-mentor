"""Tested entry filters. They can only BLOCK an automatic entry; they never change a ticket's numbers.

Every switch is off by default. With all switches off, check() returns ok with no tags and
the entry behaves exactly as before. A switch that is on stops a buy that fails it, automatic or by hand.
"""
from datetime import datetime
from zoneinfo import ZoneInfo

TZ=ZoneInfo('Asia/Kolkata')
KEYS=('filterScalpStop','filterScalpCandle','filterScalpVolume','filterScalpRetest','filterScalpMinStop','filterScalpCutoff','filterCoreRoom','filterCoreTime','filterCoreVolume')
DEFAULTS={k:False for k in KEYS}
MIN_STOP_ATR=0.5
MIN_BODY_RATIO=0.6
MIN_ROOM_POINTS=75
MIN_STOP_POINTS=10
CUTOFF_MINUTE=14*60+30   # no new Scalp trade from 2:30 pm India time
MIN_VOLUME_RATIO=1.2
# Retest: the price must first have run this far past the broken level, then come back within the band.
RETEST_RAN_ATR=0.12
RETEST_BAND_ATR=0.10
QUIET=((12*60+30,13*60),(15*60,24*60))
NAMES={'filterScalpStop':'bigger stop','filterScalpCandle':'strong candle','filterScalpVolume':'volume spike','filterScalpRetest':'retest first','filterScalpMinStop':'minimum stop','filterScalpCutoff':'late-day cutoff','filterCoreRoom':'room check','filterCoreTime':'time blocks','filterCoreVolume':'volume spike'}
OWNER={'filterScalpStop':'SCALP','filterScalpCandle':'SCALP','filterScalpVolume':'SCALP','filterScalpRetest':'SCALP','filterScalpMinStop':'SCALP','filterScalpCutoff':'SCALP','filterCoreRoom':'CORE','filterCoreTime':'CORE','filterCoreVolume':'CORE'}

def _num(value):
    try:
        number=float(value)
    except (TypeError,ValueError):
        return None
    return number if number==number and abs(number)!=float('inf') else None

def _n(value,places=2):
    value=_num(value)
    return None if value is None else round(value,places)

def _evaluate(key,ticket,snapshot,now,evidence):
    """One filter against one setup. Returns (passed, readings, plain words for the screen). A missing reading is a fail."""
    if key=='filterCoreTime':
        local=datetime.fromtimestamp(now,TZ);minute=local.hour*60+local.minute
        ok=not any(a<=minute<b for a,b in QUIET)
        return ok,{'entryTime':local.strftime('%H:%M')},'now %s · blocked 12:30-1:00 pm and from 3:00 pm'%local.strftime('%H:%M')
    if key=='filterCoreRoom':
        room=_num(((snapshot or {}).get('structure') or {}).get('roomPoints'))
        ok=room is not None and room>=MIN_ROOM_POINTS
        return ok,{'roomPoints':room,'minRoomPoints':MIN_ROOM_POINTS},('no reading' if room is None else 'room %s pts · needs %s'%(_n(room,0),MIN_ROOM_POINTS))
    if key=='filterCoreVolume' or key=='filterScalpVolume':
        ratio=_num((evidence or {}).get('volumeRatio'))
        ok=ratio is not None and ratio>=MIN_VOLUME_RATIO
        return ok,{'volumeRatio':None if ratio is None else round(ratio,2),'minVolumeRatio':MIN_VOLUME_RATIO},('no futures volume reading' if ratio is None else '%.2fx · needs %.1fx'%(ratio,MIN_VOLUME_RATIO))
    if key=='filterScalpStop':
        entry=_num(ticket.get('underlyingEntry'));stop=_num(ticket.get('underlyingStop'));atr=_num(ticket.get('scalpAtrAtEntry'))
        distance=abs(entry-stop) if entry is not None and stop is not None else None
        ok=not(distance is None or atr is None or atr<=0 or distance<MIN_STOP_ATR*atr)
        words='no reading' if distance is None or atr is None or atr<=0 else 'stop %.2f ATR · needs %.1f'%(distance/atr,MIN_STOP_ATR)
        return ok,{'stopDistance':distance,'atr':atr,'minStopAtr':MIN_STOP_ATR},words
    if key=='filterScalpRetest':
        retest=(evidence or {}).get('retest') if isinstance((evidence or {}).get('retest'),dict) else {}
        ok=retest.get('ok') is True
        words='retest done' if ok else 'first break, no retest yet' if not retest.get('ran') else 'ran %s pts, now %s pts · waiting to come back'%(retest.get('ran'),retest.get('now'))
        return ok,{'retestRanPoints':retest.get('ran'),'retestNowPoints':retest.get('now')},words
    if key=='filterScalpMinStop':
        entry=_num(ticket.get('underlyingEntry'));stop=_num(ticket.get('underlyingStop'))
        distance=abs(entry-stop) if entry is not None and stop is not None else None
        ok=distance is not None and distance>=MIN_STOP_POINTS
        return ok,{'stopPoints':None if distance is None else round(distance,2),'minStopPoints':MIN_STOP_POINTS},('no reading' if distance is None else 'stop %.1f pts · needs %d'%(distance,MIN_STOP_POINTS))
    if key=='filterScalpCutoff':
        local=datetime.fromtimestamp(now,TZ);minute=local.hour*60+local.minute
        ok=minute<CUTOFF_MINUTE
        return ok,{'entryTime':local.strftime('%H:%M')},'now %s · no new Scalp trades from 2:30 pm'%local.strftime('%H:%M')
    if key=='filterScalpCandle':
        body=_num(ticket.get('scalpBodyRatioAtEntry'))
        ok=body is not None and body>=MIN_BODY_RATIO
        return ok,{'bodyRatio':body,'minBodyRatio':MIN_BODY_RATIO},('no reading' if body is None else 'body %d%% · needs %d%%'%(round(body*100),round(MIN_BODY_RATIO*100)))
    raise KeyError(key)

CODES={'filterCoreTime':'ENTRY_FILTER_TIME','filterCoreRoom':'ENTRY_FILTER_ROOM','filterCoreVolume':'ENTRY_FILTER_VOLUME','filterScalpStop':'ENTRY_FILTER_STOP','filterScalpVolume':'ENTRY_FILTER_VOLUME','filterScalpRetest':'ENTRY_FILTER_RETEST','filterScalpMinStop':'ENTRY_FILTER_MIN_STOP','filterScalpCutoff':'ENTRY_FILTER_CUTOFF','filterScalpCandle':'ENTRY_FILTER_CANDLE'}
# The order the filters are read in; the first one that fails gives the reason.
ORDER=('filterCoreTime','filterCoreRoom','filterCoreVolume','filterScalpStop','filterScalpVolume','filterScalpRetest','filterScalpCandle','filterScalpMinStop','filterScalpCutoff')

def check(settings,strategy,ticket,snapshot,now,evidence=None):
    """Returns {'ok','tags','readings','reason'}. `now` is epoch seconds.

    `evidence` carries readings the server measured itself: volumeRatio and retest. A reading that
    is missing counts as a fail, so a filter that is on never lets a buy through unchecked."""
    on=[k for k in ORDER if OWNER[k]==strategy and settings.get(k) is True]
    base='Scalp' if strategy=='SCALP' else 'J Strategy' if strategy=='J' else '13-point'
    if not on:return {'ok':True,'tags':[base+' · standard'],'readings':{},'reason':None}
    readings={};tags=[];reason=None
    for key in on:
        ok,found,_=_evaluate(key,ticket,snapshot,now,evidence)
        readings.update(found)
        if not ok:reason=reason or CODES[key]
        tags.append(base+' · '+NAMES[key])
    return {'ok':reason is None,'tags':tags,'readings':readings,'reason':reason}

def report(settings,strategy,ticket,snapshot,now,evidence=None):
    """Every filter of this strategy, switched on or not, in plain words for the screen.

    state is 'pass', 'fail', 'off' (switched off) or 'unchecked' (no setup to read yet).
    A switched-off filter still shows what it would have read, so you can see what it does."""
    rows=[]
    for key in ORDER:
        if OWNER[key]!=strategy:continue
        on=settings.get(key) is True
        if not isinstance(ticket,dict):
            rows.append({'key':key,'name':NAMES[key],'on':on,'state':'unchecked','text':'no setup to check yet'});continue
        ok,_,words=_evaluate(key,ticket,snapshot,now,evidence)
        rows.append({'key':key,'name':NAMES[key],'on':on,'state':('pass' if ok else 'fail') if on else 'off','would':ok,'text':words})
    failed=[r for r in rows if r['on'] and r['state']=='fail']
    return {'hasSetup':isinstance(ticket,dict),'rows':rows,'blocked':failed[0]['key'] if failed else None,'blockedName':failed[0]['name'] if failed else None,'blockedText':failed[0]['text'] if failed else None,'reason':CODES[failed[0]['key']] if failed else None}
