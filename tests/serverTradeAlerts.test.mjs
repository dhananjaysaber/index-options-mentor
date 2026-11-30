import test from 'node:test';
import assert from 'node:assert/strict';
import { tradeAlerts } from '../src/services/serverTradeAlerts.js';
import { chartPosition, protectionLines } from '../src/services/serverTradeDetails.js';

const open = { id: 'a', strategy: 'SCALP', symbol: 'NSE:NIFTY25850CE', quantity: 130, entry: 100 };
const done = { id: 'a', strategy: 'SCALP', symbol: open.symbol, quantity: 130, entry: 100, exit: 110, pnl: 1300, reason: 'SCALP_TARGET' };
const run = readings => readings.reduce((acc, status) => {
  const next = tradeAlerts(acc.seen, status);
  return { seen: next.seen, said: [...acc.said, ...next.alerts] };
}, { seen: null, said: [] }).said;

test('the first reading announces nothing, even with trades already there', () => {
  assert.deepEqual(run([{ positions: [open], closedToday: [] }]), []);
  assert.deepEqual(run([{ positions: [], closedToday: [done] }, { positions: [], closedToday: [done] }]), []);
});

test('a buy and its sale are each announced once', () => {
  const none = { positions: [], closedToday: [] };
  const held = { positions: [open], closedToday: [] };
  const sold = { positions: [], closedToday: [done] };
  const said = run([none, held, held, sold, sold]);
  assert.deepEqual(said.map(a => a.kind), ['bought', 'sold']);
  assert.match(said[0].text, /BOUGHT: Scalp NIFTY25850CE, qty 130, at ₹100/);
  assert.match(said[1].text, /SOLD.*at ₹110.*\+₹1,300 before charges.*Scalp target reached/);
});

test('a trade bought and sold while the app was in the background is still reported', () => {
  const said = run([{ positions: [], closedToday: [] }, { positions: [], closedToday: [done] }]);
  assert.deepEqual(said.map(a => a.kind), ['bought', 'sold']);
});

test('an unfilled buy is not announced, and an older server still reports a close', () => {
  const waiting = { ...open, entry: undefined };
  assert.deepEqual(run([{ positions: [] }, { positions: [waiting] }, { positions: [] }]), []);
  const said = run([{ positions: [open] }, { positions: [] }, { positions: [] }]);
  assert.equal(said.length, 1);
  assert.match(said[0].text, /CLOSED.*See the Journal/);
});

test('chart lines and protection wording come only from what the server reports', () => {
  assert.equal(chartPosition(open), null);
  assert.equal(chartPosition(null), null);
  const details = { side: 'CE', underlyingEntry: 25850, underlyingStop: 25830, underlyingTarget: 25870 };
  assert.deepEqual(chartPosition({ ...open, details }), details);
  assert.deepEqual(protectionLines({ ...open, details }), []);
  assert.deepEqual(protectionLines({ details: { optionTrailingActive: true, optionTrailingFloorPnl: 650 } }), ['Scalp profit protection on: sells near +₹650']);
});
