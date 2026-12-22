import test from 'node:test';
import assert from 'node:assert/strict';
import { dayBreakdown } from '../src/services/positionsDay.js';
import { positionsSummary, positionsClosedRows } from '../src/services/filterSheet.js';

const scalp = pnl => ({ strategyFamily: 'SCALP', pnl });
const jay = pnl => ({ strategyFamily: 'J', pnl });
const core = pnl => ({ strategyFamily: 'CORE', pnl });

test('the table adds up: the All line is exactly the sum of the strategy lines', () => {
  // The numbers from the 22 Dec screenshot: Scalp three rows, J two closed and one open.
  const day = dayBreakdown({ closed: [scalp(-7937), scalp(-2730), scalp(2867), jay(8482.5), jay(-1153.75)], spreadClosed: [], open: [{ strategy: 'J', pnl: 3802.5 }] });
  assert.equal(day.rows.scalp.closed, 3); assert.equal(day.rows.scalp.net, -7800);
  assert.equal(day.rows.j.closed, 2); assert.equal(day.rows.j.net, 7328.75); assert.equal(day.rows.j.open, 1); assert.equal(day.rows.j.openPnl, 3802.5);
  assert.equal(day.all.closed, 5); assert.equal(day.all.net, -471.25); assert.equal(day.all.open, 1);
  const sumOfRows = Object.values(day.rows).reduce((n, r) => n + r.net, 0);
  assert.equal(Math.round(sumOfRows * 100) / 100, day.all.net);
  assert.deepEqual([day.all.wins, day.all.losses], [Object.values(day.rows).reduce((n, r) => n + r.wins, 0), Object.values(day.rows).reduce((n, r) => n + r.losses, 0)]);
});

test('open trades are counted per strategy and kept out of Net; a missing price is not guessed', () => {
  const day = dayBreakdown({ closed: [core(100)], open: [{ strategy: 'SCALP', pnl: -50 }, { strategy: 'J', pnl: null }, { strategy: 'SPREAD', pnl: 20 }] });
  assert.equal(day.all.net, 100); assert.equal(day.all.open, 3); assert.equal(day.all.openPnl, -30); assert.equal(day.rows.j.openUnpriced, 1);
});

test('Spread trades closed today are their own row', () => {
  const day = dayBreakdown({ closed: [], spreadClosed: [{ pnl: -845 }, { pnl: 300 }] });
  assert.deepEqual([day.rows.spread.closed, day.rows.spread.net, day.rows.spread.wins, day.rows.spread.losses], [2, -545, 1, 1]);
});

test('the old all-tabs summary and the new table agree on the same filters', () => {
  const pf = { kind: 'all', status: 'all', source: 'all', tag: 'all', result: 'all', dates: 'today', sort: 'newest' };
  const rows = [scalp(10), jay(-4), core(1)];
  const old = positionsSummary(rows, pf, [{ pnl: 5 }]);
  const day = dayBreakdown({ closed: positionsClosedRows(rows, pf), spreadClosed: [{ pnl: 5 }] });
  assert.equal(day.all.closed, old.count); assert.equal(day.all.net, old.net);
});
