import { strategyName } from '../services/mainScreenPractice.js';
import { protectionLines } from '../services/serverTradeDetails.js';

const level = value => value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';
const clockTime = value => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : null;

const money = value => value != null && Number.isFinite(Number(value)) ? '₹' + Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';

/** A trade held by your server, practice or real, on the Trade, Scalp and Positions screens. */
export default function ServerTradeCard({ trade, server }) {
  const gain = trade.entry != null && trade.lastPrice != null ? (trade.lastPrice - trade.entry) * trade.quantity : null;
  const cost = trade.entry != null ? trade.entry * trade.quantity : 0;
  const percent = gain != null && cost > 0 ? gain / cost * 100 : null;
  const sign = value => value > 0 ? '+' : value < 0 ? '−' : '';
  const selling = trade.selling || server.pending[trade.strategy] === 'sell';
  const details = trade.details;
  const bought = clockTime(details?.openedAt);
  const protection = protectionLines(trade);
  const moneyWords = trade.real ? 'Real money, before charges' : 'Practice money, before charges';
  return <section className={`fyers-ref-card server-trade-card${trade.real ? ' is-real-money' : ''}`} aria-label={`Open ${strategyName(trade.strategy)} ${trade.real ? 'real-money' : 'server practice'} trade`}>
    <header><span>OPEN · {strategyName(trade.strategy).toUpperCase()} · {trade.real ? 'REAL MONEY' : 'SERVER PRACTICE'}</span><strong>{trade.symbol}</strong></header>
    {trade.entry != null && <div className={`server-trade-pnl ${gain == null ? '' : gain >= 0 ? 'is-profit' : 'is-loss'}`}>
      <span>{gain == null ? 'Profit / loss now' : gain >= 0 ? 'Profit now' : 'Loss now'}</span>
      <strong>{gain == null ? 'Waiting for a price' : sign(gain) + money(Math.abs(gain))}</strong>
      <small>{percent == null ? moneyWords : `${sign(percent)}${Math.abs(percent).toFixed(2)}% · ${moneyWords.toLowerCase()}`}</small>
    </div>}
    {trade.entry != null ? <dl>
      <div><dt>Qty</dt><dd>{trade.quantity}</dd></div>
      <div><dt>Bought</dt><dd>{money(trade.entry)}</dd></div>
      <div><dt>Last seen</dt><dd>{money(trade.lastPrice)}</dd></div>
      <div><dt>Stop</dt><dd>{money(trade.stop)}</dd></div>
    </dl> : <p>{trade.real ? 'Waiting for the real buy to be confirmed. Check FYERS if this stays.' : 'Waiting for the practice buy to fill.'}</p>}
    {trade.real && trade.protected === false && !selling && <p className="main-practice-note is-unclear" role="alert">The stop is NOT confirmed. Check FYERS now.</p>}
    {trade.entry != null && details && <>
      <dl>
        <div><dt>Side</dt><dd>{details.side || '—'}</dd></div>
        <div><dt>NIFTY entry</dt><dd>{level(details.underlyingEntry)}</dd></div>
        <div><dt>NIFTY stop</dt><dd>{level(details.underlyingStop)}</dd></div>
        <div><dt>NIFTY target</dt><dd>{level(details.underlyingTarget)}</dd></div>
      </dl>
      <p>{bought ? `Bought at ${bought}. ` : ''}{trade.strategy === 'SCALP' && details.scalpMaxHoldMinutes ? `Time limit ${details.scalpMaxHoldMinutes} minutes. ` : ''}{protection.length ? protection.join(' · ') : 'Profit protection has not switched on yet.'}</p>
    </>}
    <button type="button" className="server-trade-sell" disabled={selling || trade.entry == null} onClick={() => server.sell(trade)}>{selling ? 'SELLING…' : trade.real ? 'REAL SELL' : 'PRACTICE SELL'}</button>
  </section>;
}
