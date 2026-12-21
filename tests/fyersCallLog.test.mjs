import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFyersCallLog } from '../netlify/functions/lib/fyersCallLog.mjs';

test('the refusal line says which call was refused and how many calls were made in the last minute', () => {
  let t = 1000000;
  const log = makeFyersCallLog(() => t);
  for (let i = 0; i < 3; i++) log.record('/quotes');
  log.record('/history');
  const line = log.refusalLine('/history', { limitScope: 'temporary' });
  assert.equal(line, 'FYERS_REFUSED route=/history scope=temporary callsLastMinute=4 [/quotes=3 /history=1]');
});

test('calls older than one minute are not counted', () => {
  let t = 1000000;
  const log = makeFyersCallLog(() => t);
  log.record('/quotes');
  t += 61000;
  log.record('/history');
  assert.deepEqual(log.lastMinute(), { total: 1, byRoute: { '/history': 1 } });
});

test('the line carries no token or account detail', () => {
  const log = makeFyersCallLog(() => 5);
  log.record('/quotes');
  const line = log.refusalLine('/quotes', { limitScope: null, token: 'secret-abc', accessToken: 'secret-abc' });
  assert.ok(!/secret/.test(line));
  assert.match(line, /scope=unknown/);
});
