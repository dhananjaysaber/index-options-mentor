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

test('Positions has a desktop table with Sell last, and the phone menu links every Settings section', () => {
  const board = read('src/components/PositionsBoard.jsx');
  assert.match(board, /<th>Money<\/th><th>Rules followed<\/th><th>Option<\/th><th>Qty<\/th><th>Bought<\/th><th>Now<\/th><th>Stop<\/th><th>Result<\/th><th>Sell<\/th>/);
  const menu = read('src/components/PhoneMenu.jsx');
  for (const id of ['start', 'settings-amount', 'settings-practice', 'settings-filters', 'settings-real', 'settings-more']) assert.match(menu, new RegExp(`setting\\('${id}'`));
  assert.match(read('src/components/TerminalSettings.css'), /grid-template-columns: 320px/);
});

test('the Practice tab is shaped like Real money: hero, slim check, slim buy header', () => {
  const practice = read('src/components/ServerPracticePanel.jsx');
  assert.match(practice, /className="pr-hero"/);
  assert.match(practice, /className="pr-head"/);
  assert.doesNotMatch(practice, /tm-practice-auto/);
  assert.doesNotMatch(read('src/components/ExecutionConnectionPanel.jsx'), /paper trades/);
});
