import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buyBlock } from '../src/services/mainScreenPractice.js';

const NOW = 1_000_000;
const plan = { available: true, symbol: 'NSE:NIFTY26D0125900CE', quantity: 130, lots: 2, buyPrice: 140, premiumCost: 18200 };
const base = { status: { positions: [], settings: { tradeAmount: 30000 } }, statusAt: NOW, preview: { amount: 30000, trades: { CORE: plan, SCALP: plan } }, previewAt: NOW, problem: '', now: NOW,
  appTradeOpen: false, strategy: 'SCALP', screen: { ready: true, side: 'CE' }, chosen: false, saved: 30000 };
const check = change => buyBlock({ ...base, ...change });

test('buy is allowed only when this screen and the server both allow the same direction', () => {
  assert.equal(check({}).blocked, false);
  assert.equal(check({ screen: { ready: false, side: 'CE' } }).blocked, true);
  assert.equal(check({ screen: { ready: true, side: 'PE' } }).blocked, true);
  assert.equal(check({ preview: { amount: 30000, trades: { SCALP: { available: false, reason: 'MENTOR_ENTRY_NOT_READY' } } } }).blocked, true);
});

test('one open trade of either strategy, manual or automatic, blocks both buy buttons', () => {
  for (const held of ['CORE', 'SCALP']) for (const strategy of ['CORE', 'SCALP']) {
    const result = check({ strategy, status: { ...base.status, positions: [{ id: 'x', strategy: held }] } });
    assert.equal(result.label, 'Trade already open');
  }
  assert.equal(check({ appTradeOpen: true }).label, 'Close app trade first');
});

test('buy stays off when the server cannot be checked or the reading is old', () => {
  assert.equal(check({ status: null, problem: 'Offline.' }).label, 'Server not checked');
  assert.equal(check({ statusAt: NOW - 20000 }).blocked, true);
  assert.equal(check({ previewAt: NOW - 7000 }).blocked, true);
  assert.equal(check({ preview: null }).blocked, true);
  assert.equal(check({ chosen: true, saved: 20000 }).blocked, true, 'A price for another amount is not used');
  assert.equal(check({ status: { ...base.status, attentionRequired: true } }).blocked, true);
});

test('the trade screens can send only practice requests and keep the 13-point hard safety check', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const hook = read('src/hooks/useServerPractice.js');
  assert.doesNotMatch(hook, /serverCall|\/api\/orders/);
  assert.match(read('src/components/CoreQuickActions.jsx'), /manual\?\.eligible && automatic\?\.hardSafetyPassed/);
});
