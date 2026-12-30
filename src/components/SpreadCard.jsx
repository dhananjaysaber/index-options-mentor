import { optionName } from '../services/desktopViews.js';
import { plain, rupees, signed, spreadName, spreadRisk } from '../services/spreadView.js';
import './SpreadCard.css';
import './PositionsBoard.css';

// One grouped card for the whole spread: one combined result, each leg underneath, one sell button.
export default function SpreadCard({ trade, onSell, selling, closed = false }) {
  const pnl = trade.pnl;
  const combined = closed ? trade.pnl : pnl?.combined;
  const leg = trade.legs || {};
  const buy = leg.buy || {}, sell = leg.sell || {};
  const legPnl = closed ? trade.legPnl : pnl;
  const risk = spreadRisk(trade);
  const tone = combined == null ? '' : combined >= 0 ? 'sp-up' : 'sp-down';
  if (!closed) {
    const gainTone = combined == null ? '' : combined >= 0 ? 'pb-up' : 'pb-down';
    const busy = selling || trade.exitRequested;
    return <section className="pb-card" aria-label={`Open ${spreadName(trade.kind)}`}>
      <header>
        <div className="pb-who">
          <div className="pb-tagrow"><b className="pb-chip">PRACTICE</b><strong>Spread</strong></div>
          <em className="pb-rules">{trade.lots} lot{trade.lots === 1 ? '' : 's'} · both legs sold together</em>
        </div>
        <span className={`pb-pnl ${gainTone}`}>{combined == null ? '—' : signed(combined)}</span>
      </header>
      <h3 className="pb-contract">{spreadName(trade.kind)}{optionName(buy.symbol).expiry && <small>{optionName(buy.symbol).expiry}</small>}</h3>
      <div className="sp2-legs" role="list">
        {[['BUY', buy, trade.now?.buy, legPnl?.buy, 'Bought', 'Now'], ['SELL', sell, trade.now?.sell, legPnl?.sell, 'Sold', 'Buy back']].map(([side, l, now, p, inWord, nowWord]) =>
          <div key={side} role="listitem" className={`sp2-leg sp2-${side.toLowerCase()}`}>
            <b className="sp2-side">{side}</b>
            <div className="sp2-what"><strong>{optionName(l.symbol).name || l.symbol}</strong><small>{inWord} {plain(l.entry)} <i aria-hidden="true">→</i> {nowWord} {plain(now)}</small></div>
            <span className={`sp2-pnl ${p == null ? '' : p >= 0 ? 'pb-up' : 'pb-down'}`}>{signed(p)}</span>
          </div>)}
      </div>
      {combined == null ? <p className="pb-line">Live prices are not fresh, so the result is not shown. Nothing is guessed.</p>
        : <dl className="pb-grid">
          <div><dt>Qty</dt><dd>{trade.quantity}</dd></div>
          <div><dt>Amount required</dt><dd className={rupees(risk.maxLoss).length > 7 ? 'pb-small' : ''}>{rupees(risk.maxLoss)}</dd></div>
          <div><dt>Max loss</dt><dd className={rupees(risk.maxLoss).length > 7 ? 'pb-small' : ''}>{rupees(risk.maxLoss)}</dd></div>
          <div><dt>Now</dt><dd>{plain(trade.now?.value)}</dd></div>
        </dl>}
      <button type="button" className="pb-sell" disabled={busy} onClick={() => onSell(trade)}>{busy ? 'SELLING…' : 'SELL BOTH LEGS'}</button>
      <details><summary>Details</summary>
        <p className="pb-line">Net cost {plain(trade.entry)} a unit · Max profit {rupees(risk.maxProfit)} · Break-even {plain(trade.breakEven)}</p>
      </details>
    </section>;
  }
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
      <div><span>Amount required</span><b>{rupees(risk.maxLoss)}</b></div>
      <div><span>Max loss</span><b>{rupees(risk.maxLoss)}</b></div>
      <div><span>Max profit</span><b>{rupees(risk.maxProfit)}</b></div>
      <div><span>Break-even</span><b>{plain(trade.breakEven)}</b></div>
    </div>
    {closed && trade.exitReason && <p className="sp-line">Closed: {String(trade.exitReason).replace(/^SPREAD_/, '').replace(/_/g, ' ').toLowerCase()}</p>}
  </section>;
}
