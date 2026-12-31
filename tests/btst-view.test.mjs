import test from 'node:test';
import assert from 'node:assert/strict';
import { btstFrom } from '../src/services/btstView.js';

const at = (h, m) => new Date(`2026-12-30T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).getTime();
const status = (marks = {}, extra = {}) => ({ btst: { lots: 2, lotSize: 65, nifty: 25400.5, problem: null, marks, open: [], history: [], ...extra } });

test('no BTST part in the server status means no page data, never a guess', () => {
  assert.equal(btstFrom({}, at(10, 0)), null);
  assert.equal(btstFrom(undefined, at(10, 0)), null);
});
test('a waiting mark shows the option, the marked price, the buy price and the live price', () => {
  const view = btstFrom(status({ CE: { symbol: 'NSE:NIFTY26D3025550CE', price: 60, trigger: 90, state: 'WAITING', now: 71.4, expiry: '31-12-2026' } }), at(10, 0));
  assert.deepEqual([view.marks.CE.name, view.marks.CE.price, view.marks.CE.trigger, view.marks.CE.now, view.marks.CE.bought, view.marks.CE.done], ['NIFTY 25550 CE', 60, 90, 71.4, false, false]);
  assert.equal(view.expiry, 'Expiry 31 Dec'); assert.equal(view.lots, 2); assert.equal(view.lotSize, 65);
});
test('bought, and bought then stopped, show as done for the day', () => {
  const bought = btstFrom(status({ CE: { symbol: 'NSE:NIFTY26D3025550CE', price: 60, trigger: 90, state: 'BOUGHT' } }), at(11, 0)).marks.CE;
  assert.equal(bought.bought, true); assert.equal(bought.done, true);
  const stopped = btstFrom(status({ CE: { symbol: 'NSE:NIFTY26D3025550CE', price: 60, trigger: 90, state: 'BOUGHT', stopped: true } }), at(11, 0)).marks.CE;
  assert.equal(stopped.bought, false); assert.equal(stopped.stopped, true); assert.equal(stopped.done, true);
});
test('before 9:35 a missing mark shows as waiting; after it, as no mark today', () => {
  assert.equal(btstFrom(status({}), at(9, 10)).marks.CE, null);
  assert.equal(btstFrom(status({}), at(9, 34)).marks.PE, null);
  assert.match(btstFrom(status({}), at(9, 36)).marks.PE.skipped, /No price/);
});
test('a skipped side carries the server reason', () => {
  assert.equal(btstFrom(status({ PE: { state: 'SKIPPED', reason: 'No option priced 50 to 75 near 62.5' } }), at(10, 0)).marks.PE.skipped, 'No option priced 50 to 75 near 62.5');
});
test('history rows get plain reasons', () => {
  const rows = btstFrom(status({}, { history: [{ id: 'a', exitReason: 'BTST_STOP_HIT' }, { id: 'b', exitReason: 'BTST_NEXT_DAY_EXIT' }, { id: 'c', exitReason: 'BTST_MANUAL_EXIT' }] }), at(10, 0)).history.map(r => r.reason);
  assert.deepEqual(rows, ['stop hit', 'sold 9:25 am', 'sold by you']);
});
test('open trades are told they sell tomorrow at 9:25 am', () => {
  assert.equal(btstFrom(status({}, { open: [{ id: 'x' }] }), at(10, 0)).open[0].sellsAt, 'tomorrow 9:25 am');
});
test('selling is open unless the server says the market is closed, and a trade keeps its last price and whether it is live', () => {
  assert.equal(btstFrom(status({}), at(10, 0)).canTrade, true);
  assert.equal(btstFrom(status({}, { canTrade: false }), at(20, 0)).canTrade, false);
  const open = btstFrom(status({}, { canTrade: false, open: [{ id: 'x', lastPrice: 71.85, priceIsLive: false, priceAt: '2026-12-31T09:59:00Z' }] }), at(20, 0)).open[0];
  assert.deepEqual([open.lastPrice, open.priceIsLive], [71.85, false]);
});
