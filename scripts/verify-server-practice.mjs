// Browser-only fake responses. No real server, account or order is used.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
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
  const errors=[],actions=[],buys=[];let held=false,receiving=false;
  const shown={available:true,symbol:'NSE:NIFTY26D0126000PE',quantity:130,lots:2,buyPrice:230,premiumCost:29900,feeReserve:100,initialStop:220};
  const positions=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(!path.includes('/api/orders/'))return send({error:'Offline UI test'},401);
    const action=path.split('/').at(-1);actions.push(action);
    if(action==='status')return send({ok:true,realMoneyEnabled:false,exitsAllowed:false,actualBrokerAcceptanceVerified:false,attentionRequired:false,positions:[],needsChecking:[],partSales:[],settings:{},livePrices:{receiving},practiceAvailable:true});
    if(action==='practice-status')return send({ok:true,practice:true,practiceStatus:{practice:true,settings:{tradeAmount:30000,mentorAutoOpen:false,scalpAutoOpen:false},positions,attentionRequired:false,needsChecking:[]}});
    if(action==='practice-preview')return send({ok:true,practice:true,preview:{trades:{CORE:{available:false,reason:'MENTOR_ENTRY_NOT_READY'},SCALP:shown}}});
    if(action==='practice-buy'){buys.push(route.request().postDataJSON());held=true;positions.push({id:'p1',strategy:'SCALP',state:'MANAGING',symbol:shown.symbol,quantity:130,entry:229.5,lastPrice:232,stop:220,selling:false});return new Promise(done=>setTimeout(done,600)).then(()=>send({ok:true,practice:true,order:{state:'MANAGING'}}));}
    if(action==='prices-login')return send({ok:true,priceLoginUrl:'https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKE-100'});
    return send({ok:true});
  });
  await fakeSignedIn(page);
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.mentor-sidebar-v2').getByRole('button',{name:/Settings/}).first().click();
  await page.locator('#settings-more').waitFor();await page.locator('.settings-fold').evaluateAll(nodes=>nodes.forEach(node=>{node.open=true;}));
  const daily=page.getByRole('region',{name:'Daily start checklist'});
  const prices=daily.locator('li').nth(2);
  const card=page.getByRole('region',{name:'Server practice'});
  await prices.locator('.daily-state').filter({hasText:/Waiting|To do/}).waitFor();
  const scalp=card.getByRole('region',{name:'Scalp practice buy'});
  await scalp.getByText(shown.symbol).waitFor();
  assert.match(await card.innerText(),/PRACTICE · PRETEND MONEY/);
  assert.match(await card.innerText(),/No order is ever sent to FYERS/);
  assert.equal(await card.getByRole('button',{name:'Practice buy · 13-point',exact:true}).isDisabled(),true);
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  await page.setViewportSize({width:390,height:844});
  const button=scalp.getByRole('button',{name:'Practice buy · Scalp',exact:true});
  await button.evaluate(node=>{node.click();node.click();node.click();});
  await scalp.getByText('Practice buy filled. The practice stop is in place.').waitFor();
  await card.getByRole('button',{name:'Close practice trade',exact:true}).waitFor();
  assert.equal(held,true);
  assert.equal(buys.length,1,'Repeated taps send one practice request');
  await card.screenshot({path:'test-artifacts/premium-design/server-practice-phone.png',style:'nav{visibility:hidden!important}'});
  await card.getByRole('button',{name:'Close practice trade',exact:true}).click();
  await page.waitForTimeout(400);
  await card.getByText('Automatic practice buying',{exact:true}).click();
  assert.equal(await card.getByRole('checkbox').nth(0).isChecked(),false);
  assert.equal(await card.getByRole('checkbox').nth(1).isChecked(),false);
  for(const real of ['buy','exit','settings'])assert.ok(!actions.includes(real),`Practice screens never send the real "${real}" request`);
  assert.ok(actions.includes('practice-buy')&&actions.includes('practice-exit'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'No sideways scrolling on a phone');
  receiving=true;
  await prices.locator('.daily-step.is-done').waitFor({timeout:30000});
  await prices.screenshot({path:'test-artifacts/premium-design/prices-green.png'});
  receiving=false;
  await page.clock.setFixedTime(new Date('2026-11-30T11:00:00+05:30'));
  assert.deepEqual(errors,[]);
  console.log('PASS server practice and live prices screens (fake data only)');
}finally{await browser?.close();server.kill();}
