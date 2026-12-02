// The Paper / Real switch on the phone: the app shows the server's answer and sends the matching request.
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
 mkdirSync('test-artifacts/money-switch',{recursive:true});
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 await page.clock.install({time:new Date(fixed)});
 const started=Date.now(),now=()=>new Date(Date.parse(fixed)+Date.now()-started).toISOString();
 const pageErrors=[],orders=[];
 let unlocked=false,mode='PAPER',real=[],paper=[],oldServer=false;
 page.on('pageerror',error=>pageErrors.push(error.message));
 await page.addInitScript(()=>{
   localStorage.setItem('index-options-mentor-settings-v2',JSON.stringify({tradeAmount:35000,tradeAmountChosen:true,capital:50000,riskPct:1,lotCap:5}));
   window.__indexOptionsLiveQuote={nifty:25845,optionPrice:140,optionSymbol:'NSE:NIFTY26D0125800CE',at:new Date().toISOString()};
   window.setInterval(()=>{window.__indexOptionsLiveQuote={...window.__indexOptionsLiveQuote,at:new Date().toISOString()};window.dispatchEvent(new CustomEvent('mentor:live-quote',{detail:window.__indexOptionsLiveQuote}));},1000);
 });
 const money=()=>({mode,realAvailable:unlocked,realOpen:real.length>0,paperOpen:paper.length>0,canAllow:true,allowedToday:unlocked});
 const settings={tradeAmount:35000,maxLots:2,mentorAutoOpen:false,scalpAutoOpen:false};
 const plan={available:true,symbol:mockSymbol,quantity:130,lots:2,buyPrice:140,premiumCost:18200,feeReserve:100,initialStop:131};
 const trades={CORE:{available:false,reason:'MENTOR_ENTRY_NOT_READY'},SCALP:plan};
 const trade=id=>({id,strategy:'SCALP',state:'MANAGING',protected:true,symbol:mockSymbol,quantity:130,entry:139.95,lastPrice:142.5,stop:131,selling:false,details:{side:'CE',openedAt:fixed}});
 await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   if(path.startsWith('/api/orders/')){
     const action=path.split('/').at(-1),asked=request.method()==='POST'?request.postDataJSON():null;
     if(!/status|preview/.test(action))orders.push([action,asked]);
     if(action==='practice-status')return send({ok:true,practice:true,practiceStatus:{practice:true,settings,positions:paper,closedToday:[],attentionRequired:false,needsChecking:[],...(oldServer?{}:{money:money()})}});
     if(action==='practice-preview')return send({ok:true,practice:true,preview:{trades}});
     if(action==='preview')return send({ok:true,preview:{trades}});
     if(action==='real-money-allow'){unlocked=asked.allow;if(!unlocked)mode='PAPER';return send({ok:true,money:money()});}
     if(action==='money-mode'){mode=asked.mode;return send({ok:true,money:money()});}
     if(action==='buy'){real=[trade('real-1')];return send({ok:true,order:{state:'MANAGING'}});}
     if(action==='practice-buy'){paper=[trade('paper-1')];return send({ok:true,practice:true,order:{state:'MANAGING'}});}
     if(action==='exit'){real=[];return send({ok:true,order:{state:'CLOSED'}});}
     if(action==='practice-exit'){paper=[];return send({ok:true,practice:true,order:{state:'CLOSED'}});}
     return send({ok:true,money:money(),realMoneyEnabled:unlocked,exitsAllowed:unlocked,positions:real,closedToday:[],attentionRequired:false,needsChecking:[],partSales:[],settings,livePrices:{receiving:true},practiceAvailable:true});
   }
   let data={ok:true,trades:[],candles:[]};
   if(path==='/api/fyers/status')data={configured:true,authenticated:true};
   else if(path==='/api/fyers/mentor-snapshot')data={...snapshot,generatedAt:now()};
   else if(path==='/api/fyers/history')data={candles};
   else if(path==='/api/fyers/quote')data={d:[{n:'NSE:NIFTY50-INDEX',v:{lp:25845}},{n:mockSymbol,v:{lp:140}}]};
   await send(data);
 });
 await fakeSignedIn(page);
 await page.goto(base,{waitUntil:'domcontentloaded'});
 const nav=page.locator('.premium-mobile-bottom-nav button');
 const shot=name=>page.screenshot({path:`test-artifacts/money-switch/${name}.png`});
 await nav.nth(1).click();
 const box=page.locator('.fyers-ref-scalp .money-switch');
 const paperTab=box.getByRole('button',{name:'Paper',exact:true}),realTab=box.getByRole('button',{name:'Real',exact:true});
 const buy=page.locator('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy');
 const sell=page.locator('.fyers-ref-scalp-order-actions .fyers-ref-scalp-sell');
 const wait=(locator,pattern)=>locator.filter({hasText:pattern}).first().waitFor({timeout:25000});
 const ready=()=>page.waitForFunction(()=>{const b=document.querySelector('.fyers-ref-scalp-order-actions .fyers-ref-scalp-buy');return b&&!b.disabled&&/lots/.test(b.innerText);},null,{timeout:30000});

 // Locked server: Paper, and Real cannot be tapped.
 await wait(box,/Paper money.*Real is locked\. Tap Allow real money in Settings/);
 assert.equal(await realTab.isDisabled(),true);
 await ready();assert.match(await buy.innerText(),/PRACTICE BUY CE/);
 await box.scrollIntoViewIfNeeded();await shot('1-locked');

 // Unlocked: Real asks first. Staying on Paper sends nothing.
 unlocked=true;
 await page.waitForFunction(()=>!document.querySelector('.fyers-ref-scalp .money-switch-buttons button:nth-child(2)').disabled,null,{timeout:25000});
 await realTab.click();await box.getByRole('alertdialog').waitFor();await box.scrollIntoViewIfNeeded();await shot('2-asking');
 await box.getByRole('button',{name:'Stay on Paper'}).click();
 assert.deepEqual(orders,[]);
 await realTab.click();await box.getByRole('button',{name:'Yes, use real money'}).click();
 await wait(box,/REAL MONEY\. Buy sends a real order to FYERS\. Real automatic buying: off/);
 assert.deepEqual(orders,[['money-mode',{mode:'REAL'}]]);
 await ready();assert.match(await buy.innerText(),/REAL BUY CE/);assert.match(await sell.innerText(),/REAL SELL/);
 await box.scrollIntoViewIfNeeded();await shot('3-real');
 orders.length=0;
 await buy.evaluate(node=>{node.click();node.click();node.click();});
 const card=page.locator('.fyers-ref-scalp .server-trade-card');await card.waitFor({timeout:25000});
 assert.match(await card.innerText(),/REAL MONEY/);
 assert.deepEqual(orders.map(row=>row[0]),['buy'],'Real sends one real buy and no practice buy');
 await card.scrollIntoViewIfNeeded();await shot('4-real-trade');

 // Back to Paper with the real trade open: warned, no second buy, sale stays real.
 orders.length=0;
 await paperTab.click();
 await wait(box,/A real trade is still open/);
 await wait(sell,/REAL SELL/);
 // The phone Scalp screen shows only Sell while a trade can be sold; the hidden Buy stays off.
 assert.equal(await buy.isDisabled(),true);
 assert.match(await buy.textContent(),/Trade already open/);
 await box.scrollIntoViewIfNeeded();await shot('5-paper-real-open');
 await sell.click();await card.waitFor({state:'detached',timeout:25000});
 assert.deepEqual(orders,[['money-mode',{mode:'PAPER'}],['exit',{entryId:'real-1'}]]);

 // On Paper again, Buy is practice only.
 orders.length=0;
 await ready();assert.match(await buy.innerText(),/PRACTICE BUY CE/);
 await buy.click();await card.waitFor({timeout:25000});
 assert.deepEqual(orders.map(row=>row[0]),['practice-buy'],'Paper sends only a practice buy');
 await sell.click();await card.waitFor({state:'detached',timeout:25000});
 assert.deepEqual(orders.map(row=>row[0]),['practice-buy','practice-exit']);

 // The same switch in Settings.
 orders.length=0;
 await nav.nth(4).click();
 const setting=page.locator('.settings-page .money-switch');
 await wait(setting,/Paper money/);await shot('6-settings');
 await setting.getByRole('button',{name:'Real',exact:true}).click();
 await setting.getByRole('button',{name:'Yes, use real money'}).click();
 await wait(setting,/REAL MONEY/);await shot('7-settings-real');
 await setting.getByRole('button',{name:'Paper',exact:true}).click();
 await wait(setting,/Paper money/);
 assert.deepEqual(orders,[['money-mode',{mode:'REAL'}],['money-mode',{mode:'PAPER'}]]);

 // The owner's Allow real money button, in Settings only.
 orders.length=0;unlocked=false;
 await wait(setting,/Real money is locked\./);
 assert.equal(await setting.getByRole('button',{name:'Real',exact:true}).isDisabled(),true);
 await setting.getByRole('button',{name:'Allow real money'}).click();
 await wait(setting,/Real money is allowed for today/);await shot('8-settings-allowed');
 assert.deepEqual(orders,[['real-money-allow',{allow:true}]]);
 assert.equal(await page.locator('.settings-page .money-switch-lock').count(),1);
 await setting.getByRole('button',{name:'Lock real money'}).click();
 await wait(setting,/Real money is locked\./);
 assert.deepEqual(orders,[['real-money-allow',{allow:true}],['real-money-allow',{allow:false}]]);

 // A server without the update: Paper only.
 oldServer=true;unlocked=false;
 await wait(setting,/Paper only\. The Paper \/ Real switch needs the server update/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'No sideways scrolling on a phone');
 assert.deepEqual(pageErrors,[],'No UI runtime errors');
 console.log('PASS Paper / Real switch: locked, Allow real money button in Settings, asks first, Real sends real requests only, Paper sends practice only, real trade stays real after switching, Settings switch, old server (fake data only)');
} finally {
 if(browser)await browser.close();
 server.kill('SIGTERM');
}
