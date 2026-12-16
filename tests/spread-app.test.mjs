import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filterJournal, strategyFilters, strategyKey, tradeTag, tradeLabel } from '../src/services/journalFilters.js';
import { buildCohortAnalysis, explainTrade } from '../src/services/researchAnalysis.js';
import { strategyName } from '../src/services/desktopViews.js';
import { exitReasonText } from '../src/services/serverTradeAlerts.js';
import { headline, ruleRows, signed, spreadFrom, spreadName } from '../src/services/spreadView.js';

// Fake data only: no order is ever sent by anything in this file.
const spread = { id: 'practice:S1', strategyFamily: 'SPREAD', strategyTier: 'SPREAD', strategyTierLabel: 'Spread', serverPractice: true, mode: 'PAPER',
  spreadKind: 'BULL_CALL_SPREAD', symbol: 'A / B', quantity: 130, lots: 2, entry: 40, exit: 70, pnl: 3900, maxLoss: 40, maxProfit: 60, breakEven: 24540,
  closedAt: '2026-12-07T09:00:00Z', openedAt: '2026-12-07T05:00:00Z', status: 'CLOSED', exitReason: 'SPREAD_TARGET' };
const scalp = { id: 'x1', strategyFamily: 'SCALP', pnl: 10, closedAt: '2026-12-07T09:00:00Z' };
const core = { id: 'x2', strategyFamily: 'CORE', pnl: -5, closedAt: '2026-12-07T09:00:00Z' };

test('the Spread filter shows only Spread trades and the others never include them', () => {
  const rows = [spread, scalp, core];
  assert.deepEqual(filterJournal(rows, { strategy: 'spread' }).map(r => r.id), ['practice:S1']);
  assert.deepEqual(filterJournal(rows, { strategy: 'scalp' }).map(r => r.id), ['x1']);
  assert.deepEqual(filterJournal(rows, { strategy: 'core' }).map(r => r.id), ['x2']);
  assert.equal(strategyKey(spread), 'spread');
  assert.equal(tradeTag(spread), 'spread');
  assert.match(tradeLabel(spread), /Spread/);
  assert.equal(strategyName(spread), 'Spread');
});

test('the Trade Archive has no Spread filter, the Journal does', () => {
  assert.ok(strategyFilters(false).some(([key]) => key === 'spread'));
  assert.ok(!strategyFilters(true).some(([key]) => key === 'spread'));
  const views = readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(views, /filter\(row=>!archive\|\|\(!isSpreadRecord\(row\)&&!isJRecord\(row\)\)\)/);
  assert.match(readFileSync(new URL('../src/components/DesktopJournal.jsx', import.meta.url), 'utf8'), /!archive && <option value="spread">/);
});

test('Positions has a third Spread tab and Spread never counts as 13-point or Scalp', () => {
  const views = readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(views, /setSlot\('spread'\)\}>Spread · /);
  assert.match(views, /todaysPositions\(everyRecord, rangeNow\)/);
  assert.match(readFileSync(new URL('../src/components/SpreadCard.jsx', import.meta.url), 'utf8'), /SELL BOTH LEGS/);
});

test('Analysis gives Spread its own group, away from Server practice', () => {
  const groups = buildCohortAnalysis([spread, scalp]);
  const found = groups.find(g => g.id === 'spread');
  assert.equal(found.trades.length, 1);
  assert.ok(!groups.find(g => g.id === 'server_practice')?.trades.some(t => t.id === spread.id));
  assert.match(explainTrade(spread).reasons.join(' '), /net cost, ₹5,200/);
  assert.ok(!buildCohortAnalysis([scalp]).some(g => g.id === 'spread'));
});

test('exit wording and the status headline are plain', () => {
  assert.match(exitReasonText('SPREAD_STOP'), /half the net cost/);
  assert.match(exitReasonText('SPREAD_TARGET'), /60%/);
  assert.equal(signed(-12.5), '−₹12.5');
  assert.equal(headline(null, []), 'Waiting for the server’s first reading');
  assert.equal(headline({ state: 'READY', eligible: true, kind: 'BEAR_PUT_SPREAD' }, []), 'Ready · Bear put spread');
  assert.equal(spreadName('BULL_CALL_SPREAD'), 'Bull call spread');
  assert.equal(headline({ state: 'NO_TRADE' }, [{}]), 'Spread trade open');
  const rows = ruleRows({ rules: { direction: true, location: false, confirmation: null, oiVeto: true } });
  assert.deepEqual(rows.map(r => r.state), ['pass', 'wait', 'unknown', 'pass']);
  assert.equal(spreadFrom({}), null);
  assert.deepEqual(spreadFrom({ spread: { open: [1] } }).open, [1]);
});

