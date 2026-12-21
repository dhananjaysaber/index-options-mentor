// Spread (practice only): a bull call spread when the bias is up, a bear put spread when it is down,
// and no trade when the market is choppy or unclear. A pure function of the same reading the other strategies use.
// It lists every tradable pair, nearest the money first. The server picks the first one that pays the reward
// the person asked for, so the minimum reward : risk is a setting and never lives in this file.
// It never reads or changes the 13-point or Scalp rules, and it never places an order.

export const SPREAD = Object.freeze({
  width: 100,          // points between the two strikes
  volumeTimes: 2,      // the confirming candle needs at least 2x the average volume
  volumeLookback: 20,  // earlier 5-minute candles the average is taken from
  oiBuildingPct: 5,    // call (or put) OI up by this much or more at the level counts as "still building"
  levelReach: 50,      // strikes within this many points of the level are "at the level"
  maxStrikesOut: 6,    // look up to six strikes (300 points) out of the money for a pair that pays well enough
  maxLegGapPct: 3      // each leg's buy-sell gap, as a % of its middle price. Above this a leg costs too much to trade.
});

const num = value => (value === null || value === undefined || value === '' ? NaN : Number(value));
const row = (snapshot, id) => (snapshot?.parameters || []).find(item => item.id === id);
const passed = item => Boolean(item) && (item.mandatory ? item.gatePassed === true : item.status === 'green');

/** Volume of the last completed 5-minute candle against the average of the ones before it today. */
export function volumeRatio(candles, lookback = SPREAD.volumeLookback) {
  const list = (Array.isArray(candles) ? candles : []).map(c => num(c?.[5])).filter(Number.isFinite);
  if (list.length < 4) return null;
  const last = list[list.length - 1];
  const before = list.slice(-1 - lookback, -1);
  const average = before.reduce((sum, value) => sum + value, 0) / before.length;
  return average > 0 ? last / average : null;
}

/** Is open interest on the side the trade sells into still being added at the level? null = cannot tell. */
export function oiBuilding(chainRows, side, level) {
  if (!Number.isFinite(level)) return null;
  const wanted = side === 'CE' ? 'CE' : 'PE'; // call OI for a bull spread, put OI for a bear spread
  const near = (Array.isArray(chainRows) ? chainRows : []).filter(r => r?.option_type === wanted && Math.abs(num(r.strike_price) - level) <= SPREAD.levelReach);
  if (!near.length) return null;
  let readable = false;
  for (const r of near) {
    const oi = num(r.oi);
    let change = num(r.oich);
    if (!Number.isFinite(change) && Number.isFinite(num(r.prev_oi))) change = oi - num(r.prev_oi);
    if (!Number.isFinite(oi) || !Number.isFinite(change) || oi <= 0) continue;
    readable = true;
    const before = oi - change;
    const pct = before > 0 ? (change / before) * 100 : (change > 0 ? 100 : 0);
    if (change > 0 && pct >= SPREAD.oiBuildingPct) return true;
  }
  return readable ? false : null;
}

const round2 = value => Math.round(value * 100) / 100;
const gapPct = row => { const mid = (num(row.bid) + num(row.ask)) / 2; return mid > 0 ? ((num(row.ask) - num(row.bid)) / mid) * 100 : Infinity; };
const tradable = row => row?.symbol && num(row.ltp) > 0 && num(row.bid) > 0 && num(row.ask) > 0 && num(row.ask) >= num(row.bid)
  && gapPct(row) <= SPREAD.maxLegGapPct && num(row.volume) !== 0; // a missing volume is unknown, a volume of 0 is not tradable
const legOf = (row, side) => ({ symbol: row.symbol, strike: num(row.strike_price), optionType: side, ask: num(row.ask), bid: num(row.bid), ltp: num(row.ltp) });

/**
 * Every tradable pair, nearest the money first: at the money, then up to six strikes out of the money.
 * Bull: buy the lower call, sell the call one width higher. Bear: the put mirror.
 * Priced on what you would really pay: the ask for the buy leg, the bid for the sell leg.
 * ratio = most it can make / most it can lose, per unit.
 */
export function pickCandidates(chainRows, side, spot) {
  if (!['CE', 'PE'].includes(side) || !Number.isFinite(spot)) return [];
  const rows = (Array.isArray(chainRows) ? chainRows : []).filter(r => r?.option_type === side && tradable(r));
  if (!rows.length) return [];
  const strikeOf = r => num(r.strike_price);
  const atm = rows.reduce((best, r) => (Math.abs(strikeOf(r) - spot) < Math.abs(strikeOf(best) - spot) ? r : best), rows[0]);
  const outward = rows.filter(r => (side === 'CE' ? strikeOf(r) >= strikeOf(atm) : strikeOf(r) <= strikeOf(atm)))
    .sort((a, b) => Math.abs(strikeOf(a) - strikeOf(atm)) - Math.abs(strikeOf(b) - strikeOf(atm)))
    .slice(0, SPREAD.maxStrikesOut + 1);
  const found = [];
  for (const buy of outward) {
    const sell = rows.find(r => strikeOf(r) === (side === 'CE' ? strikeOf(buy) + SPREAD.width : strikeOf(buy) - SPREAD.width));
    if (!sell) continue;
    const debit = num(buy.ask) - num(sell.bid);
    const width = Math.abs(strikeOf(sell) - strikeOf(buy));
    if (!(debit > 0 && debit < width)) continue;
    found.push({
      buy: legOf(buy, side), sell: legOf(sell, side), debit: round2(debit), width,
      ratio: round2((width - debit) / debit), maxProfitPerUnit: round2(width - debit),
      breakEven: side === 'CE' ? strikeOf(buy) + debit : strikeOf(buy) - debit
    });
  }
  return found;
}

