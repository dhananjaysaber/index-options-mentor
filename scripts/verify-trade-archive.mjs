// Screen check with made-up journal records and the server offline. No account or order is used.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
const row=(id,day,extra={})=>({id,symbol:`NSE:${id}`,side:'CE',entry:200,exit:210,quantity:65,pnl:650,rAchieved:.5,strategyFamily:'CORE',strategyTier:'FULL',initiatedBy:'USER',openedAt:`${day}T05:00:00Z`,closedAt:`${day}T05:30:00Z`,...extra});
const test=(id,day,by)=>row(id,day,{strategyTier:'SHADOW_4_OF_5',strategyTierLabel:'Shadow research 4/5',shadowResearch:true,initiatedBy:by,closedBy:by});
const rows=[row('OLDONE','2026-11-27'),test('OLDTEST','2026-11-26','SHADOW_RESEARCH'),row('NEWONE','2026-11-30'),test('NEWTEST','2026-11-30','RESEARCH_ENGINE')];
let browser;
try{
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}
  assert.ok(ready,'Preview unavailable');
  browser=await chromium.launch({headless:true});
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  // 1000px keeps the earlier layout. The wide screens are checked by verify-desktop-views.mjs.
  for(const phone of [true,false]){
    const context=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1000,height:1000},serviceWorkers:'block'});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(saved=>localStorage.setItem('index-options-mentor-history-v05',JSON.stringify(saved)),rows);
    await page.route('**/api/**',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Offline UI test"}'}));
    await fakeSignedIn(page);
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const nav=phone?page.locator('.premium-mobile-bottom-nav'):page.locator('.mentor-sidebar-v2');
    const panel=page.locator('.history-panel');
    const names=async()=>(await panel.locator('.history-card-head strong').allInnerTexts()).join(' ').match(/(OLD|NEW)(ONE|TEST)/g)?.sort()||[];
    const parts=()=>page.locator('.fyers-ref-journal').evaluate(node=>({filters:[...node.querySelectorAll('.fyers-ref-journal-filters>div>b')].map(x=>x.textContent),tabs:node.querySelectorAll('.fyers-ref-segment button').length,summary:node.querySelectorAll('.history-summary-group').length>0,insights:Boolean(node.querySelector('.fyers-ref-journal-insights'))}));

    await nav.getByRole('button',{name:/journal/i}).first().click();
    await panel.waitFor();
    assert.deepEqual(await names(),['NEWONE','NEWTEST']);
    const journal=await parts();
    const text=await page.locator('.fyers-ref-journal').innerText();
    assert.match(text,/Score 72\+ Test/);assert.doesNotMatch(text,/Research [AB]\b/);assert.doesNotMatch(text,/Legacy/);
    if(phone)await page.screenshot({path:'test-artifacts/premium-design/archive-journal.png'});

    if(phone){await page.getByRole('button',{name:'Open menu'}).first().click();
      await page.locator('.mentor-mobile-drawer:visible').getByRole('button',{name:/Trade Archive/}).click();}
    else await nav.getByRole('button',{name:/Trade Archive/}).click();
    await page.getByRole('heading',{name:'Trade Archive'}).waitFor();
    assert.deepEqual(await names(),['OLDONE','OLDTEST']);
    assert.deepEqual(await parts(),journal,'Archive has the same parts as the Journal');
    assert.match(await page.locator('.fyers-ref-journal').innerText(),/Score 60\+ Test[\s\S]*Legacy|Legacy[\s\S]*Score 60\+ Test/);
    if(phone)await page.screenshot({path:'test-artifacts/premium-design/archive-page.png'});
    // Filters work in the archive.
    await page.getByRole('group',{name:'Source'}).getByRole('button',{name:/Score 60\+ Test/}).click();
    assert.deepEqual(await names(),['OLDTEST']);
    // Each side has its own Analysis, counting only its own dates.
    const tabs=name=>page.getByRole('group',{name});
    await tabs('Archive pages').getByRole('button',{name:'Analysis'}).click();
    await page.getByText('2 completed records loaded').waitFor();
    assert.equal(await tabs('Archive pages').locator('[aria-current="page"]').innerText(),'Analysis');
    // Analysis numbers must be readable on the dark screen (they were once near-black).
    const dim=await page.locator('.research-analysis-page :is(.analysis-stat,.analysis-compare-grid article,.analysis-cohort-foot) strong').evaluateAll(nodes=>nodes.filter(n=>getComputedStyle(n).color.match(/\d+/g).slice(0,3).every(v=>Number(v)<90)).map(n=>n.textContent));
    assert.deepEqual(dim,[],'No dark text in Analysis');
    assert.match(await page.locator('.research-analysis-page .analysis-compare-grid').first().innerText(),/TUESDAYS[\s\S]*OTHER DAYS/);
    await tabs('Archive pages').getByRole('button',{name:'Archive'}).click();
    await page.getByRole('heading',{name:'Trade Archive'}).waitFor();
    await nav.getByRole('button',{name:/journal/i}).first().click();
    await page.getByRole('heading',{name:'Trade journal'}).waitFor();
    assert.deepEqual(await names(),['NEWONE','NEWTEST'],'Journal filters start fresh');
    await tabs('Journal pages').getByRole('button',{name:'Analysis'}).click();
    await page.getByText('2 completed records loaded').waitFor();
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('index-options-mentor-history-v05')).map(x=>x.id).sort());
    assert.deepEqual(saved,rows.map(x=>x.id).sort(),'No saved record is removed');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No sideways scrolling');
    assert.deepEqual(errors,[]);
    await context.close();
  }
  console.log('PASS trade archive: dates split, same layout, own analysis, new names (made-up records only)');
}finally{await browser?.close();server.kill();}
