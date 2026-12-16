import test from 'node:test';
import assert from 'node:assert/strict';
import { rsi, bollinger, supertrend, pivots, pickOption, evaluateJSetup, readTrail, closedCandles, normaliseCandles, J } from '../src/engine/jStrategy.js';

const mk = (closes, start = 1_700_000_000 - (1_700_000_000 % 300), spread = 1) => closes.map((c, i) => ({ time: start + i * 300, open: c, high: c + spread, low: c - spread, close: c, volume: 1 }));

test('RSI matches the published Wilder worked example (StockCharts: 70.53, 66.32, 66.55)', () => {
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03];
  const out = rsi(mk(closes));
  assert.ok(Math.abs(out[14] - 70.53) < 0.2, String(out[14]));
  assert.ok(Math.abs(out[15] - 66.32) < 0.2, String(out[15]));
  assert.ok(Math.abs(out[16] - 66.55) < 0.2, String(out[16]));
  assert.equal(out[13], null);
});

test('RSI is 100 for a straight rise and 0 for a straight fall', () => {
  assert.equal(rsi(mk(Array.from({ length: 30 }, (_, i) => 100 + i))).at(-1), 100);
  assert.equal(rsi(mk(Array.from({ length: 30 }, (_, i) => 100 - i))).at(-1), 0);
});

test('Bollinger uses the population standard deviation, 20 candles, 2 deviations', () => {
  const closes = Array.from({ length: 25 }, (_, i) => 100 + (i % 5));
  const b = bollinger(mk(closes)), w = closes.slice(5, 25);
  const mean = w.reduce((a, c) => a + c, 0) / 20, sd = Math.sqrt(w.reduce((a, c) => a + (c - mean) ** 2, 0) / 20);
  assert.ok(Math.abs(b[24].upper - (mean + 2 * sd)) < 1e-9);
  assert.ok(Math.abs(b[24].lower - (mean - 2 * sd)) < 1e-9);
  assert.equal(b[18], null);
});

test('Supertrend: a rising market is up with the line under price, a falling one is down with the line over price', () => {
  const up = supertrend(mk(Array.from({ length: 40 }, (_, i) => 100 + i * 2))).at(-1);
  assert.equal(up.dir, 1); assert.ok(up.line < 100 + 39 * 2);
  const down = supertrend(mk(Array.from({ length: 40 }, (_, i) => 200 - i * 2))).at(-1);
  assert.equal(down.dir, -1); assert.ok(down.line > 200 - 39 * 2);
});

test('Supertrend flips on a close beyond the line, and the line never moves against the trend', () => {
  const rise = Array.from({ length: 30 }, (_, i) => 100 + i * 2), fall = Array.from({ length: 12 }, (_, i) => 158 - i * 8);
  const st = supertrend(mk([...rise, ...fall]));
  assert.equal(st[29].dir, 1);
  assert.equal(st.at(-1).dir, -1);
  for (let i = 12; i < 29; i++) assert.ok(st[i].line >= st[i - 1].line - 1e-9);
});

test('a candle that has not finished is never read', () => {
  const c = mk([1, 2, 3]);
  assert.equal(closedCandles(c, (c[2].time + 299) * 1000).length, 2);
  assert.equal(closedCandles(c, (c[2].time + 300) * 1000).length, 3);
});

test('pivot levels come from the last earlier trading day, classic formula', () => {
  const day1 = 1_700_000_000 - (1_700_000_000 % 86400) - 19800 + 86400 * 0 + 9 * 3600;
  const rows = [{ time: day1, open: 1, high: 110, low: 90, close: 100, volume: 1 }, { time: day1 + 300, open: 1, high: 105, low: 95, close: 102, volume: 1 }, { time: day1 + 86400, open: 1, high: 1, low: 1, close: 1, volume: 1 }];
  const p = pivots(rows, Math.floor((day1 + 86400 + 19800) / 86400));
  const pivot = (110 + 90 + 102) / 3;
  assert.ok(Math.abs(p.r1 - (2 * pivot - 90)) < 0.01); assert.ok(Math.abs(p.s1 - (2 * pivot - 110)) < 0.01);
  assert.equal(pivots(rows.slice(0, 2), Math.floor((day1 + 19800) / 86400)), null);
});

