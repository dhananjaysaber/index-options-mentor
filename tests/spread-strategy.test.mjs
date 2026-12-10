import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSpreadSetup, volumeRatio, oiBuilding, pickLegs, SPREAD } from '../src/engine/spreadStrategy.js';

const green = (id, extra = {}) => ({ id, status: 'green', mandatory: false, ...extra });
const gate = id => ({ id, mandatory: true, gatePassed: true });
const candles = n => Array.from({ length: n }, (_, i) => [i, 1, 1, 1, 1, i === n - 1 ? 300 : 100]);
const chain = (oich = 0) => [
  { option_type: 'CE', strike_price: 24500, symbol: 'NSE:NIFTY24500CE', ltp: 100, bid: 99, ask: 101, oi: 1000, oich },
  { option_type: 'CE', strike_price: 24600, symbol: 'NSE:NIFTY24600CE', ltp: 60, bid: 59, ask: 61, oi: 1000, oich },
  { option_type: 'PE', strike_price: 24500, symbol: 'NSE:NIFTY24500PE', ltp: 90, bid: 89, ask: 91, oi: 1000, oich: 0 },
  { option_type: 'PE', strike_price: 24400, symbol: 'NSE:NIFTY24400PE', ltp: 55, bid: 54, ask: 56, oi: 1000, oich: 0 }
];
const base = (over = {}) => ({
  snapshot: {
    market: { phase: 'LIVE', spot: 24510 },
    decision: { side: 'CE' }, setup: { retestStatus: 'HELD' }, structure: { trigger: 24500, underlyingStop: 24450 },
    parameters: [gate('vwap'), green('htf'), green('pd'), green('close')], ...over.snapshot
  },
  candles5: over.candles5 || candles(25), chainRows: over.chainRows || chain()
});

test('all four rules pass: a bull call spread with real prices', () => {
  const result = evaluateSpreadSetup(base());
  assert.equal(result.state, 'READY'); assert.equal(result.kind, 'BULL_CALL_SPREAD');
  assert.equal(result.legs.buy.strike, 24500); assert.equal(result.legs.sell.strike, 24600);
  assert.equal(result.legs.debit, 42); assert.equal(result.legs.maxProfitPerUnit, 58); assert.equal(result.legs.breakEven, 24542);
});
test('a down bias gives a bear put spread', () => {
  const input = base({ snapshot: { decision: { side: 'PE' }, market: { phase: 'LIVE', spot: 24490 } } });
  input.chainRows = chain();
  const result = evaluateSpreadSetup(input);
  assert.equal(result.kind, 'BEAR_PUT_SPREAD'); assert.equal(result.legs.sell.strike, 24400);
});
test('no bias means no trade', () => {
  const result = evaluateSpreadSetup(base({ snapshot: { decision: {} } }));
  assert.equal(result.state, 'NO_TRADE'); assert.equal(result.eligible, false);
});
test('each rule can block alone', () => {
  assert.equal(evaluateSpreadSetup(base({ snapshot: { parameters: [gate('vwap'), green('pd'), green('close')] } })).rules.direction, false);
  assert.equal(evaluateSpreadSetup(base({ snapshot: { parameters: [gate('vwap'), green('htf'), green('close')] } })).rules.location, false);
  assert.equal(evaluateSpreadSetup(base({ snapshot: { setup: { retestStatus: 'PENDING' } } })).rules.confirmation, false);
  assert.equal(evaluateSpreadSetup(base({ candles5: candles(25).map(c => [...c.slice(0, 5), 100]) })).rules.confirmation, false);
  assert.equal(evaluateSpreadSetup(base({ snapshot: { parameters: [gate('vwap'), green('htf'), green('pd')] } })).rules.confirmation, false);
});
test('call OI still building at the level vetoes the trade', () => {
  const result = evaluateSpreadSetup(base({ chainRows: chain(200) }));
  assert.equal(result.rules.oiVeto, false); assert.equal(result.eligible, false);
  assert.match(result.reasons.join(' '), /still building/);
});
test('missing OI change is unknown, not a veto', () => {
  const rows = chain().map(({ oich, ...rest }) => rest);
  const result = evaluateSpreadSetup(base({ chainRows: rows }));
  assert.equal(result.rules.oiVeto, true); assert.equal(result.eligible, true);
});
test('volume is read from the futures candles, last forming candle left out', () => {
  const fut = n => [...Array.from({ length: n }, (_, i) => [i, 1, 1, 1, 1, i === n - 1 ? 300 : 100]), [n, 1, 1, 1, 1, 1]];
  const flat = Array.from({ length: 25 }, (_, i) => [i, 1, 1, 1, 1, 100]);
  assert.equal(evaluateSpreadSetup({ ...base(), futuresCandles: fut(25) }).rules.confirmation, true);
  const low = evaluateSpreadSetup({ ...base(), futuresCandles: [...flat, [25, 1, 1, 1, 1, 1]] });
  assert.equal(low.rules.confirmation, false); assert.match(low.reasons.join(' '), /needs 2x/);
});
test('volume that cannot be read at all is not held against the setup', () => {
  const none = Array.from({ length: 25 }, (_, i) => [i, 1, 1, 1, 1, 0]);
  assert.equal(evaluateSpreadSetup(base({ candles5: none })).rules.confirmation, true);
});
test('volume needs 2x the average', () => {
  assert.equal(volumeRatio(candles(25)), 3);
  assert.ok(SPREAD.volumeTimes === 2);
  assert.equal(volumeRatio([[0,1,1,1,1,5]]), null);
});
test('pickLegs refuses a spread that costs the whole width or nothing', () => {
  const rows = chain(); rows[1].bid = 1; // sell leg nearly worthless: debit ~ 100 = width
  assert.equal(pickLegs(rows, 'CE', 24510), null);
});
test('the market not live means no spread', () => {
  assert.equal(evaluateSpreadSetup(base({ snapshot: { market: { phase: 'CLOSED', spot: 24510 } } })).eligible, false);
});
test('oiBuilding says unknown when there is no data at the level', () => {
  assert.equal(oiBuilding([], 'CE', 24500), null);
});
