import test from 'node:test';
import assert from 'node:assert/strict';
import { versionName, filterReadings, VIEWS } from '../src/services/desktopViews.js';

test('a new trade shows the rules saved at entry', () => {
  assert.equal(versionName({ strategyFamily: 'SCALP', entryFilters: ['Scalp · standard'] }), 'Scalp · standard');
  assert.equal(versionName({ strategyFamily: 'SCALP', entryFilters: ['Scalp · bigger stop', 'Scalp · strong candle'] }), 'Scalp · bigger stop + strong candle');
  assert.equal(versionName({ strategyFamily: 'CORE', entryFilters: ['13-point · room check', '13-point · time blocks'] }), '13-point · room check + time blocks');
});
test('an older trade is named only from what was saved', () => {
  assert.match(versionName({ strategyFamily: 'SCALP', initiatedBy: 'USER' }), /^Scalp · bought by hand$/);
  assert.match(versionName({ strategyFamily: 'SCALP', initiatedBy: 'MENTOR' }), /^Scalp · standard/);
  assert.ok(versionName({}).length > 0);
});
test('filter readings are shown in plain words and ignore anything missing', () => {
  assert.deepEqual(filterReadings({}), []);
  assert.deepEqual(filterReadings({ entryFilterReadings: { bodyRatio: 0.7123, minBodyRatio: 0.6 } }), [['Candle body', '0.71']]);
});
test('the journal boxes use friendly names', () => {
  assert.deepEqual(VIEWS.map(view => view.name), ['Real money', 'Practice trades', 'Background tests', 'Older app trades']);
});
