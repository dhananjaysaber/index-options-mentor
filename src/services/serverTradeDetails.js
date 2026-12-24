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

/** When profit protection has not started, say what starts it. The start points are the server's own rules:
 *  Scalp +3% of the buy cost (looser profit rule +6%, early profit lock +1.5%), 13-point +5%. */
export function protectionWaiting(trade) {
  const d = trade?.details || {};
  const entry = Number(trade?.entry), quantity = Number(trade?.quantity);
  const cost = entry > 0 && quantity > 0 ? entry * quantity : null;
  let arm = d.trailStyle === 'EARLY_LOCK' && cost ? cost * 0.015 : (d.optionTrailingArmAtGrossPnl == null ? NaN : Number(d.optionTrailingArmAtGrossPnl));
  if (!Number.isFinite(arm) && cost) arm = cost * (trade?.strategy === 'CORE' ? 0.05 : trade?.strategy === 'SCALP' ? 0.03 : NaN);
  if (!(arm > 0)) return 'Profit protection has not switched on yet.';
  const best = d.peakUnrealizedPnl != null && Number(d.peakUnrealizedPnl) > 0 ? ` Best so far +₹${number(Math.round(Number(d.peakUnrealizedPnl)))}.` : '';
  return `Profit protection has not started. It starts when the trade is up ₹${number(Math.round(arm))}.${best}`;
}
