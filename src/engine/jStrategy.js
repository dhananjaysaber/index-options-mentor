// J Strategy (practice only): the four-indicator base system, read on the closed Nifty 5-minute candle.
// Calls: candle above Supertrend(10,3), RSI(14) above 70, close above yesterday's R1, close above the upper Bollinger(20,2) band.
// Puts are the mirror: below Supertrend, RSI below 30, close below S1, close below the lower band.
// A pure function of the candles and the option chain. It never reads or changes the 13-point, Scalp or Spread rules,
// and it never places an order.

export const J = Object.freeze({
  candleSeconds: 300,
  supertrendPeriod: 10, supertrendMultiplier: 3,
  rsiPeriod: 14, rsiHigh: 70, rsiLow: 30,
  bbPeriod: 20, bbDeviations: 2,
  premiumShare: 0.01,        // buy the option priced at about 1% of Nifty
  firstCandle: '09:15', lastEntryMinute: 15 * 60 + 15, // no new trade after 15:15 IST
  istOffset: 19800
});

const num = value => (value === null || value === undefined || value === '' ? NaN : Number(value));

export function normaliseCandles(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => {
    const [time, open, high, low, close, volume] = Array.isArray(row)
      ? row.map(num) : [num(row?.time), num(row?.open), num(row?.high), num(row?.low), num(row?.close), num(row?.volume)];
    return [time, open, high, low, close].every(Number.isFinite) ? { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 } : null;
  }).filter(Boolean).sort((a, b) => a.time - b.time);
}

/** Keep only candles that have finished by `nowMs`. The one still forming is never read as finished. */
export function closedCandles(candles, nowMs, seconds = J.candleSeconds) {
  return candles.filter(c => c.time + seconds <= nowMs / 1000);
}

export function rsi(candles, period = J.rsiPeriod) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = candles[i].close - candles[i - 1].close;
    gain += Math.max(d, 0); loss += Math.max(-d, 0);
  }
  gain /= period; loss /= period;
  const value = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = value();
  for (let i = period + 1; i < candles.length; i++) {
    const d = candles[i].close - candles[i - 1].close;
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = value();
  }
  return out;
}

export function bollinger(candles, period = J.bbPeriod, deviations = J.bbDeviations) {
  return candles.map((_, i) => {
    if (i < period - 1) return null;
    const window = candles.slice(i - period + 1, i + 1).map(c => c.close);
    const mean = window.reduce((a, b) => a + b, 0) / period;
    const sd = Math.sqrt(window.reduce((a, b) => a + (b - mean) ** 2, 0) / period);
    return { middle: mean, upper: mean + deviations * sd, lower: mean - deviations * sd };
  });
}

/** Supertrend with Wilder's ATR. dir 1 = up (line under price), -1 = down (line over price). */
export function supertrend(candles, period = J.supertrendPeriod, multiplier = J.supertrendMultiplier) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr = candles.map((c, i) => (i === 0 ? c.high - c.low
    : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))));
  const atr = new Array(candles.length).fill(null);
  atr[period - 1] = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < candles.length; i++) atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  let upper = 0, lower = 0, dir = 1;
  for (let i = period - 1; i < candles.length; i++) {
    const c = candles[i], mid = (c.high + c.low) / 2;
    const basicUpper = mid + multiplier * atr[i], basicLower = mid - multiplier * atr[i];
    if (i === period - 1) { upper = basicUpper; lower = basicLower; dir = c.close > lower ? 1 : -1; }
    else {
      const previousClose = candles[i - 1].close;
      upper = (basicUpper < upper || previousClose > upper) ? basicUpper : upper;
      lower = (basicLower > lower || previousClose < lower) ? basicLower : lower;
      if (dir === 1 && c.close < lower) dir = -1;
      else if (dir === -1 && c.close > upper) dir = 1;
    }
    out[i] = { line: dir === 1 ? lower : upper, dir };
  }
  return out;
}

const istDay = time => Math.floor((time + J.istOffset) / 86400);

