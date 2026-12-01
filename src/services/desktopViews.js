// Wording and grouping for the desktop Journal and Analysis. It only reads saved records.
import { tradeSource, isScalpRecord, matchingCopy } from './journalFilters.js';
import { isRealTrade } from './researchAnalysis.js';

// Each box keeps its own totals. Totals are never added across boxes.
export const VIEWS = [
  { id: 'real', name: 'Real money', note: 'Real orders. Kept apart from all practice.', has: t => isRealTrade(t) },
  { id: 'mine', name: 'My practice', note: 'Your server trades. Same rules as real. Pretend money.', has: t => tradeSource(t) === 'serverPractice' },
  { id: 'tests', name: 'Research tests', note: 'Experiments the app records. Not your trades.', has: t => tradeSource(t).startsWith('research') },
  { id: 'old', name: 'Old app practice', note: 'Saved by the app. Not server practice or a test.', has: t => tradeSource(t) !== 'serverPractice' && !tradeSource(t).startsWith('research') }
];
const viewOf = trade => (isRealTrade(trade) ? 'real' : VIEWS.slice(1).find(view => view.has(trade)).id);
export const rowsFor = (rows, id) => rows.filter(row => viewOf(row) === id);
// Real money has a box only when there is a real trade to show.
export const shownViews = rows => VIEWS.filter(view => view.id !== 'real' || rowsFor(rows, 'real').length);

export const TESTS = [['researchA', 'Score 60+ Test'], ['researchB', 'Score 72+ Test'], ['researchOther', 'Other test · type not saved']];

// One line per market setup: a record and the other test's matching record share it.
export function pairTests(rows) {
  const used = new Set();
  const lines = [];
  for (const trade of rows) {
    if (used.has(trade)) continue;
    used.add(trade);
    const twin = matchingCopy(trade, rows.filter(row => !used.has(row)));
    if (twin) used.add(twin);
    const results = {};
    for (const record of [trade, twin]) if (record) results[tradeSource(record)] = record;
    lines.push({ first: trade, results });
  }
  return lines;
}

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
// App records name this exitReasonCode; server records name it exitReason.
export function closeReason(trade) {
  const code = String(trade?.exitReasonCode || trade?.exitReason || '').trim();
  if (!code) return 'Not saved';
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

export const strategyName = trade => (isScalpRecord(trade) ? 'Scalp' : '13-point');

const day = value => new Date(new Date(value).getTime() + 19800000).toISOString().slice(0, 10);
export function inDates(trade, range, now = Date.now()) {
  if (range === 'all') return true;
  const at = new Date(trade?.openedAt || trade?.closedAt || NaN).getTime();
  if (!Number.isFinite(at)) return false;
  if (range === 'today') return day(at) === day(now);
  return day(at) >= day(now - 6 * 86400000);
}
export const isTuesday = trade => new Date(new Date(trade?.openedAt || trade?.closedAt || NaN).getTime() + 19800000).getUTCDay() === 2;
