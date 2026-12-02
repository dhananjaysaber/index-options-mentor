import test from 'node:test';
import {buildManualResearchTicket,classifyManualResearchSetup,classifyResearchSetup} from '../src/engine/researchStrategy.js';
import assert from 'node:assert/strict';
import {signals,scalpPremiumStop,coreManualTicket} from '../aws/live/entrySignals.mjs';
import {setTrustedSymbolMaster} from '../server/mentorBase.js';
test('server strategy reuses shared rules; missing option cannot create an entry',async()=>{
  const start=Date.parse('2026-11-25T09:15:00+05:30')/1000,nowMs=Date.parse('2026-11-25T10:45:00+05:30');
  const candles=Array.from({length:18},(_,i)=>[start+i*300,25000,25005,24995,25000,1000]);
  const saved=global.fetch;global.fetch=()=>{throw Error('NO_NETWORK_ALLOWED_IN_TEST');};
  try{
    const result=await signals({nowMs,masterAt:Date.now(),symbolLots:{},settings:{tradeAmount:30000},threeMinute:[],market:{quoteResponse:{d:[{v:{lp:25000}}]},historyResponse:{candles},chainResponse:{data:{optionsChain:[]}}}});
    assert.ok(result.snapshot);assert.ok(Object.values(result.tickets).every(t=>t===null));
  }finally{global.fetch=saved;}
});
test('stale master cannot be marked fresh or supplied from an array',()=>{
  assert.throws(()=>setTrustedSymbolMaster({},Date.now()-86400001),/STALE/);
  assert.throws(()=>setTrustedSymbolMaster([],Date.now()),/STALE/);
});
test('Scalp backup stop uses the Scalp stop distance and refuses unusable inputs',()=>{
  const ticket={entry:150,underlyingEntry:25000,underlyingStop:24980};
  assert.equal(scalpPremiumStop(ticket,{delta:0.6,gamma:0.001}),138.2);
  assert.equal(scalpPremiumStop({...ticket,underlyingStop:25020},{delta:-0.6,gamma:0.001}),138.2);
  for(const option of [{},{delta:0},{delta:2}])assert.ok(Number.isNaN(scalpPremiumStop(ticket,option)));
});
test('server manual 13-point needs the same must-pass checks as the Trade screen',()=>{
  const snapshot=(risk,liquidity)=>({live:true,market:{phase:'LIVE',spot:25000},decision:{side:'CE',score:50,rr:1},
    option:{symbol:'NSE:NIFTYTEST25000CE',optionType:'CE',lotSize:65,ltp:200,estimatedPremiumStop:180,delta:0.5},
    structure:{underlyingStop:24950,riskPoints:50},
    parameters:Array.from({length:13},(_,i)=>i===0?{id:'risk',mandatory:true,gatePassed:risk}:i===1?{id:'liquidity',mandatory:true,gatePassed:liquidity}:{id:'p'+i,status:'red'})});
  const settings={tradeAmount:30000};
  const screen=value=>Boolean(classifyManualResearchSetup(value).eligible&&classifyResearchSetup(value).hardSafetyPassed);
  for(const [risk,liquidity] of [[true,true],[false,true],[true,false],[false,false],[undefined,true]]){
    const value=snapshot(risk,liquidity);
    assert.equal(coreManualTicket(value,settings)!==null,risk===true&&liquidity===true,`${risk} ${liquidity}`);
    assert.equal(screen(value),risk===true&&liquidity===true);
    // The shared strategy file is unchanged: on its own it would still build this ticket.
    assert.ok(buildManualResearchTicket(value,settings));
  }
});
