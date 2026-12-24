import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isJRecord, strategyKey, strategyFilters, tradeSource, totalGroup, tradeLabel, filterJournal, moneyType } from '../src/services/journalFilters.js';
import { strategyName } from '../src/services/desktopViews.js';
import { classifyTradeCohort } from '../src/services/researchAnalysis.js';
import { strategyName as strategyNameFor } from '../src/services/mainScreenPractice.js';
import { jFrom, meterRows, headline, ageText, jReadingRows, sideName } from '../src/services/jView.js';

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
const jTrade = { id: 'practice:j-1', strategyFamily: 'J', strategyTier: 'J', strategyTierLabel: 'J Strategy', mode: 'PAPER', executionMode: 'SERVER_PRACTICE', serverPractice: true, side: 'PE', pnl: 120,
  jStop: 24688, jReadings: { supertrend: { line: 24688, dir: -1 }, rsi: 27.1, pivots: { r1: 24790, s1: 24700 }, bollinger: { upper: 24800, lower: 24660, middle: 24730 } } };
const scalp = { strategyFamily: 'SCALP', strategyTier: 'SCALP', mode: 'PAPER', executionMode: 'SERVER_PRACTICE' };
const core = { strategyFamily: 'CORE', strategyTier: 'FULL', mode: 'PAPER', executionMode: 'SERVER_PRACTICE' };

test('a J record is only J, never 13-point, Scalp or Spread', () => {
  assert.equal(isJRecord(jTrade), true);
  for (const other of [scalp, core]) assert.equal(isJRecord(other), false);
  assert.equal(strategyKey(jTrade), 'j');
  assert.equal(strategyKey(scalp), 'scalp');
  assert.equal(strategyKey(core), 'core');
  assert.equal(strategyName(jTrade), 'J Strategy');
  assert.equal(classifyTradeCohort(jTrade), 'j');
  assert.notEqual(classifyTradeCohort(scalp), 'j');
});

test('J is server practice, pretend money, with its own label and totals group', () => {
  assert.equal(tradeSource(jTrade), 'serverPractice');
  assert.equal(totalGroup(jTrade), 'serverPractice');
  assert.equal(moneyType(jTrade), 'Practice');
  assert.equal(tradeLabel(jTrade), 'J Strategy · Server practice');
});

test('the Journal has a J filter and the Trade Archive does not; the filter picks only J', () => {
  assert.ok(strategyFilters(false).some(([key, label]) => key === 'j' && label === 'J Strategy'));
  assert.ok(!strategyFilters(true).some(([key]) => key === 'j'));
  const rows = filterJournal([jTrade, scalp, core], { strategy: 'j' });
  assert.deepEqual(rows, [jTrade]);
  assert.equal(filterJournal([jTrade, scalp, core], { strategy: 'scalp' }).length, 1);
});

test('the status reader keeps only what the page needs and never invents a missing reading', () => {
  assert.equal(jFrom(null), null);
  assert.equal(jFrom({}), null);
  const j = jFrom({ j: { settings: { jAutoOpen: false }, signal: null, open: [], closedToday: [] } });
  assert.equal(j.settings.jAutoOpen, false);
  assert.equal(ageText(null), 'age not known');
  assert.equal(ageText(7), '7 s old');
  assert.equal(headline(null, []), 'Waiting for the server’s first reading');
  const rows = meterRows(null);
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row.state === 'unknown' && row.dot == null));
});

test('the four meters follow the leading side and the server’s own pass flags', () => {
  const signal = { side: 'PE', score: 4, state: 'READY', eligible: true, close: 24655,
    readings: { supertrend: { line: 24688, dir: -1 }, rsi: 27, pivots: { r1: 24790, s1: 24700 }, bollinger: { upper: 24800, lower: 24660 } },
    put: { checks: [{ id: 'supertrend', pass: true }, { id: 'rsi', pass: true }, { id: 'pivot', pass: true }, { id: 'band', pass: true }] } };
  const rows = meterRows(signal);
  assert.deepEqual(rows.map(row => row.state), ['pass', 'pass', 'pass', 'pass']);
  assert.equal(rows[2].name, 'Pivot S1');
  assert.deepEqual(rows.map(row => row.tagText), ['PASS', 'PASS', 'PASS', 'PASS']);
  assert.deepEqual(rows.map(row => row.fill), [100, 100, 100, 100]);
  assert.equal(rows[0].hue, 'red');
  assert.match(rows[2].capL, /Last close 24,655/);
  assert.match(rows[2].capR, /S1 24,700/);
  assert.match(rows[3].capR, /lower 24,660/);
  assert.equal(headline(signal, []), 'Ready · Put (PE)');
});

