import { updateLivePosition } from '../../src/engine/managedPosition.js';
import { derivePositionMentor, deriveScalpPositionMentor } from '../../src/engine/positionMentor.js';
import { isScalpOptionTrailBreached } from '../../src/engine/scalpOptionTrail.js';
import { isCoreOptionTrailBreached } from '../../src/engine/coreOptionTrail.js';
import { isCoreTargetIndexTrailBreached } from '../../src/engine/coreTargetIndexTrail.js';

// J exit: the stop is the Supertrend line. It trails with the closed-candle line (never loosens), and the trade is sold
// when a closed candle after the signal candle turns Supertrend against it, or the live index touches the stop.
// `snapshot.jTrail` is the server's own reading ({line,flipped,candleTime,at}); without a fresh one, only the stop and
// the end-of-day sale apply, and the broker's own stop order stays in place.
export function evaluateJExit(position, quote, snapshot, nowMs) {
  const price=quote.optionPrice, nifty=quote.nifty;
  const entry=Number(position.entry)||price, quantity=Math.max(0,Number(position.quantity)||0);
  const pnl=(price-entry)*quantity;
  const next={...position,currentPrice:price,lastOptionQuoteAt:quote.at,lastUnderlyingQuoteAt:quote.at,underlyingCurrent:nifty,
    bestOptionPrice:Math.max(Number(position.bestOptionPrice)||entry,price),worstOptionPrice:Math.min(Number(position.worstOptionPrice)||entry,price),
    currentUnrealizedPnl:pnl,peakUnrealizedPnl:Math.max(Number(position.peakUnrealizedPnl)||0,pnl)};
  const call=next.side==='CE';
  const trail=snapshot?.jTrail, trailAt=Date.parse(trail?.at||'');
  const fresh=Boolean(trail)&&Number.isFinite(trailAt)&&nowMs-trailAt>=-1000&&nowMs-trailAt<=12000&&Number(trail.candleTime)>Number(position.signalCandle);
  let reason=null;
  if(fresh&&Number.isFinite(Number(trail.line))){
    const line=Number(trail.line);
    if(call?line>next.underlyingStop:line<next.underlyingStop) next.underlyingStop=line;
    if(trail.flipped===true) reason='J_SUPERTREND_FLIP';
  }
  if(!reason&&(call?nifty<=next.underlyingStop:nifty>=next.underlyingStop)) reason='J_STOP';
  return {accepted:true,position:next,exitReason:reason};
}

export function evaluateExit(position, quote, snapshot, nowMs=Date.now()) {
  const at=Date.parse(quote?.at || '');
  const snapshotAt=Date.parse(snapshot?.generatedAt || '');
  const fresh=Number.isFinite(at) && nowMs-at>=-1000 && nowMs-at<=3000;
  if (!fresh || quote?.optionSymbol!==position?.symbol ||
      !Number.isFinite(quote?.optionPrice) || quote.optionPrice<=0 ||
      !Number.isFinite(quote?.nifty) || quote.nifty<=0)
    return {accepted:false,reason:'STALE_OR_MISMATCHED_QUOTE'};
  const previous=Date.parse(position.lastOptionQuoteAt || '');
  if (Number.isFinite(previous) && at<=previous)
    return {accepted:false,reason:'QUOTE_ALREADY_PROCESSED'};
  // J Strategy has its own exit (Supertrend line on the index). It never goes through the 13-point or Scalp trails below.
  if(position.strategyFamily==='J') return evaluateJExit(position,quote,snapshot,nowMs);
  const next=updateLivePosition(position,quote.optionPrice,quote.nifty,null,quote.at);
  const isScalp=next.strategyFamily==='SCALP';
  // Structural exits do not need a new strategy snapshot. Deterioration does.
  const stopHit=next.side==='CE' ? quote.nifty<=next.underlyingStop : quote.nifty>=next.underlyingStop;
  let reason=stopHit ? 'STRUCTURE_INVALIDATED' : null;
  if (!reason && Number.isFinite(snapshotAt) && nowMs-snapshotAt>=-1000 && nowMs-snapshotAt<=12000) {
    const mentor=isScalp ? deriveScalpPositionMentor(next,snapshot,quote.nifty) : derivePositionMentor(next,snapshot,quote.nifty);
    if(mentor.alertLevel==='exit') reason=mentor.reasonCode;
  }
  if(!reason && isScalp && next.scalpTrailingActive && next.currentR<=next.scalpTrailingFloorR) reason='SCALP_TRAILING_STOP';
  if(!reason && !isScalp && isCoreTargetIndexTrailBreached(next,nowMs)) reason='CORE_TARGET_INDEX_TRAIL';
  if(!reason && !isScalp && isCoreOptionTrailBreached(next,nowMs)) reason='CORE_OPTION_PROFIT_TRAIL';
  if(!reason && isScalp && isScalpOptionTrailBreached(next,nowMs)) reason='SCALP_OPTION_PROFIT_TRAIL';
  return {accepted:true,position:next,exitReason:reason};
}

if(process.argv[1] && import.meta.url===new URL(process.argv[1],'file:').href) {
  let input='';
  for await(const chunk of process.stdin) { input+=chunk; if(input.length>131072) throw Error('INPUT_TOO_LARGE'); }
  const args=JSON.parse(input);
  process.stdout.write(JSON.stringify(evaluateExit(args.position,args.quote,args.snapshot,args.nowMs)));
}
