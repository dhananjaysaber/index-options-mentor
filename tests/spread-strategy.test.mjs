import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSpreadSetup, pickCandidates, volumeRatio, oiBuilding, pickLegs, SPREAD } from '../src/engine/spreadStrategy.js';

const green = (id, extra = {}) => ({ id, status: 'green', mandatory: false, ...extra });
const gate = (id, ok = true) => ({ id, mandatory: true, gatePassed: ok });
const candles = n => Array.from({ length: n }, (_, i) => [i, 1, 1, 1, 1, i === n - 1 ? 300 : 100]);
const row = (type, strike, bid, ask, extra = {}) => ({ option_type: type, strike_price: strike, symbol: `NSE:NIFTY${strike}${type}`, ltp: (bid + ask) / 2, bid, ask, oi: 1000, oich: 0, ...extra });
// Calls from 24500 up and puts from 24500 down, each with a one-point buy-sell gap.
const chain = (over = {}) => [
  row('CE', 24500, 99.5, 100.5, over.ce24500), row('CE', 24550, 74.5, 75.5), row('CE', 24600, 59.5, 60.5), row('CE', 24650, 44.5, 45.5),
  row('CE', 24700, 33.5, 34.5), row('CE', 24750, 24.5, 25.5),
  row('PE', 24500, 89.5, 90.5), row('PE', 24450, 69.5, 70.5), row('PE', 24400, 54.5, 55.5), row('PE', 24350, 41.5, 42.5), row('PE', 24300, 31.5, 32.5), row('PE', 24250, 23.5, 24.5)
];
const base = (over = {}) => ({
  snapshot: {
    market: { phase: 'LIVE', spot: 24510 },
    decision: { side: 'CE' }, setup: { retestStatus: 'HELD' }, structure: { trigger: 24500, underlyingStop: 24450 },
    parameters: [gate('chop'), gate('trend'), gate('vwap'), gate('risk'), green('htf'), green('pd'), green('close')], ...over.snapshot
  },
  candles5: over.candles5 || candles(25), chainRows: over.chainRows || chain()
});
const without = id => base().snapshot.parameters.filter(p => p.id !== id);
const failing = id => base().snapshot.parameters.map(p => (p.id === id ? gate(id, false) : p));

