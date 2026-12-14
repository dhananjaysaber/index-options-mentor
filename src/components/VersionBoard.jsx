import { useState } from 'react';
import './VersionBoard.css';
import { scoreboard } from '../services/filterSheet.js';

const money = value => { const n = Math.round(Number(value) || 0); return `${n > 0 ? '+' : n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN')}`; };
const tone = n => (n > 0 ? 'up' : n < 0 ? 'down' : '');
const TABS = [['version', 'By version'], ['filter', 'By filter'], ['strategy', 'By strategy']];
const NOTES = { filter: 'Filters stack, so a trade counts under every filter it used. Compare them, do not add them up.' };

// Best to worst. Tapping a row narrows the trade list below to it.
export function VersionBoard({ trades, sort, minTrades, rangeText, selected, onPick }) {
  const [by, setBy] = useState('version');
  const rows = scoreboard(trades, by, { sort: ['gain', 'loss', 'pctGain', 'pctLoss', 'most'].includes(sort) ? sort : 'gain', minTrades });
  const max = Math.max(1, ...rows.map(r => Math.abs(r.net)));
  return (
    <section className="vb" aria-label="Scoreboard">
      <div className="vb-tabs" role="tablist">{TABS.map(([k, t]) => <button type="button" role="tab" aria-selected={by === k} key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{t}</button>)}</div>
      <div className="vb-cap"><span>Best to worst{rangeText ? ` · ${rangeText}` : ''}</span><span>Net · trades · won</span></div>
      <div className="vb-list">
        {rows.length === 0 && <p className="vb-empty">No version has {minTrades || 1} or more trades in this range yet.</p>}
        {rows.map(r => <button type="button" key={r.key} className={`vb-row${selected === r.key ? ' sel' : ''}`} onClick={() => onPick?.(by, r.key)}>
          <span className="vb-n">{r.label}</span><span className={`vb-p ${tone(r.net)}`}>{money(r.net)}</span>
          <span className="vb-m">{r.n} trades · {r.winPct}% won</span><span className="vb-m vb-r">{money(r.avg)} avg</span>
          <span className="vb-bar"><i className={r.net >= 0 ? 'bu' : 'bd'} style={{ width: `${Math.round((Math.abs(r.net) / max) * 100)}%` }} /></span></button>)}
      </div>
      {NOTES[by] && <p className="vb-note">{NOTES[by]}</p>}
    </section>
  );
}
