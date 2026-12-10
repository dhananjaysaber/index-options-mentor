// One plain answer to "does the Mentor approve this trade?", shared by the Scalp and 13-point cards.
// approved: every rule passes and the server will take the buy. awaiting: only something that will
// pass on its own is missing. not: a rule is failing, and each failing rule is named with its numbers.
import { strategyName } from './mainScreenPractice.js';

const num = value => (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
const pts = value => Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const rupees = value => '₹' + Math.round(Number(value)).toLocaleString('en-IN');
const cap = text => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '');
const SERVER_WAIT = new Set(['Checking server', 'Checking price', 'Server waiting', 'Not ready', 'Waiting']);

/** The button's small line when the buy is locked. */
export const lockedWord = check => (['Waiting', 'Not ready', 'Server waiting'].includes(check?.label) ? 'Locked · see reasons' : (check?.label || 'Locked'));

/** A PE stop must sit above the price and a CE stop below it. Otherwise the setup is already invalid. */
export function stopOnRightSide(side, spot, stop) {
  const s = num(spot), t = num(stop);
  if (!['CE', 'PE'].includes(side) || s === null || t === null) return true;
  return side === 'PE' ? t > s : t < s;
}

function context(status, held) {
  return held?.real || status?.money?.mode === 'REAL' ? 'Real money' : 'Practice';
}

const signed = value => (Number(value) < 0 ? '−' : '+') + '\u2060' + rupees(Math.abs(Number(value)));
const price = value => '₹' + Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pctText = value => (Number(value) < 0 ? '−' : '+') + Math.abs(Number(value)).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + '%';

/** What an open trade shows: where it stands, the stop, the best profit so far, and whether profit protection has started. */
export function openTrade(held) {
  const entry = num(held?.entry), last = num(held?.lastPrice), qty = num(held?.quantity);
  if (entry === null || last === null || qty === null || !(entry > 0) || !(qty > 0)) return null;
  const d = held.details || {};
  const invest = entry * qty, now = (last - entry) * qty;
  const peak = num(d.peakUnrealizedPnl), arm = num(d.optionTrailingArmAtGrossPnl), floor = num(d.optionTrailingFloorPnl), stop = num(held.stop);
  const early = d.trailStyle === 'EARLY_LOCK';
  const protectionOn = d.optionTrailingActive === true && floor !== null && !(early && floor < 0);
  const lockOn = early && d.optionTrailingActive === true && floor !== null && floor < 0;
  const reasons = [];
  if (protectionOn) reasons.push({ name: 'Profit protection', text: `On. Sells if profit falls to ${signed(floor)}.`, kind: 'ok' });
  else if (arm !== null) reasons.push({ name: 'Profit protection', text: `Not started. Starts at +${Math.round((arm / invest) * 1000) / 10}% (${rupees(arm)}).${peak !== null && arm > peak ? ` ${rupees(arm - Math.max(0, peak))} more to go.` : ''}`, kind: 'wait' });
  if (early) {
    const at = invest * 0.015;
    reasons.push(lockOn
      ? { name: 'Early lock (this version)', text: `On. Stop is at ${price(entry + floor / qty)}, 0.5% below the buy price.`, kind: 'ok' }
      : { name: 'Early lock (this version)', text: `Starts at +1.5% (${rupees(at)}).${peak !== null && at > peak ? ` ${rupees(at - Math.max(0, peak))} more to go.` : ''}`, kind: 'wait' });
  }
  const sellsAt = (protectionOn || lockOn) ? { label: 'Sells at', value: `${price(entry + floor / qty)} · ${signed(floor)}`, danger: floor < 0 } : null;
  const grid = [
    { label: 'Buy', value: price(entry) }, { label: 'Now', value: price(last) },
    sellsAt || (stop !== null ? { label: 'Stop', value: `${price(stop)} · ${signed((stop - entry) * qty)}`, danger: true } : null),
    peak !== null ? { label: 'Best so far', value: signed(peak) } : null
  ].filter(Boolean);
  return {
    headline: `Trade open · now ${signed(now)} (${pctText((now / invest) * 100)})`,
    sub: protectionOn ? `Protection is on. It sells if profit falls to ${signed(floor)}.` : `Bought ${price(entry)}.${peak !== null ? ` Best so far ${signed(peak)} (${pctText((peak / invest) * 100)}).` : ''}`,
    reasons, grid
  };
}