/** Yesterday's pivot levels (classic): P = (H+L+C)/3, R1 = 2P-L, S1 = 2P-H, from the last earlier trading day in the candles. */
export function pivots(candles, nowDay) {
  const days = new Map();
  for (const c of candles) {
    const d = istDay(c.time);
    if (d >= nowDay) continue;
    const e = days.get(d) || { high: -Infinity, low: Infinity, close: NaN, time: 0 };
    e.high = Math.max(e.high, c.high); e.low = Math.min(e.low, c.low);
    if (c.time >= e.time) { e.close = c.close; e.time = c.time; }
    days.set(d, e);
  }
  if (!days.size) return null;
  const d = days.get(Math.max(...days.keys()));
  const p = (d.high + d.low + d.close) / 3;
  const round = v => Math.round(v * 100) / 100;
  const range = d.high - d.low;
  // R2 and S2 sit one full range above and below the pivot (classic floor pivots). The Journal rules only use R1 and S1.
  return { pivot: round(p), r1: round(2 * p - d.low), s1: round(2 * p - d.high), r2: round(p + range), s2: round(p - range), from: Math.max(...days.keys()) };
}

/** The option nearest 1% of Nifty, priced on a real bid and ask. */
export function pickOption(chainRows, side, spot) {
  const target = num(spot) * J.premiumShare;
  const rows = (Array.isArray(chainRows) ? chainRows : []).filter(r => r?.option_type === side && num(r.ltp) > 0 && num(r.bid) > 0 && num(r.ask) > 0);
  if (!rows.length || !(target > 0)) return null;
  const best = rows.reduce((a, r) => (Math.abs(num(r.ltp) - target) < Math.abs(num(a.ltp) - target) ? r : a), rows[0]);
  return { symbol: best.symbol, strike: num(best.strike_price), optionType: side, ltp: num(best.ltp), bid: num(best.bid), ask: num(best.ask), targetPremium: Math.round(target * 100) / 100 };
}

const round1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

function sideChecks(side, last, rsiNow, st, pv, bb) {
  const call = side === 'CE';
  const mark = (id, label, rule, pass, reading, detail) => ({ id, label, rule, pass: Boolean(pass), reading, detail });
  return [
    mark('supertrend', 'Supertrend', call ? 'candle above the line' : 'candle below the line',
      st && (call ? st.dir === 1 && last.close > st.line : st.dir === -1 && last.close < st.line),
      st ? Math.round(call ? last.close - st.line : st.line - last.close) : null,
      st ? `${st.dir === 1 ? 'Green' : 'Red'} · line ${Math.round(st.line)}` : 'Not enough candles yet'),
    mark('rsi', call ? 'RSI above 70' : 'RSI below 30', call ? `above ${J.rsiHigh}` : `below ${J.rsiLow}`,
      Number.isFinite(rsiNow) && (call ? rsiNow > J.rsiHigh : rsiNow < J.rsiLow), round1(rsiNow),
      Number.isFinite(rsiNow) ? `RSI ${round1(rsiNow)}` : 'Not enough candles yet'),
    mark('pivot', call ? 'Pivot R1' : 'Pivot S1', call ? 'close above R1' : 'close below S1',
      pv && (call ? last.close > pv.r1 : last.close < pv.s1), pv ? Math.round(call ? last.close - pv.r1 : pv.s1 - last.close) : null,
      pv ? `${call ? 'R1' : 'S1'} ${Math.round(call ? pv.r1 : pv.s1)}` : 'No earlier day in the candles'),
    mark('band', call ? 'Upper Bollinger band' : 'Lower Bollinger band', call ? 'close above the upper band' : 'close below the lower band',
      bb && (call ? last.close > bb.upper : last.close < bb.lower), bb ? Math.round(call ? last.close - bb.upper : bb.lower - last.close) : null,
      bb ? `${call ? 'upper' : 'lower'} ${Math.round(call ? bb.upper : bb.lower)}` : 'Not enough candles yet')
  ];
}

/**
 * Read the four rules on the last CLOSED 5-minute candle.
 * input: { candles5, chainRows, spot, nowMs, live }
 * Returns the readings, both sides' checks, the leading side, the 0-4 score and, when all four pass, a ready trade plan.
 */
