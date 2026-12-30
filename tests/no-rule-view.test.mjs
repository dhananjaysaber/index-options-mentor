import test from 'node:test';
import assert from 'node:assert/strict';
import { noRuleFrom, expectedDailyMove } from '../src/services/noRuleView.js';
import { summarise, bySide } from '../src/services/noRuleStats.js';

test('no No Rule part in the server status means no page data', () => {
  assert.equal(noRuleFrom(undefined), null); assert.equal(noRuleFrom({}), null);
});
test('picks become named contracts; a missing side stays missing', () => {
  const v = noRuleFrom({ norule: { nifty: 25392.65, picks: { CE: { symbol: 'NSE:NIFTY26DEC25400CE', price: 91, lots: 5, quantity: 325, cost: 29575 }, PE: null }, open: [{ id: 'a' }], closedToday: [] } });
  assert.equal(v.contracts.CE.name, 'NIFTY 25400 CE'); assert.equal(v.contracts.PE, null); assert.equal(v.nifty, 25392.65); assert.equal(v.open.length, 1);
});
test('expected daily move is spot x VIX / 100 / sqrt(252), as in the published Nifty 25,000 / VIX 14 example (about 220 points)', () => {
  assert.ok(Math.abs(expectedDailyMove(25000, 14) - 220.5) < 0.5);   // 25,000 x 14% / 15.87
  assert.equal(expectedDailyMove(null, 15), null); assert.equal(expectedDailyMove(25000, 0), null);
});
test('analysis numbers are plain arithmetic on closed trades', () => {
  const t = [{ symbol: 'NSE:NIFTY26DEC25400CE', pnl: 1000 }, { symbol: 'NSE:NIFTY26DEC25400CE', pnl: -400 }, { symbol: 'NSE:NIFTY26DEC25400PE', pnl: -600 }, { symbol: 'NSE:NIFTY26DEC25400PE', pnl: 'x' }];
  const s = summarise(t);
  assert.equal(s.trades, 3); assert.equal(s.wins, 1); assert.equal(s.losses, 2); assert.equal(s.winRate, 33); assert.equal(s.net, 0);
  assert.equal(s.avgWin, 1000); assert.equal(s.avgLoss, -500); assert.equal(s.best, 1000); assert.equal(s.worst, -600);
  const sides = bySide(t); assert.equal(sides.CE.trades, 2); assert.equal(sides.CE.net, 600); assert.equal(sides.PE.net, -600);
  assert.deepEqual(summarise([]).winRate, null);
});
