// Spread is practice only. These helpers turn the server's Spread status into plain words.
// Nothing here can place an order; selling goes through the practice sell request.
// The server names them BULL_CALL_SPREAD and BEAR_PUT_SPREAD.
export const isBearPut = kind => /BEAR_PUT/.test(String(kind || ''));
export const SPREAD_NAMES = { BULL_CALL_SPREAD: 'Bull call spread', BEAR_PUT_SPREAD: 'Bear put spread' };

export { isSpreadRecord } from './journalFilters.js';
import { optionName } from './desktopViews.js';

export const spreadName = kind => (/BULL_CALL/.test(String(kind || '')) ? 'Bull call spread' : isBearPut(kind) ? 'Bear put spread' : 'Spread');

export const rupees = value => (value == null || !Number.isFinite(Number(value))) ? '—'
  : (Number(value) < 0 ? '−' : '') + '₹' + Math.round(Math.abs(Number(value))).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const signed = value => (value == null || !Number.isFinite(Number(value))) ? '—'
  : (Number(value) >= 0 ? '+' : '−') + '₹' + Math.round(Math.abs(Number(value))).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const plain = value => (value == null || !Number.isFinite(Number(value))) ? '—' : Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });

// Money the whole trade can lose or make. The server sends these as rupee totals already (net cost x quantity);
// older records hold them per unit (equal to the entry price). One quantity multiplication at most, never two.
export function spreadRisk(trade) {
  const quantity = Number(trade?.quantity), loss = Number(trade?.maxLoss), profit = Number(trade?.maxProfit);
  const entry = Number(trade?.entry ?? trade?.netDebit);
  const perUnit = quantity > 1 && Number.isFinite(entry) && Math.abs(loss - entry) < 0.5;
  const scale = value => (Number.isFinite(value) ? value * (perUnit ? quantity : 1) : null);
  return { maxLoss: scale(loss), maxProfit: scale(profit) };
}

export function spreadFrom(practiceStatus) {
  const s = practiceStatus?.spread;
  if (!s) return null;
  return { settings: s.settings || {}, signal: s.signal || null, problem: s.problem || '', open: s.open || [], closedToday: s.closedToday || [],
    proposal: s.proposal || null, blocked: s.blocked || null, marketState: s.marketState || null, reasons: s.reasons || [],
    dayResult: s.dayResult ?? null, flips: s.flips ?? 0, tradesToday: s.tradesToday ?? 0 };
}

// The six things checked before a spread is entered, in plain words. state: pass, wait or unknown.
const CHECKS = [
  ['regime', 'Market regime', 'Not choppy: no repeated VWAP crossings or two-sided whipsaw'],
  ['trend', 'Trend structure', 'Lower highs and lower lows for a put, the reverse for a call'],
  ['vwap', 'VWAP alignment', 'Direction agrees with VWAP'],
  ['risk', 'Defined risk and room', 'A clear stop level, and room before the next barrier'],
  ['legs', 'Option liquidity', 'Tight buy-sell gap and real volume on both legs']
];
export function checkRows(signal, proposal, minRewardRisk = 2) {
  const state = value => (value === true ? 'pass' : value === false ? 'wait' : 'unknown');
  const rows = CHECKS.map(([key, name, text]) => ({ key, name, text, state: state(signal?.rules?.[key]) }));
  const pairs = signal?.candidates || [];
  rows.push({ key: 'reward', name: `Reward at least ${plain(minRewardRisk)}× risk`, text: 'Priced on the live buy and sell prices',
    state: proposal ? 'pass' : pairs.length ? 'wait' : 'unknown' });
  return rows;
}

