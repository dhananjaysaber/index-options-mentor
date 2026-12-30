import test from 'node:test';
import assert from 'node:assert/strict';
import { fundsShortView } from '../src/services/fundsShort.js';

const detail = { symbol: 'NSE:NIFTY26DEC25550CE', lots: 5, lotSize: 65, quantity: 325, price: 118, cost: 38350, reserve: 100, needed: 38450, available: 36000, short: 2450, minLots: 5, maxLots: 6, amount: 32500 };

test('says what was tried, what was needed and what FYERS showed', () => {
  const view = fundsShortView({ fundsShort: { CORE: detail } }, 'CORE');
  assert.equal(view.title, 'Not enough funds for this buy');
  assert.match(view.summary, /13-point wanted to buy 5 lots/);
  assert.deepEqual(view.rows.map(r => r[0]), ['Cost', 'Fee reserve', 'Needed', 'FYERS shows available', 'Short by']);
  assert.equal(view.rows[0][1], '5 × 65 × ₹118.00 = ₹38,350');
  assert.equal(view.rows[4][1], '₹2,450');
});
test('works out the lots that fit and offers the matching fix, never a guessed number', () => {
  const view = fundsShortView({ fundsShort: { CORE: detail } }, 'CORE');
  assert.equal(view.affordable, 4);                       // (36,000 - 100) / (118 x 65) = 4.68
  assert.match(view.steps[0], /Add at least ₹2,500 to your FYERS account/);
  assert.match(view.steps[1], /lower Minimum lots to 4 or less.*4 lots cost ₹30,680/);
  assert.match(view.steps.at(-1), /tries again/);
});
test('when the amount, not the minimum, asked for too much, it says lower the Trade amount', () => {
  const view = fundsShortView({ fundsShort: { SCALP: { ...detail, minLots: null, lots: 6, available: 36000, price: 100, cost: 39000, needed: 39100, short: 3100 } } }, 'SCALP');
  assert.match(view.steps[1], /lower the Trade amount to about ₹32,500.*5 lots/);
});
test('when not even one lot fits it says so', () => {
  const view = fundsShortView({ fundsShort: { CORE: { ...detail, available: 5000, short: 33450 } } }, 'CORE');
  assert.equal(view.affordable, 0);
  assert.match(view.steps[1], /Even one lot costs more/);
});
test('nothing shown without a refusal from the server, or for another strategy', () => {
  assert.equal(fundsShortView({}, 'CORE'), null);
  assert.equal(fundsShortView({ fundsShort: {} }, 'CORE'), null);
  assert.equal(fundsShortView({ fundsShort: { SCALP: detail } }, 'CORE'), null);
});
