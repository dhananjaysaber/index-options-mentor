// Screen check only, with the server offline. No account or order is used.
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
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Offline UI test"}'}));
  await fakeSignedIn(page);
  await page.goto(base,{waitUntil:'domcontentloaded'});
  const bottom=page.getByRole('navigation',{name:'Primary trading navigation'}).getByRole('button',{name:/Journal/});
  await bottom.click();
  const tabs=page.getByRole('group',{name:'Journal pages'});
  mkdirSync('test-artifacts/premium-design',{recursive:true});
  for(const name of ['Analysis','Journal','Analysis']){
    await tabs.getByRole('button',{name,exact:true}).click();
    await page.waitForTimeout(700);
    assert.equal(await tabs.getByRole('button').count(),2,'Both tabs stay');
    assert.equal(await tabs.locator('[aria-current="page"]').innerText(),name,'The open page is highlighted');
    assert.equal(await bottom.getAttribute('aria-current'),'page','Bottom Journal tab stays highlighted');
  }
  await page.screenshot({path:'test-artifacts/premium-design/journal-tabs.png'});
  assert.deepEqual(errors,[]);
  console.log('PASS Journal and Analysis tabs stay and highlight the open page');
}finally{await browser?.close();server.kill();}
