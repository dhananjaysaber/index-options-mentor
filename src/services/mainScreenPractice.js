// When may a Buy button on the Trade or Scalp screen be tapped?
import { plainReason } from './oneTapBuy.js';

const PREVIEW_FRESH_MS = 6000;
// A little longer than one reading every 4 seconds, plus a slow price answer.
const STATUS_FRESH_MS = 15000;

export const openTrades = status => (Array.isArray(status?.positions) ? status.positions : []);
export const tradeFor = (trades, strategy) => trades.find(trade => trade.strategy === strategy) || null;
export const strategyName = strategy => (strategy === 'CORE' ? '13-point' : strategy === 'J' ? 'J Strategy' : 'Scalp');

const no = (label, why = label) => ({ blocked: true, label, why, plan: null });

/** `screen` is what this screen's own strategy rules allow: { ready, side }. */
export function buyBlock({ status, statusAt, preview, previewAt, problem, now, appTradeOpen, strategy, screen, chosen, saved }) {
  if (!status || now - statusAt > STATUS_FRESH_MS) {
    return problem ? no('Server not checked', `Buy is off because your server cannot be checked. ${problem}`) : no('Checking server');
  }
  const open = openTrades(status)[0];
  if (open) return no('Trade already open', `A ${strategyName(open.strategy)} ${open.real ? 'real-money' : 'practice'} trade is open. Only one trade is allowed at a time.`);
  const money = status.money;
  if (money && money.mode !== 'PAPER' && money.mode !== 'REAL') return no('Switch not read', 'Your server could not read the Paper / Real switch. Nothing can be bought. Tap Paper to reset it.');
  const real = money?.mode === 'REAL';
  if (real && money.realAvailable !== true) return no('Real is locked', 'Real money is locked on your server.');
  if (appTradeOpen) return no('Close app trade first', 'An older app practice trade is still open. Sell it before a new buy.');
  if (status.attentionRequired) return no('Needs attention', real ? 'A real trade needs attention. Check FYERS and Settings → Real money.' : 'A practice trade needs attention. See Settings → Practice.');
  if (!screen?.ready) return no('Waiting');
  const amount = chosen ? Number(saved) : Number(status.settings?.tradeAmount);
  // A price asked for with the other money is never used.
  if (!preview || Boolean(preview.real) !== real || preview.amount !== amount || now - previewAt > PREVIEW_FRESH_MS) return no('Checking price');
  if (preview.problem) return no('Not available', preview.problem);
  const plan = preview.trades?.[strategy];
  // When the server has no trade ready, say the real reason it measured, not just "waiting".
  const serverWhy = status.entryWhy?.[strategy];
  if (!plan?.available && plan?.reason === 'MENTOR_ENTRY_NOT_READY' && typeof serverWhy === 'string' && serverWhy) return no('Not ready', serverWhy);
  if (!plan?.available) return no('Server waiting', plan ? real ? plainReason(plan.reason) : plainReason(plan.reason).replace('real buy', 'practice buy') : 'Waiting for a current price.');
  // Never buy the other direction from the one shown on this screen.
  const side = String(plan.symbol).slice(-2);
  if (side !== screen.side) return no('Server waiting', `Your server reads ${side} and this screen reads ${screen.side || 'no direction'}. Wait until they agree.`);
  // The server reads your switched-on filters against this very setup. A buy that fails one is refused, so the button says so first.
  const view = status.filterWhy?.[strategy];
  if (view?.hasSetup && view.blocked) return { ...no('Blocked by filter', `${view.blockedName} is switched on and this setup fails it: ${view.blockedText}.`), filter: view };
  return { blocked: false, label: '', why: '', plan, side, amount, real };
}
