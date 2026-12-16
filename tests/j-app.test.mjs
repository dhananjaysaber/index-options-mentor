import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isJRecord, strategyKey, strategyFilters, tradeSource, totalGroup, tradeLabel, filterJournal, moneyType } from '../src/services/journalFilters.js';
import { strategyName } from '../src/services/desktopViews.js';
import { classifyTradeCohort } from '../src/services/researchAnalysis.js';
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
  assert.match(rows[2].note, /45 pts below S1/);
  assert.match(rows[3].note, /5 pts below the lower band/);
  assert.equal(headline(signal, []), 'Ready · Put (PE)');
  assert.equal(sideName('CE'), 'Call (CE)');
});

test('a saved J trade shows its four readings at entry', () => {
  const rows = jReadingRows(jTrade);
  assert.deepEqual(rows.map(row => row[0]), ['Supertrend line', 'RSI', 'Yesterday R1 / S1', 'Bollinger upper / lower', 'Starting stop (Nifty)']);
  assert.deepEqual(jReadingRows({}), []);
});

test('J is wired into every page: nav, menu, positions, settings, journal, desktop', () => {
  const app = read('AppV3.jsx');
  assert.match(app, /view === 'jtrade' && <JTradePage\/>/);
  assert.match(app, /label="J Trade"/);
  assert.match(app, /<span>J Trade<\/span>/);
  assert.ok(app.indexOf('label="J Trade"') > app.indexOf('label="Strategies"') && app.indexOf('label="J Trade"') < app.indexOf('Positions {positionCount'));
  assert.doesNotMatch(app.split('premium-mobile-bottom-nav')[1].split('</nav>')[0], /name="settings"/);
  assert.match(read('components/PhoneMenu.jsx'), /All settings[\s\S]*J Strategy settings/);
  const views = read('components/FyersReferenceViews.jsx');
  assert.match(views, /setSlot\('j'\)/);
  assert.match(views, /fyers-ref-segment-four/);
  assert.match(read('look-gold-v70.css'), /fyers-ref-segment-four\{grid-template-columns:repeat\(4,1fr\)\}/);
  assert.match(read('components/EntryFilters.jsx'), /'jAutoOpen'/);
  assert.match(read('components/DesktopJournal.jsx'), /value="j"/);
  assert.match(read('components/History.jsx'), /strategyKey\(trade\) === 'j'/);
});

test('J can never place a real order: it sells and switches practice auto only', () => {
  const hook = read('hooks/useJStatus.js');
  const actions = [...hook.matchAll(/practiceCall\(fetcher, '([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(actions.sort(), ['practice-exit', 'practice-settings', 'practice-status']);
  assert.doesNotMatch(hook + read('components/JTradePage.jsx') + read('components/JCard.jsx'), /serverCall|'buy'|practice-buy|real-money/);
});
