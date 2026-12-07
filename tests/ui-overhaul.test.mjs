import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('the Journal, Archive and Analysis pages no longer carry their own tabs', () => {
  assert.doesNotMatch(read('src/AppV3.jsx'), /JournalTabs/);
  assert.doesNotMatch(read('src/components/FyersReferenceViews.jsx'), /JournalTabs/);
});

test('Real money is one toggle and never says Paper', () => {
  const toggle = read('src/components/MoneySwitch.jsx');
  assert.match(toggle, /role="switch"/);
  assert.match(toggle, /Turn real money ON for today\?/);
  assert.doesNotMatch(toggle, /Paper/);
  assert.match(toggle, /allow\(true\)[\s\S]*choose\('REAL'\)/);
  assert.match(toggle, /server\.allow\(false\)/);
  const panel = read('src/components/LiveOrderPanel.jsx');
  assert.doesNotMatch(panel, /Paper/);
  assert.doesNotMatch(panel, /AutoToggle title/);
});

test('Practice no longer repeats the notes that the top card already gives', () => {
  const practice = read('src/components/ServerPracticePanel.jsx');
  assert.doesNotMatch(practice, /No order is sent to FYERS\./);
  assert.doesNotMatch(practice, /Automatic buying amount on your server/);
  assert.doesNotMatch(practice, /Maximum lots on your server/);
});

test('Positions has a desktop table with Sell last, and the phone menu links the shared Settings sections', () => {
  const board = read('src/components/PositionsBoard.jsx');
  assert.match(board, /<th>Money<\/th><th>Rules followed<\/th><th>Option<\/th><th>Qty<\/th><th>Bought<\/th><th>Now<\/th><th>Stop<\/th><th>Result<\/th><th>Sell<\/th>/);
  const menu = read('src/components/PhoneMenu.jsx');
  for (const id of ['settings-amount', 'settings-more']) assert.match(menu, new RegExp(`setting\\('${id}'`));
  // Trade Journal moved from the bottom bar into the menu (Strategies took its place).
  assert.match(menu, /'Trade Journal'/);
  // Nothing the bottom bar already has is repeated in the menu.
  for (const dup of ["'core'", "'scalp'", "'position'", "setting('start'"]) assert.ok(!menu.includes(dup.startsWith('setting') ? dup : `item(${dup}`) && !menu.includes(`page(${dup}`), dup);
  for (const id of ['settings-practice', 'settings-filters', 'settings-real']) assert.doesNotMatch(menu, new RegExp(`setting\\('${id}'`));
  assert.match(read('src/components/TerminalSettings.css'), /grid-template-columns: 320px/);
});

test('the Practice tab is shaped like Real money: hero, slim check, slim buy header', () => {
  const practice = read('src/components/ServerPracticePanel.jsx');
  assert.match(practice, /className="pr-hero"/);
  assert.match(practice, /className="pr-head"/);
  assert.doesNotMatch(practice, /tm-practice-auto/);
  assert.doesNotMatch(read('src/components/ExecutionConnectionPanel.jsx'), /paper trades/);
});

test('the Practice | Real switch, the gear and the red Real-trade chip are in the header', () => {
  const app = read('src/AppV3.jsx');
  assert.match(app, /<SettingsMoneySwitch seg \/>/);
  assert.match(app, /aria-label="Settings for this mode"/);
  assert.match(app, /Real trade open · tap/);
  assert.match(app, /'mode-real' : 'mode-practice'/);
  const money = read('src/components/MoneySwitch.jsx');
  assert.match(money, /Turn real money ON for today\?/);
  assert.match(money, /if \(!on\) \{ setProblem\(''\); setAsking\(true\); \}/);
});

test('Positions lists every open trade, marks each Practice or Real, and the chips only narrow it', () => {
  const board = read('src/components/PositionsBoard.jsx');
  assert.match(board, /filter === 'all' \|\| filter === 'real' \? groups\.real : \[\]/);
  assert.doesNotMatch(board, /money\?\.mode === 'REAL' \? \[\]/);
  const app = read('src/AppV3.jsx');
  assert.match(app, /const tradingPage = !\['position', 'history', 'archive', 'analysis', 'archive-analysis'\]\.includes\(view\)/);
});

test('each mode gear screen holds only that mode', () => {
  const screen = read('src/components/SettingsScreen.jsx');
  assert.match(screen, /'mode-practice'/);
  assert.match(screen, /'mode-real'/);
  const css = read('src/components/SettingsPhone.css');
  assert.match(css, /data-section="mode-practice"\] #settings-real/);
  assert.match(css, /data-section="mode-real"\] \.ms-hero/);
});

test('the Positions button counts every card the Positions screen lists', async () => {
  const { boardGroups, openTotal } = await import('../src/services/positionsBoard.js');
  const status = { positions: [{ id: 'a', state: 'MANAGING' }], variants: [{ key: 'v1', name: 'Scalp · standard', positions: [{ id: 'b' }] }, { key: 'v2', name: 'Scalp · bigger stop', positions: [{ id: 'c' }] }] };
  const groups = boardGroups(status);
  assert.equal(openTotal(status), groups.real.length + groups.paper.length);
  assert.equal(openTotal(status), 3);
  assert.equal(openTotal(undefined), 0);
});
