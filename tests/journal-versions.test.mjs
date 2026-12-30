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
  assert.deepEqual(VIEWS.map(view => view.name), ['Real money', 'Practice trades', 'Paper variants', 'Background tests', 'Older app trades']);
});

test('a paper variant trade is listed in its own box, not with your practice trades', async () => {
  const { rowsFor } = await import('../src/services/desktopViews.js');
  const mine = { id: 'practice:a', serverPractice: true, executionMode: 'SERVER_PRACTICE', mode: 'PAPER', strategyFamily: 'SCALP' };
  const variant = { ...mine, id: 'practice:b', paperVariant: 'Scalp · bigger stop' };
  assert.deepEqual(rowsFor([mine, variant], 'mine').map(t => t.id), ['practice:a']);
  assert.deepEqual(rowsFor([mine, variant], 'variants').map(t => t.id), ['practice:b']);
});

test('a practice version with no extra check shows its own name, not "standard"', () => {
  const base = { strategyFamily: 'SCALP', serverPractice: true, entryFilters: ['Scalp · standard'] };
  assert.equal(versionName({ ...base, paperVariant: 'Scalp · looser profit rule' }), 'Scalp · looser profit rule');
  assert.equal(versionName({ ...base, paperVariant: 'Scalp · early profit lock' }), 'Scalp · early profit lock');
  assert.equal(versionName({ ...base, paperVariant: 'Scalp · wider gap + quicker fallback' }), 'Scalp · wider gap + quicker fallback');
  assert.equal(versionName({ ...base, paperVariant: 'Scalp · standard' }), 'Scalp · standard');
  assert.equal(versionName({ strategyFamily: 'SCALP', entryFilters: ['Scalp · late-day cutoff'], paperVariant: 'Scalp · late-day cutoff' }), 'Scalp · late-day cutoff');
  assert.equal(versionName({ ...base, entryFilters: undefined, paperVariant: 'Scalp · looser profit rule' }), 'Scalp · looser profit rule');
});
