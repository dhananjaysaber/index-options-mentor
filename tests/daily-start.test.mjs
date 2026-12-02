import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dailySteps } from '../src/services/dailyStart.js';

const MARKET = Date.parse('2026-11-30T11:00:00+05:30'), CLOSED = Date.parse('2026-11-29T21:00:00+05:30');
const fyers = { authenticated: true, verified: true };
const orders = (extra = {}) => ({ realMoneyEnabled: false, exitsAllowed: false, positions: [], tradingLogin: { ready: true, signedInToday: true }, livePrices: { receiving: true }, ...extra });
const practice = (auto = {}) => ({ settings: { mentorAutoOpen: false, scalpAutoOpen: false, ...auto } });
const states = input => dailySteps({ fyers, orders: orders(), practice: practice(), now: MARKET, ...input }).steps.map(row => row.state);

test('all four are done only when each is confirmed', () => {
  assert.deepEqual(states({}), ['done', 'done', 'done', 'done']);
  assert.equal(dailySteps({ fyers, orders: orders(), practice: practice(), now: MARKET }).summary, 'All 4 steps are done.');
});

test('nothing unconfirmed is shown as done', () => {
  assert.deepEqual(states({ fyers: null, orders: null, practice: null }), ['waiting', 'waiting', 'waiting', 'waiting']);
  assert.equal(states({ fyers: { authenticated: true, verified: false } })[0], 'waiting');
  assert.equal(states({ fyers: { authenticated: false } })[0], 'todo');
  assert.equal(states({ orders: orders({ tradingLogin: { ready: true, signedInToday: false } }) })[1], 'todo');
  assert.equal(states({ orders: orders({ waitingForTradingLogin: true }) })[1], 'todo');
  assert.equal(states({ orders: orders({ waitingForTradingLogin: true }) })[3], 'waiting');
  assert.equal(states({ orders: orders({ livePrices: undefined }) })[2], 'waiting');
  assert.equal(states({ practice: null })[3], 'waiting');
});

test('no prices is to do in market hours and waiting when closed', () => {
  const off = orders({ livePrices: { receiving: false } });
  assert.equal(states({ orders: off })[2], 'todo');
  assert.equal(states({ orders: off, now: CLOSED })[2], 'waiting');
});

test('the final check flags real buying, practice auto-buy and server warnings', () => {
  for (const input of [{ orders: orders({ realMoneyEnabled: true }) }, { practice: practice({ scalpAutoOpen: true }) },
    { orders: orders({ attentionRequired: 'X' }) }, { orders: orders({ mayHoldTrade: true, waitingForTradingLogin: true }) },
    { orders: orders({ exitsAllowed: true, positions: [{ state: 'MANAGING' }] }) }]) assert.equal(states(input)[3], 'todo');
});

test('an unlocked server counts as off only while the switch is on Paper', () => {
  const unlocked = mode => orders({ realMoneyEnabled: true, money: { mode } });
  assert.equal(states({ orders: unlocked('PAPER') })[3], 'done');
  for (const mode of ['REAL', null, undefined]) assert.equal(states({ orders: unlocked(mode) })[3], 'todo');
  assert.match(dailySteps({ fyers, orders: unlocked('PAPER'), practice: practice(), now: MARKET }).steps[3].note || JSON.stringify(dailySteps({ fyers, orders: unlocked('PAPER'), practice: practice(), now: MARKET }).steps[3]), /switch is on Paper/);
});

test('each unfinished step offers the matching tap', () => {
  const action = (input, index) => dailySteps({ fyers, orders: orders(), practice: practice(), now: MARKET, ...input }).steps[index].action;
  assert.equal(action({ practice: practice({ mentorAutoOpen: true }) }, 3), 'practice-off');
  assert.equal(action({ orders: orders({ realMoneyEnabled: true }), practice: practice({ mentorAutoOpen: true }) }, 3), 'real');
  assert.equal(action({ orders: orders({ attentionRequired: 'X' }) }, 3), 'real');
  assert.equal(action({ fyers: { authenticated: false } }, 0), 'fyers');
});

test('the only change the checklist can make is turning practice auto-buy off', () => {
  const text = readFileSync(new URL('../src/components/DailyChecklist.jsx', import.meta.url), 'utf8');
  assert.deepEqual([...text.matchAll(/(?:serverCall|practiceCall)\(fetcher, '([a-z-]+)'/g)].map(match => match[1]).sort(), ['practice-settings', 'practice-status', 'status']);
  assert.match(text, /'practice-settings', \{ settings: \{ mentorAutoOpen: false, scalpAutoOpen: false \} \}/);
  assert.doesNotMatch(text, /AutoOpen: true/);
  assert.doesNotMatch(text, /\/api\/orders\/|createOneTapBuy|createPracticeBuy|type="checkbox"/);
});
