"""Tested entry filters. They can only BLOCK an automatic entry; they never change a ticket's numbers.

Every switch is off by default. With all switches off, check() returns ok with no tags and
the entry behaves exactly as before. A switch that is on stops a buy that fails it, automatic or by hand.
"""
from datetime import datetime
from zoneinfo import ZoneInfo

TZ=ZoneInfo('Asia/Kolkata')
KEYS=('filterScalpStop','filterScalpCandle','filterScalpVolume','filterScalpRetest','filterCoreRoom','filterCoreTime')
DEFAULTS={k:False for k in KEYS}
MIN_STOP_ATR=0.5
MIN_BODY_RATIO=0.6
MIN_ROOM_POINTS=75
MIN_VOLUME_RATIO=1.2
# Retest: the price must first have run this far past the broken level, then come back within the band.
RETEST_RAN_ATR=0.12
RETEST_BAND_ATR=0.10
QUIET=((12*60+30,13*60),(15*60,24*60))
NAMES={'filterScalpStop':'bigger stop','filterScalpCandle':'strong candle','filterScalpVolume':'volume spike','filterScalpRetest':'retest first','filterCoreRoom':'room check','filterCoreTime':'time blocks'}
OWNER={'filterScalpStop':'SCALP','filterScalpCandle':'SCALP','filterScalpVolume':'SCALP','filterScalpRetest':'SCALP','filterCoreRoom':'CORE','filterCoreTime':'CORE'}

def _num(value):
    try:
        number=float(value)
    except (TypeError,ValueError):
        return None
    return number if number==number and abs(number)!=float('inf') else None

def check(settings,strategy,ticket,snapshot,now,evidence=None):
    """Returns {'ok','tags','readings','reason'}. `now` is epoch seconds.

    `evidence` carries readings the server measured itself: volumeRatio and retest. A reading that
    is missing counts as a fail, so a filter that is on never lets a buy through unchecked."""
    evidence=evidence or {}
    on=[k for k in KEYS if OWNER[k]==strategy and settings.get(k) is True]
    base='Scalp' if strategy=='SCALP' else '13-point'
    if not on:return {'ok':True,'tags':[base+' · standard'],'readings':{},'reason':None}
    readings={};tags=[];reason=None
    minute=None
    if 'filterCoreTime' in on:
        local=datetime.fromtimestamp(now,TZ);minute=local.hour*60+local.minute
        readings['entryTime']=local.strftime('%H:%M')
        if any(a<=minute<b for a,b in QUIET):reason='ENTRY_FILTER_TIME'
        tags.append(base+' · time blocks')
    if 'filterCoreRoom' in on:
        room=_num(((snapshot or {}).get('structure') or {}).get('roomPoints'))
        readings['roomPoints']=room;readings['minRoomPoints']=MIN_ROOM_POINTS
        if room is None or room<MIN_ROOM_POINTS:reason=reason or 'ENTRY_FILTER_ROOM'
        tags.append(base+' · room check')
    if 'filterScalpStop' in on:
        entry=_num(ticket.get('underlyingEntry'));stop=_num(ticket.get('underlyingStop'));atr=_num(ticket.get('scalpAtrAtEntry'))
        distance=abs(entry-stop) if entry is not None and stop is not None else None
        readings['stopDistance']=distance;readings['atr']=atr;readings['minStopAtr']=MIN_STOP_ATR
        if distance is None or atr is None or atr<=0 or distance<MIN_STOP_ATR*atr:reason=reason or 'ENTRY_FILTER_STOP'
        tags.append(base+' · bigger stop')
    if 'filterScalpVolume' in on:
        ratio=_num(evidence.get('volumeRatio'))
        readings['volumeRatio']=None if ratio is None else round(ratio,2);readings['minVolumeRatio']=MIN_VOLUME_RATIO
        if ratio is None or ratio<MIN_VOLUME_RATIO:reason=reason or 'ENTRY_FILTER_VOLUME'
        tags.append(base+' · volume spike')
    if 'filterScalpRetest' in on:
        retest=evidence.get('retest') if isinstance(evidence.get('retest'),dict) else {}
        readings['retestRanPoints']=retest.get('ran');readings['retestNowPoints']=retest.get('now')
        if retest.get('ok') is not True:reason=reason or 'ENTRY_FILTER_RETEST'
        tags.append(base+' · retest first')
    if 'filterScalpCandle' in on:
        body=_num(ticket.get('scalpBodyRatioAtEntry'))
        readings['bodyRatio']=body;readings['minBodyRatio']=MIN_BODY_RATIO
        if body is None or body<MIN_BODY_RATIO:reason=reason or 'ENTRY_FILTER_CANDLE'
        tags.append(base+' · strong candle')
    return {'ok':reason is None,'tags':tags,'readings':readings,'reason':reason}
