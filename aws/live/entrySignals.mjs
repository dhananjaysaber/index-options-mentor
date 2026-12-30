// The same production Mentor and Core/Scalp ticket builders used by the app.
import { setTrustedSymbolMaster } from '../../server/mentorBase.js';
import { buildMentorSnapshot } from '../../server/mentor.js';
import { classifyResearchSetup, buildSimulatedTicket, buildManualResearchTicket, tierEnabled } from '../../src/engine/researchStrategy.js';
import { evaluateScalpSetup, buildScalpTicket } from '../../src/engine/scalpStrategy.js';
import { evaluateSpreadSetup } from '../../src/engine/spreadStrategy.js';
import { evaluateJSetup, readTrail, buildJTicket } from '../../src/engine/jStrategy.js';
import { pickBoth } from '../../src/engine/noRuleStrategy.js';
import { calculateTradeAmountSizing } from '../../src/engine/tradeAmount.js';

// Estimate of the option price when NIFTY reaches Scalp's own stop, using the
// same delta/gamma approximation the app uses for Core. It is only an estimate.
// Missing or unusable inputs give NaN, which the server refuses to trade.
export function scalpPremiumStop(ticket, option) {
  const entry=Number(ticket?.entry), delta=Math.abs(Number(option?.delta)), gamma=Number(option?.gamma)||0;
  const risk=Math.abs(Number(ticket?.underlyingEntry)-Number(ticket?.underlyingStop));
  if(!(entry>0&&delta>0&&delta<=1&&risk>0)) return NaN;
  const loss=delta*risk-0.5*gamma*risk*risk;
  if(!(loss>0&&loss<entry)) return NaN;
  return Math.round((entry-loss)*100)/100;
}

// The Trade screen also needs the must-pass safety checks for a manual 13-point buy.
// The server requires them too, so no other button can get round that screen.
export function coreManualTicket(snapshot, settings, automatic=classifyResearchSetup(snapshot)) {
  return automatic.hardSafetyPassed?buildManualResearchTicket(snapshot,settings):null;
}

// Says exactly why a Scalp ticket could not be built, using the same numbers the ticket builder uses.
function buildWhy(snapshot,scalp,settings,sizing) {
  const option=snapshot?.option||{};
  if(!option.symbol) return 'The server has no option contract chosen yet.';
  const price=Number(option.ltp), lot=Number(option.lotSize);
  if(!(price>0)) return `The server has no option price for ${option.symbol} yet (it read ${option.ltp ?? 'nothing'}).`;
  if(!(lot>=1)) return `The server does not know the lot size for ${option.symbol}.`;
  if(!Number.isFinite(Number(scalp?.stop))) return 'The server could not measure a 3-minute stop.';
  const result=sizing(settings,price,lot);
  if(result.lots<1) return `The trade amount on the server (Rs ${settings.tradeAmount}) is below the cost of one lot (Rs ${(price*lot).toFixed(0)}), so no lot can be bought.`;
  return 'The server could not build this trade, and no single cause was found.';
}