test('the four must-pass checks and a tradable pair give a bull call spread, listed nearest the money first', () => {
  const result = evaluateSpreadSetup(base());
  assert.equal(result.state, 'READY'); assert.equal(result.spot, 24510); assert.equal(result.kind, 'BULL_CALL_SPREAD'); assert.equal(result.marketState, 'UP');
  assert.deepEqual(result.rules, { regime: true, trend: true, vwap: true, risk: true, legs: true });
  const first = result.candidates[0];
  assert.equal(first.buy.strike, 24500); assert.equal(first.sell.strike, 24600);
  assert.equal(first.debit, 41); assert.equal(first.maxProfitPerUnit, 59); assert.equal(first.breakEven, 24541); assert.equal(first.ratio, 1.44);
});
test('further out of the money pays more for the risk: the second pair is already past 2 : 1', () => {
  const result = evaluateSpreadSetup(base());
  assert.deepEqual(result.candidates.map(c => c.buy.strike), [24500, 24550, 24600]); // the 24750 call is left out: its gap is over 3% of its price
  const twoToOne = result.candidates.find(c => c.ratio >= 2);
  assert.equal(twoToOne.buy.strike, 24550); assert.equal(twoToOne.debit, 31); assert.equal(twoToOne.ratio, 2.23);
});
test('a down bias gives a bear put spread, buying the higher put and selling the lower one', () => {
  const result = evaluateSpreadSetup(base({ snapshot: { decision: { side: 'PE' }, market: { phase: 'LIVE', spot: 24490 } } }));
  assert.equal(result.kind, 'BEAR_PUT_SPREAD'); assert.equal(result.marketState, 'DOWN');
  assert.equal(result.candidates[0].buy.strike, 24500); assert.equal(result.candidates[0].sell.strike, 24400);
});
test('no direction means no trade, and the state says unclear', () => {
  const result = evaluateSpreadSetup(base({ snapshot: { decision: {} } }));
  assert.equal(result.state, 'NO_TRADE'); assert.equal(result.eligible, false); assert.equal(result.marketState, 'UNCLEAR'); assert.deepEqual(result.candidates, []);
});
test('each must-pass check blocks alone, and a failed market regime is called choppy', () => {
  for (const id of ['chop', 'trend', 'vwap', 'risk']) {
    const key = { chop: 'regime', trend: 'trend', vwap: 'vwap', risk: 'risk' }[id];
    for (const parameters of [failing(id), without(id)]) {
      const result = evaluateSpreadSetup(base({ snapshot: { parameters } }));
      assert.equal(result.rules[key], false, id); assert.equal(result.eligible, false, id);
    }
  }
  const choppy = evaluateSpreadSetup(base({ snapshot: { parameters: failing('chop') } }));
  assert.equal(choppy.marketState, 'CHOPPY'); assert.match(choppy.reasons.join(' '), /choppy/);
});
test('a leg with a wide buy-sell gap is left out, and so is a leg with no volume', () => {
  const wide = chain(); wide[0].bid = 90; // 24500 call: 90 / 100.5 is far wider than 3% of the middle price
  assert.ok(!pickCandidates(wide, 'CE', 24510).some(c => c.buy.strike === 24500 || c.sell.strike === 24500));
  const empty = chain().map(r => (r.strike_price === 24600 && r.option_type === 'CE' ? { ...r, volume: 0 } : r));
  assert.ok(!pickCandidates(empty, 'CE', 24510).some(c => c.buy.strike === 24600 || c.sell.strike === 24600));
  const unknown = chain().map(r => ({ ...r, volume: undefined })); // not given at all: unknown, not a block
  assert.equal(pickCandidates(unknown, 'CE', 24510).length, 3);
});
test('no tradable pair means the setup is waiting, with the reason in plain words', () => {
  const result = evaluateSpreadSetup(base({ chainRows: [] }));
  assert.equal(result.rules.legs, false); assert.equal(result.eligible, false); assert.match(result.reasons.join(' '), /No pair of strikes/);
});
test('a pair that costs the whole width or nothing is refused', () => {
  const rows = chain(); rows[2].bid = 0.5; rows[2].ltp = 0.5; // the sold call is worthless: the cost is the full width
  assert.ok(!pickCandidates(rows, 'CE', 24510).some(c => c.sell.strike === 24600));
  assert.equal(pickLegs(rows, 'CE', 24510), null);
});
test('the older rules are no longer required, but are still worked out as a record', () => {
  const noRetest = evaluateSpreadSetup(base({ snapshot: { setup: { retestStatus: 'PENDING' } } }));
  assert.equal(noRetest.eligible, true); assert.equal(noRetest.observed.confirmation, false);
  const building = evaluateSpreadSetup(base({ chainRows: chain().map(r => (r.option_type === 'CE' && r.strike_price === 24500 ? { ...r, oich: 200 } : r)) }));
  assert.equal(building.eligible, true); assert.equal(building.observed.oiVeto, false);
  assert.deepEqual(Object.keys(evaluateSpreadSetup(base()).observed).sort(), ['confirmation', 'direction', 'location', 'oiVeto']);
});
test('the market not live means no spread', () => {
  const result = evaluateSpreadSetup(base({ snapshot: { market: { phase: 'CLOSED', spot: 24510 } } }));
  assert.equal(result.eligible, false); assert.equal(result.marketState, 'CLOSED');
});
test('volume needs 2x the average, read from the candles', () => {
  assert.equal(volumeRatio(candles(25)), 3);
  assert.ok(SPREAD.volumeTimes === 2);
  assert.equal(volumeRatio([[0, 1, 1, 1, 1, 5]]), null);
});
test('oiBuilding says unknown when there is no data at the level', () => {
  assert.equal(oiBuilding([], 'CE', 24500), null);
});
