import test from 'node:test';
import assert from 'node:assert/strict';
import { openedBy, sourceName } from '../src/services/journalFilters.js';

test('the Journal says who opened a trade in current words', () => {
  assert.equal(openedBy({ initiatedBy: 'USER' }), 'Opened by you');
  assert.equal(openedBy({ initiatedBy: 'MENTOR' }), 'Opened automatically');
  assert.equal(openedBy({ initiatedBy: 'MENTOR', practiceSource: 'SERVER_PRACTICE', serverPractice: true }) .startsWith('Opened'), true);
  assert.ok(!/MENTOR/.test(openedBy({ initiatedBy: 'MENTOR' })));
  assert.ok(sourceName({}).length > 0);
});
