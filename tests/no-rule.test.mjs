import test from 'node:test';
import assert from 'node:assert/strict';
import { pickNoRule, pickBoth } from '../src/engine/noRuleStrategy.js';

const row = (strike, type, bid, ask, extra = {}) => ({ symbol: `NSE:NIFTY26DEC${strike}${type}`, strike_price: strike, option_type: type, ltp: (bid + ask) / 2, bid, ask, ...extra });
const chain = [row(25350, 'CE', 120, 121), row(25400, 'CE', 90, 91), row(25450, 'CE', 60, 61), row(25350, 'PE', 40, 41), row(25400, 'PE', 62, 63), row(25450, 'PE', 90, 91)];

test('picks the strike nearest the Nifty price on each side', () => {
  const both = pickBoth(chain, 25392);
  assert.equal(both.CE.strike, 25400); assert.equal(both.PE.strike, 25400);
  assert.equal(both.CE.optionType, 'CE'); assert.equal(both.PE.symbol, 'NSE:NIFTY26DEC25400PE');
  assert.equal(pickNoRule(chain, 'CE', 25440).strike, 25450);
});
test('a tie goes to the lower strike, every time', () => {
  assert.equal(pickNoRule(chain, 'CE', 25375).strike, 25350);
  assert.equal(pickNoRule([...chain].reverse(), 'CE', 25375).strike, 25350);
});
test('a strike with no real bid and ask is never picked', () => {
  const rows = [row(25400, 'CE', 0, 91), row(25450, 'CE', 60, 0), row(25350, 'CE', 120, 121)];
  assert.equal(pickNoRule(rows, 'CE', 25400).strike, 25350);
  assert.equal(pickNoRule([row(25400, 'CE', 0, 0)], 'CE', 25400), null);
});
test('crossed quotes and bad input give no pick', () => {
  assert.equal(pickNoRule([row(25400, 'CE', 95, 90)], 'CE', 25400), null);
  assert.equal(pickNoRule(null, 'CE', 25400), null);
  assert.equal(pickNoRule(chain, 'CE', NaN), null);
  assert.deepEqual(pickBoth([], 25400), { CE: null, PE: null });
});
