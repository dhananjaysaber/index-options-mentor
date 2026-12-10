import test from 'node:test';
import assert from 'node:assert/strict';
import { scalpApproval, coreApproval, stopOnRightSide, moneyRow, lockedWord } from '../src/services/approval.js';

const status = { money: { mode: 'PAPER' } };
const ok = { blocked: false };
const passRow = (id, label) => ({ id, label, pass: true, detail: 'ok' });
const allPass = [passRow('bias', '5m bias'), passRow('trend', 'Trend quality'), passRow('vwap', 'VWAP side'), passRow('impulse', '3m impulse'), passRow('trigger', '3m trigger'), passRow('liquidity', 'Option liquidity'), passRow('time', 'Scalp window')];
const scalpBase = { side: 'PE', spot: 25773.95, trigger: 25748.5, stop: 25780, atr: 17.85, riskPoints: 6.05, extension: 25.45, score: 78, minimumScore: 70, eligible: true, checks: allPass };

test('Scalp: every rule passes -> approved, no reasons', () => {
  const a = scalpApproval({ ev: { ...scalpBase, trigger: 25780, extension: 6 }, status, check: ok, marketDataReady: true });
  assert.equal(a.state, 'approved');
  assert.equal(a.chip, 'APPROVED');
  assert.equal(a.reasons.length, 0);
});

test('Scalp: only the trigger missing -> awaiting with the distance in plain words', () => {
  const ev = { ...scalpBase, eligible: false, score: 63, checks: allPass.map(r => (r.id === 'trigger' ? { ...r, pass: false } : r)) };
  const a = scalpApproval({ ev: { ...ev, score: 78 }, status, check: { blocked: true, label: 'Waiting' }, marketDataReady: true });
  assert.equal(a.state, 'awaiting');
  assert.match(a.reasons[0].text, /Nifty must fall below 25,748\.5\. Now 25,773\.95 · 25\.45 pts away/);
});

test('Scalp: score under 70 and a stop on the wrong side of the price -> not approved, each reason named', () => {
  const ev = { ...scalpBase, eligible: false, score: 65, stop: 25771.29, riskPoints: 2.66, checks: allPass.map(r => (r.id === 'trigger' ? { ...r, pass: false } : r)) };
  const a = scalpApproval({ ev, status, check: { blocked: true, label: 'Waiting' }, marketDataReady: true });
  assert.equal(a.state, 'not');
  const names = a.reasons.map(r => r.name);
  assert.ok(names.includes('Score') && names.includes('Stop') && names.includes('3m trigger'));
  assert.match(a.reasons.find(r => r.name === 'Score').text, /65 · needs 70/);
  assert.match(a.reasons.find(r => r.name === 'Stop').text, /beyond the stop/);
});

test('a PE stop must sit above the price and a CE stop below it', () => {
  assert.equal(stopOnRightSide('PE', 25773.95, 25771.29), false);
  assert.equal(stopOnRightSide('PE', 25773.95, 25780), true);
  assert.equal(stopOnRightSide('CE', 25800, 25790), true);
  assert.equal(stopOnRightSide('CE', 25800, 25810), false);
});

test('an open trade shows only that a trade is open; a filter that blocks is named', () => {
  const open = scalpApproval({ ev: scalpBase, status, held: { strategy: 'SCALP', real: false }, check: { blocked: true, label: 'Trade already open', why: 'x' }, marketDataReady: true });
  assert.equal(open.state, 'open');
  assert.equal(open.chip, 'TRADE OPEN');
  const blocked = scalpApproval({ ev: { ...scalpBase, trigger: 25780, extension: 6 }, status, check: { blocked: true, label: 'Blocked by filter', why: 'x', filter: { blockedName: 'volume spike', blockedText: '0.69x · needs 1.2x' } }, marketDataReady: true });
  assert.equal(blocked.state, 'not');
  assert.match(blocked.reasons[0].name, /Volume spike filter/);
});

const classification = { eligible: false, closeConfirmed: true, retestHeld: true, label: 'Full approval', reason: 'x' };
const snap = { option: { optionType: 'PE' }, decision: { rr: 0.3, score: 74, reasons: ['Market regime failed the mandatory gate.', 'Defined risk & room failed because structural stop is too wide for a fresh entry and reward room is below 1R.'] } };

test('13-point: reward 0.3x risk is not approved and says the rupees', () => {
  const a = coreApproval({ snapshot: snap, classification, status, check: { blocked: true, label: 'Waiting' }, marketDataReady: true, entry: 231.6, stopPremium: 184.65, targetPremium: 245.87, quantity: 195 });
  assert.equal(a.state, 'not');
  assert.match(a.reasons.find(r => r.name === 'Reward vs risk').text, /You risk ₹9,155 to make ₹2,783\. Needs reward ≥ risk/);
  assert.match(a.reasons.find(r => r.name === 'Risk and room').text, /20% of the premium/);
  assert.ok(a.reasons.some(r => r.name === 'Score' && /74 · needs 80/.test(r.text)));
});

test('13-point: only the retest missing is awaiting; fully eligible is approved', () => {
  const snap2 = { option: { optionType: 'PE' }, decision: { rr: 1.5, score: 84, reasons: [] } };
  const waiting = coreApproval({ snapshot: snap2, classification: { ...classification, retestHeld: false }, status, check: { blocked: true, label: 'Waiting' }, marketDataReady: true });
  assert.equal(waiting.state, 'awaiting');
  const approved = coreApproval({ snapshot: snap2, classification: { ...classification, eligible: true }, status, check: ok, marketDataReady: true });
  assert.equal(approved.state, 'approved');
  assert.equal(approved.headline, 'Mentor approves BUY PE');
});

test('risk and reward in rupees; locked button wording', () => {
  const m = moneyRow({ entry: 231.6, stop: 184.65, target: 245.87, quantity: 195 });
  assert.equal(Math.round(m.risk), 9155);
  assert.equal(Math.round(m.reward), 2783);
  assert.equal(m.rr.toFixed(1), '0.3');
  assert.equal(lockedWord({ label: 'Waiting' }), 'Locked · see reasons');
  assert.equal(lockedWord({ label: 'Real is locked' }), 'Real is locked');
});
