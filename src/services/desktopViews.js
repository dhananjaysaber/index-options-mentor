// Wording and grouping for the desktop Journal and Analysis. It only reads saved records.
import { tradeSource, isScalpRecord, isSpreadRecord, isJRecord } from './journalFilters.js';
import { isRealTrade } from './researchAnalysis.js';

// Each box keeps its own totals. Totals are never added across boxes.
export const VIEWS = [
  { id: 'real', name: 'Real money', note: 'Real orders. Kept apart from all practice.', has: t => isRealTrade(t) },
  { id: 'mine', name: 'Practice trades', note: 'Pretend money, same rules as real.', has: t => tradeSource(t) === 'serverPractice' && !t.paperVariant },
  { id: 'variants', name: 'Paper variants', note: 'The same setups tried under each filter version.', has: t => tradeSource(t) === 'serverPractice' && Boolean(t.paperVariant) },
  { id: 'tests', name: 'Background tests', note: 'The app tests ideas by itself. Not your trades.', has: t => tradeSource(t).startsWith('research') },
  { id: 'old', name: 'Older app trades', note: 'Saved before the server took over.', has: t => tradeSource(t) !== 'serverPractice' && !tradeSource(t).startsWith('research') }
];
const viewOf = trade => (isRealTrade(trade) ? 'real' : VIEWS.slice(1).find(view => view.has(trade)).id);
export const rowsFor = (rows, id) => rows.filter(row => viewOf(row) === id);
// Real money has a box only when there is a real trade to show.
export const shownViews = rows => VIEWS.filter(view => view.id !== 'real' || rowsFor(rows, 'real').length);

export const TESTS = [['researchA', 'Score 60+ Test'], ['researchB', 'Score 72+ Test'], ['researchOther', 'Other test · type not saved']];

export function whoBought(trade) {
  if (tradeSource(trade).startsWith('research')) return 'Test';
  const by = String(trade?.initiatedBy || '').toUpperCase();
  const how = String(trade?.entryMethod || '').toUpperCase();
  if (by === 'USER' || how === 'MANUAL') return 'You tapped';
  if (by === 'MENTOR' || how === 'AUTO' || trade?.openedByMentor === true) return 'Auto';
  return 'Not saved';
}

const REASONS = {
  USER_EXIT: 'You tapped Sell', MANUAL_EXIT: 'You tapped Sell', RUNNER_HOLD: 'You tapped Sell', RUNNER_PULLBACK: 'You tapped Sell', APPROACHING_ONE_R: 'You tapped Sell', STRUCTURE_INTACT: 'You tapped Sell',
  SPREAD_TARGET: 'Target reached', SPREAD_STOP: 'Stop loss', SPREAD_STRUCTURE_BROKEN: 'Stop: setup failed', SPREAD_END_OF_DAY: 'End of day', SPREAD_MANUAL_EXIT: 'You sold both legs',
  PRACTICE_STOP: 'Stop loss', BROKER_PROTECTIVE_STOP: 'Stop loss', SCALP_STOP: 'Stop loss', STRUCTURE_INVALIDATED: 'Stop: setup failed',
  PRACTICE_EXIT: 'Sold · detail not saved', BROKER_CONFIRMED_EXIT: 'Sold · detail not saved',
  CORE_OPTION_PROFIT_TRAIL: '13-point profit protection', CORE_TARGET_INDEX_TRAIL: 'Trailing after target', SCALP_OPTION_PROFIT_TRAIL: 'Scalp profit protection',
  SCALP_TRAILING_STOP: 'Scalp trailing stop', PROFIT_PROTECTION_EXIT: 'Profit protection', SCALP_PROFIT_PROTECT: 'Profit protection',
  STRATEGY_DETERIORATION: 'Setup got weaker', STRUCTURE_WEAKENING: 'Setup got weaker', SCALP_WEAKENING: 'Setup got weaker', SCALP_CONTEXT_EXIT: 'Market picture changed',
  STRUCTURAL_TARGET_REACHED: 'Target reached', TARGET_REACHED: 'Target reached', SCALP_TARGET: 'Target reached', TARGET_APPROACHING: 'Near target', RESEARCH_1_5R_EXIT: 'Test target reached',
  END_OF_DAY: 'End-of-day sell', SESSION_END: 'End-of-day sell', SESSION_EXIT: 'End-of-day sell', RESEARCH_TIME_EXIT: 'Time limit', SCALP_TIME_EXIT: 'Time limit',
  PROTECTION_FAILED: 'Stop could not be set', PROTECTION_LOST: 'Stop was lost', STOP_PART_FILLED: 'Stop partly filled', STOP_NOT_FILLED: 'Stop did not fill',
  CLOSED_OUTSIDE_APP: 'Closed outside the app · check', PART_CLOSED_OUTSIDE_APP: 'Partly closed outside the app · check', PRACTICE_NOT_CLOSED_SAME_DAY: 'Not closed the same day · check', MISSED_CLOSE: 'Missed close'
};
const STOP_CODES = new Set(['PRACTICE_STOP', 'BROKER_PROTECTIVE_STOP', 'SCALP_STOP', 'SPREAD_STOP']);
// App records name this exitReasonCode; server records name it exitReason.
export function closeReason(trade) {
  const code = String(trade?.exitReasonCode || trade?.exitReason || '').trim();
  if (!code) return 'Not saved';
  // A stop that sold at a profit is the trailing stop doing its job, not a loss.
  if (STOP_CODES.has(code) && Number(trade?.pnl ?? trade?.netPnl) > 0) return 'Trailing stop · profit locked';
  if (REASONS[code]) return REASONS[code];
  return /^[A-Z0-9_]+$/.test(code) ? code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ') : code;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// NSE:NIFTY26D0125900CE is the 1 Dec 2026 25900 CE. Anything not understood is shown as saved.
export function optionName(symbol) {
  const text = String(symbol || '');
  const weekly = text.match(/^NSE:NIFTY(\d{2})([1-9OND])(\d{2})(\d{4,6})(CE|PE)$/);
  if (weekly) {
    const month = 'OND'.includes(weekly[2]) ? 10 + 'OND'.indexOf(weekly[2]) : Number(weekly[2]);
    return { name: `NIFTY ${weekly[4]} ${weekly[5]}`, expiry: `${Number(weekly[3])} ${MONTHS[month - 1]} expiry` };
  }
  const monthly = text.match(/^NSE:NIFTY(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4,6})(CE|PE)$/);
  if (monthly) return { name: `NIFTY ${monthly[3]} ${monthly[4]}`, expiry: `${monthly[2].charAt(0)}${monthly[2].slice(1).toLowerCase()} monthly expiry` };
  return { name: text || 'Option not saved', expiry: '' };
}

