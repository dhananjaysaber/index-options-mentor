import test from 'node:test';
import assert from 'node:assert/strict';
import { boardGroups, gainOf } from '../src/services/positionsBoard.js';

const status = {
  positions: [
    { id: 'r1', strategy: 'SCALP', state: 'MANAGING', real: true, symbol: 'X', entry: 100, lastPrice: 90, quantity: 65 },
    { id: 'p1', strategy: 'CORE', state: 'MANAGING', real: false, symbol: 'Y' },
    { id: 'p2', strategy: 'CORE', state: 'PREPARED', real: false, symbol: 'Y' }
  ],
  variants: [
    { key: 'scalp-stop', name: 'Scalp · bigger stop', positions: [{ id: 'v1', strategy: 'SCALP', state: 'MANAGING', symbol: 'Z' }] },
    { key: 'core-room', name: '13-point · room check', positions: [] }
  ]
};
test('real trades come first and paper trades are listed below', () => {
  const { real, paper } = boardGroups(status);
  assert.deepEqual(real.map(t => t.id), ['r1']);
  assert.deepEqual(paper.map(t => t.id), ['p1', 'v1']);
  assert.equal(paper[1].real, false);
  assert.equal(paper[1].variant, 'scalp-stop');
});
test('a paper variant can never be shown as real money', () => {
  const { real } = boardGroups({ positions: [], variants: [{ key: 'k', name: 'n', positions: [{ id: 'v', real: true, state: 'MANAGING' }] }] });
  assert.deepEqual(real, []);
});
test('nothing breaks when the server sends no variants', () => {
  assert.deepEqual(boardGroups({ positions: [] }), { real: [], paper: [] });
  assert.deepEqual(boardGroups(null), { real: [], paper: [] });
});
test('profit or loss is quantity times the price change', () => {
  assert.equal(gainOf(status.positions[0]), -650);
  assert.equal(gainOf({ entry: 100 }), null);
});