test('Settings has a practice-only Spread switch with no Real switch', () => {
  const src = readFileSync(new URL('../src/components/EntryFilters.jsx', import.meta.url), 'utf8');
  assert.match(src, /'practice-settings', 'spreadAutoOpen'/);
  assert.ok(!/'settings', 'spreadAutoOpen'/.test(src));
});

test('alerts: the first reading is silent, then a new Spread opening and closing each tell once', async () => {
  const { spreadAlerts } = await import('../src/services/serverTradeAlerts.js');
  const live = { id: 'S1', kind: 'BEAR_PUT_SPREAD', lots: 5, entry: 40 };
  const done = { ...live, pnl: -650, reason: 'SPREAD_STOP' };
  let step = spreadAlerts(null, { open: [], closedToday: [] }); assert.deepEqual(step.alerts, []);
  step = spreadAlerts(step.seen, { open: [live], closedToday: [] }); assert.match(step.alerts[0].text, /SPREAD OPENED: Bear put spread, 5 lots/);
  step = spreadAlerts(step.seen, { open: [live], closedToday: [] }); assert.deepEqual(step.alerts, []);
  step = spreadAlerts(step.seen, { open: [], closedToday: [done] }); assert.equal(step.alerts.length, 1);
  assert.match(step.alerts[0].text, /SPREAD CLOSED: Bear put spread\. Combined result −₹650 before charges\. Why: Spread stop reached/);
  step = spreadAlerts(step.seen, { open: [], closedToday: [done] }); assert.deepEqual(step.alerts, []);
  // an app opened after the trade closed says nothing about it
  assert.deepEqual(spreadAlerts(spreadAlerts(null, { open: [], closedToday: [done] }).seen, { open: [], closedToday: [done] }).alerts, []);
  // closed between two readings: it still tells once (the close)
  const quick = spreadAlerts(new Set(), { open: [], closedToday: [done] }); assert.equal(quick.alerts.length, 1);
});

test('closed practice-version copies show in All and under Versions, never in Practice', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(source, /const isVersion = trade => Boolean\(trade\?\.paperVariant\)/);
  assert.match(source, /closedMine = closedToday\.filter\(trade => !isVersion\(trade\)\)/);
  assert.match(source, /const slotRows = \(moneyFilter==='versions' \? closedVersions : moneyFilter==='all' \? closedToday : closedMine\)/);
  assert.match(source, /const summary = positionsSummary\(closedToday, pf, spreadClosed\)/);
  const card = readFileSync(new URL('../src/components/History.jsx', import.meta.url), 'utf8');
  assert.match(card, /trade\.paperVariant \|\| isServerPractice\(trade\) \? versionName\(trade\)/);
});

test('the Journal lists version copies in All and under their own Versions chip; Positions lists them in All too', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(source, /mineRows=everyRow\.filter\(r=>!isVersion\(r\)\), versionRows=everyRow\.filter\(isVersion\)/);
  assert.match(source, /versions:versionRows\.length/);
  assert.match(source, /const rows=money==='versions'\?versionRows:money==='all'\?everyRow:mineRows/);
  assert.match(source, /const withVersions = true/);
});

test('the Positions number counts only the cards the All list shows, so a hidden version trade never leaves a lone 1', async () => {
  const { openTotal } = await import('../src/services/positionsBoard.js');
  const status = { positions: [], variants: [{ key: 'scalp-every', name: 'Scalp · every setup', positions: [{ id: 'v1', state: 'MANAGING', strategy: 'SCALP' }] }] };
  assert.equal(openTotal(status, false), 0);
  assert.equal(openTotal(status, true), 1);
  const view = (await import('node:fs')).readFileSync(new URL('../src/components/FyersReferenceViews.jsx', import.meta.url), 'utf8');
  assert.match(view, /all: groups\.real\.length\+groups\.paper\.filter\(t=>withVersions\|\|!t\.variant\)\.length/);
});
