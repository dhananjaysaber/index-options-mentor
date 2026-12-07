// Practice and Real keep their own Amount per trade. A mode without its own saved amount
// uses the older single amount, so nothing changes until you save one.
export function amountFor(settings, real) {
  const own = Number(real ? settings?.realTradeAmount : settings?.practiceTradeAmount);
  return Number.isFinite(own) && own > 0 ? own : Number(settings?.tradeAmount);
}
