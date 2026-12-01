import test from 'node:test';
import assert from 'node:assert/strict';
import { limitEstimate, loadMaxLots, maxLotsText, readMaxLots, saveMaxLots, savedMaxLots } from '../src/services/maxLots.js';
import { plainReason } from '../src/services/oneTapBuy.js';

function server(reply) {
  const calls = [];
  return { calls, fetcher: async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { ok: true, json: async () => ({ practice: true, ...reply }) }; } };
}

test('blank means no separate limit, and anything unclear is refused, never read as blank', () => {
  assert.deepEqual(readMaxLots(''), { ok: true, value: null });
  assert.deepEqual(readMaxLots('   '), { ok: true, value: null });
  for (const [text, value] of [['1', 1], ['7', 7], [' 25 ', 25]]) assert.deepEqual(readMaxLots(text), { ok: true, value });
  for (const text of ['0', '-3', '2.5', '5 lots', 'ten', '1e3', '0x10', '+4', '9'.repeat(30)]) assert.deepEqual(readMaxLots(text), { ok: false }, text);
});

test('an older server that reports no value is never shown as "no limit"', () => {
  assert.deepEqual(savedMaxLots({ tradeAmount: 30000 }), { known: false, value: null });
  assert.deepEqual(savedMaxLots({ maxLots: null }), { known: true, value: null });
  assert.deepEqual(savedMaxLots({ maxLots: 4 }), { known: true, value: 4 });
  assert.deepEqual(savedMaxLots(undefined), { known: false, value: null });
});

test('saving sends only the lot limit and needs the server to confirm that value', async () => {
  for (const value of [6, null]) {
    const good = server({ settings: { maxLots: value } });
    assert.equal(await saveMaxLots(good.fetcher, value), value);
    assert.deepEqual(good.calls, [['/api/orders/practice-settings', { settings: { maxLots: value } }]]);
  }
  for (const settings of [{}, { maxLots: 5 }, { maxLots: null }]) await assert.rejects(saveMaxLots(server({ settings }).fetcher, 6));
});

test('reading asks only for practice status', async () => {
  const good = server({ practiceStatus: { settings: { maxLots: 3 } } });
  assert.deepEqual(await loadMaxLots(good.fetcher), { known: true, value: 3 });
  assert.deepEqual(good.calls, [['/api/orders/practice-status', {}]]);
});

test('the on-screen estimate never shows more than the maximum', () => {
  const sizing = { lots: 6, quantity: 390, premiumCost: 39000 };
  assert.deepEqual(limitEstimate(sizing, 2, 65), { lots: 2, quantity: 130, premiumCost: 13000 });
  for (const none of [null, undefined, 6, 9]) assert.equal(limitEstimate(sizing, none, 65), sizing);
});

test('plain wording', () => {
  assert.equal(maxLotsText(null), 'no separate lot limit');
  assert.equal(maxLotsText(1), 'at most 1 lot');
  assert.equal(maxLotsText(8), 'at most 8 lots');
  assert.match(plainReason('MAX_LOTS_CHANGED_LOOK_AGAIN'), /Maximum lots changed/);
});
