import { plain, rupees, signed, spreadName, total } from '../services/spreadView.js';
import './SpreadCard.css';

// One grouped card for the whole spread: one combined result, each leg underneath, one sell button.
export default function SpreadCard({ trade, onSell, selling, closed = false }) {
  const pnl = trade.pnl;
  const combined = closed ? trade.pnl : pnl?.combined;
  const leg = trade.legs || {};
  const buy = leg.buy || {}, sell = leg.sell || {};
  const legPnl = closed ? trade.legPnl : pnl;
  const tone = combined == null ? '' : combined >= 0 ? 'sp-up' : 'sp-down';
  return <section className="sp-card" aria-label={`${closed ? 'Closed' : 'Open'} ${spreadName(trade.kind)}`}>
    <header>
      <div><span className="sp-chip">SPREAD · PRACTICE</span><strong>{spreadName(trade.kind)}</strong><small>{trade.lots} lot{trade.lots === 1 ? '' : 's'} · qty {trade.quantity}</small></div>
      <div className="sp-act"><span className={`sp-pnl ${tone}`}>{signed(combined)}</span>
        {!closed && <button type="button" className="sp-sell" disabled={selling || trade.exitRequested} onClick={() => onSell(trade)}>{selling || trade.exitRequested ? 'SELLING…' : 'SELL BOTH LEGS'}</button>}</div>
    </header>
    {!closed && combined == null && <p className="sp-line">Live prices are not fresh, so the result is not shown. Nothing is guessed.</p>}
    <div className="sp-legs">
      <div><span>BUY LEG</span><strong>{buy.symbol}</strong><small>In {plain(buy.entry)} · {closed ? 'Out' : 'Now'} {plain(closed ? buy.exit : trade.now?.buy)}</small><b className={legPnl?.buy >= 0 ? 'sp-up' : 'sp-down'}>{signed(legPnl?.buy)}</b></div>
      <div><span>SELL LEG</span><strong>{sell.symbol}</strong><small>In {plain(sell.entry)} · {closed ? 'Out' : 'Now'} {plain(closed ? sell.exit : trade.now?.sell)}</small><b className={legPnl?.sell >= 0 ? 'sp-up' : 'sp-down'}>{signed(legPnl?.sell)}</b></div>
    </div>
    <div className="sp-facts">
      <div><span>Net cost (max loss)</span><b>{rupees(total(trade.maxLoss, trade))}</b></div>
      <div><span>Max profit</span><b>{rupees(total(trade.maxProfit, trade))}</b></div>
      <div><span>Break-even</span><b>{plain(trade.breakEven)}</b></div>
    </div>
    {closed && trade.exitReason && <p className="sp-line">Closed: {String(trade.exitReason).replace(/^SPREAD_/, '').replace(/_/g, ' ').toLowerCase()}</p>}
  </section>;
}
