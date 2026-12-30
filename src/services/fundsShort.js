// "Why was my real-money buy refused for funds, and what can I do?" Plain words from the numbers the server saved.
// The server writes the refusal (price, lots, cost, fee reserve, the funds FYERS showed); nothing here is guessed.
const money = value => '₹' + Math.round(Number(value) || 0).toLocaleString('en-IN');
const NAMES = { CORE: '13-point', SCALP: 'Scalp', J: 'J Strategy' };

/** The notice for one strategy, or null when the server has no recent funds refusal for it. */
export function fundsShortView(status, strategy) {
  const d = status?.fundsShort?.[strategy];
  if (!d || !Number.isFinite(Number(d.needed)) || !Number.isFinite(Number(d.available))) return null;
  const lotSize = Number(d.lotSize) || (Number(d.lots) > 0 ? Number(d.quantity) / Number(d.lots) : 0);
  const unit = Number(d.price) * lotSize;                       // what one lot costs at this price
  const reserve = Number(d.reserve) || 0;
  const affordable = unit > 0 ? Math.max(0, Math.floor((Number(d.available) - reserve) / unit)) : 0;
  const contract = String(d.symbol || '').replace(/^NSE:NIFTY/, '');
  const optionName = d.symbol ? `${contract.slice(0, -2).replace(/^\d{2}[A-Z]{3}|^\d{2}[A-Z0-9]\d{2}/, '')} ${contract.slice(-2)}` : '';
  const steps = [`Add at least ${money(Math.ceil(Number(d.short) / 100) * 100)} to your FYERS account. The buy then goes through by itself.`];
  if (affordable >= 1 && Number(d.minLots) > affordable) steps.push(`Or lower Minimum lots to ${affordable} or less (Settings → Real settings). At this price ${affordable} ${affordable === 1 ? 'lot costs' : 'lots cost'} ${money(affordable * unit)}.`);
  else if (affordable >= 1 && Number(d.lots) > affordable) steps.push(`Or lower the Trade amount to about ${money(affordable * unit)} (Settings → Real settings). That buys ${affordable} ${affordable === 1 ? 'lot' : 'lots'} at this price.`);
  else if (affordable < 1) steps.push('Even one lot costs more than your available funds at this price. Add funds, or wait for a cheaper option.');
  steps.push('Or do nothing. The app tries again when a cheaper setup appears.');
  return {
    strategy, name: NAMES[strategy] || strategy, title: 'Not enough funds for this buy',
    summary: `${NAMES[strategy] || strategy} wanted to buy ${d.lots} ${Number(d.lots) === 1 ? 'lot' : 'lots'}${optionName ? ` of NIFTY ${optionName}` : ''} at ₹${Number(d.price).toFixed(2)}.`,
    rows: [['Cost', `${d.lots} × ${lotSize || '—'} × ₹${Number(d.price).toFixed(2)} = ${money(d.cost)}`], ['Fee reserve', money(reserve)], ['Needed', money(d.needed)], ['FYERS shows available', money(d.available)], ['Short by', money(d.short)]],
    steps, affordable
  };
}
