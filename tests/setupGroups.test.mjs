import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSetups, groupPnl, resultPercent } from '../src/services/setupGroups.js';

const at = (time, extra = {}) => ({ symbol: 'NSE:NIFTY26D1525650CE', openedAt: `2026-12-11T10:06:${time}+05:30`, paperVariant: 'x', pnl: -100, entry: 200, quantity: 100, ...extra });

test('versions that bought the same option within 15 seconds are one setup', () => {
  const groups = groupSetups([at('33'), at('35'), at('04'), at('33', { symbol: 'NSE:NIFTY26D1525700CE' })]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].items.length, 2);
});
test('your own trades are never grouped', () => {
  const mine = [at('33', { paperVariant: undefined }), at('33', { paperVariant: undefined })];
  assert.equal(groupSetups(mine).length, 2);
});
test('a gap of more than 15 seconds starts a new setup', () => {
  assert.equal(groupSetups([at('00'), at('16')]).length, 2);
  assert.equal(groupSetups([at('00'), at('15')]).length, 1);
});
test('the combined result adds each version, and nothing is lost', () => {
  const items = [at('33', { pnl: -3549 }), at('35', { pnl: -3656.25 })];
  assert.equal(groupPnl(items), -7205.25);
  const all = groupSetups(items).flatMap(group => group.items);
  assert.equal(all.length, 2);
});
test('percent is the result over what was paid, or null', () => {
  assert.equal(Math.round(resultPercent({ entry: 185.1, quantity: 260, pnl: -2366 }) * 10) / 10, -4.9);
  assert.equal(resultPercent({ entry: null, quantity: 260, pnl: 1 }), null);
});
