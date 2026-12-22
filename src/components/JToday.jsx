import { PositionCard } from './PositionsBoard.jsx';
import { TradeRows } from './History.jsx';
import '../components/PositionsBoard.css';

const iso = seconds => (Number.isFinite(Number(seconds)) ? new Date(Number(seconds) * 1000).toISOString() : undefined);

// J's own trade records, shaped like the journal's, so the closed rows look exactly like the ones on Positions.
export const jClosedRecord = trade => ({
  id: trade.id, strategyFamily: 'J', strategyTier: 'J', strategyTierLabel: 'J Strategy', serverPractice: !trade.real, mode: trade.real ? 'LIVE' : 'PAPER',
  symbol: trade.symbol, quantity: trade.quantity, entry: trade.entry, exit: trade.exit, pnl: trade.pnl, side: trade.side, status: 'CLOSED',
  openedAt: trade.openedAt || iso(trade.created), closedAt: trade.closedAt, exitReason: trade.exitReason, closedBy: 'SERVER_PRACTICE',
  // Everything the server saved, so the detail screen is as full as the Journal's own copy.
  lots: trade.lots, lotSize: trade.lotSize, signalCandle: trade.signalCandle, jStop: trade.startStop ?? trade.stop, jReadings: trade.readings,
  jStopAtExit: trade.jStopAtExit ?? trade.stop, exitNifty: trade.exitNifty, stopTouchedAt: trade.stopTouchedAt, stopTouchedNifty: trade.stopTouchedNifty,
  peakUnrealizedPnl: trade.peakUnrealizedPnl, peakAt: trade.peakAt, peakNifty: trade.peakNifty, worstUnrealizedPnl: trade.worstUnrealizedPnl, maxProfitGivebackPnl: trade.maxProfitGivebackPnl
});
export const jBoardTrade = trade => ({ id: trade.id, strategy: 'J', symbol: trade.symbol, quantity: trade.quantity, entry: trade.entry, lastPrice: trade.now?.bid ?? null,
  stop: trade.stop, real: false, variant: false, details: { side: trade.side, underlyingStop: trade.stop } });

// Today on the J page: open trades as the same card Positions uses, closed trades as the same rows Positions uses.
export default function JToday({ open, closed, onSell, busy }) {
  return <>
    {open.length > 0 && <div className="pb-board"><div className="pb-list">{open.map(trade => <PositionCard key={trade.id} trade={jBoardTrade(trade)} onSell={() => onSell(trade)} selling={Boolean(busy?.[trade.id] || trade.exitRequested)} />)}</div></div>}
    {closed.length > 0 && <div className="history-panel history-panel-v2"><TradeRows trades={closed.map(jClosedRecord)} everything={[]} /></div>}
  </>;
}
