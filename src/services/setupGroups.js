// Several Practice versions often buy the same option at nearly the same moment: that is one setup.
// This only groups what is shown. No saved record is changed, and exports stay one line per version.
export const SETUP_WINDOW_MS = 15000;

export function groupSetups(trades, windowMs = SETUP_WINDOW_MS) {
  const groups = [];
  for (const trade of Array.isArray(trades) ? trades : []) {
    if (!trade) continue;
    const at = Date.parse(trade.openedAt);
    const version = Boolean(trade.paperVariant) && Number.isFinite(at);
    const home = version ? groups.find(group => group.version && group.symbol === trade.symbol && Math.abs(group.at - at) <= windowMs) : null;
    if (home) home.items.push(trade);
    else groups.push({ key: `${trade.id || trade.symbol}|${trade.openedAt}|${groups.length}`, symbol: trade.symbol, at, version, items: [trade] });
  }
  return groups;
}

// Everything the versions made on one setup, added together. Each version is its own pretend account.
export const groupPnl = items => items.reduce((sum, trade) => sum + (Number.isFinite(Number(trade?.pnl)) ? Number(trade.pnl) : 0), 0);

// Money made or lost as a share of what was paid for the option, or null when it cannot be worked out.
export function resultPercent(trade) {
  const cost = Number(trade?.entry) * Number(trade?.quantity);
  const pnl = Number(trade?.pnl);
  return Number.isFinite(cost) && cost > 0 && Number.isFinite(pnl) ? (pnl / cost) * 100 : null;
}
