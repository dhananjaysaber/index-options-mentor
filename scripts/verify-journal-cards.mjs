// Screen check with made-up journal records and the server offline. No account or order is used.
import { fakeSignedIn } from './lib/fake-signed-in.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
const base='http://127.0.0.1:4173/index-options-mentor-pwa/';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4173'],{stdio:'ignore',env:{...process.env,GITHUB_ACTIONS:'true'}});
const research=(id,by,closedBy)=>({id,symbol:'NSE:NIFTY26D0125800CE',side:'CE',entry:246.5,exit:89.2,quantity:65,pnl:-10224.5,rAchieved:-13.58,strategyFamily:'CORE',strategyTier:'SHADOW_4_OF_5',strategyTierLabel:'Shadow research 4/5',shadowResearch:true,setupId:'made-up',initiatedBy:by,closedBy,openedAt:'2026-12-01T09:44:41Z',closedAt:'2026-12-02T04:00:00Z'});
const normal={id:'normal',symbol:'NSE:NIFTY26D0125750PE',side:'PE',entry:217.3,exit:212,quantity:130,pnl:-689,rAchieved:-0.16,strategyFamily:'SCALP',strategyTier:'SCALP',initiatedBy:'MENTOR',openedAt:'2026-12-02T07:51:12Z',closedAt:'2026-12-02T08:00:00Z'};
// Same-day test pair: counted, so it stays on screen.
const kept=(id,by)=>({...research(id,by,by),exit:260,pnl:877.5,rAchieved:.5,openedAt:'2026-12-01T05:00:00Z',closedAt:'2026-12-01T05:30:00Z'});
const saved=[normal,research('shadow-a','SHADOW_RESEARCH','SHADOW_RESEARCH'),research('shadow:b','RESEARCH_ENGINE','RESEARCH_ENGINE'),kept('kept-a','SHADOW_RESEARCH'),kept('shadow:kept-b','RESEARCH_ENGINE')];
let browser;
try{
  let ready=false;
  for(let i=0;i<70;i++){try{if((await fetch(base)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}
  assert.ok(ready,'Preview unavailable');
  browser=await chromium.launch({headless:true});
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  // 1000px keeps the earlier layout. The wide screens are checked by verify-desktop-views.mjs.
  for(const phone of [true,false]){
    const context=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1000,height:1000},hasTouch:phone,isMobile:phone,serviceWorkers:'block'});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(rows=>localStorage.setItem('index-options-mentor-history-v05',JSON.stringify(rows)),saved);
    await page.route('**/api/**',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Offline UI test"}'}));
    await fakeSignedIn(page);
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const nav=phone?page.locator('.premium-mobile-bottom-nav'):page.locator('.mentor-sidebar-v2');
    await nav.getByRole('button',{name:/journal/i}).first().click();
    const cards=page.locator('.history-card-expandable');
    await cards.nth(1).waitFor();
    assert.equal(await cards.count(),2,'Not-counted trades are hidden and the matched test setup is listed once');
    assert.match(await page.locator('.history-panel').innerText(),/1 matching test copy is not listed again\. Nothing was deleted\./);
    assert.doesNotMatch(await page.locator('.history-panel').innerText(),/not counted|Missed close|Carried overnight/i);
    const boxes=await cards.evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {top:r.top,bottom:r.bottom};}));
    for(let i=1;i<boxes.length;i++)assert.ok(boxes[i].top-boxes[i-1].bottom>=12,'Cards have a gap');
    assert.doesNotMatch(await page.locator('.history-panel').innerText(),/Likely the same trade|Saved ₹|never added together|carried overnight/i,'Details are not on the screen until asked for');
    const bubble=page.getByRole('tooltip');
    const about=page.getByRole('button',{name:'What are the Score 60+ Test and Score 72+ Test?'});
    const detail=cards.locator('.info-tip').first();
    for(const [tip,words] of [[about,/Two automatic practice tests/],[detail,/Likely the same trade as one in Score (60|72)\+ Test/]]){
      await tip.scrollIntoViewIfNeeded();await page.waitForTimeout(200);
      if(phone)await tip.tap();else await tip.hover();
      await bubble.waitFor();
      assert.match(await bubble.innerText(),words);
      const box=await bubble.boundingBox(),size=page.viewportSize();
      assert.ok(box.x>=0&&box.x+box.width<=size.width&&box.y>=0&&box.y+box.height<=size.height,'Details stay on the screen');
      assert.equal(await page.locator('.history-card-expandable[open]').count(),0,'The i does not open the card');
      if(tip===detail)await page.screenshot({path:`test-artifacts/premium-design/journal-info-${phone?'phone':'desktop'}.png`});
      if(phone){await tip.tap();}else{await page.mouse.move(2,2);}
      await bubble.waitFor({state:'detached'});
    }
    // A tap or click elsewhere closes it, and the card itself still opens.
    if(phone)await detail.tap();else await detail.click();
    await bubble.waitFor();
    await page.evaluate(()=>document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})));
    await bubble.waitFor({state:'detached'});
    await cards.first().locator('.history-card-open-hint').click();
    assert.equal(await page.locator('.history-card-expandable[open]').count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No sideways scrolling');
    if(phone){await page.locator('.history-card-expandable summary').first().click();await cards.first().scrollIntoViewIfNeeded();await page.screenshot({path:'test-artifacts/premium-design/journal-cards-phone.png'});}
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('index-options-mentor-history-v05')).map(row=>row.id).sort());
    assert.deepEqual(stored,saved.map(row=>row.id).sort(),'Hidden trades stay saved');
    assert.deepEqual(errors,[]);
    await context.close();
  }
  console.log('PASS journal cards: gaps, not-counted hidden but kept, i details on tap and hover (made-up records only)');
}finally{await browser?.close();server.kill();}