test('a card that has not passed says how far it still has to go', () => {
  // Same numbers as the live screen on 17 Dec 09:57: put side, RSI 30.4, close 25,475.
  const signal = { side: 'PE', score: 2, state: 'WAITING', close: 25475,
    readings: { supertrend: { line: 25617, dir: -1 }, rsi: 30.4, pivots: { r1: 25819, s1: 25576 }, bollinger: { upper: 25750, lower: 25460 } },
    put: { checks: [{ id: 'supertrend', pass: true }, { id: 'rsi', pass: false }, { id: 'pivot', pass: true }, { id: 'band', pass: false }] } };
  const rows = meterRows(signal);
  assert.equal(rows[1].tagText, '0.4 AWAY');
  assert.equal(rows[3].tagText, '15 PTS AWAY');
  assert.equal(rows[0].tagText, 'PASS');
  assert.ok(rows[1].fill > 90 && rows[1].fill < 100);
  assert.ok(rows[3].fill > 70 && rows[3].fill < 100);
  assert.equal(headline(signal, []), 'Waiting · 2 of 4 agree');
  assert.equal(sideName('CE'), 'Call (CE)');
});

test('a saved J trade shows its four readings at entry', () => {
  const rows = jReadingRows(jTrade);
  assert.deepEqual(rows.map(row => row[0]), ['Supertrend line', 'RSI', 'Yesterday R1 / S1', 'Bollinger upper / lower', 'Starting stop (Nifty)']);
  assert.deepEqual(jReadingRows({}), []);
});

test('J is wired into every page: nav, menu, positions, settings, journal, desktop', () => {
  const app = read('AppV3.jsx');
  assert.match(app, /view === 'jtrade' && <JTradePage server={server}\/>/);
  const nav = read('components/BottomNav.jsx');
  assert.match(app, /onJ=\{\(\) => navigate\('jtrade'\)\}/);
  assert.match(nav, /'J Trade'/);
  assert.ok(nav.indexOf("'J Trade'") > nav.indexOf("'Strategies'") && nav.indexOf("'J Trade'") < nav.indexOf("'Positions'"));
  assert.doesNotMatch(nav, /name="settings"/);
  assert.match(read('components/PhoneMenu.jsx'), /All settings[\s\S]*J Strategy settings/);
  const views = read('components/FyersReferenceViews.jsx');
  assert.match(views, /DAY_ROWS\.map\(/);
  assert.match(read('services/positionsDay.js'), /\['j', 'J'\]/);   // the J tab comes from the same list as the day table
  assert.match(views, /fyers-ref-segment-five/);
  assert.match(read('components/PositionsDay.css'), /fyers-ref-segment-five\{grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(read('components/EntryFilters.jsx'), /'jAutoOpen'/);
  assert.match(read('components/DesktopJournal.jsx'), /value="j"/);
  assert.match(read('components/History.jsx'), /strategyKey\(trade\) === 'j'/);
});

test('J uses only the same server paths as 13-point and Scalp: the one-tap buy, the sell, and the auto switch', () => {
  const hook = read('hooks/useJStatus.js');
  const actions = [...hook.matchAll(/practiceCall\(fetcher, '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(actions.sort(), ['practice-exit', 'practice-settings', 'practice-status']);
  const page = read('components/JTradePage.jsx');
  assert.deepEqual([...page.matchAll(/serverCall\(.*?, '([^']+)', \{/g)].map(match => match[1]), ['settings']);
  assert.match(page, /server\.buy\('J', screen\)/);
  assert.match(page, /server\.check\('J', screen\)/);
  assert.match(page, /server\.sell\(serverHeld\)/);
  assert.doesNotMatch(page, /'exit'|'buy'|real-money-allow|money-mode/);
});

test('J real trades are named and filed as J everywhere a server trade is shown', () => {
  assert.equal(strategyNameFor('J'), 'J Strategy');
  assert.equal(strategyNameFor('CORE'), '13-point');
  assert.equal(strategyNameFor('SCALP'), 'Scalp');
  const real = { strategyFamily: 'J', mode: 'LIVE', executionMode: 'REAL' };
  assert.equal(strategyKey(real), 'j');
  assert.equal(moneyType(real), 'Real money');
  assert.equal(tradeLabel(real), 'J Strategy · Real trade');
  assert.match(read('hooks/useServerPractice.js'), /\['CORE', 'SCALP', 'J'\]/);
  assert.match(read('components/MoneySwitch.jsx'), /'J Strategy'/);
  assert.match(read('components/FyersReferenceViews.jsx'), /jReal\.map\(trade=><ServerTradeCard/);
});

test('a real J trade is Real money, auto or manual, never server practice, and never in the J practice analysis row', async () => {
  const { buildCohortAnalysis } = await import('../src/services/researchAnalysis.js');
  const auto = { id: 'r1', strategyFamily: 'J', mode: 'LIVE', executionMode: 'REAL', entryMethod: 'AUTO', status: 'CLOSED', pnl: 100, closedAt: '2026-12-17T05:00:00Z' };
  const hand = { ...auto, id: 'r2', entryMethod: 'MANUAL' };
  assert.equal(tradeSource(auto), 'auto'); assert.equal(tradeSource(hand), 'manual');
  assert.equal(totalGroup(auto), 'real');
  const rows = buildCohortAnalysis([auto, hand, jTrade]);
  assert.equal(rows.find(row => row.id === 'j').trades.length, 1);
  assert.equal(rows.find(row => row.id === 'real').trades.length, 2);
});
