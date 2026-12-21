// Works out which Server practice trades were bought or sold since the last reading.
// It only reads. The first reading after opening the app announces nothing.
import { strategyName } from './mainScreenPractice.js';

const REASONS = {
  USER_EXIT: 'you tapped Sell',
  END_OF_DAY: 'end-of-day sale',
  PRACTICE_STOP: 'option stop price reached',
  BROKER_PROTECTIVE_STOP: 'option stop price reached',
  STRUCTURE_INVALIDATED: 'NIFTY stop reached',
  SCALP_TARGET: 'Scalp target reached',
  SCALP_STOP: 'Scalp NIFTY stop reached',
  SCALP_CONTEXT_EXIT: 'Scalp momentum lost',
  SCALP_PROFIT_PROTECT: 'Scalp profit protection',
  SPREAD_TARGET: 'Spread target reached (60% of the most it can make)',
  SPREAD_STOP: 'Spread stop reached (half the net cost lost)',
  SPREAD_STRUCTURE_BROKEN: 'Spread setup failed: NIFTY crossed the stop level',
  SPREAD_MARKET_TURNED: 'Spread market turned against it',
  SPREAD_DAILY_LOSS_LIMIT: 'Spread daily loss limit reached',
  SPREAD_END_OF_DAY: 'Spread end-of-day sale',
  SPREAD_MANUAL_EXIT: 'you tapped Sell Both Legs',
  STRATEGY_DETERIORATION: '13-point setup weakened',
  PROFIT_PROTECTION_EXIT: '13-point profit protection',
  SCALP_TIME_EXIT: 'Scalp time limit',
  SCALP_TRAILING_STOP: 'Scalp trailing stop',
  SCALP_OPTION_PROFIT_TRAIL: 'Scalp profit protection',
  CORE_OPTION_PROFIT_TRAIL: '13-point profit protection',
  CORE_TARGET_INDEX_TRAIL: '13-point trailing after target',
  PROTECTION_FAILED: 'the stop could not be placed',
  PROTECTION_LOST: 'the stop was lost',
  STOP_NOT_FILLED: 'the stop did not fill',
  STOP_PART_FILLED: 'the stop filled only partly'
};

export const exitReasonText = code => REASONS[code] || String(code || 'strategy exit').replaceAll('_', ' ').toLowerCase();

const rupees = value => '₹' + Math.abs(Number(value)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const word = trade => (trade.real ? 'REAL MONEY' : 'Practice');
const named = trade => `${strategyName(trade.strategy)} ${String(trade.symbol || '').replace('NSE:', '')}`;

const spreadWord = trade => (/BEAR_PUT/.test(String(trade.kind)) ? 'Bear put spread' : 'Bull call spread');
const signedRupees = value => (Number(value) >= 0 ? '+' : '−') + rupees(value);

/** Spread alerts: practice only. `seen` is null before the first reading; the first reading tells nothing. */
export function spreadAlerts(seen, spread) {
  if (!spread) return { seen, alerts: [] };
  const open = spread.open || [], closed = spread.closedToday || [];
  if (!seen) return { seen: new Set([...open.map(t => t.id), ...closed.flatMap(t => [t.id, t.id + ':sold'])]), alerts: [] };
  const next = new Set(seen), alerts = [];
  for (const trade of open) {
    if (next.has(trade.id)) continue;
    next.add(trade.id);
    alerts.push({ id: trade.id + ':bought', kind: 'bought', text: `Practice SPREAD OPENED: ${spreadWord(trade)}, ${trade.lots} lot${trade.lots === 1 ? '' : 's'}, net cost ${rupees(trade.entry)} per unit.` });
  }
  for (const trade of [...closed].reverse()) {
    if (next.has(trade.id + ':sold')) continue;
    next.add(trade.id); next.add(trade.id + ':sold');
    const why = String(trade.reason || trade.exitReason || '');
    alerts.push({ id: trade.id + ':sold', kind: 'sold', text: trade.state === 'NEEDS_CHECKING'
      ? `Practice SPREAD NEEDS CHECKING: ${spreadWord(trade)} was left open overnight, so no result was invented. See the Journal.`
      : `Practice SPREAD CLOSED: ${spreadWord(trade)}. Combined result ${signedRupees(trade.pnl)} before charges. Why: ${exitReasonText(why)}.` });
  }
  return { seen: next, alerts };
}

/** `seen` is null before the first reading. Returns the new `seen` and the alerts. */
export function tradeAlerts(seen, status) {
  if (!status) return { seen, alerts: [] };
  const open = (status.positions || []).filter(trade => trade.entry != null);
  const closed = status.closedToday || [];
  if (!seen) {
    return { seen: { open: new Map(open.map(t => [t.id, t])), told: new Set(closed.map(t => t.id)) }, alerts: [] };
  }
  const alerts = [], told = new Set(seen.told), held = new Map(seen.open);
  const bought = trade => ({ id: trade.id + ':bought', kind: 'bought',
    text: `${word(trade)} BOUGHT: ${named(trade)}, qty ${trade.quantity}, at ${rupees(trade.entry)}.` });
  for (const trade of open) {
    if (!held.has(trade.id) && !told.has(trade.id)) alerts.push(bought(trade));
    held.set(trade.id, trade);
  }
  // Oldest first, including a trade bought and sold between two readings.
  for (const trade of [...closed].reverse()) {
    if (told.has(trade.id)) continue;
    if (!held.has(trade.id)) alerts.push(bought(trade));
    alerts.push({ id: trade.id + ':sold', kind: 'sold',
      text: `${word(trade)} SOLD: ${named(trade)} at ${rupees(trade.exit)}. Result ${trade.pnl >= 0 ? '+' : '−'}${rupees(trade.pnl)} before charges. Why: ${exitReasonText(trade.reason)}.` });
    told.add(trade.id); held.delete(trade.id);
  }
  // A server without the update lists no finished trades: say only that it closed.
  const stillThere = new Set((status.positions || []).map(t => t.id));
  for (const [id, trade] of held) {
    if (stillThere.has(id)) continue;
    held.delete(id);
    if (told.has(id)) continue;
    told.add(id);
    alerts.push({ id: id + ':closed', kind: 'sold', text: `${word(trade)} trade CLOSED: ${named(trade)}. ${trade.real ? 'Check FYERS and the Journal.' : 'See the Journal for the result.'}` });
  }
  return { seen: { open: held, told }, alerts };
}