function shell({ strategy, status, held, check, buying }) {
  const ctx = `${context(status, held)} · ${strategy === 'CORE' ? '13-point' : 'Scalp'}`;
  if (buying) return { state: 'sending', tone: 'info', chip: 'SENDING', headline: 'Sending your buy…', sub: 'Wait for the server to confirm.', reasons: [], context: ctx };
  const detail = held ? openTrade(held) : null;
  if (held && detail) return { state: 'open', tone: 'info', chip: 'TRADE OPEN', ...detail, context: ctx };
  if (held) return { state: 'open', tone: 'info', chip: 'TRADE OPEN', headline: `A ${strategyName(held.strategy)} ${held.real ? 'real-money' : 'practice'} trade is open`, sub: 'Only one trade at a time. Sell it before a new buy.', reasons: [], context: ctx };
  if (check?.label === 'Trade already open') return { state: 'open', tone: 'info', chip: 'TRADE OPEN', headline: String(check.why || 'A trade is open').split('. ')[0].replace(/\.$/, ''), sub: 'Only one trade at a time. Sell it before a new buy.', reasons: [], context: ctx };
  return null;
}

function serverReason(check, add) {
  if (!check?.blocked) return;
  if (check.label === 'Blocked by filter' && check.filter) return add(`${cap(check.filter.blockedName)} filter`, check.filter.blockedText, 'fail');
  if (check.label === 'Waiting') return;
  const text = check.why && check.why !== check.label ? check.why : check.label;
  add('Server', text, SERVER_WAIT.has(check.label) ? 'wait' : 'fail');
}

function finish({ base, reasons, eligible, side, approvedSub, check }) {
  if (!reasons.length && !eligible) reasons.push({ name: 'Setup', text: base.fallback || 'Waiting for a confirmed setup.', kind: 'fail' });
  const approved = !reasons.length && eligible && side && !check?.blocked;
  if (approved) return { ...base, state: 'approved', tone: 'good', chip: 'APPROVED', headline: `Mentor approves BUY ${side}`, sub: approvedSub, reasons: [] };
  const waitOnly = reasons.every(reason => reason.kind === 'wait');
  return waitOnly
    ? { ...base, state: 'awaiting', tone: 'wait', chip: 'AWAITING', headline: reasons.length === 1 ? 'Setup is forming. Waiting for one thing' : 'Setup is forming. Waiting for a few things', sub: 'The buy unlocks by itself when these pass.', reasons }
    : { ...base, state: 'not', tone: 'bad', chip: 'NOT APPROVED', headline: 'Mentor does not approve this trade', sub: 'Why it is not approved right now:', reasons };
}

export function scalpApproval({ ev = {}, status, held, buying, check, marketDataReady }) {
  const early = shell({ strategy: 'SCALP', status, held, check, buying });
  if (early) return early;
  const side = ['CE', 'PE'].includes(ev.side) ? ev.side : null;
  const spot = num(ev.spot), trigger = num(ev.trigger), stop = num(ev.stop), atr = num(ev.atr);
  const reasons = [];
  const add = (name, text, kind = 'fail') => { if (!reasons.some(r => r.name === name)) reasons.push({ name, text, kind }); };
  if (!marketDataReady) add('Market data', 'Waiting for fresh market data', 'wait');
  if (!side) add('Direction', 'No clear CE or PE direction yet', 'wait');
  for (const row of Array.isArray(ev.checks) ? ev.checks : []) {
    if (row.pass) continue;
    if (row.id === 'trigger' && trigger !== null && spot !== null && side) add('3m trigger', `Nifty must ${side === 'PE' ? 'fall below' : 'rise above'} ${pts(trigger)}. Now ${pts(spot)} · ${pts(Math.abs(spot - trigger))} pts away`, 'wait');
    else add(row.label, row.detail || 'Not passed');
  }
  const score = num(ev.score), min = num(ev.minimumScore) ?? 70;
  if (score !== null && score < min) add('Score', `${Math.round(score)} · needs ${min}`);
  const risk = num(ev.riskPoints);
  if (risk !== null) {
    const lo = atr !== null ? Math.max(2, atr * 0.12) : 2, hi = atr !== null ? Math.max(6, atr * 0.75) : 30;
    if (risk < lo || risk > hi) add('Stop size', `Stop is ${pts(risk)} pts from price. Allowed ${pts(lo)} to ${pts(hi)} pts`);
  }
  const ext = num(ev.extension);
  // The distance only means chasing once the trigger has actually broken; before that it is just how far away the trigger is.
  const triggerBroken = (Array.isArray(ev.checks) ? ev.checks : []).some(row => row.id === 'trigger' && row.pass);
  if (triggerBroken && ext !== null && atr !== null && ext > atr * 0.35) add('Chasing', `Price is ${pts(ext)} pts past the trigger. Limit ${pts(atr * 0.35)}. Do not chase`);
  if (!stopOnRightSide(side, spot, stop)) add('Stop', 'Price is already beyond the stop. This setup is invalid');
  serverReason(check, add);
  return finish({ base: { context: `${context(status, held)} · Scalp`, fallback: ev.reason }, reasons, eligible: Boolean(ev.eligible), side, approvedSub: 'Every check passes. This is the trade to enter.', check });
}

