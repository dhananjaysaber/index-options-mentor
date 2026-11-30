// When may a Buy button on the Trade or Scalp screen be tapped?
import { plainReason } from './oneTapBuy.js';

const PREVIEW_FRESH_MS = 6000;
// A little longer than one reading every 4 seconds, plus a slow price answer.
const STATUS_FRESH_MS = 15000;

export const openTrades = status => (Array.isArray(status?.positions) ? status.positions : []);
export const tradeFor = (trades, strategy) => trades.find(trade => trade.strategy === strategy) || null;
export const strategyName = strategy => (strategy === 'CORE' ? '13-point' : 'Scalp');

const no = (label, why = label) => ({ blocked: true, label, why, plan: null });

/** `screen` is what this screen's own strategy rules allow: { ready, side }. */
export function buyBlock({ status, statusAt, preview, previewAt, problem, now, appTradeOpen, strategy, screen, chosen, saved }) {
  if (!status || now - statusAt > STATUS_FRESH_MS) {
    return problem ? no('Server not checked', `Buy is off because your server cannot be checked. ${problem}`) : no('Checking server');
  }
  const open = openTrades(status)[0];
  if (open) return no('Trade already open', `A ${strategyName(open.strategy)} practice trade is open. Only one trade is allowed at a time.`);
  if (appTradeOpen) return no('Close app trade first', 'An older app practice trade is still open. Sell it before a new buy.');
  if (status.attentionRequired) return no('Needs attention', 'A practice trade needs attention. See Settings → Practice.');
  if (!screen?.ready) return no('Waiting');
  const amount = chosen ? Number(saved) : Number(status.settings?.tradeAmount);
  if (!preview || preview.amount !== amount || now - previewAt > PREVIEW_FRESH_MS) return no('Checking price');
  if (preview.problem) return no('Not available', preview.problem);
  const plan = preview.trades?.[strategy];
  if (!plan?.available) return no('Server waiting', plan ? plainReason(plan.reason).replace('real buy', 'practice buy') : 'Waiting for a current price.');
  // Never buy the other direction from the one shown on this screen.
  const side = String(plan.symbol).slice(-2);
  if (side !== screen.side) return no('Server waiting', `Your server reads ${side} and this screen reads ${screen.side || 'no direction'}. Wait until they agree.`);
  return { blocked: false, label: '', why: '', plan, side, amount };
}
