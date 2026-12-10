import './EntryWhy.css';

const MARK = { pass: '✓', fail: '✕', off: '–', unchecked: '–' };
const rowText = row => (row.state === 'off' ? `${row.would === false ? 'would block' : 'would pass'} · ${row.text}` : row.text);

/** The reason panel. It always takes the same room, so the buttons below never move. */
export default function EntryWhy({ why, message }) {
  return <section className={`iom-why ${why.tone}`} role="status" aria-live="polite" aria-label="Why a buy is or is not accepted">
    <div className="iom-why-top"><span className={`iom-chip ${why.tone}`}>{why.chip}</span><span className="iom-ctx">{why.context}</span></div>
    <h3>{why.headline}</h3>
    <p>{why.detail}</p>
    <ul>{why.rows.map(row => <li key={row.key} className={`f ${row.state}`}><i aria-hidden="true">{MARK[row.state] || '–'}</i><b>{row.name}</b><em>{row.tag || (row.on ? 'ON' : 'OFF')}</em><span>{rowText(row)}</span></li>)}</ul>
    <div className={`iom-msg ${message?.kind || ''}`}>{message?.message || why.foot}</div>
  </section>;
}
