import { useState } from 'react';
import { boardGroups, gainOf } from '../services/positionsBoard.js';
import { sellTrade } from '../services/moneyMode.js';
import { strategyName } from '../services/mainScreenPractice.js';
import { protectionLines } from '../services/serverTradeDetails.js';
import './PositionsBoard.css';

const fetcher = (url, init) => fetch(url, init);
const rupees = value => '₹' + Math.abs(Number(value)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const price = value => (value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');

// One compact card per open trade. The Sell button is always top right, beside the live result.
function Card({ trade, onSell, selling, note }) {
  const gain = gainOf(trade);
  const waiting = trade.entry == null;
  const busy = selling || trade.selling;
  const protection = protectionLines(trade);
  const title = trade.real ? `${strategyName(trade.strategy)} · REAL MONEY` : `${trade.variant ? strategyName(trade.strategy) + ' · ' + trade.label.split(' · ').slice(1).join(' · ') : strategyName(trade.strategy) + ' · practice'}`;
  return <section className={`pb-card${trade.real ? ' pb-real' : ''}`} aria-label={`Open ${title}`}>
    <header>
      <div className="pb-who"><strong>{title}</strong><span>{trade.symbol}</span></div>
      <div className="pb-act">
        <span className={`pb-pnl ${gain == null ? '' : gain >= 0 ? 'pb-up' : 'pb-down'}`}>{gain == null ? '—' : (gain >= 0 ? '+' : '−') + rupees(gain)}</span>
        <button type="button" className="pb-sell" disabled={busy || waiting} onClick={() => onSell(trade)}>{busy ? 'SELLING…' : trade.real ? 'REAL SELL' : 'SELL'}</button>
      </div>
    </header>
    {waiting ? <p className="pb-line">{trade.real ? 'Waiting for the real buy to be confirmed. Check FYERS if this stays.' : 'Waiting for the buy to fill.'}</p>
      : <p className="pb-line">Qty {trade.quantity} · Bought {price(trade.entry)} · Now {price(trade.lastPrice)} · Stop {price(trade.stop)}</p>}
    {trade.real && trade.protected === false && !busy && <p className="pb-alert" role="alert">The stop is NOT confirmed. Check FYERS now.</p>}
    {note && <p className="pb-note" role="status">{note}</p>}
    {trade.details && <details><summary>Details</summary>
      <p className="pb-line">{trade.details.side || ''} · NIFTY entry {price(trade.details.underlyingEntry)} · stop {price(trade.details.underlyingStop)} · target {price(trade.details.underlyingTarget)}</p>
      <p className="pb-line">{protection.length ? protection.join(' · ') : 'Profit protection has not switched on yet.'}</p>
    </details>}
  </section>;
}

export default function PositionsBoard({ server }) {
  const [selling, setSelling] = useState({});
  const [notes, setNotes] = useState({});
  const { real, paper } = boardGroups(server.status);

  async function sell(trade) {
    // A real sale and your own practice trade use the same sell as before.
    if (!trade.variant) { await server.sell(trade); return; }
    setSelling(old => ({ ...old, [trade.id]: true }));
    try { await sellTrade(fetcher, trade); setNotes(old => ({ ...old, [trade.id]: 'Sell sent. It stays here until the server shows it closed.' })); }
    catch (failure) { setNotes(old => ({ ...old, [trade.id]: 'The sale was not confirmed. ' + failure.message })); }
    setSelling(old => ({ ...old, [trade.id]: false }));
    server.refresh?.();
  }
  if (!real.length && !paper.length) return null;
  const card = trade => <Card key={trade.id} trade={trade} onSell={sell} selling={Boolean(selling[trade.id]) || (!trade.variant && server.pending[trade.strategy] === 'sell')} note={notes[trade.id]} />;
  return <div className="pb-board">
    {real.length > 0 && <><h2 className="pb-title pb-title-real">Real money · {real.length}</h2><div className="pb-list">{real.map(card)}</div></>}
    {paper.length > 0 && <><h2 className="pb-title">Paper · {paper.length}</h2><div className="pb-list">{paper.map(card)}</div></>}
  </div>;
}
