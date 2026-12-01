// Browser-only fake responses. No real server, account or order is used.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
let browser;
// These checks use every section at once. The one-at-a-time menu is checked by verify-desktop-views.mjs.
async function showAllSettings(page){
  await page.locator('#settings-more').waitFor({state:'attached'});
  await page.addStyleTag({content:'@media (min-width:1024px){'+'html #root#root#root#root :is(.dv-start,#fyers-ref-advanced-settings,.settings-fold){display:block!important}html #root .dv-section .settings-fold>summary{pointer-events:auto!important}'+'}'});
}
try{
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}
  assert.ok(ready,'Preview unavailable');
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const errors=[],actions=[],buys=[],changes=[];let held=false,receiving=false,saved=22000,maxLots=null;
  const shown={available:true,symbol:'NSE:NIFTY26D0126000PE',quantity:130,lots:2,buyPrice:230,premiumCost:29900,feeReserve:100,initialStop:220};
  const positions=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const send=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(!path.includes('/api/orders/'))return send({error:'Offline UI test'},401);
    const action=path.split('/').at(-1);actions.push(action);
    if(action==='status')return send({ok:true,realMoneyEnabled:false,exitsAllowed:false,actualBrokerAcceptanceVerified:false,attentionRequired:false,positions:[],needsChecking:[],partSales:[],settings:{},livePrices:{receiving},practiceAvailable:true});
    if(action==='practice-status')return send({ok:true,practice:true,practiceStatus:{practice:true,settings:{tradeAmount:saved,maxLots,mentorAutoOpen:false,scalpAutoOpen:false},positions,attentionRequired:false,needsChecking:[]}});
    if(action==='practice-preview')return send({ok:true,practice:true,preview:{trades:{CORE:{available:false,reason:'MENTOR_ENTRY_NOT_READY'},SCALP:shown}}});
    if(action==='practice-buy'){buys.push(route.request().postDataJSON());held=true;positions.push({id:'p1',strategy:'SCALP',state:'MANAGING',symbol:shown.symbol,quantity:130,entry:229.5,lastPrice:232,stop:220,selling:false});return new Promise(done=>setTimeout(done,600)).then(()=>send({ok:true,practice:true,order:{state:'MANAGING'}}));}
    if(action==='practice-settings'){const change=route.request().postDataJSON().settings;changes.push(change);if(change.tradeAmount)saved=change.tradeAmount;if(Object.hasOwn(change,'maxLots'))maxLots=change.maxLots;return send({ok:true,practice:true,settings:{maxLots}});}
    if(action==='prices-login')return send({ok:true,priceLoginUrl:'https://api-t1.fyers.in/api/v3/generate-authcode?client_id=FAKE-100'});
    return send({ok:true});
  });
  await fakeSignedIn(page);
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.mentor-sidebar-v2').getByRole('button',{name:/Settings/}).first().click();
  await showAllSettings(page);await page.locator('#settings-more').waitFor();await page.locator('.settings-fold').evaluateAll(nodes=>nodes.forEach(node=>{node.open=true;}));
  const daily=page.getByRole('region',{name:'Daily start checklist'});
  const prices=daily.locator('li').nth(2);
  const card=page.getByRole('region',{name:'Server practice'});
  await prices.locator('.daily-state').filter({hasText:/Waiting|To do/}).waitFor();
  const scalp=card.getByRole('region',{name:'Scalp practice buy'});
  await scalp.getByText(shown.symbol).waitFor();
  assert.match(await card.innerText(),/PRACTICE · PRETEND MONEY/);
  assert.match(await card.innerText(),/No order is sent to FYERS/);
  assert.equal(await card.getByRole('button',{name:'Practice buy · 13-point',exact:true}).isDisabled(),true);
  // A new device with only the starting amount never changes the server amount.
  await card.getByText('Practice uses this server amount.',{exact:false}).waitFor();
  await page.waitForTimeout(5000);
  assert.deepEqual(changes,[],'The starting amount is never sent');
  await card.getByText('Automatic practice buying',{exact:true}).click();
  await card.getByRole('checkbox').nth(0).click();
  await page.waitForTimeout(500);
  assert.deepEqual(changes,[{mentorAutoOpen:true}],'Switching on before saving sends no amount');
  await card.getByText('Automatic practice buying',{exact:true}).click();
  changes.length=0;
  // Tapping Save settings under Trade amount chooses the amount, even unchanged.
  await page.locator('#settings-amount').getByRole('button',{name:/Save settings|Saved/}).click();
  await card.getByText('Same as your saved Trade amount.').waitFor({timeout:15000});
  await page.waitForTimeout(5000);
  assert.deepEqual(changes,[{tradeAmount:30000}],'The saved amount is sent once, not on every check');
  changes.length=0;changes.push({tradeAmount:30000});
  // Typing a new amount does nothing until Save settings is tapped.
  const field=page.getByLabel(/Amount per trade/);
  await field.fill('20000');
  await card.getByText('Your new Trade amount is not saved.',{exact:false}).waitFor();
  assert.equal(changes.length,1);
  await page.locator('#settings-amount').getByRole('button',{name:/Save settings|Saved/}).click();
  await card.locator('.live-setup-budget').filter({hasText:'20,000'}).filter({hasText:'Same as your saved Trade amount.'}).waitFor({timeout:15000});
  assert.deepEqual(changes.at(-1),{tradeAmount:20000});
  // A different amount saved from another device is shown, not silently overwritten.
  saved=15000;
  await card.getByRole('button',{name:'Use ₹20,000'}).waitFor({timeout:15000});
  assert.equal(changes.length,2);
  await card.getByRole('button',{name:'Use ₹20,000'}).click();
  await card.getByText('Same as your saved Trade amount.').waitFor({timeout:15000});
  // Maximum lots: blank at first, saved only on the server, never sent by just opening or typing.
  const amountFold=page.locator('#settings-amount'),lotsField=amountFold.getByLabel('Maximum lots',{exact:true}),lotsSave=amountFold.getByRole('button',{name:'Save maximum lots'});
  const beforeLots=changes.length;
  assert.equal(await lotsField.inputValue(),'');
  await amountFold.getByText('Now on your server: no separate lot limit.').waitFor({timeout:15000});
  assert.equal(await lotsSave.isDisabled(),true);
  for(const bad of ['0','2.5','abc']){await lotsField.fill(bad);await lotsSave.click();await amountFold.getByRole('alert').filter({hasText:'whole number'}).waitFor();}
  await lotsField.fill('1');
  await page.waitForTimeout(11000);
  assert.equal(await lotsField.inputValue(),'1','A new reading never replaces what is being typed');
  assert.equal(changes.length,beforeLots,'Typing or a wrong value sends nothing');
  await lotsSave.click();
  await amountFold.getByText('Saved on your server: at most 1 lot for new buys.').waitFor();
  assert.deepEqual(changes.at(-1),{maxLots:1});
  await card.getByText('Maximum lots on your server: at most 1 lot.').waitFor({timeout:15000});
  await lotsField.fill('');
  await lotsSave.click();
  await amountFold.getByText('Saved on your server: no separate lot limit for new buys.').waitFor();
  assert.deepEqual(changes.at(-1),{maxLots:null});
  // A value saved from another device appears here without being overwritten.
  maxLots=2;
  await amountFold.getByText('Now on your server: at most 2 lots.').waitFor({timeout:15000});
  assert.equal(await lotsField.inputValue(),'2');
  assert.equal(await amountFold.getByText('Saved on your server:',{exact:false}).count(),0,'An old Saved note does not contradict the new value');
  assert.equal(changes.length,beforeLots+2);
  await page.setViewportSize({width:390,height:844});
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  await amountFold.screenshot({path:'test-artifacts/premium-design/max-lots-phone.png',style:'nav{visibility:hidden!important}'});
  await page.setViewportSize({width:1440,height:1000});
  // The "i" beside a switch must not flip it.
  const row=page.locator('.settings-toggle-row').first(),flip=row.getByRole('checkbox'),was=await flip.isChecked();
  await row.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  await page.waitForTimeout(1200);
  await row.getByRole('button',{name:/About/}).click();
  assert.equal(await flip.isChecked(),was);
  await page.getByRole('tooltip').waitFor({timeout:2000});
  await page.keyboard.press('Escape');
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  await page.setViewportSize({width:390,height:844});
  const button=scalp.getByRole('button',{name:'Practice buy · Scalp · 2 lots',exact:true});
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
  await card.getByRole('checkbox').nth(0).click();
  await page.waitForTimeout(500);
  assert.deepEqual(changes.at(-1),{mentorAutoOpen:true,tradeAmount:20000},'Switching on sends the saved amount too');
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