/** The first at-the-money pair, priced on the real buy and sell prices. Kept for the old tests and the plain case. */
export function pickLegs(chainRows, side, spot) {
  const rows = (Array.isArray(chainRows) ? chainRows : []).filter(r => r?.option_type === side && num(r.ltp) > 0 && num(r.bid) > 0 && num(r.ask) > 0);
  if (!rows.length || !Number.isFinite(spot)) return null;
  const strikeOf = r => num(r.strike_price);
  const buy = rows.reduce((best, r) => (Math.abs(strikeOf(r) - spot) < Math.abs(strikeOf(best) - spot) ? r : best), rows[0]);
  const sellStrike = side === 'CE' ? strikeOf(buy) + SPREAD.width : strikeOf(buy) - SPREAD.width;
  const sell = rows.find(r => strikeOf(r) === sellStrike);
  if (!sell) return null;
  const debit = num(buy.ask) - num(sell.bid);
  const width = Math.abs(strikeOf(sell) - strikeOf(buy));
  if (!(debit > 0 && debit < width)) return null;
  return {
    buy: { symbol: buy.symbol, strike: strikeOf(buy), optionType: side, ask: num(buy.ask), bid: num(buy.bid), ltp: num(buy.ltp) },
    sell: { symbol: sell.symbol, strike: strikeOf(sell), optionType: side, ask: num(sell.ask), bid: num(sell.bid), ltp: num(sell.ltp) },
    debit: round2(debit), width, maxProfitPerUnit: round2(width - debit),
    breakEven: side === 'CE' ? strikeOf(buy) + debit : strikeOf(buy) - debit
  };
}

/**
 * Four must-pass checks the app already makes (market regime, trend structure, VWAP, risk and room),
 * plus one tradable pair of strikes. Every one must pass. `reasons` says in plain words what is missing.
 * The older Spread rules (level, volume, retest, option data) are no longer required. They are still worked out
 * and returned as `observed`, so a few weeks of data can show whether they would have helped.
 * input: { snapshot, candles5, chainRows, futuresCandles }
 */
export function evaluateSpreadSetup({ snapshot, candles5, chainRows, futuresCandles } = {}) {
  const market = snapshot?.market || {};
  const side = ['CE', 'PE'].includes(snapshot?.decision?.side) ? snapshot.decision.side : null;
  const reasons = [];
  const live = market.phase === 'LIVE';
  if (!live) reasons.push('The market is not in its live session.');

  const regime = passed(row(snapshot, 'chop'));
  const trend = passed(row(snapshot, 'trend'));
  const vwap = passed(row(snapshot, 'vwap'));
  const risk = passed(row(snapshot, 'risk'));
  if (!side) reasons.push('No clear direction, so no spread.');
  else {
    if (!regime) reasons.push('The market is choppy: repeated VWAP crossings or two-sided whipsaw.');
    if (!trend) reasons.push('The trend structure is not clean enough yet.');
    if (!vwap) reasons.push('Price and VWAP do not agree with the direction yet.');
    if (!risk) reasons.push('There is no clear stop level, or not enough room before the next barrier.');
  }

  const candidates = side ? pickCandidates(chainRows, side, num(market.spot)) : [];
  const legs = candidates.length > 0;
  if (side && !legs) reasons.push('No pair of strikes has a tight enough buy-sell gap and a sensible price.');

  // Older rules, kept only as a record for later analysis.
  const closed = passed(row(snapshot, 'close'));
  const futures = Array.isArray(futuresCandles) ? futuresCandles.slice(0, -1) : [];
  const ratio = volumeRatio(futures.length ? futures : candles5);
  const level = num(snapshot?.structure?.trigger);
  const building = side ? oiBuilding(chainRows, side, level) : null;
  const observed = {
    direction: Boolean(side) && passed(row(snapshot, 'htf')) && passed(row(snapshot, 'vwap')),
    location: passed(row(snapshot, 'pd')) || passed(row(snapshot, 'orb')),
    confirmation: closed && (ratio === null || ratio >= SPREAD.volumeTimes) && snapshot?.setup?.retestStatus === 'HELD',
    oiVeto: building !== true
  };

  const rules = { regime, trend, vwap, risk, legs };
  const eligible = live && Boolean(side) && regime && trend && vwap && risk && legs;
  const marketState = !live ? 'CLOSED' : !side ? 'UNCLEAR' : !regime ? 'CHOPPY' : side === 'CE' ? 'UP' : 'DOWN';
  return {
    state: !side ? 'NO_TRADE' : eligible ? 'READY' : 'WAITING',
    kind: side === 'CE' ? 'BULL_CALL_SPREAD' : side === 'PE' ? 'BEAR_PUT_SPREAD' : null,
    side, marketState, spot: Number.isFinite(num(market.spot)) ? num(market.spot) : null, rules, observed, volumeRatio: ratio, level: Number.isFinite(level) ? level : null,
    underlyingStop: num(snapshot?.structure?.underlyingStop),
    candidates, eligible, reasons
  };
}

export const SPREAD_EXIT = Object.freeze({
  targetShareOfMaxProfit: 0.6, // take profit when 60% of the most the spread can make is made
  stopShareOfDebit: 0.5        // stop when half of the cost paid is lost
});
