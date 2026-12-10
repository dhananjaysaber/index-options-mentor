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

const onReal = (extra = {}) => ({ ...base.status, money: { mode: 'REAL', realAvailable: true }, ...extra });
const realPrice = { ...base.preview, real: true };

test('a price is used only with the money it was asked for', () => {
  const paper = { ...base.status, money: { mode: 'PAPER', realAvailable: true } };
  assert.equal(check({ status: paper }).real, false);
  assert.equal(check({ status: onReal(), preview: realPrice }).real, true);
  assert.equal(check({ status: onReal() }).label, 'Checking price', 'A practice price never buys with real money');
  assert.equal(check({ status: paper, preview: realPrice }).label, 'Checking price', 'A real price never buys with paper money');
  assert.equal(check({ preview: realPrice }).blocked, true, 'A server without the switch only practises');
});

test('an unread or locked switch buys nothing, and one open trade of either money blocks both', () => {
  assert.equal(check({ status: { ...base.status, money: { mode: null } } }).label, 'Switch not read');
  assert.equal(check({ status: onReal({ money: { mode: 'REAL', realAvailable: false } }), preview: realPrice }).label, 'Real is locked');
  for (const real of [true, false]) {
    const result = check({ status: onReal({ positions: [{ id: 'x', strategy: 'CORE', real }] }), preview: realPrice });
    assert.equal(result.label, 'Trade already open');
    assert.match(result.why, real ? /real-money trade is open/ : /practice trade is open/);
  }
});

test('the 13-point buy unlocks only when the Mentor approves (the automatic rule, which includes the hard safety gates)', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(read('src/components/CoreQuickActions.jsx'), /marketDataReady && automatic\?\.eligible/);
});

test('when the server has no trade ready, the button says the reason the server measured', () => {
  const preview = { amount: 30000, trades: { SCALP: { available: false, reason: 'MENTOR_ENTRY_NOT_READY' } } };
  const shown = check({ preview, status: { ...base.status, entryWhy: { SCALP: 'The trade amount is too small for one lot.' } } });
  assert.equal(shown.label, 'Not ready');
  assert.equal(shown.why, 'The trade amount is too small for one lot.');
  // With no reason from the server, the old wording stays.
  assert.equal(check({ preview }).label, 'Server waiting');
});
