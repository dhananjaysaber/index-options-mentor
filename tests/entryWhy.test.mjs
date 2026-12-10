import test from 'node:test';
import assert from 'node:assert/strict';
import { explainEntry } from '../src/services/entryWhy.js';
import { buyBlock } from '../src/services/mainScreenPractice.js';

const rows = [
  { key: 'filterScalpStop', name: 'bigger stop', on: true, state: 'pass', text: 'stop 0.62 ATR · needs 0.5' },
  { key: 'filterScalpVolume', name: 'volume spike', on: true, state: 'fail', text: '0.69x · needs 1.2x' },
  { key: 'filterScalpRetest', name: 'retest first', on: false, state: 'off', would: false, text: 'first break, no retest yet' }
];
const filterWhy = { SCALP: { hasSetup: true, rows, blocked: 'filterScalpVolume', blockedName: 'volume spike', blockedText: '0.69x · needs 1.2x', reason: 'ENTRY_FILTER_VOLUME' } };
const NOW = 1_000_000;
const plan = { available: true, symbol: 'NSE:NIFTY26D1525900PE', lots: 3, quantity: 195, premiumCost: 45990.75 };
const base = { status: { positions: [], money: { mode: 'PAPER' }, settings: { tradeAmount: 50000 }, filterWhy }, statusAt: NOW, preview: { amount: 50000, real: false, trades: { SCALP: plan } }, previewAt: NOW, now: NOW, appTradeOpen: false, strategy: 'SCALP', screen: { ready: true, side: 'PE' }, chosen: false, saved: 50000 };

test('a switched-on filter that fails blocks the button and names the filter', () => {
  const check = buyBlock(base);
  assert.equal(check.blocked, true);
  assert.equal(check.label, 'Blocked by filter');
  assert.match(check.why, /volume spike/);
  const why = explainEntry({ check, status: base.status, strategy: 'SCALP' });
  assert.equal(why.tone, 'bad');
  assert.equal(why.chip, 'NOT ACCEPTED');
  assert.match(why.headline, /Volume spike filter is blocking this buy/);
  assert.match(why.detail, /0\.69x/);
  assert.equal(why.rows.length, 3);
});

test('with every filter passing the buy is accepted and shows the size', () => {
  const ok = { ...base, status: { ...base.status, filterWhy: { SCALP: { ...filterWhy.SCALP, blocked: null } } } };
  const check = buyBlock(ok);
  assert.equal(check.blocked, false);
  const why = explainEntry({ check, status: ok.status, strategy: 'SCALP' });
  assert.equal(why.tone, 'good');
  assert.match(why.detail, /3 lots/);
});

test('no setup yet says waiting and uses the strategy reason', () => {
  const none = { ...base, screen: { ready: false, side: '' } };
  const check = buyBlock(none);
  const why = explainEntry({ check, status: none.status, strategy: 'SCALP', screenReason: 'The 5-minute trend context is not strong enough.' });
  assert.equal(why.tone, 'wait');
  assert.equal(why.headline, 'No setup to buy yet');
  assert.match(why.detail, /5-minute trend/);
});

test('an open trade is shown as open, not as a refusal', () => {
  const held = { strategy: 'SCALP', real: false };
  const why = explainEntry({ check: { blocked: true, label: 'Trade already open', why: 'x' }, status: base.status, strategy: 'SCALP', held });
  assert.equal(why.tone, 'info');
  assert.equal(why.chip, 'TRADE OPEN');
});

test('a filter that is off never blocks, even if it would fail', () => {
  const offOnly = { ...base, status: { ...base.status, filterWhy: { SCALP: { hasSetup: true, rows: [rows[2]], blocked: null } } } };
  assert.equal(buyBlock(offOnly).blocked, false);
});

test('13-point with a manual setup but a failing safety check names the check and shows both safety rows', () => {
  const why = explainEntry({ check: { blocked: true, label: 'Waiting', why: 'Waiting' }, status: base.status, strategy: 'CORE', screenReason: 'Manual research is ready. The current 13-point snapshot will be frozen at entry for later comparison.',
    safety: { dataReady: true, gates: [{ id: 'risk', name: 'Risk and room', passed: false }, { id: 'liquidity', name: 'Option liquidity', passed: true }] } });
  assert.equal(why.tone, 'wait');
  assert.equal(why.headline, 'Waiting for the safety checks');
  assert.match(why.detail, /Risk and room has not\./);
  assert.deepEqual(why.rows.slice(0, 2).map(row => [row.name, row.state, row.tag]), [['Risk and room', 'fail', 'SAFETY'], ['Option liquidity', 'pass', 'SAFETY']]);
});

test('13-point with stale market data says so', () => {
  const why = explainEntry({ check: { blocked: true, label: 'Waiting', why: 'Waiting' }, status: base.status, strategy: 'CORE', screenReason: 'Manual research is ready.', safety: { dataReady: false, gates: [] } });
  assert.equal(why.headline, 'Waiting for fresh market data');
});

test('13-point with no manual setup keeps the strategy reason', () => {
  const why = explainEntry({ check: { blocked: true, label: 'Waiting', why: 'Waiting' }, status: base.status, strategy: 'CORE', screenReason: 'Wait until all 13 strategy checks are available.', safety: null });
  assert.equal(why.headline, 'No setup to buy yet');
  assert.match(why.detail, /13 strategy checks/);
});
