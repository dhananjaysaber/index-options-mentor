// The Filters page: which versions exist, which checks each one uses, date ranges, sorting and the scoreboard.
// Everything here is plain functions so it can be tested without the screen.
import { versionName, strategyName } from './desktopViews.js';
import { resultPercent } from './setupGroups.js';
import { filterJournal, moneyType } from './journalFilters.js';

// One row per Practice version. `label` is the name saved on each trade (paperVariant).
export const VERSION_DEFS = [
  { key: 'scalp-standard', label: 'Scalp · standard', group: 'start', short: 'Standard', filters: [] },
  { key: 'scalp-every', label: 'Scalp · every setup', group: 'start', short: 'Every setup', filters: [] },
  { key: 'scalp-loose', label: 'Scalp · looser profit rule', group: 'start', short: 'Looser profit rule', filters: ['loose'] },
  { key: 'scalp-stop', label: 'Scalp · bigger stop', group: 'one', short: 'Bigger stop', filters: ['stop'] },
  { key: 'scalp-candle', label: 'Scalp · strong candle', group: 'one', short: 'Strong candle', filters: ['candle'] },
  { key: 'scalp-volume', label: 'Scalp · volume spike', group: 'one', short: 'Volume spike', filters: ['volume'] },
  { key: 'scalp-retest', label: 'Scalp · retest first', group: 'one', short: 'Retest first', filters: ['retest'] },
  { key: 'scalp-minstop', label: 'Scalp · minimum stop', group: 'one', short: 'Minimum stop', filters: ['minstop'] },
  { key: 'scalp-cutoff', label: 'Scalp · late-day cutoff', group: 'one', short: 'Late-day cutoff', filters: ['cutoff'] },
  { key: 'scalp-earlylock', label: 'Scalp · early profit lock', group: 'one', short: 'Early profit lock', filters: ['earlylock'] },
  { key: 'scalp-light', label: 'Scalp · light stack', group: 'stack', short: 'Light stack', filters: ['cutoff', 'minstop'] },
  { key: 'scalp-full', label: 'Scalp · full stack', group: 'stack', short: 'Full stack', filters: ['cutoff', 'minstop', 'retest', 'volume'] },
  { key: 'scalp-widegap', label: 'Scalp · wider stop gap', group: 'stopfill', short: 'Wider gap', filters: ['widegap'] },
  { key: 'scalp-quickexit', label: 'Scalp · quicker stop fallback', group: 'stopfill', short: 'Quicker fallback', filters: ['quick'] },
  { key: 'scalp-widequick', label: 'Scalp · wider gap + quicker fallback', group: 'stopfill', short: 'Wider + quicker', filters: ['widegap', 'quick'] },
  { key: 'core-standard', label: '13-point · standard', group: 'core', short: 'Standard', filters: [] },
  { key: 'core-room', label: '13-point · room check', group: 'core', short: 'Room check', filters: ['room'] },
  { key: 'core-time', label: '13-point · time blocks', group: 'core', short: 'Time blocks', filters: ['time'] },
  { key: 'core-volume', label: '13-point · volume spike', group: 'core', short: 'Volume spike', filters: ['corevolume'] },
  { key: 'core-all', label: '13-point · all filters', group: 'core', short: 'All filters', filters: ['room', 'time', 'corevolume'] }
];
export const VERSION_GROUPS = [['start', 'Starting points'], ['one', 'One check each'], ['stack', 'Stacks'], ['stopfill', 'Stop-fill tests'], ['core', '13-point']];

export const FILTER_DEFS = [
  { id: 'stop', short: 'Bigger stop', group: 'scalp' }, { id: 'candle', short: 'Strong candle', group: 'scalp' },
  { id: 'volume', short: 'Volume spike', group: 'scalp' }, { id: 'retest', short: 'Retest first', group: 'scalp' },
  { id: 'minstop', short: 'Minimum stop', group: 'scalp' }, { id: 'cutoff', short: 'Late-day cutoff', group: 'scalp' },
  { id: 'room', short: 'Room check', group: 'core' }, { id: 'time', short: 'Time blocks', group: 'core' }, { id: 'corevolume', short: 'Volume spike', group: 'core' },
  { id: 'earlylock', short: 'Early profit lock', group: 'exit' }, { id: 'loose', short: 'Looser profit rule', group: 'exit' },
  { id: 'widegap', short: 'Wider stop gap', group: 'exit' }, { id: 'quick', short: 'Quicker fallback', group: 'exit' }
];
export const FILTER_GROUPS = [['scalp', 'Scalp checks'], ['core', '13-point checks'], ['exit', 'Exit and stop rules']];
export const filterLabel = id => { const f = FILTER_DEFS.find(x => x.id === id); return f ? `${f.short}${f.group === 'core' && f.id === 'corevolume' ? ' (13-point)' : ''}` : id; };

