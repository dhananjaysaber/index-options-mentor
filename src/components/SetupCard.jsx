import './SetupCard.css';

const MARK = { fail: '✕', wait: '…', ok: '✓' };

/**
 * The one decision card. The Mentor's answer comes first (approved, awaiting or not approved with each reason),
 * then the checks and the trade numbers. While a trade is open it shows only that a trade is open.
 */
export default function SetupCard({ approval, action, contract, score, onDetail, moneyRow, children, line, message, label }) {
  const open = approval.state === 'open' || approval.state === 'sending';
  const scoreEl = Number.isFinite(Number(score)) && score !== null
    ? (onDetail
      ? <button className="fyers-ref-score sc" type="button" onClick={onDetail} aria-label="Open 13-point Advanced detail"><b className={approval.tone}>{score}</b><small>/100</small><span>Advanced ›</span></button>
      : <div className="sc"><b className={approval.tone}>{score}</b><small>/100</small></div>)
    : <div className="sc sc-none" title="The Mentor gives a score only after it sees a clear CE or PE direction"><b>—</b><small>/100</small><span>No score yet · direction unclear</span></div>;
  return <section className={`fyers-ref-card fyers-ref-decision dc ${approval.tone}`} role="status" aria-live="polite" aria-label={label || 'Mentor decision'}>
    <div className="dc-top"><span className={`iom-chip ${approval.tone}`}>{approval.chip}</span><span className="iom-ctx">{approval.context}</span></div>
    <div className="fyers-ref-decision-top"><div><div className="fyers-ref-verdict"><strong>{action}</strong></div><div className="fyers-ref-contract">{contract}</div></div>{scoreEl}</div>
    <h3>{approval.headline}</h3>
    <p>{approval.sub}</p>
    {approval.reasons.length > 0 && <ul className="dc-reasons">{approval.reasons.slice(0, 4).map(row => <li key={row.name} className={`f ${row.kind}`}><i aria-hidden="true">{MARK[row.kind] || '✕'}</i><b>{row.name}</b><span>{row.text}</span></li>)}</ul>}
    {open && approval.grid?.length > 0 && <div className="fyers-ref-price-grid">{approval.grid.map(cell => <div key={cell.label} className={`fyers-ref-value ${cell.danger ? 'danger' : ''}`}><span>{cell.label}</span><strong>{cell.value}</strong></div>)}</div>}
    {!open && children}
    {!open && moneyRow && <div className="fyers-ref-price-grid">{moneyRow}</div>}
    {!open && line && <div className="fyers-ref-invalidation">{line}</div>}
    {message?.message && <div className={`dc-msg ${message.kind || ''}`}>{message.message}</div>}
  </section>;
}
