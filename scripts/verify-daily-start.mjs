// Browser-only fake responses. No real server, account or order is used.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
let browser;
try{
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}
  assert.ok(ready,'Preview unavailable');
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const errors=[],actions=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(path.endsWith('/api/fyers/status'))return send({configured:true,authenticated:true,verified:true});
    if(!path.includes('/api/orders/'))return send({error:'Offline UI test'},401);
    const action=path.split('/').at(-1);actions.push(action);
    if(action==='status')return send({ok:true,realMoneyEnabled:false,exitsAllowed:false,actualBrokerAcceptanceVerified:false,attentionRequired:false,positions:[],needsChecking:[],partSales:[],settings:{},tradingLogin:{ready:true,signedInToday:true},livePrices:{receiving:false},practiceAvailable:true});
    if(action==='practice-status')return send({ok:true,practice:true,practiceStatus:{practice:true,settings:{tradeAmount:30000,mentorAutoOpen:false,scalpAutoOpen:false},positions:[],attentionRequired:false,needsChecking:[]}});
    return send({ok:true});
  });
  // A weekday in market hours, with a fake sign-in that is valid at that time.
  const now=new Date('2026-11-30T11:00:00+05:30');
  await page.clock.setFixedTime(now);
  await page.route('**/api/auth/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({signedIn:true,expiresAt:Math.floor(now.getTime()/1000)+3600})}));
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.mentor-sidebar-v2').getByRole('button',{name:/Settings/}).first().click();
  const card=page.getByRole('region',{name:'Daily start checklist'});
  await card.getByText('3 of 4 done. Next: step 3, Connect live prices.').waitFor();
  assert.equal(await card.getByRole('button',{name:'Connect live prices'}).count(),1);
  assert.equal(await card.getByRole('button',{name:'Connect trading account'}).count(),0);
  assert.equal(await card.getByRole('checkbox').count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await card.isVisible(),'Visible without opening detailed controls');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'No sideways scrolling on a phone');
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  await card.screenshot({path:'test-artifacts/premium-design/daily-start-phone.png',style:'nav{visibility:hidden!important}'});
  for(const real of ['buy','exit','settings','stop','practice-buy','practice-exit','practice-settings'])assert.ok(!actions.includes(real),`Nothing sends "${real}"`);
  assert.deepEqual(errors,[]);
  console.log('PASS daily start checklist (fake data only)');
}finally{await browser?.close();server.kill();}