const norm = text => String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
const BY_LABEL = new Map(VERSION_DEFS.map(def => [norm(def.label), def]));
const BY_KEY = new Map(VERSION_DEFS.map(def => [def.key, def]));
// Which version a trade belongs to: the saved version name first, then the name built from its saved checks.
export function versionOf(trade) {
  if (!trade) return null;
  const saved = trade.paperVariant;
  if (typeof saved === 'string') {
    if (BY_KEY.has(saved)) return BY_KEY.get(saved);
    if (BY_LABEL.has(norm(saved))) return BY_LABEL.get(norm(saved));
  }
  if (saved) { const built = BY_LABEL.get(norm(versionName(trade))); if (built) return built; }
  return null;
}

// A known version decides its own strategy; other trades use the saved strategy.
export const strategyOf = trade => { const v = versionOf(trade); return v ? (v.key.startsWith('core') ? '13-point' : 'Scalp') : strategyName(trade); };

export const DEFAULT_FILTERS = { kind: 'all', dates: 'all', from: '', to: '', strategy: 'all', result: 'all', status: 'all', sort: 'newest', version: 'all', check: 'any', small: true, source: 'all', tag: 'all' };

const IST = 19800000;
export const istDay = ms => new Date(ms + IST).toISOString().slice(0, 10);
export function dateRange(f, now = Date.now()) {
  const today = istDay(now);
  const back = days => istDay(now - days * 86400000);
  const dow = (new Date(now + IST).getUTCDay() + 6) % 7; // Monday = 0
  switch (f.dates) {
    case 'today': return [today, today];
    case 'yesterday': return [back(1), back(1)];
    case 'week': return [back(6), today];
    case 'days30': return [back(29), today];
    case 'thisweek': return [back(dow), today];
    case 'lastweek': return [back(dow + 7), back(dow + 1)];
    case 'thismonth': return [`${today.slice(0, 8)}01`, today];
    case 'custom': return [f.from || '0000-01-01', f.to || '9999-12-31'];
    default: return null;
  }
}
const whenOf = trade => new Date(trade?.openedAt || trade?.closedAt || NaN).getTime();

export function applyFilters(rows, f, now = Date.now()) {
  const range = dateRange(f, now);
  return rows.filter(trade => {
    if (range) { const at = whenOf(trade); if (!Number.isFinite(at)) return false; const d = istDay(at); if (d < range[0] || d > range[1]) return false; }
    if (f.strategy !== 'all') { const name = strategyOf(trade); if ((f.strategy === 'core' ? '13-point' : f.strategy === 'scalp' ? 'Scalp' : f.strategy === 'j' ? 'J Strategy' : 'Spread') !== name) return false; }
    const pnl = Number(trade.pnl);
    if (f.result === 'wins' && !(pnl > 0)) return false;
    if (f.result === 'losses' && !(pnl < 0)) return false;
    if (f.version !== 'all') { const v = versionOf(trade); if (!v || v.key !== f.version) return false; }
    if (f.check !== 'any') { const v = versionOf(trade); if (!v || !v.filters.includes(f.check)) return false; }
    return true;
  });
}

export const SORTS = [['newest', 'Newest first', ''], ['oldest', 'Oldest first', ''], ['gain', 'Biggest gain', '₹ high → low'], ['loss', 'Biggest loss', '₹ low → high'],
  ['pctGain', 'Highest % gain', ''], ['pctLoss', 'Worst % loss', ''], ['bestR', 'Best R', ''], ['worstR', 'Worst R', ''], ['most', 'Most trades', 'scoreboard']];
const num = (value, empty) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : empty);
export function sortTrades(rows, sort) {
  const list = [...rows];
  const by = { newest: (a, b) => whenOf(b) - whenOf(a), oldest: (a, b) => whenOf(a) - whenOf(b),
    gain: (a, b) => num(b.pnl, -Infinity) - num(a.pnl, -Infinity), loss: (a, b) => num(a.pnl, Infinity) - num(b.pnl, Infinity),
    pctGain: (a, b) => num(resultPercent(b), -Infinity) - num(resultPercent(a), -Infinity), pctLoss: (a, b) => num(resultPercent(a), Infinity) - num(resultPercent(b), Infinity),
    bestR: (a, b) => num(b.rAchieved, -Infinity) - num(a.rAchieved, -Infinity), worstR: (a, b) => num(a.rAchieved, Infinity) - num(b.rAchieved, Infinity) };
  const cmp = by[sort];
  return cmp ? list.sort(cmp) : list;
}

