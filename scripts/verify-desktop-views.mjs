// Screen check of the wide Journal, Analysis and Settings with made-up records and the server offline.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
const make=(id,extra)=>({id,symbol:'NSE:NIFTY26D0125900CE',side:'CE',entry:142.1,exit:148.6,quantity:130,pnl:845,rAchieved:.6,openedAt:'2026-11-30T08:35:00Z',closedAt:'2026-11-30T08:45:00Z',heldMinutes:10,...extra});
const practice=(id,extra)=>make(id,{executionMode:'SERVER_PRACTICE',mode:'PAPER',strategyFamily:'SCALP',...extra});
const test=(id,by,pnl,r)=>make(id,{strategyFamily:'CORE',strategyTier:'SHADOW_3_OF_5',mode:'SHADOW_RESEARCH',shadowResearch:true,initiatedBy:by,closedBy:by,pnl,rAchieved:r,entry:150,exit:170.9,quantity:65,openedAt:'2026-11-30T06:06:19Z',closedAt:'2026-11-30T06:40:00Z'});
const saved=[practice('practice:a',{initiatedBy:'MENTOR',exitReason:'SCALP_OPTION_PROFIT_TRAIL'}),
  practice('practice:b',{initiatedBy:'USER',entry:151.4,exit:143.9,pnl:-975,rAchieved:-1,exitReason:'PRACTICE_STOP',openedAt:'2026-11-30T07:10:00Z',closedAt:'2026-11-30T07:20:00Z'}),
  practice('practice:c',{initiatedBy:'MENTOR',entry:128.75,exit:124.5,pnl:-552.5,rAchieved:-.7,exitReason:'PRACTICE_STOP',openedAt:'2026-11-30T04:50:00Z',closedAt:'2026-11-30T05:00:00Z'}),
  test('rec-a','SHADOW_RESEARCH',1358.5,1.43),test('shadow:rec-b','RESEARCH_ENGINE',1348.75,1.63),
  make('app-1',{strategyFamily:'SCALP',strategyTier:'SCALP',initiatedBy:'USER',entry:100,exit:101.6,quantity:65,pnl:104,rAchieved:.08,openedAt:'2026-11-30T09:00:00Z',closedAt:'2026-11-30T09:05:00Z'})];
