// Spread (practice only): a bull call spread when the bias is up, a bear put spread when it is down,
// and no trade when the market is sideways. A pure function of the same reading the other strategies use.
// It never reads or changes the 13-point or Scalp rules, and it never places an order.

export const SPREAD = Object.freeze({
  width: 100,          // points between the two strikes
  volumeTimes: 2,      // the confirming candle needs at least 2x the average volume
  volumeLookback: 20,  // earlier 5-minute candles the average is taken from
  oiBuildingPct: 5,    // call (or put) OI up by this much or more at the level counts as "still building"
  levelReach: 50       // strikes within this many points of the level are "at the level"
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

/** Pick the two strikes. Bull: buy the at-the-money call, sell the call one width higher. Bear: the put mirror. */
export function pickLegs(chainRows, side, spot) {
  const rows = (Array.isArray(chainRows) ? chainRows : []).filter(r => r?.option_type === side && num(r.ltp) > 0 && num(r.bid) > 0 && num(r.ask) > 0);
  if (!rows.length || !Number.isFinite(spot)) return null;
  const strikeOf = r => num(r.strike_price);
  const buy = rows.reduce((best, r) => (Math.abs(strikeOf(r) - spot) < Math.abs(strikeOf(best) - spot) ? r : best), rows[0]);
  const sellStrike = side === 'CE' ? strikeOf(buy) + SPREAD.width : strikeOf(buy) - SPREAD.width;
  const sell = rows.find(r => strikeOf(r) === sellStrike);
  if (!sell) return null;
  // The cost uses the price you would really pay: the ask for the buy leg, the bid for the sell leg.
  const debit = num(buy.ask) - num(sell.bid);
  const width = Math.abs(strikeOf(sell) - strikeOf(buy));
  if (!(debit > 0 && debit < width)) return null;
  return {
    buy: { symbol: buy.symbol, strike: strikeOf(buy), optionType: side, ask: num(buy.ask), bid: num(buy.bid), ltp: num(buy.ltp) },
    sell: { symbol: sell.symbol, strike: strikeOf(sell), optionType: side, ask: num(sell.ask), bid: num(sell.bid), ltp: num(sell.ltp) },
    debit: Math.round(debit * 100) / 100, width,
    maxProfitPerUnit: Math.round((width - debit) * 100) / 100,
    breakEven: side === 'CE' ? strikeOf(buy) + debit : strikeOf(buy) - debit
  };
}

/**
 * Evaluate the four rules. Every rule must pass. `reasons` says in plain words what is missing.
 * input: { snapshot, candles5, chainRows }
 */
export function evaluateSpreadSetup({ snapshot, candles5, chainRows, futuresCandles } = {}) {
  const market = snapshot?.market || {};
  const side = ['CE', 'PE'].includes(snapshot?.decision?.side) ? snapshot.decision.side : null;
  const reasons = [];
  const live = market.phase === 'LIVE';
  if (!live) reasons.push('The market is not in its live session.');

  // 1. Direction: the higher-timeframe trend and VWAP agree with the bias.
  const direction = Boolean(side) && passed(row(snapshot, 'htf')) && passed(row(snapshot, 'vwap'));
  if (!side) reasons.push('No clear bias, so no spread.');
  else if (!direction) reasons.push('Higher-timeframe trend and VWAP do not agree yet.');

  // 2. Location: previous day high or low, or the opening range.
  const location = passed(row(snapshot, 'pd')) || passed(row(snapshot, 'orb'));
  if (side && !location) reasons.push('Price is not at the previous day high or low, or the opening range.');

  // 3. Confirmation: a candle close beyond the level, volume at least 2x average, and the retest holding. All three.
  const closed = passed(row(snapshot, 'close'));
  // Volume comes from the Nifty futures 3-minute candles (the index itself carries almost none). The last candle is still forming, so it is left out.
  // If no volume can be read at all, that leg is not held against the setup; it is shown as unknown.
  const futures = Array.isArray(futuresCandles) ? futuresCandles.slice(0, -1) : [];
  const ratio = volumeRatio(futures.length ? futures : candles5);
  const volume = ratio === null || ratio >= SPREAD.volumeTimes;
  const retest = snapshot?.setup?.retestStatus === 'HELD';
  if (side && !closed) reasons.push('No candle has closed beyond the level yet.');
  if (side && !volume) reasons.push(`Volume is ${ratio.toFixed(1)}x average; it needs ${SPREAD.volumeTimes}x.`);
  if (side && !retest) reasons.push('The retest has not held yet.');
  const confirmation = closed && volume && retest;

  // 4. Option-data veto: skip when OI is still building at the level.
  const level = num(snapshot?.structure?.trigger);
  const building = side ? oiBuilding(chainRows, side, level) : null;
  const oiOk = building !== true; // unknown is not a veto: only OI clearly still building skips the trade
  if (side && building === true) reasons.push(`${side === 'CE' ? 'Call' : 'Put'} OI is still building at the level, so Spread skips it.`);

  const rules = { direction, location, confirmation, oiVeto: oiOk };
  const eligible = live && Boolean(side) && direction && location && confirmation && oiOk;
  const legs = eligible ? pickLegs(chainRows, side, num(market.spot)) : null;
  if (eligible && !legs) reasons.push('No two-strike spread with a sensible price is available.');
  return {
    state: !side ? 'NO_TRADE' : eligible && legs ? 'READY' : 'WAITING',
    kind: side === 'CE' ? 'BULL_CALL_SPREAD' : side === 'PE' ? 'BEAR_PUT_SPREAD' : null,
    side, rules, volumeRatio: ratio, level: Number.isFinite(level) ? level : null,
    underlyingStop: num(snapshot?.structure?.underlyingStop),
    legs, eligible: Boolean(eligible && legs), reasons
  };
}

export const SPREAD_EXIT = Object.freeze({
  targetShareOfMaxProfit: 0.6, // take profit when 60% of the most the spread can make is made
  stopShareOfDebit: 0.5        // stop when half of the cost paid is lost
});
