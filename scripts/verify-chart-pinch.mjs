// Isolated UI fixtures. Every API request is intercepted; no real account or writes.
import { mkdirSync } from 'node:fs';
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
let browser;
try {
  await mkdir('test-artifacts/premium-design',{recursive:true});
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}
  assert.ok(ready,'Preview starts');
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[],writes=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()==='POST')writes.push(path);
    let data={ok:true,trades:[],candles:[]};
    if(path.includes('/orders/')) data={ok:true,realMoneyEnabled:false,actualBrokerAcceptanceVerified:false,positions:[],attentionRequired:false,settings:{mentorAutoOpen:false,scalpAutoOpen:false,tradeAmount:30000}};
    else if(path.endsWith('/status'))data={configured:true,authenticated:true};
    else if(path.endsWith('/mentor-snapshot'))data={ok:true,live:true,generatedAt:new Date().toISOString(),market:{phase:'LIVE',sessionDate:'2026-11-25',spot:25550,vwap:25540,orh:25580,orl:25520,pdh:25600,pdl:25400,atr5:25,vix:13.8,putCallOiRatio:1.12,changePct:.46},decision:{state:'NO_TRADE_MANDATORY',headline:'Wait for a confirmed setup',tone:'neutral',side:'CE',score:72,rr:1,canSuggestTrade:false,reasons:['Isolated UI fixture']},option:{symbol:'NSE:NIFTY26D0126000CE',optionType:'CE',strike:26000,ltp:230,lotSize:65},setup:{},structure:{underlyingStop:25520,underlyingTarget:25580,riskPoints:30},parameters:['chop','trend','vwap','risk','liquidity','orb','close','retest','pd','volume','momentum','htf','time'].map((id,i)=>({id,label:id,mandatory:i<5,value:.72,status:'red',gatePassed:false}))};
    else if(path.endsWith('/history'))data={candles:Array.from({length:24},(_,i)=>[Math.floor(Date.now()/1000)-((24-i)*300),25520+i,25530+i,25515+i,25525+i,1000])};
    else if(path.endsWith('/quote'))data={d:[{n:'NSE:NIFTY50-INDEX',v:{lp:25550}},{n:'NSE:NIFTY26D0126000CE',v:{lp:230}}]};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await fakeSignedIn(page);
  await page.goto(base,{waitUntil:'domcontentloaded'});
  const canvas=page.locator('.nifty-chart-canvas:visible').first();
  await canvas.locator('canvas').first().waitFor({state:'visible',timeout:15000});
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const levels=await canvas.getAttribute('data-levels');
  console.log('lines:',levels);
  assert.match(levels,/INVALIDATION/);
  const cdp=await context.newCDPSession(page);
  const box=await canvas.boundingBox(),cx=box.x+box.width*.45,cy=box.y+box.height*.5;
  async function pinch(axis,from,to){
    const points=d=>axis==='y'?[{x:cx,y:cy-d/2,id:1},{x:cx+8,y:cy+d/2,id:2}]:[{x:cx-d/2,y:cy,id:1},{x:cx+d/2,y:cy+8,id:2}];
    const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    await touch('touchStart',[points(from)[0]]);await touch('touchStart',points(from));
    for(let step=1;step<=10;step++){await touch('touchMove',points(from+(to-from)*step/10));await page.waitForTimeout(20);}
    await touch('touchEnd',[]);await page.waitForTimeout(400);
  }
  const span=async()=>Number(await canvas.getAttribute('data-price-span'));
  const scrolled=()=>page.evaluate(()=>window.scrollY);
  const shot=()=>canvas.screenshot();
  const start=await scrolled(),before=await shot();
  await pinch('y',60,180);const wide=await span();
  assert.ok(wide>0,'Spreading fingers up and down zooms the price levels');
  assert.ok(!before.equals(await shot()),'The chart is redrawn');
  mkdirSync('test-artifacts/premium-design',{recursive:true});await canvas.screenshot({path:'test-artifacts/premium-design/pinch-in.png'});
  await pinch('y',180,60);const narrowed=await span();
  assert.ok(narrowed>wide*2,`Bringing fingers together shows more price levels (${wide} to ${narrowed})`);
  assert.equal(await scrolled(),start,'The page does not scroll while pinching');
  await pinch('x',60,180);
  assert.equal(await span(),narrowed,'A sideways pinch leaves the price zoom alone');
  await canvas.locator('xpath=..').getByRole('button',{name:'Latest'}).click();
  await page.waitForTimeout(300);
  await pinch('y',100,101);const reset=await span();
  assert.ok(reset<narrowed,'Latest returns the price levels to automatic');
  assert.deepEqual(errors,[]);
  console.log('PASS chart: up-down pinch zooms NIFTY levels; sideways pinch and Latest work (made-up candles, emulated touch)');
}finally{await browser?.close();server.kill();}
