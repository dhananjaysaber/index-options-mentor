// The Paper / Real switch in the app. Made-up replies only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allowReal, chooseMoney, combine, previewFor, readTrading, sellTrade } from '../src/services/moneyMode.js';
import { tradeAlerts } from '../src/services/serverTradeAlerts.js';

const money = (mode, extra = {}) => ({ mode, realAvailable: true, realOpen: false, paperOpen: false, ...extra });
const practiceSide = (state, positions = []) => ({ money: state, settings: { tradeAmount: 30000, scalpAutoOpen: true }, positions, closedToday: [], attentionRequired: null });
const realSide = (state, positions = []) => ({ money: state, settings: { tradeAmount: 20000, scalpAutoOpen: false }, positions, closedToday: [], attentionRequired: null, partSales: [] });

function server(replies) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const action = url.split('/').at(-1);
    calls.push([action, init.method || 'GET', init.body ? JSON.parse(init.body) : null]);
    const reply = replies[action];
    return { ok: !reply.status, status: reply.status || 200, json: async () => reply };
  };
  return { calls, fetcher };
}

test('a locked server with nothing real open is never asked for the real side', async () => {
  const locked = money('PAPER', { realAvailable: false });
  const fake = server({ 'practice-status': { practice: true, practiceStatus: practiceSide(locked) } });
  const status = await readTrading(fake.fetcher);
  assert.deepEqual(fake.calls.map(call => call[0]), ['practice-status']);
  assert.equal(status.settings.tradeAmount, 30000);
});

test('on Real the real settings and trades are shown, each marked with its money', async () => {
  const fake = server({ 'practice-status': { practice: true, practiceStatus: practiceSide(money('REAL')) },
    status: realSide(money('REAL'), [{ id: 'r', state: 'MANAGING' }, { id: 'plan', state: 'PREPARED' }]) });
  const status = await readTrading(fake.fetcher);
  assert.deepEqual([status.settings.tradeAmount, status.positions.map(t => [t.id, t.real])], [20000, [['r', true]]]);
});

test('a real trade still shows on Paper, and a missing real report is never filled from practice', () => {
  const status = combine(practiceSide(money('PAPER', { realOpen: true })), realSide(money('PAPER', { realOpen: true }), [{ id: 'r', state: 'MANAGING' }]));
  assert.deepEqual([status.settings.tradeAmount, status.positions.map(t => t.real)], [30000, [true]]);
  assert.throws(() => combine(practiceSide(money('REAL')), null), /Nothing can be bought/);
});

test('prices and sales go to the matching money only', async () => {
  const fake = server({ preview: { preview: { trades: {} } }, 'practice-preview': { practice: true, preview: { trades: {} } }, exit: { order: {} }, 'practice-exit': { practice: true, order: {} } });
  await previewFor(fake.fetcher, true, 30000); await previewFor(fake.fetcher, false, 30000);
  await sellTrade(fake.fetcher, { id: 'r', real: true }); await sellTrade(fake.fetcher, { id: 'p', real: false });
  assert.deepEqual(fake.calls.map(call => call[0]), ['preview', 'practice-preview', 'exit', 'practice-exit']);
});

test('the change counts only when the server confirms it, and sends nothing but the choice', async () => {
  const good = server({ 'money-mode': { money: money('REAL') } });
  await chooseMoney(good.fetcher, 'REAL');
  assert.deepEqual(good.calls, [['money-mode', 'POST', { mode: 'REAL' }]]);
  await assert.rejects(chooseMoney(server({ 'money-mode': { money: money('PAPER') } }).fetcher, 'REAL'), /not confirmed/);
  await assert.rejects(chooseMoney(server({ 'money-mode': { status: 409, reason: 'REAL_MONEY_LOCKED' } }).fetcher, 'REAL'), /locked on your server/);
});

test('alerts say which money was used', () => {
  const trade = real => ({ id: String(real), strategy: 'SCALP', symbol: 'NSE:X', quantity: 65, entry: 100, real });
  const first = tradeAlerts(null, { positions: [], closedToday: [] });
  const texts = tradeAlerts(first.seen, { positions: [trade(true), trade(false)], closedToday: [] }).alerts.map(a => a.text);
  assert.match(texts[0], /^REAL MONEY BOUGHT/); assert.match(texts[1], /^Practice BOUGHT/);
});

test('the Allow real money button is confirmed only by the server\'s own answer', async () => {
  const yes = server({ 'real-money-allow': { ok: true, money: money('PAPER', { allowedToday: true, canAllow: true }) } });
  assert.equal((await allowReal(yes.fetcher, true)).allowedToday, true);
  assert.deepEqual(yes.calls, [['real-money-allow', 'POST', { allow: true }]]);
  const no = server({ 'real-money-allow': { ok: true, money: money('PAPER', { allowedToday: false, canAllow: true }) } });
  await assert.rejects(allowReal(no.fetcher, true), /not confirmed/);
});