let browser;
try{
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}
  assert.ok(ready,'Preview unavailable');
  browser=await chromium.launch({headless:true,executablePath:process.env.PW_CHROME||undefined});
  mkdirSync('test-artifacts/desktop-views',{recursive:true});
  for(const width of [1440,1210,1024]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const posts=[];
    await page.addInitScript(rows=>localStorage.setItem('index-options-mentor-history-v05',JSON.stringify(rows)),saved);
    await page.route('**/api/**',route=>{if(route.request().method()!=='GET')posts.push(route.request().url());return route.fulfill({status:401,contentType:'application/json',body:'{"error":"Offline UI test"}'});});
    await fakeSignedIn(page);
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const nav=page.locator('.mentor-sidebar-v2');
    const shot=name=>page.screenshot({path:`test-artifacts/desktop-views/${name}-${width}.png`,fullPage:true});
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No sideways page scrolling');

    await nav.getByRole('button',{name:/trade journal/i}).first().click();
    const boxes=page.getByRole('group',{name:'Which trades to show'});
    await boxes.waitFor();
    const table=page.getByRole('region',{name:'Trades'});
    assert.match(await boxes.locator('[aria-pressed="true"]').innerText(),/My practice\s*3/);
    assert.equal(await table.locator('tbody tr').count(),3);
    const text=await page.locator('.dv').innerText();
    assert.match(text,/−₹682\.50/);assert.match(text,/1 \/ 2/);assert.match(text,/Scalp profit protection/);assert.match(text,/You tapped/);
    const detail=page.getByRole('complementary',{name:'Selected trade'});
    await table.getByRole('button',{name:/NIFTY 25900 CE/}).nth(1).click();
    // The analysis is open in a sidebar on the right, near the top, with no button to find.
    const side=await detail.boundingBox(),list=await table.boundingBox(),why=await detail.getByRole('region',{name:'Analysis'}).boundingBox();
    assert.ok(side.x>=list.x+list.width,'Sidebar is to the right of the list');
    assert.ok(why.y<900,'Analysis is on the first screen');
    assert.equal(await detail.getByRole('button',{name:/analyse trade/i}).count(),0);
    assert.equal(await table.evaluate(node=>node.scrollWidth<=node.clientWidth+2),true,'The list fits beside the sidebar');
    await page.screenshot({path:`test-artifacts/desktop-views/journal-first-screen-${width}.png`});
    await fits();await shot('journal');
    assert.match(await detail.innerText(),/Closed: /);
    await boxes.getByRole('button',{name:/Research tests/}).click();
    assert.equal(await table.locator('tbody tr').count(),1,'One setup is one line');
    assert.match(await table.innerText(),/Both tests/);assert.match(await table.innerText(),/1,348\.75/);
    assert.doesNotMatch(await page.locator('.dv').innerText(),/1,358\.50|2,707/,'The matching copy is listed once and never added');
    assert.match(await detail.innerText(),/Score 72\+ Test[\s\S]*Score 60\+ Test also saved this setup/);
    await fits();await shot('journal-tests');
    await boxes.getByRole('button',{name:/Old app practice/}).click();
    assert.equal(await table.locator('tbody tr').count(),1);

    await page.getByRole('group',{name:'Journal pages'}).getByRole('button',{name:'Analysis'}).click();
    const kinds=page.getByRole('group',{name:'Which trades to analyse'});
    await kinds.waitFor();
    assert.match(await page.locator('.dv-answer').innerText(),/Down ₹682\.50 after 3 trades\. Too few/);
    assert.equal(await page.locator('.dv-question').count(),4);
    assert.equal(await page.locator('.dv-fold[open]').count(),0);
    await fits();await shot('analysis');
    await page.locator('.dv-fold summary').first().click();
    assert.equal(await page.locator('.dv-fold[open]').count(),1);await fits();
    await kinds.getByRole('button',{name:/Score 60\+ Test/}).click();
    assert.match(await page.locator('.dv-answer').innerText(),/Up ₹1,358\.50 after 1 trade\./);

    await nav.getByRole('button',{name:/settings/i}).first().click();
    const menu=page.getByRole('navigation',{name:'Settings sections'});
    await menu.waitFor();
    await page.waitForTimeout(900);
    const status=await page.locator('.dv-status').innerText();
    assert.doesNotMatch(status,/Connected\b(?!\s*sites)|Signed in today|Arriving$/m,'Nothing is shown as confirmed while the server is offline');
    assert.ok(await page.locator('.daily-card').isVisible());
    assert.ok(!(await page.locator('#settings-amount').isVisible()));
    await fits();await shot('settings-start');
    for(const [name,id] of [['Trade amount','amount'],['Practice','practice'],['Real money','real'],['More settings','more']]){
      await menu.getByRole('button',{name:new RegExp('^'+name)}).click();
      await page.waitForTimeout(500);
      assert.ok(await page.locator(`#settings-${id}`).isVisible(),name);
      assert.equal(await page.locator('.settings-fold:visible').count(),1,'One section at a time');
      assert.ok(!(await page.locator('.daily-card').isVisible()));
      await fits();await shot('settings-'+id);
    }
    // Narrowing the window brings back the earlier phone screens.
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.dv-menu').count(),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(posts.filter(url=>/buy|sell|prepare|submit|exit|enable|practice-settings/i.test(url)),[],'Looking never buys, sells or changes a switch');
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('index-options-mentor-history-v05')).map(row=>row.id).sort());
    assert.deepEqual(stored,saved.map(row=>row.id).sort(),'Records are not changed');
    await context.close();
  }
  // With a long list the sidebar stays on screen while the list scrolls.
  for(const width of [1440,1210,1024]){
    const context=await browser.newContext({viewport:{width,height:800},serviceWorkers:'block'});
    const page=await context.newPage();
    const long=[...Array(30)].map((_,i)=>practice('practice:x'+i,{initiatedBy:'MENTOR',exitReason:'PRACTICE_STOP',entry:100+i,exit:101+i,openedAt:new Date(Date.parse('2026-11-30T04:00:00Z')+i*420000).toISOString(),closedAt:new Date(Date.parse('2026-11-30T04:05:00Z')+i*420000).toISOString()}));
    await page.addInitScript(rows=>localStorage.setItem('index-options-mentor-history-v05',JSON.stringify(rows)),long);
    await page.route('**/api/**',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Offline UI test"}'}));
    await fakeSignedIn(page);
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('.mentor-sidebar-v2').getByRole('button',{name:/trade journal/i}).first().click();
    const detail=page.getByRole('complementary',{name:'Selected trade'});
    await detail.waitFor();
    await page.mouse.move(400,500);
    for(let i=0;i<3;i++){await page.mouse.wheel(0,500);await page.waitForTimeout(300);}
    const box=await detail.boundingBox();
    assert.ok(await page.evaluate(()=>scrollY>=1000),'The list scrolled');
    assert.ok(box.y>=60&&box.y<120,'The sidebar stayed on screen: '+box.y);
    await page.screenshot({path:`test-artifacts/desktop-views/journal-scrolled-${width}.png`});
    await page.getByRole('region',{name:'Trades'}).locator('tbody tr').nth(14).locator('td').nth(4).click();
    assert.match(await detail.innerText(),/115\.00 → 116\.00/,'Clicking anywhere on a line opens that trade');
    await context.close();
  }
  console.log('PASS desktop Journal, Analysis and Settings (made-up records only)');
}finally{await browser?.close();server.kill();}
