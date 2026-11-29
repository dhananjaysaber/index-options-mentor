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
  const errors=[],actions=[],changes=[];let auto=true,held=false;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(path.endsWith('/api/fyers/status'))return send({configured:true,authenticated:true,verified:true});
    if(!path.includes('/api/orders/'))return send({error:'Offline UI test'},401);
    const action=path.split('/').at(-1);actions.push(action);
    if(action==='status')return send({ok:true,realMoneyEnabled:false,exitsAllowed:false,actualBrokerAcceptanceVerified:false,attentionRequired:false,positions:[],needsChecking:[],partSales:[],settings:{},tradingLogin:{ready:true,signedInToday:true},livePrices:{receiving:false},practiceAvailable:true});
    if(action==='practice-settings'){changes.push(route.request().postDataJSON());auto=false;return send({ok:true,practice:true});}
    if(action==='prices-login')return send({ok:true,priceLoginUrl:'https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKE-100'});
    if(action==='practice-status')return send({ok:true,practice:true,practiceStatus:{practice:true,settings:{tradeAmount:30000,mentorAutoOpen:auto,scalpAutoOpen:auto},positions:[],attentionRequired:false,needsChecking:[]}});
    return send({ok:true});
  });
  // A weekday in market hours, with a fake sign-in that is valid at that time.
  const now=new Date('2026-11-30T11:00:00+05:30');
  await page.clock.setFixedTime(now);
  await page.route('**/api/auth/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({signedIn:true,expiresAt:Math.floor(now.getTime()/1000)+3600})}));
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.mentor-sidebar-v2').getByRole('button',{name:/Settings/}).first().click();
  const card=page.getByRole('region',{name:'Daily start checklist'});
  await card.getByText('2 of 4 done. Next: step 3, Connect live prices.').waitFor();
  assert.equal(await card.locator('.daily-step').count(),4,'Every step can be tapped');
  await page.context().route('https://api-t1.fyers.in/**',route=>route.fulfill({status:200,contentType:'text/html',body:'Fake FYERS sign-in'}));
  assert.equal(await card.getByRole('checkbox').count(),0);
  await page.setViewportSize({width:390,height:844});
  const steps=card.locator('.daily-step');
  assert.deepEqual(changes,[],'Nothing changes before a tap');
  // Step 4: one tap turns both practice auto-buy switches off, and only that.
  await steps.nth(3).getByText('Tap to turn practice auto-buy off',{exact:false}).waitFor();
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  await card.screenshot({path:'test-artifacts/premium-design/daily-start-before.png',style:'nav{visibility:hidden!important}'});
  await steps.nth(3).click();
  await card.locator('li').nth(3).locator('.daily-step.is-done').waitFor();
  assert.deepEqual(changes,[{settings:{mentorAutoOpen:false,scalpAutoOpen:false}}]);
  // A finished step only checks again.
  const before=actions.length;
  await steps.nth(0).click();
  await page.waitForTimeout(500);
  assert.ok(actions.length>before);assert.equal(changes.length,1);
  // Step 3: FYERS opens in a new tab and the app stays where it is.
  const [tab]=await Promise.all([page.waitForEvent('popup'),steps.nth(2).click()]);
  await tab.waitForURL('https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKE-100');
  assert.equal(await tab.evaluate(()=>window.opener),null,'FYERS tab cannot control the app');
  assert.ok(page.url().startsWith(base));
  await card.getByText('FYERS opened in a new tab.',{exact:false}).waitFor();
  await steps.nth(2).getByText('Tap to check again',{exact:false}).waitFor();
  await steps.nth(2).click();await page.waitForTimeout(500);
  assert.equal(actions.filter(action=>action==='prices-login').length,1,'Only one price sign-in at a time');
  await tab.close();
  // The rest of Settings starts closed and opens with one tap.
  assert.equal(await page.locator('.settings-fold[open]').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'No sideways scrolling on a phone');
  await page.screenshot({path:'test-artifacts/premium-design/settings-phone.png',fullPage:true,style:'nav{visibility:hidden!important}'});
  await page.locator('#settings-practice > summary').click();
  await page.getByRole('region',{name:'Server practice'}).waitFor({state:'visible'});
  for(const real of ['buy','exit','settings','stop','practice-buy','practice-exit'])assert.ok(!actions.includes(real),`Nothing sends "${real}"`);
  assert.deepEqual(errors,[]);
  console.log('PASS daily start: tappable steps, practice auto-buy off, FYERS in a new tab, simple sections (fake data only)');
}finally{await browser?.close();server.kill();}
