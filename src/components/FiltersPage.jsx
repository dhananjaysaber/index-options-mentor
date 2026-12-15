import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './FiltersPage.css';
import { DEFAULT_FILTERS, FILTER_DEFS, FILTER_GROUPS, SORTS, VERSION_DEFS, VERSION_GROUPS, activeCount, activeTotal } from '../services/filterSheet.js';
import { SOURCE_FILTERS, TAG_FILTERS, strategyFilters } from '../services/journalFilters.js';

const KINDS = [['all', 'All'], ['practice', 'Practice'], ['real', 'Real'], ['versions', 'Versions']];
const DATES = [['all', 'All'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['days30', 'Last 30 days'], ['custom', 'Custom']];
const POS_DATES = DATES.filter(([k]) => ['today', 'yesterday', 'week', 'days30', 'custom'].includes(k));
const QUICK = [['thisweek', 'This week'], ['lastweek', 'Last week'], ['thismonth', 'This month']];
const RESULTS = [['all', 'All'], ['wins', 'Wins'], ['losses', 'Losses']];
const STATUS = [['all', 'Open + closed'], ['open', 'Open only'], ['closed', 'Closed only']];
const NAMES = { kind: 'Trades shown', dates: 'Dates', strategy: 'Strategy', source: 'Source', status: 'Status', result: 'Result', sort: 'Sort by', version: 'Version type', check: 'Filter used', small: 'Small samples' };

function Chips({ options, value, onPick }) {
  return <div className="fp-row">{options.map(([key, text, count]) => <button type="button" key={key} className={`fp-chip${value === key ? ' on' : ''}`} aria-pressed={value === key} onClick={() => onPick(key)}>{text}{count !== undefined && <small>{count}</small>}</button>)}</div>;
}

// Headers shown on the left, per page. Version type and Filter used are always there; Small samples only matters on the scoreboard.
export function headersFor(page, value, archive) {
  const trades = page === 'positions' ? ['kind', 'dates', 'source', 'status', 'result', 'sort'] : archive ? ['dates', 'strategy', 'source', 'result', 'sort'] : ['kind', 'dates', 'strategy', 'source', 'result', 'sort'];
  const versions = archive ? [] : page === 'positions' ? ['version', 'check'] : value.kind === 'versions' ? ['version', 'check', 'small'] : ['version', 'check'];
  return { trades: trades.filter(h => !(h === 'source' && value.kind === 'versions')), versions };
}

export function FiltersPage({ defaults = DEFAULT_FILTERS, open, onClose, value, onChange, page = 'journal', archive = false, counts = {}, resultCount = 0 }) {
  const heads = headersFor(page, value, archive);
  const all = [...heads.trades, ...heads.versions];
  const [pane, setPane] = useState(all[0]);
  const current = all.includes(pane) ? pane : all[0];
  useEffect(() => {
    if (!open) return undefined;
    const key = event => { if (event.key === 'Escape') onClose(); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [open, onClose]);
  if (!open || typeof document === 'undefined') return null;
  const set = patch => onChange({ ...value, ...patch });
  const badge = head => (head === 'small' ? (value.small ? 0 : 1) : activeCount(value, head, defaults));
  const nav = head => <button type="button" key={head} className={`fp-nav${current === head ? ' on' : ''}`} onClick={() => setPane(head)} aria-current={current === head}><span>{NAMES[head]}</span>{badge(head) > 0 && <b>{badge(head)}</b>}</button>;
  let body = null;
  if (current === 'kind') body = <><h4>Trades shown</h4><Chips options={KINDS.map(([k, t]) => [k, t, counts[k]])} value={value.kind} onPick={k => set({ kind: k, version: 'all', check: 'any' })} /></>;
  if (current === 'dates') body = <><h4>Dates</h4><Chips options={page === 'positions' ? POS_DATES : DATES} value={value.dates} onPick={k => set({ dates: k })} />
    <div className="fp-dates"><label>From<input type="date" value={value.from} onChange={e => set({ dates: 'custom', from: e.target.value })} /></label><label>To<input type="date" value={value.to} onChange={e => set({ dates: 'custom', to: e.target.value })} /></label></div>
    {page !== 'positions' && <><div className="fp-gl">Quick picks</div><Chips options={QUICK} value={value.dates} onPick={k => set({ dates: k })} /></>}</>;
  if (current === 'strategy') body = <><h4>Strategy</h4><Chips options={strategyFilters(archive)} value={value.strategy} onPick={k => set({ strategy: k })} /></>;
  if (current === 'source') body = <><h4>Source</h4><Chips options={SOURCE_FILTERS} value={value.source} onPick={k => set({ source: k })} /><div className="fp-gl">Strategy tag</div><Chips options={TAG_FILTERS} value={value.tag} onPick={k => set({ tag: k })} /></>;
  if (current === 'status') body = <><h4>Status</h4><Chips options={STATUS} value={value.status} onPick={k => set({ status: k })} /></>;
  if (current === 'result') body = <><h4>Result <i>(closed trades)</i></h4><Chips options={RESULTS} value={value.result} onPick={k => set({ result: k })} /></>;
  if (current === 'sort') body = <><h4>Sort by</h4><div role="radiogroup" aria-label="Sort by">{SORTS.filter(([k]) => k !== 'most' || value.kind === 'versions').map(([k, t, note]) => <button type="button" role="radio" aria-checked={value.sort === k} key={k} className={`fp-radio${value.sort === k ? ' on' : ''}`} onClick={() => set({ sort: k })}>{t}{note && <small>{note}</small>}</button>)}</div></>;
  if (current === 'version') body = <><h4>Version type</h4><Chips options={[['all', 'All versions']]} value={value.version} onPick={k => set({ version: k, ...(k !== 'all' && value.kind !== 'versions' ? { kind: 'versions' } : {}) })} />
    {VERSION_GROUPS.map(([g, title]) => <div key={g}><div className="fp-gl">{title}</div><Chips options={VERSION_DEFS.filter(v => v.group === g).map(v => [v.key, v.short])} value={value.version} onPick={k => set({ version: k, ...(k !== 'all' && value.kind !== 'versions' ? { kind: 'versions' } : {}) })} /></div>)}</>;
  if (current === 'check') body = <><h4>Filter used</h4><Chips options={[['any', 'Any']]} value={value.check} onPick={k => set({ check: k, ...(k !== 'any' && value.kind !== 'versions' ? { kind: 'versions' } : {}) })} />
    {FILTER_GROUPS.map(([g, title]) => <div key={g}><div className="fp-gl">{title}</div><Chips options={FILTER_DEFS.filter(f => f.group === g).map(f => [f.id, f.short])} value={value.check} onPick={k => set({ check: k, ...(k !== 'any' && value.kind !== 'versions' ? { kind: 'versions' } : {}) })} /></div>)}</>;
  if (current === 'small') body = <><h4>Small samples</h4><button type="button" role="switch" aria-checked={value.small} className="fp-switch" onClick={() => set({ small: !value.small })}><span>Hide small samples<small>The scoreboard lists only versions with 7 or more trades.</small></span><i className={value.small ? 'on' : ''} /></button></>;
  return createPortal(
    <div className="fp-screen" role="dialog" aria-modal="true" aria-label="Filters" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="fp-panel">
      <div className="fp-top"><h2>Filters</h2><button type="button" className="fp-x" onClick={onClose} aria-label="Close filters">✕</button></div>
      <div className="fp-body">
        <div className="fp-navs"><div className="fp-sl">TRADES</div>{heads.trades.map(nav)}{heads.versions.length > 0 && <div className="fp-sl">VERSIONS</div>}{heads.versions.map(nav)}</div>
        <div className="fp-pane">{body}</div>
      </div>
      <div className="fp-bar"><button type="button" className="fp-clear" onClick={() => onChange({ ...defaults, small: value.small })} disabled={activeTotal(value, defaults) === 0}>Clear all</button><button type="button" className="fp-show" onClick={onClose}>Show {resultCount} trade{resultCount === 1 ? '' : 's'}</button></div>
      </div>
    </div>,
    document.body
  );
}

const ICON = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const shortDay = iso => { const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(d.getTime()) ? '…' : d.toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }); };
const dateLabel = value => (value.dates === 'custom' ? `${value.from ? shortDay(value.from) : '…'} → ${value.to ? shortDay(value.to) : '…'}` : (DATES.concat(QUICK).find(([k]) => k === value.dates) || [])[1]);
const chipsOf = (value, archive, defaults = DEFAULT_FILTERS) => {
  const out = [];
  if (value.kind !== 'all' && !archive) out.push(['kind', KINDS.find(([k]) => k === value.kind)[1], { kind: 'all', version: 'all', check: 'any' }]);
  if (value.dates !== defaults.dates) out.push(['dates', dateLabel(value), { dates: defaults.dates, from: '', to: '' }]);
  if (value.strategy !== 'all') out.push(['strategy', (strategyFilters(archive).find(([k]) => k === value.strategy) || [])[1], { strategy: 'all' }]);
  if (value.source !== 'all') out.push(['source', (SOURCE_FILTERS.find(([k]) => k === value.source) || [])[1], { source: 'all' }]);
  if (value.tag !== 'all') out.push(['tag', (TAG_FILTERS.find(([k]) => k === value.tag) || [])[1], { tag: 'all' }]);
  if (value.status !== 'all') out.push(['status', (STATUS.find(([k]) => k === value.status) || [])[1], { status: 'all' }]);
  if (value.result !== 'all') out.push(['result', (RESULTS.find(([k]) => k === value.result) || [])[1], { result: 'all' }]);
  if (value.version !== 'all') out.push(['version', (VERSION_DEFS.find(v => v.key === value.version) || {}).label, { version: 'all' }]);
  if (value.check !== 'any') { const f = FILTER_DEFS.find(x => x.id === value.check); out.push(['check', `Uses ${f ? f.short : value.check}`, { check: 'any' }]); }
  if (value.sort !== 'newest') out.push(['sort', `Sort: ${(SORTS.find(([k]) => k === value.sort) || [])[1]}`, { sort: 'newest' }]);
  return out;
};

// The funnel button (with a number) and the chips for what is switched on.
export function FilterButton({ value, onOpen, defaults = DEFAULT_FILTERS }) {
  const n = activeTotal(value, defaults);
  return <button type="button" className={`fp-funnel${n ? ' on' : ''}`} onClick={onOpen} aria-label={n ? `Filters, ${n} on` : 'Filters'}>
    <svg viewBox="0 0 24 24" width="19" height="19" {...ICON}><path d="M3 5h18l-7 8v6l-4 2v-8z" /></svg>{n > 0 && <b>{n}</b>}</button>;
}
export function ActiveChips({ value, onChange, archive, defaults = DEFAULT_FILTERS }) {
  const chips = chipsOf(value, archive, defaults);
  if (!chips.length) return null;
  return <div className="fp-active">{chips.map(([key, text, reset]) => <button type="button" key={key} onClick={() => onChange({ ...value, ...reset })} aria-label={`Remove ${text}`}>{text} <i>✕</i></button>)}
    <button type="button" className="fp-clearall" onClick={() => onChange({ ...defaults, small: value.small })}>Clear all</button></div>;
}
