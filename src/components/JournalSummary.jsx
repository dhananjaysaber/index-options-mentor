import { useState } from 'react';
import './PositionsDay.css';
import { versionOf, strategyOf, VERSION_DEFS, VERSION_GROUPS } from '../services/filterSheet.js';
import { moneyType } from '../services/journalFilters.js';
import { VERSION_GROUPS as GUIDE, RETIRED_VERSIONS } from '../services/versionsGuide.js';

const rupees = value => { const n = Math.round(Number(value) || 0); return `${n > 0 ? '+' : n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN')}`; };
const tone = n => (n > 0 ? 'pd-up' : n < 0 ? 'pd-down' : '');
export const JOURNAL_TABS = [['all', 'All'], ['core', '13-Point'], ['scalp', 'Scalp'], ['j', 'J'], ['spread', 'Spread'], ['real', 'Real']];
const STRATEGY_KEY = { '13-point': 'core', Scalp: 'scalp', 'J Strategy': 'j', Spread: 'spread' };
const SHORT = { core: '13-Point', scalp: 'Scalp', j: 'J', spread: 'Spread' };
const isReal = trade => !trade?.paperVariant && moneyType(trade) === 'Real money';


// What a version is made of, in the app's own plain words (the same guide the Filters page uses). Nothing is invented here.
const GUIDE_BY_KEY = new Map(GUIDE.flatMap(group => group.versions.map(version => [version.key, version])));
const RETIRED_BY_NAME = new Map(RETIRED_VERSIONS.flatMap(item => item.names.map(name => [name, item])));
const CHECK_NAMES = { stop: 'bigger stop', candle: 'strong candle', volume: 'volume spike', retest: 'retest first', minstop: 'minimum stop', cutoff: 'late-day cutoff' };
export function guideFor(key, label) {
  const live = GUIDE_BY_KEY.get(key);
  if (live) {
    const def = VERSION_DEFS.find(item => item.key === key);
    const checks = (def?.filters || []).filter(name => CHECK_NAMES[name]).map(name => CHECK_NAMES[name]);
    const made = def?.group === 'stack' && checks.length ? [['Made of', `Every setup (score 70 or more), then ${checks.join(' + ')}. All must pass.`]] : [];
    return { lines: [...made, ...(made.length ? [] : [['Takes', live.takes], ['Extra checks', live.skips]]), ['Exit', live.exit], ['Learning', live.learn]] };
  }
  const old = RETIRED_BY_NAME.get(label);
  return old ? { lines: [['Stopped', 'Stopped on 20 Dec 2026. Its old trades stay here.'], ['What it showed', old.learned]] } : null;
}

/** The row a trade is counted under: its version, or "own trades" when it was not a practice version. */
export function versionRowOf(trade, withStrategy) {
  const strategy = STRATEGY_KEY[strategyOf(trade)] || 'scalp';
  const version = versionOf(trade);
  const prefix = withStrategy ? `${SHORT[strategy]} · ` : '';
  if (version) return { key: version.key, label: /^(scalp|13)/i.test(version.label) ? version.label : `${prefix}${version.label}` };
  if (trade?.paperVariant) return { key: `other:${strategy}`, label: `${prefix}other version` };
  if (strategy === 'j' || strategy === 'spread') return { key: `own:${strategy}`, label: SHORT[strategy] };
  return isReal(trade) ? { key: `real:${strategy}`, label: `${prefix}real money` } : { key: `own:${strategy}`, label: `${prefix}own practice` };
}

/** Which trades a tab covers. */
export const inTab = (trade, tab) => tab === 'all' ? true : tab === 'real' ? isReal(trade) : STRATEGY_KEY[strategyOf(trade)] === tab;