export function coreApproval({ snapshot, classification, status, held, buying, check, marketDataReady, entry, stopPremium, targetPremium, quantity }) {
  const early = shell({ strategy: 'CORE', status, held, check, buying });
  if (early) return early;
  const decision = snapshot?.decision || {};
  const option = snapshot?.option || {};
  const side = ['CE', 'PE'].includes(option.optionType || decision.side) ? (option.optionType || decision.side) : null;
  const rr = num(decision.rr), score = num(decision.score);
  const reasons = [];
  const add = (name, text, kind = 'fail') => { if (!reasons.some(r => r.name === name)) reasons.push({ name, text, kind }); };
  if (!marketDataReady) add('Market data', 'Waiting for fresh market data', 'wait');
  const e = num(entry), s = num(stopPremium), t = num(targetPremium), q = num(quantity);
  const riskMoney = e !== null && s !== null && q !== null ? (e - s) * q : null;
  const rewardMoney = e !== null && t !== null && q !== null ? (t - e) * q : null;
  if (rr !== null && rr < 1) add('Reward vs risk', riskMoney !== null && rewardMoney !== null && riskMoney > 0 ? `You risk ${rupees(riskMoney)} to make ${rupees(rewardMoney)}. Needs reward ≥ risk` : `R:R ${rr.toFixed(1)} · needs 1.0`);
  const NAMES = [[/regime|chop/i, 'Market regime'], [/trend/i, 'Trend'], [/risk|room/i, 'Risk and room'], [/liquidity/i, 'Liquidity'], [/vwap/i, 'VWAP']];
  for (const line of Array.isArray(decision.reasons) ? decision.reasons : []) {
    const name = (NAMES.find(([pattern]) => pattern.test(line)) || [null, 'Mentor'])[1];
    let text = String(line).replace(/\.$/, '');
    if (/too wide/i.test(text) && e !== null && s !== null && e > 0) text += ` (${Math.round(((e - s) / e) * 100)}% of the premium)`;
    add(name, text);
  }
  if (score !== null && score < 80) add('Score', `${Math.round(score)} · needs 80`);
  if (!classification?.closeConfirmed) add('5m close', 'The 5-minute close is not confirmed yet', 'wait');
  if (!classification?.retestHeld) add('Retest', 'The retest has not held yet', 'wait');
  serverReason(check, add);
  return finish({ base: { context: `${context(status, held)} · 13-point`, fallback: classification?.reason, risk: riskMoney, reward: rewardMoney }, reasons, eligible: Boolean(classification?.eligible), side, approvedSub: `All safety checks pass and reward is at least equal to risk. ${classification?.label || ''}`.trim(), check });
}

/** Risk and reward in rupees for the card's money row. Null when the premium stop or target is not known. */
export function moneyRow({ entry, stop, target, quantity, oneR = false }) {
  const e = num(entry), s = num(stop), t = num(target), q = num(quantity);
  if (e === null || s === null || q === null) return null;
  const risk = (e - s) * q;
  const reward = oneR ? risk : t !== null ? (t - e) * q : null;
  const rr = risk > 0 && reward !== null ? reward / risk : null;
  return { risk, reward, rr };
}
