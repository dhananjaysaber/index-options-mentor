import test from 'node:test';
import assert from 'node:assert/strict';

function fakeStorage() {
  const map = new Map();
  return { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) };
}

async function load() {
  globalThis.localStorage = fakeStorage();
  const events = [];
  let calls = 0;
  let status = 200;
  globalThis.window = {
    location: { origin: 'https://app.test' },
    dispatchEvent: e => events.push(e),
    fetch: async () => { calls += 1; return new Response(JSON.stringify(status === 200 ? { ok: true, n: calls } : { detail: 'Too many requests. Please try again later.' }), { status }); }
  };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  const mod = await import('../src/services/fyersRequestGuard.js?' + Math.random());
  mod.installFyersRequestGuard();
  return { mod, events, calls: () => calls, setStatus: s => { status = s; }, fetch: p => window.fetch('/api/fyers/' + p) };
}

test('the app stays under its per-minute FYERS budget, shared by every tab', async () => {
  const { mod } = await load();
  const storage = globalThis.localStorage;
  const limit = 5;
  const t = 1_000_000;
  for (let i = 0; i < limit; i += 1) assert.equal(mod.takeRequestBudget(t + i, limit, storage), true);
  assert.equal(mod.takeRequestBudget(t + 10, limit, storage), false, 'the sixth request in the minute is held back');
  assert.equal(mod.takeRequestBudget(t + 61000, limit, storage), true, 'a minute later the allowance is back');
  assert.ok(mod.FYERS_BUDGET_PER_MINUTE <= 240, 'always well under 500 a minute');
  assert.equal(mod.takeRequestBudget(t, 1, { getItem() { throw new Error('blocked'); }, setItem() {} }), true, 'broken storage never stops trading data');
});

test('one FYERS refusal pauses only that route for 30 seconds; the quote stream is not stopped', async () => {
  const h = await load();
  h.setStatus(429);
  const first = await h.fetch('mentor-snapshot?a=1');
  assert.equal(first.status, 429);
  const calls = h.calls();
  const second = await h.fetch('mentor-snapshot?a=2');
  assert.equal(second.status, 429);
  assert.equal(h.calls(), calls, 'no second request reaches FYERS during the pause');
  h.setStatus(200);
  const quote = await h.fetch('quote?symbol=NSE:NIFTY50-INDEX');
  assert.equal(quote.status, 200, 'other routes keep working after a single refusal');
});

test('three refusals in five minutes pause every FYERS request for 10 minutes, in every tab', async () => {
  const h = await load();
  h.setStatus(429);
  for (const path of ['quote?symbol=a', 'history?x=1', 'option-chain?x=1']) await h.fetch(path);
  const calls = h.calls();
  const stored = JSON.parse(globalThis.localStorage.getItem('iom-fyers-data-cooldown-v1'));
  assert.equal(stored.kind, 'burst');
  assert.ok(stored.until - Date.now() > 9 * 60000 && stored.until - Date.now() <= 10 * 60000 + 1000);
  h.setStatus(200);
  const refused = await h.fetch('mentor-snapshot?z=1');
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /slow down several times/);
  assert.equal(h.calls(), calls, 'nothing is sent to FYERS during the pause');
});