// The scoreboard. by: 'version' | 'filter' | 'strategy'.
export function scoreboard(rows, by, { sort = 'gain', minTrades = 0 } = {}) {
  const map = new Map();
  const add = (key, label, trade) => {
    const row = map.get(key) || { key, label, n: 0, net: 0, wins: 0 };
    const pnl = Number(trade.pnl) || 0;
    row.n += 1; row.net += pnl; if (pnl > 0) row.wins += 1;
    map.set(key, row);
  };
  for (const trade of rows) {
    if (by === 'strategy') { const name = strategyOf(trade); add(name, name, trade); continue; }
    const v = versionOf(trade);
    if (!v) continue;
    if (by === 'version') add(v.key, v.label, trade);
    else for (const id of v.filters) add(id, filterLabel(id), trade);
  }
  const list = [...map.values()].map(r => ({ ...r, winPct: r.n ? Math.round((r.wins / r.n) * 100) : 0, avg: r.n ? r.net / r.n : 0 })).filter(r => r.n >= minTrades);
  const cmp = { gain: (a, b) => b.net - a.net, loss: (a, b) => a.net - b.net, pctGain: (a, b) => b.winPct - a.winPct, pctLoss: (a, b) => a.winPct - b.winPct, most: (a, b) => b.n - a.n }[sort] || ((a, b) => b.net - a.net);
  return list.sort(cmp);
}

// How many filters are changed from the default, per header and in all.
export function activeCount(f, header, d = DEFAULT_FILTERS) {
  const map = { kind: f.kind !== d.kind, dates: f.dates !== d.dates, strategy: f.strategy !== d.strategy, result: f.result !== d.result, status: f.status !== d.status, sort: f.sort !== d.sort,
    version: f.version !== d.version, check: f.check !== d.check, source: f.source !== d.source, tag: f.tag !== d.tag };
  return map[header] ? 1 : 0;
}
export const activeTotal = (f, d = DEFAULT_FILTERS) => ['kind', 'dates', 'strategy', 'result', 'status', 'sort', 'version', 'check', 'source', 'tag'].reduce((n, h) => n + activeCount(f, h, d), 0);
// Positions starts on today, so "today" there is not a filter that has been switched on.
export const POSITIONS_DEFAULTS = { ...DEFAULT_FILTERS, dates: 'today' };

// The Positions summary card: counts exactly the closed trades the filters let through, across both
// strategy tabs, for Real, Server practice and Practice versions alike (never only one kind).
// The closed trades (and the Spread trades) that the Positions chips let through.
export function positionsClosedRows(closedRows, pf) {
  const isVersion = trade => Boolean(trade?.paperVariant);
  const kind = pf.kind;
  const pool = closedRows.filter(trade => (kind === 'all' ? true : kind === 'versions' ? isVersion(trade) : kind === 'real' ? moneyType(trade) === 'Real money' : !isVersion(trade) && moneyType(trade) !== 'Real money'));
  return pf.status === 'open' ? [] : applyFilters(filterJournal(pool, { strategy: 'all', source: pf.source, tag: pf.tag }), { ...pf, strategy: 'all', dates: 'all' });
}
export function positionsSpreadRows(pf, spreadClosed = []) {
  const kind = pf.kind;
  const showSpread = (kind === 'all' || kind === 'practice') && pf.status !== 'open' && pf.source === 'all' && pf.tag === 'all' && pf.dates === 'today';
  return (showSpread ? spreadClosed : []).filter(t => Number.isFinite(Number(t.pnl)) && (pf.result === 'wins' ? Number(t.pnl) > 0 : pf.result === 'losses' ? Number(t.pnl) < 0 : true));
}
export function positionsSummary(closedRows, pf, spreadClosed = []) {
  const rows = [...positionsClosedRows(closedRows, pf), ...positionsSpreadRows(pf, spreadClosed)];
  const net = rows.reduce((sum, t) => sum + Number(t.pnl || 0), 0);
  return { count: rows.length, wins: rows.filter(t => Number(t.pnl) > 0).length, losses: rows.filter(t => Number(t.pnl) < 0).length, net };
}
