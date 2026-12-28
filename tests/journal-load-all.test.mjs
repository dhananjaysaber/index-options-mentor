import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const { loadAllRemoteTrades } = await import('../src/services/tradeJournal.js');

const make = (from, count) => Array.from({ length: count }, (_, i) => ({ id: `t${from + i}`, closedAt: '2026-12-20T10:00:00Z' }));

test('Load all reads every page of the journal, past 1,000', async () => {
  const original = globalThis.fetch; const urls = [];
  globalThis.fetch = async url => { urls.push(String(url)); const offset = Number(new URL(url, 'https://x.test').searchParams.get('offset') || 0); return Response.json({ ok: true, total: 1230, trades: make(offset, Math.min(500, 1230 - offset)) }); };
  try {
    const seen = [];
    const result = await loadAllRemoteTrades((done, total) => seen.push([done, total]));
    assert.equal(result.trades.length, 1230);
    assert.equal(result.total, 1230);
    assert.equal(new Set(result.trades.map(t => t.id)).size, 1230);
    assert.equal(urls.length, 3);
    assert.deepEqual(seen.at(-1), [1230, 1230]);
  } finally { globalThis.fetch = original; }
});

test('a journal that ignores the offset does not loop or repeat trades', async () => {
  const original = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json({ ok: true, trades: make(0, 500) }); };
  try {
    const result = await loadAllRemoteTrades();
    assert.equal(calls, 2);
    assert.equal(result.trades.length, 500);
  } finally { globalThis.fetch = original; }
});
