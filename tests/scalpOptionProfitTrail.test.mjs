import test from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import { readFileSync } from 'node:fs';
import {
  computeScalpOptionTrail,
  isFreshScalpOptionQuote,
  isScalpOptionTrailBreached
} from '../src/engine/scalpOptionTrail.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const entry = 168;
const quantity = 650; // 10 NIFTY lots x 65 at screenshot date

test('option P&L trailing arms on actual +₹8,000 gross profit even if NIFTY bestR is +0.41', () => {
  const trail = computeScalpOptionTrail({
    entryPrice: entry, quantity, peakGrossPnl: 8000
  });
  assert.equal(trail.active, true);
  assert.equal(trail.armAtGrossPnl, 3276);
  assert.equal(trail.floorPnl, 4000);
  const now = Date.now();
  const position = {
    strategyFamily: 'SCALP',
    bestR: 0.41,
    optionTrailingActive: trail.active,
    optionTrailingFloorPnl: trail.floorPnl,
    currentUnrealizedPnl: 3500,
    lastOptionQuoteAt: new Date(now).toISOString(),
    quantity
  };
  assert.equal(isScalpOptionTrailBreached(position, now), true);
  assert.equal(isScalpOptionTrailBreached({ ...position, currentUnrealizedPnl: 4100 }, now), false);
  assert.equal(isScalpOptionTrailBreached({ ...position, currentUnrealizedPnl: -11050 }, now), true,
    'A large gap must cause an exit at currently observed gross P&L, never fake a +₹4k fill');
});

test('option trailing floor never retreats after price falls', () => {
  const first = computeScalpOptionTrail({ entryPrice: entry, quantity, peakGrossPnl: 8000 });
  const second = computeScalpOptionTrail({
    entryPrice: entry, quantity, peakGrossPnl: 7000, previousFloorPnl: first.floorPnl
  });
  const third = computeScalpOptionTrail({
    entryPrice: entry, quantity, peakGrossPnl: 15000, previousFloorPnl: second.floorPnl
  });
  assert.equal(second.floorPnl, 4000);
  assert.equal(third.floorPnl, 7500);
  assert.equal(computeScalpOptionTrail({
    entryPrice: entry, quantity, peakGrossPnl: 500, previousFloorPnl: 4000
  }).floorPnl, 4000);
});

test('small option gains do not arm the trail before the 3% threshold', () => {
  assert.equal(computeScalpOptionTrail({ entryPrice: entry, quantity, peakGrossPnl: 3275 }).active, false);
  assert.equal(computeScalpOptionTrail({ entryPrice: entry, quantity, peakGrossPnl: 3276 }).floorPnl, 1638);
  assert.equal(computeScalpOptionTrail({ entryPrice: 0, quantity, peakGrossPnl: 8000 }).active, false);
  assert.equal(computeScalpOptionTrail({ entryPrice: entry, quantity: 0, peakGrossPnl: 8000 }).active, false);
});

test('never auto-exit an option position using stale, absent or index-only data', () => {
  const now = Date.parse('2026-11-20T04:20:00Z');
  const valid = {
    strategyFamily: 'SCALP',
    optionTrailingActive: true,
    optionTrailingFloorPnl: 4000,
    currentUnrealizedPnl: 2000,
    lastOptionQuoteAt: new Date(now - 2000).toISOString(),
    quantity: 650
  };
  assert.ok(isFreshScalpOptionQuote(valid, now));
  assert.ok(isScalpOptionTrailBreached(valid, now));
  assert.equal(isScalpOptionTrailBreached({ ...valid, lastOptionQuoteAt: null }, now), false);
  assert.equal(isScalpOptionTrailBreached({ ...valid, lastOptionQuoteAt: new Date(now - 15000).toISOString() }, now), false);
  assert.equal(isScalpOptionTrailBreached({ ...valid, optionTrailingActive: false }, now), false);
  assert.equal(isScalpOptionTrailBreached({ ...valid, strategyFamily: 'CORE' }, now), false);
  assert.equal(isScalpOptionTrailBreached({ ...valid, quantity: 0 }, now), false);
});

test('integration keeps the index-R trail, stop, target and 12m time limit independent', () => {
  const app = read('src/AppV3.jsx');
  const managed = read('src/engine/managedPosition.js');
  assert.match(app, /updateLivePosition/);
  assert.match(managed, /const trail = scalpTrail\(bestR, current.scalpTrailingFloorR\)/);
  const server = read('aws/live/exitSignals.mjs');
  assert.match(server, /SCALP_TRAILING_STOP/);
  assert.match(server, /isScalpOptionTrailBreached\(next,nowMs\)/);
  assert.match(server, /SCALP_OPTION_PROFIT_TRAIL/);
  assert.match(server, /deriveScalpPositionMentor/);
  assert.match(read('src/engine/positionMentor.js'), /SCALP_TIME_EXIT/);
  assert.match(managed, /computeScalpOptionTrail/);
  assert.match(managed, /lastOptionQuoteAt: hasCurrentOptionQuote/);
  assert.doesNotMatch(app, /isScalpOptionTrailBreached|reasonCode: 'SCALP_TIME_EXIT'|closedBy: 'MENTOR'/);
  assert.doesNotMatch(app, /StockScanner|StockPaperPosition/);
});

