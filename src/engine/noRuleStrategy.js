// No Rule: the server picks the contract; there are no entry rules. Practice only, nothing is ever sent to FYERS.
// The pick is the option closest to the Nifty price (at the money) on each side, using a real bid and ask.
// Why at the money: it is the most traded strike, and the usual choice for quick intraday trades
// (Interactive Brokers, 5paisa). No volatility number decides the strike, because no researched rule for that was found.
const num = value => (Number.isFinite(Number(value)) ? Number(value) : NaN);

export function pickNoRule(chainRows, side, spot) {
  const price = num(spot);
  const rows = (Array.isArray(chainRows) ? chainRows : []).filter(row => row?.option_type === side
    && num(row.strike_price) > 0 && num(row.bid) > 0 && num(row.ask) > 0 && num(row.ask) >= num(row.bid) && typeof row.symbol === 'string');
  if (!rows.length || !(price > 0)) return null;
  // Nearest strike to the Nifty price; on a tie the lower strike, so the answer never flips between two readings.
  const best = rows.reduce((a, row) => {
    const da = Math.abs(num(a.strike_price) - price), db = Math.abs(num(row.strike_price) - price);
    return db < da || (db === da && num(row.strike_price) < num(a.strike_price)) ? row : a;
  }, rows[0]);
  return { symbol: best.symbol, strike: num(best.strike_price), optionType: side, ltp: num(best.ltp) || null, bid: num(best.bid), ask: num(best.ask) };
}

export function pickBoth(chainRows, spot) {
  return { CE: pickNoRule(chainRows, 'CE', spot), PE: pickNoRule(chainRows, 'PE', spot) };
}
