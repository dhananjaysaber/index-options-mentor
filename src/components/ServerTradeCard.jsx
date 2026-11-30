import { strategyName } from '../services/mainScreenPractice.js';
import { protectionLines } from '../services/serverTradeDetails.js';

const level = value => value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';
const clockTime = value => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : null;

const money = value => value != null && Number.isFinite(Number(value)) ? '₹' + Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';

/** A trade held by Server practice, shown on the Trade, Scalp and Positions screens. */
export default function ServerTradeCard({ trade, server }) {
  const gain = trade.entry != null && trade.lastPrice != null ? (trade.lastPrice - trade.entry) * trade.quantity : null;
  const selling = trade.selling || server.pending[trade.strategy] === 'sell';
  const details = trade.details;
  const bought = clockTime(details?.openedAt);
  const protection = protectionLines(trade);
  return <section className="fyers-ref-card server-trade-card" aria-label={`Open ${strategyName(trade.strategy)} server practice trade`}>
    <header><span>OPEN · {strategyName(trade.strategy).toUpperCase()} · SERVER PRACTICE</span><strong>{trade.symbol}</strong></header>
    {trade.entry != null ? <dl>
      <div><dt>Qty</dt><dd>{trade.quantity}</dd></div>
      <div><dt>Bought</dt><dd>{money(trade.entry)}</dd></div>
      <div><dt>Last seen</dt><dd>{money(trade.lastPrice)}</dd></div>
      <div><dt>Stop</dt><dd>{money(trade.stop)}</dd></div>
    </dl> : <p>Waiting for the practice buy to fill.</p>}
    {trade.entry != null && details && <>
      <dl>
        <div><dt>Side</dt><dd>{details.side || '—'}</dd></div>
        <div><dt>NIFTY entry</dt><dd>{level(details.underlyingEntry)}</dd></div>
        <div><dt>NIFTY stop</dt><dd>{level(details.underlyingStop)}</dd></div>
        <div><dt>NIFTY target</dt><dd>{level(details.underlyingTarget)}</dd></div>
      </dl>
      <p>{bought ? `Bought at ${bought}. ` : ''}{trade.strategy === 'SCALP' && details.scalpMaxHoldMinutes ? `Time limit ${details.scalpMaxHoldMinutes} minutes. ` : ''}{protection.length ? protection.join(' · ') : 'Profit protection has not switched on yet.'}</p>
    </>}
    {gain != null && <p className={gain >= 0 ? 'positive' : 'danger'}>Open result about {gain >= 0 ? '+' : '−'}{money(Math.abs(gain))}, before charges</p>}
    <button type="button" className="server-trade-sell" disabled={selling || trade.entry == null} onClick={() => server.sell(trade)}>{selling ? 'SELLING…' : 'PRACTICE SELL'}</button>
  </section>;
}
