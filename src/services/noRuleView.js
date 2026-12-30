// No Rule: turns the server's practice status into what the page draws. Reading buys nothing.
import { optionName } from './desktopViews.js';

export function noRuleFrom(practiceStatus) {
  const n = practiceStatus?.norule;
  if (!n) return null;
  const contracts = {};
  for (const side of ['CE', 'PE']) {
    const pick = n.picks?.[side];
    contracts[side] = pick ? { symbol: pick.symbol, name: optionName(pick.symbol).name, price: pick.price, lots: pick.lots, quantity: pick.quantity, cost: pick.cost } : null;
  }
  return { contracts, nifty: Number.isFinite(Number(n.nifty)) ? Number(n.nifty) : null, problem: n.problem || '', open: n.open || [], closedToday: n.closedToday || [] };
}

/** One-day expected Nifty move from India VIX: spot x VIX / 100 / sqrt(252). Null when either number is missing. */
export function expectedDailyMove(spot, vix) {
  const s = Number(spot), v = Number(vix);
  return s > 0 && v > 0 ? (s * v / 100) / Math.sqrt(252) : null;
}

const WORDS = {
  ENTRY_SESSION_CLOSED: 'The market is closed for new trades.',
  NO_OPEN_NO_RULE_TRADE: 'That trade is not open any more.'
};
export const noRuleWords = code => WORDS[code] || '';
