// Numbers for the No Rule page's own analysis. Pure arithmetic on the closed No Rule trades; nothing is estimated.
const money = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const sideOf = symbol => (/CE$/.test(String(symbol || '')) ? 'CE' : /PE$/.test(String(symbol || '')) ? 'PE' : '');

export function summarise(trades = []) {
  const list = trades.filter(trade => Number.isFinite(Number(trade?.pnl)));
  const wins = list.filter(trade => money(trade.pnl) > 0), losses = list.filter(trade => money(trade.pnl) < 0);
  const sum = rows => rows.reduce((total, trade) => total + money(trade.pnl), 0);
  return {
    trades: list.length, wins: wins.length, losses: losses.length,
    winRate: list.length ? Math.round((wins.length / list.length) * 100) : null,
    net: sum(list),
    avgWin: wins.length ? sum(wins) / wins.length : null,
    avgLoss: losses.length ? sum(losses) / losses.length : null,
    best: list.length ? Math.max(...list.map(trade => money(trade.pnl))) : null,
    worst: list.length ? Math.min(...list.map(trade => money(trade.pnl))) : null
  };
}
export const bySide = trades => ({ CE: summarise(trades.filter(trade => sideOf(trade.symbol) === 'CE')), PE: summarise(trades.filter(trade => sideOf(trade.symbol) === 'PE')) });
export { sideOf };
