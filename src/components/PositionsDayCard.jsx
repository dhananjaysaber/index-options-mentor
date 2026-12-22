import { DAY_ROWS } from '../services/positionsDay.js';
import './PositionsDay.css';

const rupees = value => (value < 0 ? '−' : value > 0 ? '+' : '') + '₹' + Math.round(Math.abs(value)).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const tone = value => (value > 0 ? 'pd-up' : value < 0 ? 'pd-down' : '');

// The totals for the tab you are on, then one table that adds up every tab. The last line is the sum of the rows above it.
export default function PositionsDayCard({ day, slot, scope, mode = 'closed' }) {
  if (mode === 'open') return <OpenNow day={day} />;
  const mine = day.rows[slot] || day.all;
  const name = (DAY_ROWS.find(([key]) => key === slot) || ['', 'All'])[1];
  return <section className="pd-card" aria-label="Today's totals">
    {scope !== 'closed today' && <p className="pd-scope">{name} · {scope}</p>}
    <div className="pd-tiles">
      <div><span>Closed</span><b>{mine.closed}</b></div>
      <div><span>Wins</span><b className="pd-up">{mine.wins}</b></div>
      <div><span>Losses</span><b className="pd-down">{mine.losses}</b></div>
      <div><span>Net</span><b className={tone(mine.net)}>{rupees(mine.net)}</b></div>
    </div>
    {mine.open > 0 && <p className="pd-open">Open now · {mine.open} trade{mine.open === 1 ? '' : 's'} · <b className={tone(mine.openPnl)}>{mine.openUnpriced === mine.open ? 'no fresh price' : rupees(mine.openPnl)}</b> <small>not in Net until closed</small></p>}
    <table className="pd-table"><caption>All strategies today</caption>
      <thead><tr><th>Strategy</th><th>Closed</th><th>Open</th><th>Net (closed)</th></tr></thead>
      <tbody>{DAY_ROWS.map(([key, label]) => { const row = day.rows[key]; return <tr key={key} className={key === slot ? 'pd-here' : ''}>
        <td>{label}</td><td>{row.closed}</td><td>{row.open || '–'}</td><td className={tone(row.net)}>{row.closed ? rupees(row.net) : '–'}</td></tr>; })}</tbody>
      <tfoot><tr><td>All</td><td>{day.all.closed}</td><td>{day.all.open || '–'}</td><td className={tone(day.all.net)}>{rupees(day.all.net)}</td></tr></tfoot>
    </table>
  </section>;
}

// The Open tab: what is open right now, and how it stands. None of it is in a strategy's Net until the trade closes.
function OpenNow({ day }) {
  const all = day.all;
  if (!all.open) return null;
  const unpriced = all.openUnpriced;
  return <section className="pd-card" aria-label="Open now">
    <p className="pd-scope">Open now · live result, not yet in Net</p>
    <div className="pd-tiles">
      <div><span>Open</span><b>{all.open}</b></div>
      <div><span>In profit</span><b className="pd-up">{all.openWins}</b></div>
      <div><span>In loss</span><b className="pd-down">{all.openLosses}</b></div>
      <div><span>Live result</span><b className={tone(all.openPnl)}>{unpriced === all.open ? '—' : rupees(all.openPnl)}</b></div>
    </div>
    {unpriced > 0 && unpriced < all.open && <p className="pd-open">{unpriced} trade{unpriced === 1 ? ' has' : 's have'} no fresh price, so {unpriced === 1 ? 'it is' : 'they are'} left out of the live result.</p>}
  </section>;
}
