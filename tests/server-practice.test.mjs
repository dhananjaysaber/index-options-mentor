import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPracticeBuy, practiceCall, priceView, startPriceLogin } from '../src/services/serverPractice.js';
import { tradeSource, sourceName, moneyType, tradeLabel, totalGroup, filterJournal } from '../src/services/journalFilters.js';
import { buildCohortAnalysis, researchRecorder } from '../src/services/researchAnalysis.js';

const answer = (body, ok = true) => Promise.resolve({ ok, json: async () => body });
const shown = { symbol: 'NSE:NIFTY26DEC25000CE', quantity: 75, buyPrice: 101 };
const practiceTrade = (extra = {}) => ({ id: 'practice:1', mode: 'PAPER', executionMode: 'SERVER_PRACTICE', serverPractice: true, brokerOrderPlaced: false, initiatedBy: 'MENTOR', strategy: 'CORE', symbol: shown.symbol, entry: 100, exit: 110, quantity: 75, pnl: 750, openedAt: '2026-11-30T05:00:00.000Z', closedAt: '2026-11-30T05:30:00.000Z', ...extra });

test('a practice tap asks only for a practice buy', async () => {
  const urls = [];
  const tap = createPracticeBuy({ uuid: () => 'id-12345678', fetcher: url => { urls.push(url); return answer({ practice: true, order: { state: 'MANAGING' } }); } });
  const result = await tap('CORE', shown, 20000);
  assert.deepEqual(urls, ['/api/orders/practice-buy']);
  assert.equal(result.kind, 'done');
  assert.match(result.message, /Practice/);
});

test('repeated practice taps send one request', async () => {
  let sent = 0, release;
  const tap = createPracticeBuy({ uuid: () => 'id', now: () => 1000, fetcher: () => { sent += 1; return new Promise(done => { release = () => done({ ok: true, json: async () => ({ practice: true, order: { state: 'MANAGING' } }) }); }); } });
  const first = tap('CORE', shown, 20000);
  assert.equal((await tap('CORE', shown, 20000)).kind, 'ignored');
  release(); await first;
  assert.equal((await tap('CORE', shown, 20000)).kind, 'ignored');
  assert.equal(sent, 1);
});

test('practice helpers cannot be used to reach a real order request', async () => {
  let sent = 0;
  for (const action of ['buy', 'exit', 'settings', 'preview']) await assert.rejects(practiceCall(() => { sent += 1; return answer({ practice: true }); }, action, {}));
  assert.equal(sent, 0);
  await assert.rejects(practiceCall(() => answer({ order: { state: 'MANAGING' } }), 'practice-buy', {}));
});

test('practice screen and service never name a real order request', () => {
  const text = readFileSync(new URL('../src/components/ServerPracticePanel.jsx', import.meta.url), 'utf8') + readFileSync(new URL('../src/services/serverPractice.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /\/api\/orders\/(buy|exit|settings|preview)\b/);
  assert.doesNotMatch(text, /'(buy|exit|settings|preview)'\s*,\s*\{/);
  assert.doesNotMatch(text, /createOneTapBuy/);
});

test('only a FYERS sign-in page is opened for live prices', async () => {
  const good = 'https://api-t1.fyers.in/api/v3/generate-authcode?client_id=AB12-100';
  assert.equal(await startPriceLogin(() => answer({ priceLoginUrl: good })), good);
  for (const bad of ['https://evil.example/api/v3/generate-authcode?x=1', 'http://api-t1.fyers.in/api/v3/generate-authcode?x=1', 'https://api-t1.fyers.in.evil.example/api/v3/generate-authcode?x=1', undefined]) {
    await assert.rejects(startPriceLogin(() => answer({ priceLoginUrl: bad })), /not recognised/);
  }
});

test('the price button is green only while prices arrive', () => {
  const at = text => Date.parse(text);
  const monday = at('2026-11-30T11:00:00+05:30');
  assert.equal(priceView({ kind: 'on' }, monday).tone, 'green');
  assert.equal(priceView({ kind: 'off' }, monday).tone, 'red');
  for (const closed of ['2026-11-29T11:00:00+05:30', '2026-11-30T09:14:59+05:30', '2026-11-30T15:30:00+05:30']) assert.equal(priceView({ kind: 'off' }, at(closed)).tone, 'grey');
  for (const kind of ['checking', 'old', 'unknown']) assert.notEqual(priceView({ kind, message: 'x' }, monday).tone, 'green');
});

test('server practice has its own journal label, total and group', () => {
  const trade = practiceTrade();
  assert.equal(tradeSource(trade), 'serverPractice');
  assert.equal(sourceName(trade), 'Server practice');
  assert.equal(moneyType(trade), 'Practice');
  assert.match(tradeLabel(trade), /Server practice/);
  assert.equal(totalGroup(trade), 'serverPractice');
  assert.equal(researchRecorder(trade), null);
  assert.equal(filterJournal([trade], { source: 'serverPractice' }).length, 1);
  for (const source of ['auto', 'manual', 'researchA', 'researchB', 'legacy']) assert.equal(filterJournal([trade], { source }).length, 0);
});

test('server practice results are not mixed into other research groups', () => {
  const rows = buildCohortAnalysis([practiceTrade()]);
  assert.deepEqual(rows.filter(row => row.count || row.trades?.length).map(row => row.id), ['server_practice']);
  assert.ok(!buildCohortAnalysis([]).some(row => row.id === 'server_practice'));
});