// One row of tabs for the strategy, then a table that lists every version (even ones with no trades yet), grouped as on the
// Filters page. Tapping a version narrows the list below to it.
export default function JournalSummary({ trades, tab, onTab, selected, onVersion }) {
  const [info, setInfo] = useState('');
  const mine = trades.filter(trade => inTab(trade, tab));
  const map = new Map();
  for (const trade of mine) {
    const row = versionRowOf(trade, tab === 'all' || tab === 'real'); const pnl = Number(trade.pnl) || 0;
    const at = map.get(row.key) || { ...row, n: 0, net: 0, wins: 0 };
    at.n += 1; at.net += pnl; if (pnl > 0) at.wins += 1; map.set(row.key, at);
  }
  const defs = VERSION_DEFS.filter(def => tab === 'all' || (tab === 'core' && def.key.startsWith('core')) || (tab === 'scalp' && def.key.startsWith('scalp')));
  const known = new Set(defs.map(def => def.key));
  const extras = [...map.values()].filter(row => !known.has(row.key)).sort((a, b) => b.net - a.net);
  const all = [...map.values()].reduce((sum, row) => ({ n: sum.n + row.n, net: sum.net + row.net, wins: sum.wins + row.wins }), { n: 0, net: 0, wins: 0 });
  const pct = row => (row.n ? `${Math.round((row.wins / row.n) * 100)}%` : '–');
  const line = (key, label, row, quiet, fullLabel) => {
    const here = selected === key, live = row.n > 0 && !quiet;
    const guide = guideFor(key, fullLabel || label), shown = info === key && guide;
    const tr = <tr key={key} className={`jsum-row${here ? ' pd-here' : ''}${row.n ? '' : ' jsum-none'}`} onClick={live ? () => onVersion(key) : undefined} tabIndex={live ? 0 : -1} role={live ? 'button' : undefined} aria-pressed={live ? here : undefined}
      onKeyDown={live ? event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onVersion(key); } } : undefined}>
      <td>{label}{guide && <button type="button" className={`jsum-i${shown ? ' on' : ''}`} aria-label={`What ${fullLabel || label} is made of`} aria-expanded={Boolean(shown)}
        onClick={event => { event.stopPropagation(); setInfo(shown ? '' : key); }} onKeyDown={event => event.stopPropagation()}>i</button>}</td>
      <td>{row.n || '–'}</td><td>{pct(row)}</td><td className={tone(row.net)}>{row.n ? rupees(row.net) : '–'}</td><td className={tone(row.net)}>{row.n ? rupees(row.net / row.n) : '–'}</td></tr>;
    return shown ? [tr, <tr key={key + '-info'} className="jsum-info"><td colSpan={5}><b>{fullLabel || label}</b>{guide.lines.map(([name, text]) => <p key={name}><span>{name}</span> {text}</p>)}</td></tr>] : tr;
  };
  const section = title => <tr key={`h-${title}`} className="jsum-group"><th colSpan={5}>{title}</th></tr>;
  const body = [];
  for (const [group, title] of VERSION_GROUPS) {
    const inGroup = defs.filter(def => def.group === group);
    if (!inGroup.length) continue;
    body.push(section(tab === 'all' && group === 'core' ? '13-point' : title));
    for (const def of inGroup) body.push(line(def.key, def.short, map.get(def.key) || { n: 0, net: 0, wins: 0 }, false, def.label));
  }
  if (extras.length) body.push(section(tab === 'j' || tab === 'spread' || tab === 'real' ? 'Trades' : 'Not a practice version'));
  for (const row of extras) body.push(line(row.key, row.label, row, /^(other|own|real):/.test(row.key)));
  return <section className="pd-card jsum" aria-label="Summary by version">
    <div className="jsum-tabs" role="tablist" aria-label="Strategy">{JOURNAL_TABS.map(([key, label]) => <button type="button" role="tab" key={key} aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => onTab(key)}>{label}</button>)}</div>
    <table className="pd-table"><caption>{tab === 'all' ? 'Every version, all strategies' : tab === 'real' ? 'Real money trades' : `${SHORT[tab]} versions`}</caption>
      <thead><tr><th>Version</th><th>Trades</th><th>Won</th><th>Net</th><th>Avg</th></tr></thead>
      <tbody>{body}</tbody>
      <tfoot><tr><td>All</td><td>{all.n}</td><td>{pct(all)}</td><td className={tone(all.net)}>{rupees(all.net)}</td><td className={tone(all.net)}>{all.n ? rupees(all.net / all.n) : '–'}</td></tr></tfoot>
    </table>
  </section>;
}
