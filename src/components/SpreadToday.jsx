import { TradeRows } from './History.jsx';

// A closed Spread trade shaped like the journal's own record of it, so it shows as the same row as every other closed trade.
export const spreadClosedRecord = trade => ({
  id: 'practice:' + trade.id, mode: 'PAPER', executionMode: 'SERVER_PRACTICE', serverPractice: true, strategyFamily: 'SPREAD', strategyTier: 'SPREAD', strategyTierLabel: 'Spread',
  spreadKind: trade.kind, side: trade.side, symbol: `${trade.legs?.buy?.symbol || ''} / ${trade.legs?.sell?.symbol || ''}`, spreadLegs: trade.legs, legPnl: trade.legPnl,
  netDebit: trade.entry, maxLoss: trade.maxLoss, maxProfit: trade.maxProfit, breakEven: trade.breakEven, quantity: trade.quantity, lots: trade.lots,
  entry: trade.entry, exit: trade.exit, pnl: trade.pnl, status: 'CLOSED', openedAt: Number.isFinite(Number(trade.created)) ? new Date(Number(trade.created) * 1000).toISOString() : trade.openedAt,
  closedAt: trade.closedAt, exitReason: trade.exitReason, closedBy: 'SERVER_PRACTICE'
});
export default function SpreadClosedRows({ trades }) {
  return trades.length ? <div className="history-panel history-panel-v2"><TradeRows trades={trades.map(spreadClosedRecord)} everything={[]} /></div> : null;
}
