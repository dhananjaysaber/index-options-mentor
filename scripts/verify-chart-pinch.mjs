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
    else if(path.endsWith('/mentor-snapshot'))data={ok:true,live:true,generatedAt:new Date().toISOString(),market:{phase:'LIVE',sessionDate:'2026-11-25',spot:25550,vwap:25550.9,orh:25550.5,orl:25549.2,pdh:25600,pdl:25400,atr5:25,vix:13.8,putCallOiRatio:1.12,changePct:.46},decision:{state:'NO_TRADE_MANDATORY',headline:'Wait for a confirmed setup',tone:'neutral',side:'CE',score:72,rr:1,canSuggestTrade:false,reasons:['Isolated UI fixture']},option:{symbol:'NSE:NIFTY26D0126000CE',optionType:'CE',strike:26000,ltp:230,lotSize:65},setup:{},structure:{trigger:25550.5,underlyingStop:25520,underlyingTarget:25580,riskPoints:30},parameters:['chop','trend','vwap','risk','liquidity','orb','close','retest','pd','volume','momentum','htf','time'].map((id,i)=>({id,label:id,mandatory:i<5,value:.72,status:'red',gatePassed:false}))};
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
  // Phone: the chart uses the whole card, with a slim column for line names and zoom buttons above.
  async function fullWidth(){
    const card=page.locator('.nifty-strategy-chart:visible').first();
    const size=await card.evaluate(node=>{const box=s=>node.querySelector(s).getBoundingClientRect();return {card:node.clientWidth,chart:box('.nifty-chart-canvas').width,height:box('.nifty-chart-canvas').height,zoomBottom:box('.nifty-chart-zoom').bottom,zoomTop:box('.nifty-chart-zoom').top,chartBottom:box('.nifty-chart-canvas').bottom,stripTop:box('.nifty-chart-level-strip').top,scoreBottom:box('.nifty-chart-score').bottom,scoreLeft:box('.nifty-chart-score').left,score:node.querySelector('.nifty-chart-score').innerText,chartTop:box('.nifty-chart-canvas').top,tabsRight:box('.nifty-chart-timeframe-tabs').right,zoomLeft:box('.nifty-chart-zoom').left,column:Math.round(box('.nifty-chart-tags').width),keys:[...node.querySelectorAll('.nifty-chart-level-chip[data-line]')].map(chip=>chip.dataset.line)};});
    assert.ok(size.chart>=size.card-58,'Only the slim names column is beside the chart: '+JSON.stringify(size));
    assert.ok(size.height>=355,'The chart is taller');
    assert.ok(size.zoomTop>=size.chartBottom&&size.zoomBottom<=size.stripTop+1,'Zoom buttons are below the chart: '+JSON.stringify(size));
    assert.ok(size.scoreBottom<=size.chartTop&&size.scoreLeft>=size.tabsRight,'The score is above the chart, clear of the timeframe buttons');
    assert.match(size.score,/13-POINT\s*72\s*\/100/);
    assert.equal(size.column,56);
    assert.deepEqual(size.keys,['vwap','orh','orl','entry','stop','target'],'Every chart line has a coloured box below');
  }
  await fullWidth();
  // Wider screens keep the line names: none overlap each other, the candles or the price numbers.
  async function clearTags(){
    await page.waitForTimeout(300);
    const found=await canvas.evaluate(node=>{const column=node.parentElement.querySelector('.nifty-chart-tags');return {plot:node.getBoundingClientRect().left,
      tags:[...column.querySelectorAll('.nifty-chart-tag')].map(tag=>{const b=tag.getBoundingClientRect();return {top:b.top,bottom:b.bottom,right:b.right,text:tag.innerText.replace('\n',' '),cut:[...tag.children].some(line=>line.scrollWidth>tag.clientWidth)};})};});
    found.tags.forEach((tag,i)=>{
      assert.ok(tag.right<=found.plot+.5,`${tag.text} stays left of the chart`);
      assert.equal(tag.cut,false,`${tag.text} is not cut off`);
      if(i)assert.ok(tag.top>=found.tags[i-1].bottom,`${tag.text} does not overlap ${found.tags[i-1].text}`);
    });
    return found.tags;
  }
  assert.equal((await clearTags()).length,levels.split(',').length,'Every line has a name on the phone');
  assert.equal(await page.locator('.fyers-ref-decision .fyers-ref-score b').first().innerText(),'72','Same 13-point score as the decision card');
  await page.screenshot({path:'test-artifacts/premium-design/chart-phone-core.png'});
  await page.setViewportSize({width:800,height:900});await page.waitForTimeout(700);
  assert.ok(!(await page.locator('.nifty-chart-score').first().isVisible()),'Wider screens keep their earlier layout');
  const tags=await clearTags();
  assert.equal(tags.length,levels.split(',').length,'Every line has a name on a wider screen');
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(900);
  await canvas.scrollIntoViewIfNeeded();
  const cdp=await context.newCDPSession(page);
  const box=await canvas.boundingBox(),cx=box.x+box.width*.45,cy=box.y+box.height*.5;
  async function pinch(axis,from,to){
    const points=d=>axis==='diagonal'?[{x:cx-d/2,y:cy-d/2,id:1},{x:cx+d/2,y:cy+d/2,id:2}]:axis==='y'?[{x:cx,y:cy-d/2,id:1},{x:cx+8,y:cy+d/2,id:2}]:[{x:cx-d/2,y:cy,id:1},{x:cx+d/2,y:cy+8,id:2}];
    const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    await touch('touchStart',[points(from)[0]]);await touch('touchStart',points(from));
    for(let step=1;step<=10;step++){await touch('touchMove',points(from+(to-from)*step/10));await page.waitForTimeout(20);}
    await touch('touchEnd',[]);await page.waitForTimeout(400);
  }
  const span=async()=>Number(await canvas.getAttribute('data-price-span'));
  const scrolled=()=>page.evaluate(()=>window.scrollY);
  const shot=()=>canvas.screenshot();
  const start=await scrolled();
  async function swipe(dx,dy){
    const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    await touch('touchStart',[{x:cx,y:cy,id:1}]);
    for(let step=1;step<=12;step++){await touch('touchMove',[{x:cx+dx*step/12,y:cy+dy*step/12,id:1}]);await page.waitForTimeout(25);}
    await touch('touchEnd',[]);await page.waitForTimeout(900);
  }
  // One finger up or down moves the chart, and the page stays still.
  let before=await shot();
  await swipe(0,70);
  const moved=await shot();
  assert.ok(!before.equals(moved),'A one-finger downward swipe moves the chart');
  assert.equal(await scrolled(),start,'The page does not scroll while the chart is dragged');
  const latestButton=canvas.locator('xpath=../..').getByRole('button',{name:'Latest'});
  await latestButton.click();await page.waitForTimeout(500);
  // Tapping a button below the chart can scroll a phone page. The swipe points are fixed, so go back first.
  await page.evaluate(y=>window.scrollTo(0,y),start);await page.waitForTimeout(400);
  await swipe(90,0);
  assert.ok(!before.equals(await shot()),'A one-finger sideways swipe still moves the chart');
  await latestButton.click();await page.waitForTimeout(500);
  await page.evaluate(y=>window.scrollTo(0,y),start);await page.waitForTimeout(400);
  const priceSpan=async()=>Number(await canvas.getAttribute('data-price-span')||0);
  const timeSpan=async()=>Number(await canvas.getAttribute('data-time-span')||0);
  before=await shot();
  await pinch('y',60,180);const near=await priceSpan();
  assert.ok(near>0,'Spreading fingers up and down zooms the price levels');
  assert.equal(await timeSpan(),0,'An up-down pinch leaves the time zoom alone');
  assert.ok(!before.equals(await shot()),'The chart is redrawn');
  await pinch('y',180,60);const far=await priceSpan();
  assert.ok(far>near*2,`Bringing fingers together shows more price levels (${near} to ${far})`);
  await pinch('x',60,180);const zoomedTime=await timeSpan();
  assert.ok(zoomedTime>0,'A sideways pinch zooms time');
  assert.equal(await priceSpan(),far,'A sideways pinch leaves the price zoom alone');
  await pinch('diagonal',80,200);
  assert.ok(await priceSpan()<far&&await timeSpan()<zoomedTime,'A diagonal pinch zooms both');
  assert.equal(await scrolled(),start,'The page does not scroll while pinching');
  await latestButton.click();await page.waitForTimeout(500);
  await page.locator('.premium-mobile-bottom-nav').getByRole('button',{name:/scalp/i}).click();
  await page.waitForTimeout(2000);
  const scalpCard=page.locator('.nifty-strategy-chart:visible').first();
  assert.ok(await scalpCard.evaluate(n=>n.querySelector('.nifty-chart-canvas').getBoundingClientRect().width>=n.clientWidth-58),'Scalp chart uses the whole card too');
  assert.ok(await scalpCard.evaluate(n=>{const card=n.closest('.fyers-ref-scalp-chart').getBoundingClientRect(),chart=n.getBoundingClientRect();return chart.width>=card.width-3;}),'No side gap around the Scalp chart');
  const names=await scalpCard.evaluate(n=>[...n.querySelectorAll('.nifty-chart-tag')].map(tag=>{const b=tag.getBoundingClientRect();return {top:b.top,bottom:b.bottom,cut:[...tag.children].some(line=>line.scrollWidth>tag.clientWidth)};}));
  assert.ok(names.length>=4,'Scalp lines are named');
  names.forEach((tag,i)=>{assert.equal(tag.cut,false);if(i)assert.ok(tag.top>=names[i-1].bottom,'Scalp names do not overlap');});
  await page.screenshot({path:'test-artifacts/premium-design/chart-phone-scalp.png'});
  assert.match(await scalpCard.locator('.nifty-chart-score').innerText(),/SCALP\s*(\d+|—)\s*\/100/);
  assert.equal((await scalpCard.locator('.nifty-chart-score b').innerText()).trim(),(await page.locator('.fyers-ref-scalp-decision .fyers-ref-score b').innerText()).trim(),'Same Scalp score as the decision card');
  await scalpCard.getByRole('button',{name:'3m'}).click();
  await scalpCard.getByRole('button',{name:'Zoom in'}).click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No sideways page scrolling');
  assert.deepEqual(errors,[]);
  console.log('PASS chart: one finger moves every way; pinch zooms levels, time or both; Latest works (made-up candles, emulated touch)');
}finally{await browser?.close();server.kill();}