export const strategyName = trade => (isJRecord(trade) ? 'J Strategy' : isSpreadRecord(trade) ? 'Spread' : isScalpRecord(trade) ? 'Scalp' : '13-point');

// Which version of the rules a trade followed, in plain words. New trades carry the version
// saved at entry. Older trades are named from what was saved; nothing is guessed.
export function versionName(trade) {
  const tags = Array.isArray(trade?.entryFilters) ? trade.entryFilters.filter(tag => typeof tag === 'string' && tag.includes(' · ')) : [];
  // A practice version that adds no extra check (looser profit rule, early profit lock, the stop-fill tests) is tagged
  // "standard" by its entry rules. The server also saves the version's own name, so that name decides the label.
  const saved = typeof trade?.paperVariant === 'string' && trade.paperVariant.includes(' · ') ? trade.paperVariant : '';
  if (tags.length) {
    const [first, ...rest] = tags;
    const name = [first, ...rest.map(tag => tag.split(' · ').slice(1).join(' · '))].join(' + ');
    return saved && /· standard$/.test(name) ? saved : name;
  }
  if (saved) return saved;
  const source = tradeSource(trade);
  if (source.startsWith('research')) return `${strategyName(trade)} · background test`;
  if (whoBought(trade) === 'You tapped') return `${strategyName(trade)} · bought by hand`;
  if (source === 'serverPractice' || isRealTrade(trade)) return `${strategyName(trade)} · standard`;
  return `${strategyName(trade)} · standard (older)`;
}
const READING_NAMES = { entryTime: 'Time at entry', roomPoints: 'Room (points)', stopDistance: 'Stop distance (points)', atr: 'Average candle size', bodyRatio: 'Candle body', pastTrigger: 'Points past the trigger', autoSkipReason: 'Why the automatic buy would skip' };
export function filterReadings(trade) {
  const readings = trade?.entryFilterReadings;
  if (!readings || typeof readings !== 'object') return [];
  return Object.entries(READING_NAMES).filter(([key]) => readings[key] !== undefined && readings[key] !== null)
    .map(([key, label]) => [label, typeof readings[key] === 'number' ? String(Math.round(readings[key] * 100) / 100) : String(readings[key])]);
}

const day = value => new Date(new Date(value).getTime() + 19800000).toISOString().slice(0, 10);
export function inDates(trade, range, now = Date.now()) {
  if (range === 'all') return true;
  const at = new Date(trade?.openedAt || trade?.closedAt || NaN).getTime();
  if (!Number.isFinite(at)) return false;
  if (range === 'today') return day(at) === day(now);
  return day(at) >= day(now - 6 * 86400000);
}
export const isTuesday = trade => new Date(new Date(trade?.openedAt || trade?.closedAt || NaN).getTime() + 19800000).getUTCDay() === 2;
