import test from 'node:test';
import assert from 'node:assert/strict';

// A fake phone: localStorage refuses any single save over LIMIT characters; no IndexedDB (so the fallback paths run).
function setup(limit) {
  const store = new Map();
  globalThis.localStorage = {
    get length() { return store.size; },
    key: i => [...store.keys()][i] ?? null,
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => { if (String(v).length > limit.value) throw new Error('QuotaExceededError'); store.set(k, String(v)); },
    removeItem: k => { store.delete(k); }
  };
  const events = [];
  globalThis.window = { dispatchEvent: e => events.push(e.type), addEventListener() {}, setInterval() { return 0; }, localStorage };
  globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  return { store, events };
}

test('a refused save is named, and the warning clears once saving works again', async () => {
  const limit = { value: 1000 };
  setup(limit);
  const mod = await import('../src/services/tradingStorage.js?a');
  assert.equal(mod.tradingStorageStatus().cacheBlocked, false);
  mod.writeTradingJson('index-options-mentor-shadow-research-v1', { rows: 'y'.repeat(5000) });
  let status = mod.tradingStorageStatus();
  assert.equal(status.cacheBlocked, true);
  assert.equal(status.lastRefused.key, 'index-options-mentor-shadow-research-v1');
  assert.ok(status.lastRefused.kb >= 9);
  assert.equal(mod.retestCache(), false, 'still refused: warning stays');
  assert.equal(mod.tradingStorageStatus().cacheBlocked, true);
  limit.value = 10_000_000;
  assert.equal(mod.retestCache(), true);
  status = mod.tradingStorageStatus();
  assert.equal(status.cacheBlocked, false);
  assert.equal(status.lastRefused, null);
  assert.equal(globalThis.localStorage.getItem('index-options-mentor-cache-probe'), null, 'test data is removed');
});

test('a later refused save switches the warning back on', async () => {
  const limit = { value: 10_000_000 };
  setup(limit);
  const mod = await import('../src/services/tradingStorage.js?b');
  limit.value = 100;
  mod.writeTradingJson('some-key', 'z'.repeat(500));
  assert.equal(mod.tradingStorageStatus().cacheBlocked, true);
  limit.value = 10_000_000;
  mod.retestCache();
  assert.equal(mod.tradingStorageStatus().cacheBlocked, false);
  limit.value = 100;
  mod.writeTradingJson('some-key', 'z'.repeat(500));
  assert.equal(mod.tradingStorageStatus().cacheBlocked, true);
});

test('trade history that is too big for the phone falls back to the latest 80 compact trades, never nothing', async () => {
  const limit = { value: 60_000 };
  const { store } = setup(limit);
  const mod = await import('../src/services/tradingStorage.js?c');
  const trades = Array.from({ length: 300 }, (_, i) => ({ id: 't' + i, closedAt: new Date(2026, 0, 1, 10, i % 60).toISOString(), pnl: i, entrySnapshot: 'e'.repeat(2000), note: 'n'.repeat(100) }));
  mod.writeTradingJson('index-options-mentor-history-v05', trades);
  await new Promise(r => setTimeout(r, 50));
  const saved = JSON.parse(store.get('index-options-mentor-history-v05'));
  assert.equal(saved.length, 80);
  assert.equal('entrySnapshot' in saved[0], false, 'heavy snapshots are not kept in the small cache');
  assert.equal(mod.readTradingJson('index-options-mentor-history-v05', []).length, 300, 'the app still holds all 300 in memory');
});