export function evaluateJSetup({ candles5, chainRows, spot, nowMs = Date.now(), live = true } = {}) {
  const all = normaliseCandles(candles5);
  const closed = closedCandles(all, nowMs);
  const base = { readings: null, call: null, put: null, side: null, score: 0, state: 'WAITING', eligible: false, reasons: [], plan: null, candleTime: null, generatedAt: nowMs };
  if (closed.length < J.bbPeriod + 1) return { ...base, reasons: ['Not enough 5-minute candles yet.'] };
  const last = closed[closed.length - 1], i = closed.length - 1;
  const rsiNow = rsi(closed)[i], st = supertrend(closed)[i], bb = bollinger(closed)[i];
  const pv = pivots(closed, istDay(last.time));
  const call = sideChecks('CE', last, rsiNow, st, pv, bb), put = sideChecks('PE', last, rsiNow, st, pv, bb);
  const score = checks => checks.filter(c => c.pass).length;
  const sc = score(call), sp = score(put);
  const side = sc === sp ? (st?.dir === -1 ? 'PE' : 'CE') : (sc > sp ? 'CE' : 'PE');
  const checks = side === 'CE' ? call : put, points = Math.max(sc, sp);
  const reasons = [];
  if (!live) reasons.push('The market is not in its live session.');
  const minute = ((last.time + J.candleSeconds + J.istOffset) % 86400) / 60;
  if (minute > J.lastEntryMinute) reasons.push('No new J trade after 3:15 pm.');
  for (const c of checks) if (!c.pass) reasons.push(`${c.label}: ${c.detail}`);
  const option = points === 4 ? pickOption(chainRows, side, num(spot)) : null;
  if (points === 4 && !option) reasons.push('No option with a live bid and ask near 1% of Nifty.');
  const eligible = points === 4 && live && minute <= J.lastEntryMinute && Boolean(option) && Number.isFinite(st?.line);
  return {
    ...base, side, score: points, eligible, state: eligible ? 'READY' : 'WAITING', reasons,
    candleTime: last.time, close: last.close,
    readings: { supertrend: st ? { line: round1(st.line), dir: st.dir } : null, rsi: round1(rsiNow), pivots: pv, bollinger: bb ? { upper: round1(bb.upper), lower: round1(bb.lower), middle: round1(bb.middle) } : null },
    call: { checks: call, score: sc }, put: { checks: put, score: sp },
    plan: eligible ? { side, option, stop: round1(st.line), exit: 'Supertrend flip', signalCandle: last.time } : null
  };
}

/** For an open trade: has the closed-candle Supertrend turned against it, and where is the trailing stop now? */
export function readTrail({ candles5, nowMs = Date.now(), side } = {}) {
  const closed = closedCandles(normaliseCandles(candles5), nowMs);
  if (closed.length <= J.supertrendPeriod) return null;
  const st = supertrend(closed)[closed.length - 1];
  if (!st) return null;
  const against = side === 'CE' ? st.dir === -1 : st.dir === 1;
  return { line: round1(st.line), dir: st.dir, flipped: against, candleTime: closed[closed.length - 1].time };
}

/**
 * Broker safety-net stop for the option. The real J exit is on the Nifty index (the Supertrend line), checked by the server.
 * This option price is only the stop order FYERS holds in case the server or its feed is down, so it is deliberately WIDE:
 * the option is assumed to move about 0.4 per Nifty point, and the estimate is made 1.5 times wider than that, and never
 * tighter than keeping 35% of the buy price. It is an estimate, not a measured delta.
 */
export const J_OPTION_DELTA = 0.4;
export const J_STOP_WIDENING = 1.5;
export const J_MIN_KEEP = 0.35;
export function jOptionStop({ entry, spot, stop } = {}) {
  const e = Number(entry), risk = Math.abs(Number(spot) - Number(stop));
  if (!(e > 0) || !Number.isFinite(risk) || !(risk > 0)) return NaN;
  const loss = Math.min(J_OPTION_DELTA * J_STOP_WIDENING * risk, e * (1 - J_MIN_KEEP));
  return Math.round((e - loss) * 100) / 100;
}

/**
 * The ticket the real-money (and practice) order code needs, built only from a READY J signal.
 * Auto and manual use the same ticket; they differ only in who started the buy.
 */
export function buildJTicket(j, { automatic = false, spot } = {}) {
  if (!j || j.state !== 'READY' || !j.eligible || !j.plan?.option) return null;
  const { plan } = j, option = plan.option, entry = Number(option.ask);
  const hardOptionStop = jOptionStop({ entry, spot, stop: plan.stop });
  if (!Number.isFinite(hardOptionStop)) return null;
  return {
    setupId: `J:${plan.signalCandle}:${plan.side}`,
    symbol: option.symbol, side: plan.side, optionType: plan.side, strike: option.strike,
    entry, underlyingEntry: Number(spot), underlyingStop: plan.stop, hardOptionStop,
    strategyFamily: 'J', strategyTier: 'J', strategyTierLabel: 'J Strategy', signalCandle: plan.signalCandle,
    initiatedBy: automatic ? 'MENTOR' : 'USER', entryMethod: automatic ? 'AUTO' : 'MANUAL', openedByMentor: automatic, manualResearch: !automatic,
    rulesFollowed: 'J Strategy · 4 conditions', jReadings: j.readings, jStop: plan.stop
  };
}
