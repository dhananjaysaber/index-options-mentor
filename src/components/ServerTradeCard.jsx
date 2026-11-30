import { strategyName } from '../services/mainScreenPractice.js';

const money = value => value != null && Number.isFinite(Number(value)) ? '₹' + Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';

/** A trade held by Server practice, shown on the Trade, Scalp and Positions screens. */
export default function ServerTradeCard({ trade, server }) {
  const gain = trade.entry != null && trade.lastPrice != null ? (trade.lastPrice - trade.entry) * trade.quantity : null;
  const selling = trade.selling || server.pending[trade.strategy] === 'sell';
  return <section className="fyers-ref-card server-trade-card" aria-label={`Open ${strategyName(trade.strategy)} server practice trade`}>
    <header><span>OPEN · {strategyName(trade.strategy).toUpperCase()} · SERVER PRACTICE</span><strong>{trade.symbol}</strong></header>
    {trade.entry != null ? <dl>
      <div><dt>Qty</dt><dd>{trade.quantity}</dd></div>
      <div><dt>Bought</dt><dd>{money(trade.entry)}</dd></div>
      <div><dt>Last seen</dt><dd>{money(trade.lastPrice)}</dd></div>
      <div><dt>Stop</dt><dd>{money(trade.stop)}</dd></div>
    </dl> : <p>Waiting for the practice buy to fill.</p>}
    {gain != null && <p className={gain >= 0 ? 'positive' : 'danger'}>Open result about {gain >= 0 ? '+' : '−'}{money(Math.abs(gain))}, before charges</p>}
    <button type="button" className="server-trade-sell" disabled={selling || trade.entry == null} onClick={() => server.sell(trade)}>{selling ? 'SELLING…' : 'PRACTICE SELL'}</button>
  </section>;
}
