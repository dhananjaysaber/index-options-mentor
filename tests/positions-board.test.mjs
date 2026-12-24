import test from 'node:test';
import assert from 'node:assert/strict';
import { boardGroups, gainOf } from '../src/services/positionsBoard.js';

const status = {
  positions: [
    { id: 'r1', strategy: 'SCALP', state: 'MANAGING', real: true, symbol: 'X', entry: 100, lastPrice: 90, quantity: 65 },
    { id: 'p1', strategy: 'CORE', state: 'MANAGING', real: false, symbol: 'Y' },
    { id: 'p2', strategy: 'CORE', state: 'PREPARED', real: false, symbol: 'Y' }
  ],
  variants: [
    { key: 'scalp-stop', name: 'Scalp · bigger stop', positions: [{ id: 'v1', strategy: 'SCALP', state: 'MANAGING', symbol: 'Z' }] },
    { key: 'core-room', name: '13-point · room check', positions: [] }
  ]
};
test('real trades come first and paper trades are listed below', () => {
  const { real, paper } = boardGroups(status);
  assert.deepEqual(real.map(t => t.id), ['r1']);
  assert.deepEqual(paper.map(t => t.id), ['p1', 'v1']);
  assert.equal(paper[1].real, false);
  assert.equal(paper[1].variant, 'scalp-stop');
});
test('a paper variant can never be shown as real money', () => {
  const { real } = boardGroups({ positions: [], variants: [{ key: 'k', name: 'n', positions: [{ id: 'v', real: true, state: 'MANAGING' }] }] });
  assert.deepEqual(real, []);
});
test('nothing breaks when the server sends no variants', () => {
  assert.deepEqual(boardGroups({ positions: [] }), { real: [], paper: [] });
  assert.deepEqual(boardGroups(null), { real: [], paper: [] });
});
test('profit or loss is quantity times the price change', () => {
  assert.equal(gainOf(status.positions[0]), -650);
  assert.equal(gainOf({ entry: 100 }), null);
});

import { protectionWaiting } from '../src/services/serverTradeDetails.js';
import { readFileSync } from 'node:fs';
test('protection message says what starts it (looser rule +6%, early lock +1.5%, standard +3%, 13-point +5%)', () => {
  const base = { entry: 181.4, quantity: 325, strategy: 'SCALP' };
  assert.match(protectionWaiting({ ...base, details: { optionTrailingArmAtGrossPnl: 181.4 * 325 * 0.06, peakUnrealizedPnl: 1966 } }), /up ₹3,537\. Best so far \+₹1,966/);
  assert.match(protectionWaiting({ ...base, details: { trailStyle: 'EARLY_LOCK' } }), /up ₹884\./);
  assert.match(protectionWaiting({ ...base, details: {} }), /up ₹1,769\./);
  assert.match(protectionWaiting({ ...base, strategy: 'CORE', details: {} }), /up ₹2,948\./);
  assert.equal(protectionWaiting({ strategy: 'J', details: {} }), 'Profit protection has not switched on yet.');
});
test('Trade and Scalp screens list only their own strategy', () => {
  const src = readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(src, /server\.trades\.filter\(trade=>trade\.strategy==='CORE'\)\.map/);
  assert.match(src, /server\.trades\.filter\(trade=>trade\.strategy==='SCALP'\)\.map/);
  assert.doesNotMatch(src, /\{server\.trades\.map\(trade=><ServerTradeCard/);
});