test('What matters now remains readable and appears ahead of position-metric grid', () => {
  const panel = read('src/components/LivePositionPanel.jsx');
  const css = read('src/scalp-profit-protection-v56.css');
  postcss.parse(css, { from: 'src/scalp-profit-protection-v56.css' });
  assert.ok(panel.indexOf('position-guidance position-guidance-compact') <
    panel.indexOf('<div className="position-essential-grid">'));
  assert.match(panel, /scalp-option-trail-indicator/);
  assert.match(css, /\.position-guidance\.position-guidance-compact\.wait/);
  assert.match(css, /background: #392d1b !important/);
  assert.match(css, /color: #fff3d8 !important/);
  const main = read('src/main.jsx');
  assert.ok(main.indexOf('scalp-profit-protection-v56.css') >
    main.indexOf('view-mode-menu-v55.css'));
  assert.match(read('public/sw.js'), /index-options-mentor-pwa-v75-chart-pills/);
});

test('looser profit rule arms at +6% and keeps 70% of the best profit; the standard rule is unchanged', async () => {
  const { updateLivePosition } = await import('../src/engine/managedPosition.js');
  const base = computeScalpOptionTrail({ entryPrice: 100, quantity: 100, peakGrossPnl: 400 });
  assert.equal(base.active, true);
  assert.equal(base.floorPnl, 200);
  const loose = { armPct: 0.06, keepRatio: 0.7 };
  assert.equal(computeScalpOptionTrail({ entryPrice: 100, quantity: 100, peakGrossPnl: 400, ...loose }).active, false, '+4% is below the 6% start');
  const armed = computeScalpOptionTrail({ entryPrice: 100, quantity: 100, peakGrossPnl: 1000, ...loose });
  assert.equal(armed.active, true);
  assert.equal(armed.armAtGrossPnl, 600);
  assert.equal(armed.floorPnl, 700);
  const position = { strategyFamily: 'SCALP', side: 'CE', entry: 100, quantity: 100, currentPrice: 100,
    underlyingEntry: 26000, underlyingStop: 25994, peakUnrealizedPnl: 0, trailStyle: 'LOOSE' };
  // +0.6R on NIFTY and +4% on the option: the standard ladder would already protect +0.5R; the loose version holds on.
  const held = updateLivePosition(position, 104, 26003.6, null, new Date().toISOString());
  assert.equal(held.scalpTrailingActive, false);
  assert.equal(held.optionTrailingActive, false);
  const standard = updateLivePosition({ ...position, trailStyle: undefined }, 104, 26003.6, null, new Date().toISOString());
  assert.equal(standard.scalpTrailingActive, true);
  assert.equal(standard.optionTrailingActive, true);
  const later = updateLivePosition(position, 110, 26004, null, new Date().toISOString());
  assert.equal(later.optionTrailingActive, true);
  assert.equal(later.optionTrailingFloorPnl, 700);
  assert.match(later.optionTrailPolicy, /looser profit rule/);
});

test('early profit lock: at +1.5% the stop moves to 0.5% below the buy price; +3% hands over to the normal rule; other trades are unchanged', async () => {
  const { updateLivePosition } = await import('../src/engine/managedPosition.js');
  const { computeEarlyLockFloor, isScalpOptionTrailBreached } = await import('../src/engine/scalpOptionTrail.js');
  assert.equal(computeEarlyLockFloor({ entryPrice: 100, quantity: 100, peakGrossPnl: 100 }).active, false, '+1% is below the 1.5% start');
  const armed = computeEarlyLockFloor({ entryPrice: 100, quantity: 100, peakGrossPnl: 150 });
  assert.equal(armed.active, true);
  assert.equal(armed.floorPnl, -50, '0.5% of 10,000 below the buy price');
  const position = { strategyFamily: 'SCALP', side: 'CE', entry: 100, quantity: 100, currentPrice: 100,
    underlyingEntry: 26000, underlyingStop: 25900, peakUnrealizedPnl: 0, trailStyle: 'EARLY_LOCK' };
  const now = new Date().toISOString();
  const early = updateLivePosition(position, 101.6, 26001, null, now);
  assert.equal(early.optionTrailingActive, true);
  assert.equal(Math.round(early.optionTrailingFloorPnl), -50);
  assert.match(early.optionTrailPolicy, /early profit lock/);
  const fell = updateLivePosition({ ...early, lastOptionQuoteAt: now }, 99.4, 26000, null, now);
  assert.equal(Math.round(fell.optionTrailingFloorPnl), -50, 'the floor never goes down');
  assert.equal(isScalpOptionTrailBreached({ ...fell, lastOptionQuoteAt: now, currentUnrealizedPnl: -60 }), true);
  assert.equal(isScalpOptionTrailBreached({ ...fell, lastOptionQuoteAt: now, currentUnrealizedPnl: -40 }), false);
  const handed = updateLivePosition({ ...early, lastOptionQuoteAt: now }, 104, 26001, null, now);
  assert.equal(Math.round(handed.optionTrailingFloorPnl), 200, 'from +3% the normal 50% rule takes over');
  const plain = updateLivePosition({ ...position, trailStyle: undefined }, 101.6, 26001, null, now);
  assert.equal(plain.optionTrailingActive, false, 'the standard rule does not start before +3%');
});