export const ratioText = value => (value == null || !Number.isFinite(Number(value))) ? '—' : Number(value).toFixed(1) + ' : 1';
export const clockText = minutes => {
  if (!Number.isFinite(Number(minutes))) return '—';
  const hour = Math.floor(minutes / 60), minute = minutes % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour >= 12 ? 'pm' : 'am'}`;
};

// What the person can set, and how each number moves. Keys are the names the server accepts.
export const LIMITS = [
  { key: 'spreadRiskPerTrade', label: 'Risk per trade', step: 500, min: 500, max: 100000, show: rupees },
  { key: 'spreadMinRewardRisk', label: 'Minimum reward : risk', step: 0.5, min: 1, max: 5, show: ratioText },
  { key: 'spreadFlipsPerDay', label: 'Flips per day', step: 1, min: 0, max: 10, show: plain },
  { key: 'spreadDailyLossLimit', label: 'Daily loss limit', step: 1000, min: 1000, max: 500000, show: rupees },
  { key: 'spreadNoNewAfter', label: 'New trades until', step: 15, min: 570, max: 900, show: clockText },
  { key: 'spreadCloseAllBy', label: 'Everything closed by', step: 15, min: 570, max: 915, show: clockText }
];
export const nudge = (limit, current, direction) => {
  const raw = Number(current) + direction * limit.step;
  return Math.round(Math.min(limit.max, Math.max(limit.min, raw)) * 100) / 100;
};

export const BLOCKED = {
  OUTSIDE_TRADING_WINDOW: 'Outside the time you allow for new trades',
  SPREAD_PAIR_ALREADY_OPEN: 'This strike pair is already open · another opens when a different pair is ready',
  SPREAD_ALREADY_OPEN: 'A spread is already open',
  DAILY_LOSS_LIMIT_REACHED: 'Daily loss limit reached · no new trades today',
  NO_TRADE_PROPOSED: 'No trade · waiting for the checks',
  REWARD_RISK_TOO_LOW: 'Waiting · no pair pays the reward you asked for',
  RISK_BUDGET_TOO_SMALL: 'Waiting · one lot costs more than your risk limit',
  NO_FLIPS_LEFT: 'No flips left today',
  SAME_SIDE_PAUSE: 'Short pause after the last trade'
};

export function statusText(spread, problem = '') {
  if (!spread) return problem ? 'Server not reachable · ' + problem : 'Waiting for the server’s first reading';
  if (spread.open?.length) return 'Spread trade open';
  if (spread.marketState === 'CHOPPY') return 'No trade · the market is choppy';
  if (spread.blocked) return BLOCKED[spread.blocked] || 'Waiting';
  if (spread.proposal) return spread.settings?.spreadAutoOpen ? 'Trade proposed · buying after a minute of confirmation' : 'Trade proposed · waiting for you';
  return 'Waiting for the checks';
}

export const STATES = [
  { key: 'UP', label: 'Market up', name: 'Bull call spread' },
  { key: 'DOWN', label: 'Market down', name: 'Bear put spread' },
  { key: 'NONE', label: 'Choppy or unclear', name: 'No trade' }
];
export const activeState = marketState => (marketState === 'UP' ? 'UP' : marketState === 'DOWN' ? 'DOWN' : marketState === 'CHOPPY' || marketState === 'UNCLEAR' ? 'NONE' : null);

// Where the lines of the profit picture go. x: 2 points of Nifty per pixel, the bought strike at 300. y: zero at 150.
export function payoffShape(proposal, spot) {
  if (!proposal) return null;
  const bull = proposal.side === 'CE', buy = proposal.buy.strike;
  const x = price => Math.round(300 + (price - buy) * 2);
  const ratio = proposal.maxProfit / proposal.maxLoss;
  const up = Math.round(ratio >= 1 ? 90 : 90 * ratio), down = Math.round(ratio >= 1 ? 90 / ratio : 90);
  const yP = 150 - up, yL = 150 + down, be = Math.min(590, Math.max(10, x(proposal.breakEven)));
  const far = bull ? 500 : 100;
  const line = bull ? `M0 ${yL}L300 ${yL}L${far} ${yP}L600 ${yP}` : `M0 ${yP}L${far} ${yP}L300 ${yL}L600 ${yL}`;
  const gain = bull ? `M${be} 150L${far} ${yP}L600 ${yP}L600 150Z` : `M0 150L0 ${yP}L${far} ${yP}L${be} 150Z`;
  const loss = bull ? `M0 150L0 ${yL}L300 ${yL}L${be} 150Z` : `M${be} 150L300 ${yL}L600 ${yL}L600 150Z`;
  return { bull, line, gain, loss, be, far, yP, yL, spotX: Number.isFinite(spot) ? Math.min(580, Math.max(20, x(spot))) : null,
    soldX: far, boughtX: 300, soldStrike: proposal.sell.strike, boughtStrike: buy };
}

export function headline(signal, open) {
  if (open?.length) return 'Spread trade open';
  if (!signal) return 'Waiting for the server’s first reading';
  if (signal.state === 'READY' && signal.eligible) return `Ready · ${spreadName(signal.kind)}`;
  if (signal.state === 'WAITING') return 'Waiting for the rules';
  return 'No trade · sideways or not ready';
}

// ---- the Journal's Spread trade screen -----------------------------------------------------------
// R for a spread is the result divided by the net cost paid, which is the most the spread can lose and the money it needs to open.
// The server saves R for new spreads. For older ones it is worked out here from the saved result and net cost, never guessed.
export function spreadR(trade) {
  const saved = Number(trade?.rAchieved);
  if (trade?.rAchieved != null && trade.rAchieved !== '' && Number.isFinite(saved)) return saved;
  const loss = spreadRisk(trade).maxLoss, pnl = Number(trade?.pnl);
  return Number.isFinite(loss) && loss > 0 && Number.isFinite(pnl) ? Math.round((pnl / loss) * 100) / 100 : null;
}
const legWords = leg => {
  const o = optionName(leg?.symbol);
  return leg?.symbol ? `${o.name.replace('NIFTY ', '')}${leg.entry != null ? ` at ₹${plain(leg.entry)}` : ''}` : '—';
};
/** Which strikes were bought and sold, in plain words. */
export function spreadStrikes(trade) {
  const buy = trade?.spreadLegs?.buy, sell = trade?.spreadLegs?.sell;
  if (!buy?.symbol || !sell?.symbol) return null;
  const gap = Math.abs(Number(sell.strike) - Number(buy.strike));
  return { bought: legWords(buy), sold: legWords(sell), gap: Number.isFinite(gap) && gap > 0 ? `${gap} points apart` : '', expiry: optionName(buy.symbol).expiry };
}
/** Reward : risk worked out from the saved most it could make and most it could lose. */
export function spreadRewardRisk(trade) {
  const { maxLoss, maxProfit } = spreadRisk(trade);
  return Number.isFinite(maxLoss) && maxLoss > 0 && Number.isFinite(maxProfit) ? Math.round((maxProfit / maxLoss) * 100) / 100 : null;
}
