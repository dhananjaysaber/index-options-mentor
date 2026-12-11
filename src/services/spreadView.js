// Spread is practice only. These helpers turn the server's Spread status into plain words.
// Nothing here can place an order; selling goes through the practice sell request.
// The server names them BULL_CALL_SPREAD and BEAR_PUT_SPREAD.
export const isBearPut = kind => /BEAR_PUT/.test(String(kind || ''));
export const SPREAD_NAMES = { BULL_CALL_SPREAD: 'Bull call spread', BEAR_PUT_SPREAD: 'Bear put spread' };

export { isSpreadRecord } from './journalFilters.js';

export const spreadName = kind => (/BULL_CALL/.test(String(kind || '')) ? 'Bull call spread' : isBearPut(kind) ? 'Bear put spread' : 'Spread');

export const rupees = value => (value == null || !Number.isFinite(Number(value))) ? '—'
  : (Number(value) < 0 ? '−' : '') + '₹' + Math.abs(Number(value)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const signed = value => (value == null || !Number.isFinite(Number(value))) ? '—'
  : (Number(value) >= 0 ? '+' : '−') + '₹' + Math.abs(Number(value)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const plain = value => (value == null || !Number.isFinite(Number(value))) ? '—' : Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });

// Money the whole trade can lose or make, for one lot count: the server sends per-unit numbers.
export const total = (perUnit, trade) => perUnit == null || !trade?.quantity ? null : Number(perUnit) * Number(trade.quantity);

export function spreadFrom(practiceStatus) {
  const s = practiceStatus?.spread;
  if (!s) return null;
  return { settings: s.settings || {}, signal: s.signal || null, problem: s.problem || '', open: s.open || [], closedToday: s.closedToday || [] };
}

const RULE_NAMES = [['direction', 'Direction', 'Trend and VWAP agree'], ['location', 'Location', 'At previous day high or low, or the opening range'],
  ['confirmation', 'Confirmation', 'Close beyond the level, volume 2x, retest holds'], ['oiVeto', 'Option-data veto', 'Open interest on the side we sell into is not still building']];
export const ruleRows = signal => RULE_NAMES.map(([key, name, text]) => ({ key, name, text, state: signal?.rules?.[key] === true ? 'pass' : signal?.rules?.[key] === false ? 'wait' : 'unknown' }));

export function headline(signal, open) {
  if (open?.length) return 'Spread trade open';
  if (!signal) return 'Waiting for the server’s first reading';
  if (signal.state === 'READY' && signal.eligible) return `Ready · ${spreadName(signal.kind)}`;
  if (signal.state === 'WAITING') return 'Waiting for the rules';
  return 'No trade · sideways or not ready';
}
