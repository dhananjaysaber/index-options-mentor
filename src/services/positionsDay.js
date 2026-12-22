import { isJRecord, isScalpRecord } from './journalFilters.js';

// Where today's money came from, strategy by strategy, so every number on Positions can be added up.
// closed: today's closed trade records (J and Scalp in the same list). spreadClosed: Spread trades closed today.
// open: [{ strategy: 'CORE' | 'SCALP' | 'J' | 'SPREAD', pnl }] the trades open right now (pnl may be null when no fresh price).
export const DAY_ROWS = [['core', '13-Point'], ['scalp', 'Scalp'], ['j', 'J'], ['spread', 'Spread']];
const keyOf = strategy => ({ CORE: 'core', SCALP: 'scalp', J: 'j', SPREAD: 'spread' })[strategy] || 'core';
const empty = () => ({ closed: 0, wins: 0, losses: 0, net: 0, open: 0, openPnl: 0, openUnpriced: 0, openWins: 0, openLosses: 0 });

export function dayBreakdown({ closed = [], spreadClosed = [], open = [] } = {}) {
  const rows = Object.fromEntries(DAY_ROWS.map(([key]) => [key, empty()]));
  const add = (key, pnl) => {
    const row = rows[key], value = Number(pnl);
    row.closed += 1;
    if (Number.isFinite(value)) { row.net += value; if (value > 0) row.wins += 1; else if (value < 0) row.losses += 1; }
  };
  for (const trade of closed) add(isJRecord(trade) ? 'j' : isScalpRecord(trade) ? 'scalp' : 'core', trade.pnl);
  for (const trade of spreadClosed) add('spread', trade.pnl);
  for (const trade of open) {
    const row = rows[keyOf(trade.strategy)];
    row.open += 1;
    if (trade.pnl == null || !Number.isFinite(Number(trade.pnl))) row.openUnpriced += 1; else { row.openPnl += Number(trade.pnl); if (Number(trade.pnl) > 0) row.openWins += 1; else if (Number(trade.pnl) < 0) row.openLosses += 1; }
  }
  const all = Object.values(rows).reduce((sum, row) => { for (const k of Object.keys(sum)) sum[k] += row[k]; return sum; }, empty());
  for (const row of [...Object.values(rows), all]) { row.net = Math.round(row.net * 100) / 100; row.openPnl = Math.round(row.openPnl * 100) / 100; }
  return { rows, all };
}