export async function signals(input) {
  const nowMs=Number(input.nowMs);
  if (!Number.isFinite(nowMs)) throw Error('INVALID_SIGNAL_TIME');
  if(input.symbolLots) setTrustedSymbolMaster(input.symbolLots,input.masterAt);
  const snapshot=await buildMentorSnapshot({...input.market,now:new Date(nowMs)});
  const asked=input.settings.tradeAmount;
  let settings={...input.settings,tradeAmount:asked};
  if(!Number.isFinite(settings.tradeAmount)||settings.tradeAmount<=0)throw Error('AMOUNT_REQUIRED');
  // The ticket's lots are only indicative: each runtime (practice or real) sizes the actual order from its own trade amount.
  // So one runtime's small amount must not stop the other from seeing a setup. A real order still needs its own amount to buy a lot.
  const quoted=Number(snapshot?.option?.ltp), unit=Number(snapshot?.option?.lotSize);
  if(quoted>0&&unit>=1&&calculateTradeAmountSizing(settings,quoted,unit).lots<1)settings={...settings,tradeAmount:Math.ceil(quoted*unit)+1};
  const auto=classifyResearchSetup(snapshot);
  const scalp=evaluateScalpSetup(snapshot,input.threeMinute||[],snapshot?.market?.spot,nowMs);
  const tickets={
    CORE_MANUAL:coreManualTicket(snapshot,settings,auto),
    CORE_AUTO:tierEnabled(auto,settings)?buildSimulatedTicket(snapshot,settings,'MENTOR'):null,
    SCALP_MANUAL:buildScalpTicket(snapshot,scalp,settings,'USER'),
    SCALP_AUTO:buildScalpTicket(snapshot,scalp,settings,'MENTOR')
  };
  for(const [key,ticket] of Object.entries(tickets))if(ticket){
    ticket.strategyFamily=key.startsWith('CORE')?'CORE':'SCALP';
    ticket.mode='LIVE';ticket.executionMode='REAL';
    ticket.hardOptionStop=ticket.strategyFamily==='SCALP'
      ? scalpPremiumStop(ticket,snapshot?.option)
      : Number(snapshot?.option?.estimatedPremiumStop);
    // Quantity/entry price in this signal are indicative; the server planner
    // always recomputes whole lots using the fresh shared-socket ask.
  }
  // Spread is practice only and is read apart from the tickets, so the real order code never sees it.
  let spread=null;
  try{
    spread=evaluateSpreadSetup({snapshot,candles5:input.market?.historyResponse?.candles||[],futuresCandles:input.market?.futuresCandles||[],
      chainRows:input.market?.chainResponse?.data?.optionsChain||input.market?.chainResponse?.optionsChain||[]});
  }catch{spread=null;}
  // J Strategy is practice only and is read apart from the tickets too. A fault here can never touch Scalp or 13-point.
  let j=null;
  try{
    const candles5=input.market?.historyResponse?.candles||[];
    const jChain=input.market?.chainResponse?.data?.optionsChain||input.market?.chainResponse?.optionsChain||[];
    j={...evaluateJSetup({candles5,chainRows:jChain,spot:Number(snapshot?.market?.spot),nowMs,live:snapshot?.market?.phase==='LIVE'}),
      trail:{CE:readTrail({candles5,nowMs,side:'CE'}),PE:readTrail({candles5,nowMs,side:'PE'})}};
  }catch{j=null;}
  // No Rule is practice only and is read apart from the tickets too. It only names the two contracts nearest the Nifty price.
  let noRule=null;
  try{
    const nrChain=input.market?.chainResponse?.data?.optionsChain||input.market?.chainResponse?.optionsChain||[];
    noRule=pickBoth(nrChain,Number(snapshot?.market?.spot));
  }catch{noRule=null;}
  // The J tickets are added after the loop above, so they are never given the Scalp or 13-point settings.
  try{
    const spotNow=Number(snapshot?.market?.spot);
    // Added only when a J setup is ready, so the other tickets and their saved comparisons never change.
    for(const [key,automatic] of [['J_MANUAL',false],['J_AUTO',true]]){
      const ticket=buildJTicket(j,{automatic,spot:spotNow});
      if(ticket){ticket.mode='LIVE';ticket.executionMode='REAL';tickets[key]=ticket;}
    }
  }catch{delete tickets.J_MANUAL;delete tickets.J_AUTO;}
  // Plain reasons, so the app and the server log can say why Scalp is not buying instead of just "waiting".
  const why={};
  why.SCALP_MANUAL=tickets.SCALP_MANUAL?null:(!scalp.manualEligible?(scalp.manualReason||scalp.reason):buildWhy(snapshot,scalp,settings,calculateTradeAmountSizing));
  why.SCALP_AUTO=tickets.SCALP_AUTO?null:(scalp.reason||why.SCALP_MANUAL);
  why.SCALP_NUMBERS={riskPoints:scalp.riskPoints,atr:scalp.atr};
  return {snapshot,tickets,spread,j,noRule,why,generatedAt:new Date(nowMs).toISOString()};
}
if(process.argv[1]&&import.meta.url===new URL(process.argv[1],'file:').href){
  let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>2000000)throw Error('INPUT_TOO_LARGE');}
  process.stdout.write(JSON.stringify(await signals(JSON.parse(input))));
}
