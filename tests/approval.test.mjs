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

import { openTrade } from '../src/services/approval.js';
const clean = value => JSON.parse(JSON.stringify(value).replace(/\u2060/g, ''));
const heldPE = { strategy: 'SCALP', real: false, entry: 240.85, lastPrice: 243.52, quantity: 195, stop: 231.7,
  details: { peakUnrealizedPnl: 1072.5, optionTrailingArmAtGrossPnl: 1409, optionTrailingActive: false } };

test('open trade: shows buy, now, stop with the rupee loss, best so far, and that protection has not started', () => {
  const a = clean(scalpApproval({ ev: {}, status, held: heldPE, check: ok, marketDataReady: true }));
  assert.equal(a.state, 'open');
  assert.equal(a.chip, 'TRADE OPEN');
  assert.match(a.headline, /Trade open · now \+₹521 \(\+1\.1%\)/);
  assert.match(a.sub, /Bought ₹240\.85\. Best so far \+₹1,073 \(\+2\.3%\)\./);
  const row = a.reasons.find(r => r.name === 'Profit protection');
  assert.equal(row.kind, 'wait');
  assert.match(row.text, /Not started\. Starts at \+3% \(₹1,409\)\. ₹337 more to go\./);
  const by = Object.fromEntries(a.grid.map(c => [c.label, c.value]));
  assert.equal(by.Buy, '₹240.85'); assert.equal(by.Now, '₹243.52');
  assert.match(by.Stop, /₹231\.70 · −₹1,784/);
  assert.match(by['Best so far'], /\+₹1,073/);
});

test('open trade: when protection is on it says where it sells', () => {
  const held = { ...heldPE, lastPrice: 248.85, details: { peakUnrealizedPnl: 1560, optionTrailingArmAtGrossPnl: 1409, optionTrailingActive: true, optionTrailingFloorPnl: 780 } };
  const a = clean(openTrade(held));
  assert.match(a.sub, /Protection is on\. It sells if profit falls to \+₹780\./);
  assert.equal(a.reasons[0].kind, 'ok');
  assert.equal(a.grid.find(c => c.label === 'Sells at').value, '₹244.85 · +₹780');
});

test('open trade: the early-lock version shows its own stop; the normal row stays not started', () => {
  const held = { ...heldPE, details: { ...heldPE.details, trailStyle: 'EARLY_LOCK', optionTrailingActive: true, optionTrailingFloorPnl: -235 } };
  const a = openTrade(held);
  assert.equal(a.reasons.find(r => r.name === 'Profit protection').kind, 'wait');
  const lock = a.reasons.find(r => r.name === 'Early lock (this version)');
  assert.equal(lock.kind, 'ok');
  assert.match(lock.text, /0\.5% below the buy price/);
  assert.equal(a.grid.find(c => c.label === 'Sells at').danger, true);
});

test('open trade: without prices the old plain wording is kept', () => {
  const a = scalpApproval({ ev: {}, status, held: { strategy: 'SCALP', real: false }, check: ok, marketDataReady: true });
  assert.equal(a.state, 'open');
  assert.match(a.headline, /trade is open/);
});
