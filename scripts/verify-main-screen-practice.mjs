// The Trade, Scalp and Positions screens use Server practice, one trade at a time.
// Every /api/* request is intercepted: made-up data, no server, account or order.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const fixed='2026-11-26T04:30:00.000Z'; // 10:00 IST, trading session
const mockSymbol='NSE:NIFTY26D0125800CE';
const bucket=Math.floor(Date.parse(fixed)/1000/180)*180;
const candles=[
 [bucket-900,25838,25848,25833,25842,1000],
 [bucket-720,25843,25851,25839,25845,1000],
 [bucket-540,25847,25853,25841,25846,1000],
 [bucket-360,25845,25852,25837,25843,1000],
 [bucket-180,25844,25852,25835,25843,1000]
];
const snapshot={
 ok:true,live:true,generatedAt:fixed,
 market:{phase:'LIVE',sessionDate:'2026-11-26',spot:25845,
   vwap:25840,orh:25880,orl:25768,pdh:25951,pdl:25619,
   atr5:59,vix:17,putCallOiRatio:0.89,changePct:0.09},
 decision:{state:'NO_TRADE_MANDATORY',headline:'Wait for a strong scalp setup',
   tone:'neutral',side:'CE',score:50,rr:1,canSuggestTrade:false,
   reasons:['Trend and impulse not confirmed']},
 option:{symbol:mockSymbol,optionType:'CE',strike:25800,expiry:'2026-12-01',
   ltp:284.75,lotSize:65,estimatedPremiumStop:221.99,
   estimatedPremiumTarget:304.75},
 setup:{},structure:{underlyingStop:25832,underlyingTarget:25858,riskPoints:13},
 parameters:['chop','trend','vwap','risk','liquidity','orb','close','retest',
   'pd','volume','momentum','htf','time'].map(id=>({
   id,label:id,value:id==='trend'?0.30:0.70,
   mandatory:['chop','trend','vwap','risk','liquidity'].includes(id),
   status:id==='liquidity'?'green':'red',gatePassed:id==='liquidity'
 }))
};
const server=spawn(process.execPath,
 ['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],
 {env:{...process.env,GITHUB_ACTIONS:'true'},stdio:'ignore'});
let browser;
try {
 let reachable=false;
 for(let i=0;i<70;i++){
   try{if((await fetch(base)).ok){reachable=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,200));
 }
 assert.ok(reachable,'Isolated local preview starts');
 mkdirSync('test-artifacts/main-practice',{recursive:true});
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 await page.clock.install({time:new Date(fixed)});
 const started=Date.now(),now=()=>new Date(Date.parse(fixed)+Date.now()-started).toISOString();
 const pageErrors=[],actions=[],buys=[],sells=[];
 let journal=[];
 let held=[],finished=[],serverSide='CE',serverDown=false;
 page.on('pageerror',error=>pageErrors.push(error.message));
 await page.addInitScript(()=>{
   // The old app switches are left ON: they must no longer open any app trade.
   localStorage.setItem('index-options-mentor-settings-v2',JSON.stringify({
     tradeAmount:35000,tradeAmountChosen:true,capital:50000,riskPct:1,lotCap:5,
     mentorAutoOpen:true,scalpAutoOpen:true,mentorAutoClose:false,scalpAutoClose:false
   }));
   window.__indexOptionsLiveQuote={
     nifty:25845,optionPrice:140,
     optionSymbol:'NSE:NIFTY26D0125800CE',at:new Date().toISOString()
   };
   // The made-up live price stays fresh, as the real one does.
   window.setInterval(()=>{window.__indexOptionsLiveQuote={...window.__indexOptionsLiveQuote,at:new Date().toISOString()};window.dispatchEvent(new CustomEvent('mentor:live-quote',{detail:window.__indexOptionsLiveQuote}));},1000);
 });
 await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   let data={ok:true,trades:[],candles:[]};
   if(path.startsWith('/api/orders/')){
     const action=path.split('/').at(-1);actions.push(action);
     const symbol='NSE:NIFTY26D0125800'+serverSide;
     const plan={available:true,symbol,quantity:130,lots:2,buyPrice:140,premiumCost:18200,feeReserve:100,initialStop:131};
     if(action==='practice-status')return serverDown?send({ok:false,error:'PRACTICE_NOT_AVAILABLE'},503):send({ok:true,practice:true,
       practiceStatus:{practice:true,settings:{tradeAmount:35000,maxLots:2,mentorAutoOpen:false,scalpAutoOpen:false},positions:held,closedToday:finished,attentionRequired:false,needsChecking:[]}});
     if(action==='practice-preview')return send({ok:true,practice:true,preview:{trades:{CORE:{available:false,reason:'MENTOR_ENTRY_NOT_READY'},SCALP:plan}}});
     if(action==='practice-buy'){
       const asked=request.postDataJSON();buys.push(asked);
       held=[{id:'srv-1',strategy:asked.strategy,state:'MANAGING',symbol:asked.symbol,quantity:130,entry:139.95,lastPrice:142.5,stop:131,selling:false,
         details:{side:'CE',openedAt:fixed,underlyingEntry:25845,underlyingStop:25832,underlyingTarget:25858,scalpMaxHoldMinutes:12,scalpTrailingActive:false}}];
       return send({ok:true,practice:true,order:{state:'MANAGING'}});
     }
     if(action==='practice-exit'){sells.push(request.postDataJSON());held=[];
       journal=[{id:'practice:srv-1',serverPractice:true,executionMode:'SERVER_PRACTICE',mode:'PAPER',strategyFamily:'SCALP',strategyTier:'SCALP',initiatedBy:'USER',side:'CE',symbol:mockSymbol,quantity:130,entry:139.95,exit:142.4,pnl:318.5,openedAt:fixed,closedAt:now()}];
       finished=[{id:'srv-1',strategy:'SCALP',symbol:mockSymbol,quantity:130,entry:139.95,exit:142.4,pnl:318.5,reason:'USER_EXIT'}];return send({ok:true,practice:true,order:{state:'CLOSED'}});}
     return send({ok:true,realMoneyEnabled:false,positions:[],attentionRequired:false,settings:{},livePrices:{receiving:true},practiceAvailable:true});
   }
   if(path==='/api/journal'&&request.method()==='GET')data={ok:true,trades:journal};
   else if(path==='/api/fyers/status')data={configured:true,authenticated:true};
   else if(path==='/api/fyers/mentor-snapshot')data={...snapshot,generatedAt:now()};
   else if(path==='/api/fyers/history')data={candles};
   else if(path==='/api/fyers/quote')data={d:[
     {n:'NSE:NIFTY50-INDEX',v:{lp:25845}},{n:mockSymbol,v:{lp:140}}
   ]};
   await send(data);
 });
 await fakeSignedIn(page);
 await page.goto(base,{waitUntil:'domcontentloaded'});
 const nav=page.locator('.premium-mobile-bottom-nav button');
 const shot=name=>page.screenshot({path:`test-artifacts/main-practice/${name}.png`});
 const text=async locator=>(await locator.innerText()).replace(/\s+/g,' ').trim();
 const waitText=(selector,pattern)=>page.waitForFunction(([s,p])=>new RegExp(p).test(document.querySelector(s)?.innerText.replace(/\s+/g,' ')||''),[selector,pattern],{timeout:20000});
 const noOverlap=async chart=>{
   // Chart labels: shown, inside the screen and not on top of each other.
   const boxes=await chart.locator('.nifty-chart-badges>span, .nifty-live-countdown, .nifty-chart-level-chip').evaluateAll(nodes=>nodes.map(node=>{
     const r=node.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height,text:node.innerText.replace(/\s+/g,' '),
       cut:[node,...node.children].some(child=>child.scrollWidth>child.clientWidth+1&&getComputedStyle(child).display!=='inline')};}));
   assert.equal(boxes.length,11,'Bias, retest, candle timer and eight level values');
   for(const a of boxes){
     assert.ok(a.w>20&&a.h>10&&a.l>=0&&a.r<=391,`${a.text} is visible on the phone ${JSON.stringify(a)}`);
     assert.equal(a.cut,false,`${a.text} is not cut off`);
     for(const b of boxes)if(a!==b)assert.ok(a.r<=b.l+.5||b.r<=a.l+.5||a.b<=b.t+.5||b.b<=a.t+.5,`${a.text} does not overlap ${b.text}`);
   }
   return boxes.map(box=>box.text);
 };
 const coreBuy=page.locator('.fyers-ref-core .strategy-quick-buy');
 const coreSell=page.locator('.fyers-ref-core .strategy-quick-sell');
 await coreBuy.waitFor({state:'visible',timeout:20000});
 await waitText('.fyers-ref-core .strategy-quick-buy','Waiting');
 assert.equal(await coreBuy.isDisabled(),true,'13-point waits when this screen’s own rules are not met');
 const coreChart=page.locator('.fyers-ref-chart');
 await coreChart.locator('.nifty-chart-canvas canvas').first().waitFor({state:'visible',timeout:15000});
 console.log('13-point labels:',(await noOverlap(coreChart)).join(' | '));
 await coreChart.scrollIntoViewIfNeeded();await page.waitForTimeout(800);await shot('1-13point-chart');

 await nav.nth(1).click();
 const buy=page.locator('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy');
 const sell=page.locator('.fyers-ref-scalp-order-actions .fyers-ref-scalp-sell');
 await page.waitForFunction(()=>{const b=document.querySelector('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy');return b&&!b.disabled;},null,{timeout:20000});
 assert.match(await text(buy),/PRACTICE BUY CE.*2 lots.*18,200/);
 const scalpChart=page.locator('.fyers-ref-scalp-chart');
 await scalpChart.locator('.nifty-chart-canvas canvas').first().waitFor({state:'visible',timeout:15000});
 const labels=await noOverlap(scalpChart);console.log('Scalp labels:',labels.join(' | '));
 assert.ok(labels.some(label=>/13-POINT RETEST/.test(label)));
 assert.ok(labels.includes("INVALIDATION 25,832.05")||!labels.includes("INVALIDATION 25,832.00"),"Scalp chart shows Scalp’s own invalidation, not the 13-point one");
 await shot('2-scalp-ready');
 await scalpChart.scrollIntoViewIfNeeded();await page.waitForTimeout(800);await shot('3-scalp-chart');

 // The server reads the other direction: no buy.
 serverSide='PE';
 await waitText('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy','Server waiting');
 assert.equal(await buy.isDisabled(),true);
 // With no server price, the on-screen estimate still respects Maximum lots (the amount alone would give 3).
 assert.match(await text(page.locator('.fyers-ref-scalp .fyers-ref-invalidation')),/Lots 2 · Qty 130 · Cost ₹18,200/);
 serverSide='CE';
 // The server cannot be checked: no buy.
 serverDown=true;
 await waitText('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy','Server not checked');
 assert.equal(await buy.isDisabled(),true);
 serverDown=false;
 await page.waitForFunction(()=>!document.querySelector('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy').disabled,null,{timeout:20000});

 await buy.evaluate(node=>{node.click();node.click();node.click();});
 const card=page.locator('.fyers-ref-scalp .server-trade-card');
 await card.waitFor({state:'visible',timeout:20000});
 const notices=page.locator('.server-trade-notices');
 await waitText('.server-trade-notices','Practice BOUGHT: Scalp NIFTY26D0125800CE, qty 130, at ₹139.95');
 assert.match(await text(card),/NIFTY entry 25,845.*NIFTY stop 25,832.*NIFTY target 25,858.*Time limit 12 minutes/i);
 await waitText('.fyers-ref-scalp-chart','ENTRY');
 await page.locator('.fyers-ref-scalp-chart .nifty-chart-canvas').first().evaluate(node=>node.scrollIntoView({block:'center'}));
 await page.waitForTimeout(800);await shot('4b-open-trade-lines');
 assert.match(await text(card),/Profit now \+₹331\.5 \+1\.82% · practice money, before charges/i);
 await shot('4c-profit-box');
 assert.equal(buys.length,1,'Repeated taps send one practice buy');
 assert.deepEqual({strategy:buys[0].strategy,quantity:buys[0].quantity,tradeAmount:buys[0].tradeAmount},{strategy:'SCALP',quantity:130,tradeAmount:35000});
 await waitText('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy','Trade already open');
 assert.equal(await buy.isDisabled(),true);
 assert.equal(await sell.isDisabled(),false);
 await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(800);
 await shot('4-scalp-trade-open');
 await card.scrollIntoViewIfNeeded();await page.waitForTimeout(500);await shot('5-scalp-open-card');

 await nav.nth(0).click();
 await waitText('.fyers-ref-core .strategy-quick-buy','Trade already open');
 assert.equal(await coreBuy.isDisabled(),true,'A Scalp trade also blocks the 13-point Buy');
 assert.equal(await coreSell.isDisabled(),true,'13-point Sell cannot sell the Scalp trade');
 await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(500);await shot('6-13point-blocked');

 await nav.nth(2).click();
 const positions=page.locator('.fyers-ref-positions');
 await positions.locator('.server-trade-card').waitFor();
 await shot('7-positions');
 await positions.getByRole('button',{name:'PRACTICE SELL'}).first().click();
 await positions.locator('.server-trade-card').waitFor({state:'detached',timeout:20000});
 assert.deepEqual(sells,[{entryId:'srv-1'}]);
 await waitText('.server-trade-notices','Practice SOLD.*at ₹142.4.*\\+₹318.5 before charges. Why: you tapped Sell');
 await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(500);await shot('8-sold-message');
 // The server's closed trade appears in Positions without reopening the app.
 const todays=positions.locator('.fyers-ref-today-trades');
 await waitText('.fyers-ref-today-trades','trades closed today · 1');
 assert.match(await text(todays),/NSE:NIFTY26D0125800CE.*318\.50/);
 await todays.scrollIntoViewIfNeeded();await page.waitForTimeout(500);await shot('9-positions-today');
 await notices.getByRole('button',{name:'OK'}).click();
 await notices.waitFor({state:'detached'});
 await nav.nth(1).click();
 await waitText('.fyers-ref-scalp .main-practice-note','The practice trade has closed');

 const stored=await page.evaluate(()=>['index-options-mentor-scalp-position-v41','index-options-mentor-core-position-v41'].map(key=>localStorage.getItem(key)));
 assert.ok(stored.every(value=>!value||value==='null'),'No app-only trade was created, even with the old switches ON');
 for(const real of ['buy','exit','settings','submit','prepare','stop'])assert.ok(!actions.includes(real),`The real "${real}" request is never sent`);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'No sideways scrolling on a phone');
 assert.deepEqual(pageErrors,[],'No UI runtime errors');
 console.log('PASS main screens use Server practice: one buy, both Buy buttons blocked, wrong direction and offline blocked, sell from Positions, no app trade and no real request');
} finally {
 if(browser)await browser.close();
 server.kill('SIGTERM');
}
