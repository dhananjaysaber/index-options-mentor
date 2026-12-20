import test from 'node:test';
import assert from 'node:assert/strict';
import { VERSION_DEFS, FILTER_DEFS, versionOf, applyFilters, sortTrades, scoreboard, dateRange, DEFAULT_FILTERS, activeTotal } from '../src/services/filterSheet.js';
import { VERSION_GROUPS as GUIDE, RETIRED_VERSIONS as RETIRED } from '../src/services/versionsGuide.js';

const t = (over) => ({ id: Math.random(), symbol: 'NSE:NIFTY26D1525850CE', openedAt: '2026-12-11T06:00:00Z', closedAt: '2026-12-11T06:05:00Z', entry: 100, exit: 105, quantity: 100, pnl: 500, rAchieved: 1, paperVariant: 'Scalp · standard', ...over });

// The Filters page keeps the stopped versions too, because their old trades are still in the Journal and still need a name and a scoreboard row.
const RUNNING_NAMES = () => GUIDE.flatMap(g => g.versions.map(v => v.name));
const STOPPED_NAMES = () => RETIRED.flatMap(r => r.names);
test('every version in the Versions guide has a filter-page entry, and the stopped ones keep theirs', () => {
  const guide = GUIDE.flatMap(g => g.versions.map(v => v.key)).sort();
  const live = VERSION_DEFS.filter(v => RUNNING_NAMES().includes(v.label)).map(v => v.key).sort();
  assert.deepEqual(live, guide);
  assert.deepEqual(VERSION_DEFS.filter(v => STOPPED_NAMES().includes(v.label)).length, 8);
  assert.equal(VERSION_DEFS.length, 20);
});
test('guide names equal the saved version names', () => {
  const names = Object.fromEntries(GUIDE.flatMap(g => g.versions.map(v => [v.key, v.name])));
  for (const def of VERSION_DEFS) if (names[def.key]) assert.equal(def.label, names[def.key]);
  assert.deepEqual([...VERSION_DEFS.map(v => v.label)].sort(), [...RUNNING_NAMES(), ...STOPPED_NAMES()].sort());
});
test('every check a version uses exists in the Filter used list', () => {
  const ids = new Set(FILTER_DEFS.map(f => f.id));
  for (const def of VERSION_DEFS) for (const id of def.filters) assert.ok(ids.has(id), `${def.key} uses ${id}`);
  for (const f of FILTER_DEFS) assert.ok(VERSION_DEFS.some(v => v.filters.includes(f.id)), `${f.id} is used by no version`);
});
test('each version label resolves to itself', () => {
  for (const def of VERSION_DEFS) assert.equal(versionOf(t({ paperVariant: def.label })).key, def.key);
  assert.equal(versionOf(t({ paperVariant: undefined })), null);
});
test('Filter used finds every version that uses the check', () => {
  const rows = VERSION_DEFS.map(def => t({ paperVariant: def.label }));
  const got = applyFilters(rows, { ...DEFAULT_FILTERS, check: 'minstop' }).map(r => versionOf(r).key).sort();
  assert.deepEqual(got, ['scalp-full', 'scalp-light', 'scalp-minstop']);
  const room = applyFilters(rows, { ...DEFAULT_FILTERS, check: 'room' }).map(r => versionOf(r).key).sort();
  assert.deepEqual(room, ['core-all', 'core-room']);
  assert.equal(applyFilters(rows, { ...DEFAULT_FILTERS, version: 'scalp-light', check: 'retest' }).length, 0);
});
test('dates use India days', () => {
  const now = Date.parse('2026-12-14T05:00:00Z'); // Mon 14 Dec
  assert.deepEqual(dateRange({ dates: 'today' }, now), ['2026-12-14', '2026-12-14']);
  assert.deepEqual(dateRange({ dates: 'yesterday' }, now), ['2026-12-13', '2026-12-13']);
  assert.deepEqual(dateRange({ dates: 'thisweek' }, now), ['2026-12-14', '2026-12-14']);
  assert.deepEqual(dateRange({ dates: 'lastweek' }, now), ['2026-12-07', '2026-12-13']);
  assert.deepEqual(dateRange({ dates: 'thismonth' }, now), ['2026-12-01', '2026-12-14']);
  const late = t({ openedAt: '2026-12-11T19:00:00Z' }); // 12 Dec 00:30 IST
  assert.equal(applyFilters([late], { ...DEFAULT_FILTERS, dates: 'custom', from: '2026-12-12', to: '2026-12-12' }).length, 1);
});
test('result and strategy filters', () => {
  const rows = [t({ pnl: 10 }), t({ pnl: -10 }), t({ pnl: 0 }), t({ paperVariant: '13-point · standard', pnl: 5 })];
  assert.equal(applyFilters(rows, { ...DEFAULT_FILTERS, result: 'wins' }).length, 2);
  assert.equal(applyFilters(rows, { ...DEFAULT_FILTERS, result: 'losses' }).length, 1);
  assert.equal(applyFilters(rows, { ...DEFAULT_FILTERS, strategy: 'core' }).length, 1);
});
test('sorting', () => {
  const rows = [t({ id: 1, pnl: -300, openedAt: '2026-12-10T06:00:00Z' }), t({ id: 2, pnl: 900, openedAt: '2026-12-11T06:00:00Z' }), t({ id: 3, pnl: 100, openedAt: '2026-12-09T06:00:00Z' })];
  const ids = s => sortTrades(rows, s).map(r => r.id);
  assert.deepEqual(ids('newest'), [2, 1, 3]); assert.deepEqual(ids('oldest'), [3, 1, 2]);
  assert.deepEqual(ids('gain'), [2, 3, 1]); assert.deepEqual(ids('loss'), [1, 3, 2]);
});
test('scoreboard by version, filter and strategy; small samples', () => {
  const rows = [t({ paperVariant: 'Scalp · light stack', pnl: 100 }), t({ paperVariant: 'Scalp · light stack', pnl: -40 }), t({ paperVariant: 'Scalp · minimum stop', pnl: 10 }), t({ paperVariant: '13-point · room check', pnl: 7 })];
  const v = scoreboard(rows, 'version');
  assert.equal(v[0].label, 'Scalp · light stack'); assert.equal(v[0].net, 60); assert.equal(v[0].winPct, 50);
  const f = scoreboard(rows, 'filter');
  assert.equal(f.find(r => r.key === 'minstop').n, 3); // light stack x2 + minimum stop x1
  assert.equal(f.find(r => r.key === 'room').n, 1);
  assert.equal(scoreboard(rows, 'version', { minTrades: 2 }).length, 1);
  assert.deepEqual(scoreboard(rows, 'strategy').map(r => r.key).sort(), ['13-point', 'Scalp']);
});
test('active filter count', () => { assert.equal(activeTotal(DEFAULT_FILTERS), 0); assert.equal(activeTotal({ ...DEFAULT_FILTERS, kind: 'versions', dates: 'today' }), 2); });

