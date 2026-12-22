import { useState } from 'react';
import { boardGroups, gainOf } from '../services/positionsBoard.js';
import { sellTrade } from '../services/moneyMode.js';
import { strategyName } from '../services/mainScreenPractice.js';
import { protectionLines } from '../services/serverTradeDetails.js';
import { optionName, versionName } from '../services/desktopViews.js';
import useDesktop from '../hooks/useDesktop.js';
import './PositionsBoard.css';

const fetcher = (url, init) => fetch(url, init);
const rupees = value => '₹' + Math.round(Math.abs(Number(value))).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const price = value => (value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');

// One compact card per open trade. The Sell button is always top right, beside the live result.
export function PositionCard({ trade, onSell, selling, note }) {
  const gain = gainOf(trade);
  const waiting = trade.entry == null;
  const busy = selling || trade.selling;
  const protection = protectionLines(trade);
  const option = optionName(trade.symbol);
  const label = trade.real ? 'REAL MONEY' : trade.variant ? 'PRACTICE VERSION' : 'PRACTICE';
  return <section className={`pb-card${trade.real ? ' pb-real' : ''}`} aria-label={`Open ${strategyName(trade.strategy)}`}>
    <header>
      <div className="pb-who">
        <div className="pb-tagrow"><b className={trade.real ? 'pb-chip pb-chip-real' : 'pb-chip'}>{label}</b><strong>{strategyName(trade.strategy)}</strong></div>
        <em className="pb-rules">Rules: {rulesOf(trade)}</em>
      </div>
      <span className={`pb-pnl ${gain == null ? '' : gain >= 0 ? 'pb-up' : 'pb-down'}`}>{gain == null ? '—' : (gain >= 0 ? '+' : '−') + rupees(gain)}</span>
    </header>
    <h3 className="pb-contract">{option.name || trade.symbol}{option.expiry && <small>{option.expiry}</small>}</h3>
    {waiting ? <p className="pb-line">{trade.real ? 'Waiting for the real buy to be confirmed. Check FYERS if this stays.' : 'Waiting for the buy to fill.'}</p>
      : <dl className="pb-grid">
        <div><dt>Qty</dt><dd>{trade.quantity}</dd></div>
        <div><dt>Bought</dt><dd>{price(trade.entry)}</dd></div>
        <div><dt>Now</dt><dd>{price(trade.lastPrice)}</dd></div>
        {trade.strategy === 'J'
          ? <div className="pb-trail"><dt>Nifty stop</dt><dd>{price(trade.stop)}<i aria-hidden="true"> ↗</i></dd></div>
          : <div><dt>Stop</dt><dd>{price(trade.stop)}</dd></div>}
      </dl>}
    {!waiting && trade.strategy === 'J' && <p className="pb-line pb-trailnote">Trailing stop: moves with the Supertrend line on the Nifty chart, never back. This is a Nifty level, not an option price.</p>}
    {trade.real && trade.protected === false && !busy && <p className="pb-alert" role="alert">The stop is NOT confirmed. Check FYERS now.</p>}
    {note && <p className="pb-note" role="status">{note}</p>}
    <button type="button" className="pb-sell" disabled={busy || waiting} onClick={() => onSell(trade)}>{busy ? 'SELLING…' : trade.real ? 'REAL SELL' : 'SELL'}</button>
    {trade.details && <details><summary>Details</summary>
      <p className="pb-line">{trade.details.side || ''} · NIFTY entry {price(trade.details.underlyingEntry)} · stop {price(trade.details.underlyingStop)} · target {price(trade.details.underlyingTarget)}</p>
      <p className="pb-line">{protection.length ? protection.join(' · ') : 'Profit protection has not switched on yet.'}</p>
    </details>}
  </section>;
}

const rulesOf = trade => trade.variant ? (trade.label.split(' · ').slice(1).join(' · ') || 'Standard')
  : Array.isArray(trade.entryFilters) && trade.entryFilters.length ? versionName(trade) : 'Standard rules';

// Wide screens: one table. Real money rows first (red), practice rows below. Sell is always last.
function Table({ trades, onSell, selling, notes }) {
  return <div className="pb-tablewrap"><table className="pb-table">
    <thead><tr><th>Money</th><th>Rules followed</th><th>Option</th><th>Qty</th><th>Bought</th><th>Now</th><th>Stop</th><th>Result</th><th>Sell</th></tr></thead>
    <tbody>{trades.map(trade => {
      const gain = gainOf(trade);
      const waiting = trade.entry == null;
      const busy = selling(trade) || trade.selling;
      return <tr key={trade.id} className={trade.real ? 'pb-real-row' : ''}>
        <td><b className={trade.real ? 'pb-chip pb-chip-real' : 'pb-chip'}>{trade.real ? 'Real money' : 'Practice'}</b></td>
        <td>{strategyName(trade.strategy)} · {rulesOf(trade)}{notes[trade.id] && <small className="pb-cellnote">{notes[trade.id]}</small>}{trade.real && trade.protected === false && !busy && <small className="pb-alert">The stop is NOT confirmed. Check FYERS now.</small>}</td>
        <td>{trade.symbol}</td>
        <td>{waiting ? '—' : trade.quantity}</td>
        <td>{waiting ? 'Waiting…' : price(trade.entry)}</td>
        <td>{price(trade.lastPrice)}</td>
        <td>{price(trade.stop)}</td>
        <td className={gain == null ? '' : gain >= 0 ? 'pb-up' : 'pb-down'}><b>{gain == null ? '—' : (gain >= 0 ? '+' : '−') + rupees(gain)}</b></td>
        <td><button type="button" className="pb-sell" disabled={busy || waiting} onClick={() => onSell(trade)}>{busy ? 'SELLING…' : trade.real ? 'REAL SELL' : 'SELL'}</button></td>
      </tr>;
    })}</tbody>
  </table></div>;
}

export default function PositionsBoard({ server, filter = 'all', showVersions = true, extra = [], quietEmpty = false }) {
  const [selling, setSelling] = useState({});
  const [notes, setNotes] = useState({});
  const groups = boardGroups(server.status);
  // Every open trade is listed, each marked Practice or Real money. The chips above only narrow the list.
  const real = filter === 'all' || filter === 'real' ? groups.real : [];
  const paper = groups.paper.filter(trade => (filter === 'all' ? (showVersions || !trade.variant) : filter === 'practice' ? !trade.variant : filter === 'versions' ? Boolean(trade.variant) : false));
  const desktop = useDesktop();
  // Open J trades come from their own server list. They are shown with the same card so nothing open is ever hidden.
  const others = extra.filter(item => item.trade).map(item => item.trade);

  async function sell(trade) {
    const other = extra.find(item => item.trade?.id === trade.id);
    if (other) { await other.sell(trade); return; }
    // A real sale and your own practice trade use the same sell as before.
    if (!trade.variant) { await server.sell(trade); return; }
    setSelling(old => ({ ...old, [trade.id]: true }));
    try { await sellTrade(fetcher, trade); setNotes(old => ({ ...old, [trade.id]: 'Sell sent. It stays here until the server shows it closed.' })); }
    catch (failure) { setNotes(old => ({ ...old, [trade.id]: 'The sale was not confirmed. ' + failure.message })); }
    setSelling(old => ({ ...old, [trade.id]: false }));
    server.refresh?.();
  }
  if (!real.length && !paper.length && !others.length) return quietEmpty ? null : <p className="main-practice-note pb-empty">No open trades{filter === 'all' ? '' : ' in this list'}.</p>;
  const card = trade => <PositionCard key={trade.id} trade={trade} onSell={sell} selling={Boolean(selling[trade.id]) || (!trade.variant && server.pending[trade.strategy] === 'sell')} note={notes[trade.id]} />;
  const isSelling = trade => Boolean(selling[trade.id]) || (!trade.variant && server.pending[trade.strategy] === 'sell');
  if (desktop) return <div className="pb-board"><Table trades={[...real, ...paper, ...others]} onSell={sell} selling={isSelling} notes={notes} /></div>;
  return <div className="pb-board">
    {real.length > 0 && <><h2 className="pb-title pb-title-real">Real money · {real.length}</h2><div className="pb-list">{real.map(card)}</div></>}
    {paper.length > 0 && <><h2 className="pb-title">Practice · {paper.length}</h2><div className="pb-list">{paper.map(card)}</div></>}
    {others.length > 0 && <><h2 className="pb-title">J Strategy · {others.length}</h2><div className="pb-list">{others.map(trade => <PositionCard key={trade.id} trade={trade} onSell={sell} selling={Boolean(trade.selling)} />)}</div></>}
  </div>;
}
