/*
 * Scalp option-premium trailing protection for simulated/paper positions.
 *
 * The NIFTY structural R stop/trail remains unchanged. This is an additional
 * risk-exit simulation based on the actual FYERS option LTP and the already
 * persisted peak GROSS option P&L.
 *
 * A 3% favourable premium move arms a non-decreasing floor at 50% of the
 * best observed gross option profit. An observed quote at/below that floor
 * requests a paper exit at THAT quote, never at the historical floor price.
 *
 * This is NOT an exchange order, broker-side stop, guaranteed fill, or
 * prediction of the price obtainable during a gap/slow feed/closed PWA.
 */
export const SCALP_OPTION_TRAIL_ARM_PCT = 0.03;
export const SCALP_OPTION_TRAIL_KEEP_RATIO = 0.5;
export const SCALP_OPTION_QUOTE_FRESH_MS = 6000;
// Practice-only "looser profit rule" version: later start, bigger share of the best profit kept.
export const SCALP_LOOSE_TRAIL_ARM_PCT = 0.06;
export const SCALP_LOOSE_TRAIL_KEEP_RATIO = 0.7;

// Practice-only "early profit lock" version: once the option is up 1.5% the stop moves to 0.5% below the buy price.
export const SCALP_EARLY_LOCK_ARM_PCT = 0.015;
export const SCALP_EARLY_LOCK_FLOOR_PCT = -0.005;

const valid = value => Number.isFinite(Number(value)) ? Number(value) : null;

export function computeScalpOptionTrail({
  entryPrice,
  quantity,
  peakGrossPnl,
  previousFloorPnl = null,
  armPct = SCALP_OPTION_TRAIL_ARM_PCT,
  keepRatio = SCALP_OPTION_TRAIL_KEEP_RATIO
}) {
  const entry = valid(entryPrice);
  const qty = valid(quantity);
  const peak = valid(peakGrossPnl);
  const investment = entry != null && qty != null && entry > 0 && qty > 0
    ? entry * qty : null;
  const armAtGrossPnl = investment == null ? null : investment * armPct;
  const previousFloor = previousFloorPnl == null || previousFloorPnl === ''
    ? null : valid(previousFloorPnl);

  if (investment == null || peak == null) {
    return { active: false, floorPnl: null, armAtGrossPnl };
  }

  const active = (armAtGrossPnl != null && peak >= armAtGrossPnl && peak > 0)
    || (previousFloor != null && previousFloor >= 0);
  if (!active) return { active: false, floorPnl: null, armAtGrossPnl };

  const newFloor = Math.max(0, peak * keepRatio);
  const floorPnl = previousFloor == null ? newFloor : Math.max(previousFloor, newFloor);
  return { active: true, floorPnl, armAtGrossPnl };
}

export function isFreshScalpOptionQuote(position, nowMs = Date.now()) {
  const timestamp = Date.parse(position?.lastOptionQuoteAt || '');
  const age = nowMs - timestamp;
  return Boolean(
    Number.isFinite(timestamp) &&
    age >= -3000 &&
    age <= SCALP_OPTION_QUOTE_FRESH_MS
  );
}

export function isScalpOptionTrailBreached(position, nowMs = Date.now()) {
  if (position?.strategyFamily !== 'SCALP' ||
      position?.optionTrailingActive !== true ||
      !isFreshScalpOptionQuote(position, nowMs)) return false;
  const floor = valid(position?.optionTrailingFloorPnl);
  const pnl = valid(position?.currentUnrealizedPnl);
  const qty = valid(position?.quantity);
  return floor != null && pnl != null && qty != null && qty > 0 && pnl <= floor;
}

export function computeEarlyLockFloor({ entryPrice, quantity, peakGrossPnl, previousFloorPnl = null }) {
  const entry = valid(entryPrice);
  const qty = valid(quantity);
  const peak = valid(peakGrossPnl);
  if (entry == null || qty == null || peak == null || entry <= 0 || qty <= 0) return { active: false, floorPnl: null };
  const investment = entry * qty;
  const previous = previousFloorPnl == null || previousFloorPnl === '' ? null : valid(previousFloorPnl);
  const armed = peak >= investment * SCALP_EARLY_LOCK_ARM_PCT || previous != null;
  if (!armed) return { active: false, floorPnl: null };
  const floor = investment * SCALP_EARLY_LOCK_FLOOR_PCT;
  return { active: true, floorPnl: previous == null ? floor : Math.max(previous, floor) };
}