const chain = [
  { option_type: 'CE', strike_price: 24800, symbol: 'CE24800', ltp: 240, bid: 239, ask: 241 },
  { option_type: 'CE', strike_price: 24700, symbol: 'CE24700', ltp: 310, bid: 309, ask: 311 },
  { option_type: 'PE', strike_price: 24600, symbol: 'PE24600', ltp: 250, bid: 249, ask: 251 },
  { option_type: 'PE', strike_price: 24500, symbol: 'PE24500', ltp: 180, bid: 0, ask: 181 }
];

test('the option is the one priced nearest 1% of Nifty, and needs a real bid and ask', () => {
  assert.equal(pickOption(chain, 'CE', 24700).symbol, 'CE24800');
  assert.equal(pickOption(chain, 'PE', 24700).symbol, 'PE24600');
  assert.equal(pickOption([chain[3]], 'PE', 24700), null);
});

// Yesterday ranges around 24800; today a long slide ends with a violent close below everything.
function slide() {
  const day = 1_700_000_000 - (1_700_000_000 % 86400) - 19800 + 3600 * 3 + 86400; // a later IST morning
  const yesterday = Array.from({ length: 40 }, (_, i) => ({ time: day - 86400 + i * 300, open: 24800, high: 24830, low: 24770, close: 24800, volume: 1 }));
  const closes = [...Array.from({ length: 20 }, (_, i) => 24800 - i * 2), ...Array.from({ length: 14 }, (_, i) => 24760 - i * 12), 24560];
  const today = closes.map((c, i) => ({ time: day + i * 300, open: i ? closes[i - 1] : 24800, high: Math.max(c, i ? closes[i - 1] : 24800) + 3, low: Math.min(c, i ? closes[i - 1] : 24800) - 3, close: c, volume: 1 }));
  return { candles: [...yesterday, ...today], now: (today.at(-1).time + 300 + 2) * 1000 };
}

test('a hard slide gives a ready put with all four rules passing', () => {
  const { candles, now } = slide();
  const r = evaluateJSetup({ candles5: candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.volume]), chainRows: chain, spot: 24560, nowMs: now });
  assert.equal(r.side, 'PE'); assert.equal(r.score, 4, JSON.stringify(r.put.checks));
  assert.equal(r.eligible, true); assert.equal(r.plan.option.symbol, 'PE24600'); assert.ok(r.plan.stop > 24560);
  assert.equal(r.call.score, 0);
});

test('three of four is not a trade, and the reasons name what is missing', () => {
  const { candles, now } = slide();
  const rows = candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.volume]);
  rows[rows.length - 1][4] = 24700; rows[rows.length - 1][3] = 24690;
  const r = evaluateJSetup({ candles5: rows, chainRows: chain, spot: 24700, nowMs: now });
  assert.equal(r.eligible, false); assert.ok(r.score < 4); assert.ok(r.reasons.length > 0);
});

test('outside the live session nothing is ready, and the forming candle is ignored', () => {
  const { candles, now } = slide();
  const rows = candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.volume]);
  assert.equal(evaluateJSetup({ candles5: rows, chainRows: chain, spot: 24560, nowMs: now, live: false }).eligible, false);
  const early = evaluateJSetup({ candles5: rows, chainRows: chain, spot: 24560, nowMs: now - 150_000 });
  assert.notEqual(early.candleTime, candles.at(-1).time);
});

test('too few candles gives a plain waiting answer', () => {
  const r = evaluateJSetup({ candles5: mk([1, 2, 3]).map(c => [c.time, c.open, c.high, c.low, c.close, 1]), chainRows: [], spot: 100, nowMs: Date.now() });
  assert.equal(r.eligible, false); assert.match(r.reasons[0], /Not enough/);
});

test('readTrail says when the closed-candle Supertrend has turned against the trade', () => {
  const { candles, now } = slide();
  const rows = candles.map(c => [c.time, c.open, c.high, c.low, c.close, c.volume]);
  assert.equal(readTrail({ candles5: rows, nowMs: now, side: 'PE' }).flipped, false);
  assert.equal(readTrail({ candles5: rows, nowMs: now, side: 'CE' }).flipped, true);
  assert.equal(readTrail({ candles5: rows.slice(0, 5), nowMs: now, side: 'PE' }), null);
});

