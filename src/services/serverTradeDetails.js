// Plain wording for what the server reports about an open trade. Display only.
const number = value => value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : null;

/** The shape the chart uses to draw ENTRY, INVALIDATION and TARGET lines. */
export function chartPosition(trade) {
  const d = trade?.details;
  if (!d || d.underlyingEntry == null || d.underlyingStop == null) return null;
  return { side: d.side, underlyingEntry: d.underlyingEntry, underlyingStop: d.underlyingStop, underlyingTarget: d.underlyingTarget };
}

/** Profit protection that the server reports as switched on for this trade. */
export function protectionLines(trade) {
  const d = trade?.details || {};
  const lines = [];
  if (d.scalpTrailingActive) lines.push(`Scalp trailing stop on: keeps ${number(d.scalpTrailingFloorR)}R`);
  if (d.optionTrailingActive) lines.push(`Scalp profit protection on: sells near +₹${number(d.optionTrailingFloorPnl)}`);
  if (d.coreOptionTrailingActive) lines.push(`13-point profit protection on: sells near +₹${number(d.coreOptionTrailingFloorPnl)}`);
  if (d.coreTargetIndexTrailActive) lines.push(`Trailing after target on: NIFTY stop ${number(d.coreTargetIndexTrailStop)}`);
  return lines;
}