test('the Positions summary card counts every kind of trade the filters let through, not only server practice', async () => {
  const { positionsSummary, POSITIONS_DEFAULTS } = await import('../src/services/filterSheet.js');
  const t = (pnl, extra) => ({ pnl, closedAt: '2026-12-16T05:00:00Z', openedAt: '2026-12-16T04:50:00Z', strategyTier: 'SCALP', ...extra });
  const rows = [
    t(-1200, { executionMode: 'LIVE', mode: 'LIVE' }),
    t(1500, { executionMode: 'SERVER_PRACTICE', serverPractice: true }),
    t(-300, { executionMode: 'SERVER_PRACTICE', serverPractice: true }),
    t(900, { executionMode: 'SERVER_PRACTICE', serverPractice: true, paperVariant: 'Scalp · wide gap' }),
    t(-400, { executionMode: 'SERVER_PRACTICE', serverPractice: true, paperVariant: 'Scalp · light stack' }),
  ];
  const spread = [{ pnl: 250 }];
  const all = positionsSummary(rows, { ...POSITIONS_DEFAULTS, kind: 'all' }, spread);
  assert.deepEqual(all, { count: 6, wins: 3, losses: 3, net: 750 });
  assert.deepEqual(positionsSummary(rows, { ...POSITIONS_DEFAULTS, kind: 'real' }, spread), { count: 1, wins: 0, losses: 1, net: -1200 });
  assert.deepEqual(positionsSummary(rows, { ...POSITIONS_DEFAULTS, kind: 'practice' }, spread), { count: 3, wins: 2, losses: 1, net: 1450 });
  assert.deepEqual(positionsSummary(rows, { ...POSITIONS_DEFAULTS, kind: 'versions' }, spread), { count: 2, wins: 1, losses: 1, net: 500 });
  assert.deepEqual(positionsSummary(rows, { ...POSITIONS_DEFAULTS, kind: 'all', result: 'losses' }, spread), { count: 3, wins: 0, losses: 3, net: -1900 });
});