import { buildJTicket, jOptionStop } from '../src/engine/jStrategy.js';
import { evaluateJExit, evaluateExit } from '../aws/live/exitSignals.mjs';

const readyPut = { state: 'READY', eligible: true, readings: { rsi: 27 }, plan: { side: 'PE', stop: 24688, signalCandle: 1000, option: { symbol: 'NSE:NIFTY2512324550PE', strike: 24550, optionType: 'PE', ask: 246, bid: 245 } } };

test('J ticket: built only from a READY signal, with a wide broker safety stop', () => {
  assert.equal(buildJTicket({ ...readyPut, state: 'WAITING' }, { spot: 24655 }), null);
  assert.equal(buildJTicket({ ...readyPut, eligible: false }, { spot: 24655 }), null);
  const manual = buildJTicket(readyPut, { automatic: false, spot: 24655 });
  const auto = buildJTicket(readyPut, { automatic: true, spot: 24655 });
  assert.equal(manual.strategyFamily, 'J');
  assert.equal(manual.underlyingStop, 24688);
  assert.equal(manual.setupId, 'J:1000:PE');
  assert.equal(manual.initiatedBy, 'USER');
  assert.equal(auto.initiatedBy, 'MENTOR');
  // 33 index points of risk -> 0.4 x 1.5 x 33 = 19.8 below the buy price
  assert.equal(manual.hardOptionStop, 226.2);
  assert.ok(manual.hardOptionStop > 0 && manual.hardOptionStop < manual.entry);
});

test('J option stop never keeps less than 35% of the buy price and refuses missing numbers', () => {
  assert.equal(jOptionStop({ entry: 200, spot: 24000, stop: 25000 }), 70);
  assert.ok(Number.isNaN(jOptionStop({ entry: 0, spot: 1, stop: 2 })));
  assert.ok(Number.isNaN(jOptionStop({ entry: 200, spot: 5, stop: 5 })));
});

const base = { strategyFamily: 'J', side: 'PE', symbol: 'S', entry: 100, quantity: 65, underlyingStop: 25100, signalCandle: 1000 };
const now = Date.parse('2026-12-17T05:00:00Z');
const quote = nifty => ({ at: new Date(now).toISOString(), optionSymbol: 'S', optionPrice: 110, nifty });

test('J exit: flip on a later closed candle sells; same candle does not; trail only tightens', () => {
  const at = new Date(now).toISOString();
  const trail = (line, candleTime, flipped = false) => ({ jTrail: { line, candleTime, flipped, at } });
  assert.equal(evaluateExit(base, quote(25000), trail(25080, 1300, true), now).exitReason, 'J_SUPERTREND_FLIP');
  assert.equal(evaluateExit(base, quote(25000), trail(25080, 1000, true), now).exitReason, null);
  assert.equal(evaluateExit(base, quote(25000), trail(25050, 1300), now).position.underlyingStop, 25050);
  assert.equal(evaluateExit(base, quote(25000), trail(25190, 1300), now).position.underlyingStop, 25100);
  assert.equal(evaluateExit(base, quote(25100), {}, now).exitReason, 'J_STOP');
  assert.equal(evaluateExit({ ...base, side: 'CE', underlyingStop: 24900 }, quote(24900), {}, now).exitReason, 'J_STOP');
});

test('J exit: no 13-point or Scalp trail fields are ever created, and a stale trail is ignored', () => {
  const stale = { jTrail: { line: 25080, candleTime: 1300, flipped: true, at: new Date(now - 60000).toISOString() } };
  const out = evaluateExit(base, quote(25000), stale, now);
  assert.equal(out.exitReason, null);
  for (const key of ['coreOptionTrailingFloorPnl', 'optionTrailingFloorPnl', 'scalpTrailingFloorR', 'coreTargetIndexTrailStop']) assert.equal(out.position[key], undefined);
  assert.equal(evaluateJExit(base, quote(25000), {}, now).accepted, true);
});
