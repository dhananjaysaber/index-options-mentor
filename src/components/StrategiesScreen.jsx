import './StrategiesScreen.css';
import SpreadCard from './SpreadCard.jsx';
import useSpreadStatus from '../hooks/useSpreadStatus.js';
import { headline, ruleRows, spreadName } from '../services/spreadView.js';

// Spread is practice only. It has no daily loss limit in practice, so it can take every valid
// setup for data. This screen shows the rules and the live status; the only thing it can change
// is the practice auto-buy switch and selling a practice spread.
const LEGS = [
  ['Bias up', 'Bull call spread', 'Buy the lower-strike call, sell the higher-strike call.'],
  ['Bias down', 'Bear put spread', 'Buy the higher-strike put, sell the lower-strike put.'],
  ['Sideways', 'No trade', 'Nothing is opened.']
];

export default function StrategiesScreen() {
  const { spread, problem, busy, note, sell, setAuto } = useSpreadStatus();
  const signal = spread?.signal;
  const rows = ruleRows(signal);
  return <div className="fyers-ref-page strat-page">
    <div className="strat-title"><h1>Strategies</h1><p>13-Point and Scalp are on their own tabs. New strategies live here.</p></div>
    <section className="strat-card" aria-label="Spread strategy">
      <div className="strat-head">
        <div><span className="strat-eyebrow">STRATEGY</span><h2>Spread</h2></div>
        <span className="strat-pill">PRACTICE ONLY</span>
      </div>
      <p className="strat-note">Defined risk: the most you can lose is the net debit paid for the two legs.</p>
      <div className="strat-legs">{LEGS.map(([bias, name, how]) => <div className="strat-leg" key={bias}><span>{bias}</span><strong>{name}</strong><small>{how}</small></div>)}</div>
      <h3 className="strat-sub">ENTRY RULES · ALL REQUIRED</h3>
      <ol className="strat-rules">{rows.map((row, index) => <li key={row.key} className={`strat-${row.state}`}><b>{index + 1}</b><div><strong>{row.name}</strong><span>{row.text}</span></div><em aria-label={row.state}>{row.state === 'pass' ? '✓' : row.state === 'wait' ? '…' : '–'}</em></li>)}</ol>
      <div className="strat-box"><strong>No daily loss limit in practice</strong><span>Every valid setup is taken so you have data. A loss limit will apply to real money only, decided later.</span></div>
      <div className="strat-status" role="status"><span>STATUS</span><strong>{problem && !spread ? 'Server not reachable · ' + problem : headline(signal, spread?.open)}</strong></div>
      {signal?.reasons?.length > 0 && !spread?.open.length && <ul className="strat-reasons">{signal.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {signal?.legs && !spread?.open.length && <p className="strat-note">Would use: buy {signal.legs.buy.symbol}, sell {signal.legs.sell.symbol} ({spreadName(signal.kind)}).</p>}
      {spread && <label className="strat-auto"><input type="checkbox" checked={Boolean(spread.settings.spreadAutoOpen)} onChange={event => setAuto(event.target.checked)} /><span>Practice auto-buy for Spread<small>Off by default. Pretend money only; no real order is ever sent.</small></span></label>}
      {note && <p className="strat-note" role="status">{note}</p>}
    </section>
    {spread?.open.map(trade => <SpreadCard key={trade.id} trade={trade} onSell={sell} selling={Boolean(busy[trade.id])} />)}
  </div>;
}
