// Journal-screen filtering only. It reads saved records and never changes them.
// "Source" uses the same grouping as the Analysis page, so both pages agree.
import { classifyTradeCohort, isRealTrade, isServerPractice, researchRecorder } from './researchAnalysis.js';

export const STRATEGY_FILTERS = [['all', 'All'], ['core', '13-point'], ['scalp', 'Scalp'], ['spread', 'Spread'], ['j', 'J Strategy']];
// The Trade Archive holds old trades from before Spread existed, so it has no Spread filter.
export const strategyFilters = archive => (archive ? STRATEGY_FILTERS.filter(([key]) => key !== 'spread' && key !== 'j') : STRATEGY_FILTERS);
export const SOURCE_FILTERS = [['all', 'Any source'], ['auto', 'Auto'], ['researchA', 'Score 60+ Test'], ['researchB', 'Score 72+ Test'], ['researchOther', 'Other test'], ['serverPractice', 'Server practice'], ['manual', 'Manual'], ['legacy', 'Legacy']];
export const TAG_FILTERS = [['all', 'Any tag'], ['5of5', '5/5'], ['4of5', '4/5'], ['3of5', '3/5'], ['manual', 'Manual'], ['scalp', 'Scalp'], ['spread', 'Spread'], ['j', 'J Strategy'], ['legacy', 'Legacy'], ['other', 'Other']];

const COHORT_SOURCE = { shadow: 'shadow', core_auto: 'auto', scalp_auto: 'auto', core_manual: 'manual', scalp_manual: 'manual', legacy: 'legacy' };

export function tradeSource(trade) {
  if (isJRecord(trade) && isRealTrade(trade)) return String(trade?.entryMethod || '').toUpperCase() === 'AUTO' ? 'auto' : 'manual';
  if (isServerPractice(trade) || isSpreadRecord(trade) || (isJRecord(trade) && !isRealTrade(trade))) return 'serverPractice';
  const recorder = researchRecorder(trade);
  if (recorder) return recorder === 'OTHER' ? 'researchOther' : `research${recorder}`;
  const source = COHORT_SOURCE[classifyTradeCohort(trade)];
  return source === 'shadow' ? 'researchOther' : source;
}

const SOURCE_NAMES = { serverPractice: 'Server practice', auto: 'Auto', researchA: 'Score 60+ Test', researchB: 'Score 72+ Test', researchOther: 'Other test · type not saved', manual: 'Manual', legacy: 'Legacy' };
export const sourceName = trade => SOURCE_NAMES[tradeSource(trade)] || 'Other';
// The Journal shows trades opened from this date. Older ones are shown in Trade
// Archive. This only chooses the page: no saved record is changed or removed.
export const JOURNAL_START = Date.parse('2026-11-30T00:00:00+05:30');
export function isArchived(trade) {
  const at = new Date(trade?.openedAt || trade?.closedAt || NaN).getTime();
  return !(at >= JOURNAL_START);
}
export const journalPeriod = (history, archive) => (Array.isArray(history) ? history : []).filter(trade => trade && isArchived(trade) === Boolean(archive));

// Who started a trade, in current words. The server starts automatic trades.
export const openedBy = trade => (isServerPractice(trade) || isRealTrade(trade)
  ? (trade?.initiatedBy === 'USER' ? 'Opened by you' : 'Opened by server')
  : trade?.initiatedBy === 'USER' ? 'Opened by you' : trade?.initiatedBy === 'MENTOR' ? 'Opened automatically' : `Opened by ${trade?.initiatedBy}`);

export const moneyType = trade => (isRealTrade(trade) ? 'Real money' : 'Practice');

// One wording for the pill, so the two recorders cannot be mistaken for two scores.
export function tradeLabel(trade) {
  if (isServerPractice(trade) || isSpreadRecord(trade) || (isJRecord(trade) && !isRealTrade(trade))) {
    const tag = tradeTag(trade);
    const kind = /^[345]of5$/.test(tag) ? tag.replace('of', '/') : tag === 'spread' ? 'Spread' : tag === 'j' ? 'J Strategy' : tag === 'scalp' ? 'Scalp' : tag === 'manual' ? 'Manual' : '';
    return [kind, 'Server practice'].filter(Boolean).join(' · ');
  }
  if (!tradeSource(trade).startsWith('research')) {
    // Saved wording calls ordinary practice trades "research"; on screen they are practice.
    // A real-money trade whose setup details never reached the journal is still a real trade of a known strategy.
    const saved = trade?.strategyTierLabel || trade?.strategyTier
      || (isRealTrade(trade) && trade?.strategyFamily ? `${isJRecord(trade) ? 'J Strategy' : isScalpRecord(trade) ? 'Scalp' : '13-Point'} · Real trade` : 'Legacy trade');
    return saved.replace(/\bresearch\b/i, isRealTrade(trade) ? '' : 'practice').replace(/\s{2,}/g, ' ').trim();
  }
  const tag = tradeTag(trade);
  return [/^[345]of5$/.test(tag) ? tag.replace('of', '/') : '', sourceName(trade)].filter(Boolean).join(' · ');
}

// The other recorder's record of what looks like the same trade: same option,
// buy price and side, opened within a minute. This is a match, not proof.
export function matchingCopy(trade, rows) {
  const mine = researchRecorder(trade);
  if (mine !== 'A' && mine !== 'B') return null;
  return rows.find(row => {
    const theirs = researchRecorder(row);
    return (theirs === 'A' || theirs === 'B') && theirs !== mine &&
      row.symbol === trade.symbol && row.side === trade.side &&
      Math.abs(Number(row.entry) - Number(trade.entry)) < 0.005 &&
      Math.abs(new Date(row.openedAt).getTime() - new Date(trade.openedAt).getTime()) <= 60000;
  }) || null;
}

// The Journal shows a setup saved by both tests only once: the Score 72+ Test's
// record. The other record stays saved, and Analysis still counts it for its own test.
export function hideTestCopies(rows) {
  const hidden = new Set();
  const used = new Set();
  for (const trade of rows) {
    if (researchRecorder(trade) !== 'A') continue;
    // One kept record hides one copy only, so two separate setups are never merged into one.
    const twin = matchingCopy(trade, rows.filter(row => !used.has(row)));
    if (twin) { used.add(twin); hidden.add(trade); }
  }
  return rows.filter(trade => !hidden.has(trade));
}

const istDay = value => { const at = new Date(value || NaN).getTime(); return Number.isFinite(at) ? new Date(at + 19800000).toISOString().slice(0, 10) : ''; };
// Today's finished trades for the Positions page, newest first. The two practice
// tests only record setups, so they stay in the Journal.
export function todaysPositions(rows, now) {
  const today = istDay(now);
  return rows.filter(trade => trade?.closedAt && istDay(trade.closedAt) === today && !tradeSource(trade).startsWith('research'));
}

// Totals are kept per group and never added across groups.
const TOTAL_GROUPS = [['real', 'Real money'], ['serverPractice', 'Server practice · pretend money'], ['versions', 'Practice versions · pretend'], ['practice', 'App practice trades'], ['researchA', 'Score 60+ Test · practice'], ['researchB', 'Score 72+ Test · practice'], ['researchOther', 'Other test · practice']];
export function totalGroup(trade) {
  if (isRealTrade(trade)) return 'real';
  if (trade?.paperVariant) return 'versions';
  if (isServerPractice(trade) || isSpreadRecord(trade) || (isJRecord(trade) && !isRealTrade(trade))) return 'serverPractice';
  const source = tradeSource(trade);
  return source.startsWith('research') ? source : 'practice';
}
export function groupForTotals(rows) {
  const groups = TOTAL_GROUPS.map(([id, label]) => ({ id, label, rows: rows.filter(row => totalGroup(row) === id) })).filter(group => group.rows.length);
  return groups.length ? groups : [{ id: 'practice', label: TOTAL_GROUPS.find(([id]) => id === 'practice')[1], rows: [] }];
}

export function isSpreadRecord(trade) {
  return trade?.strategyFamily === 'SPREAD' || trade?.strategyTier === 'SPREAD' || /spread/i.test(String(trade?.strategyTierLabel || ''));
}

export function isJRecord(trade) {
  return trade?.strategyFamily === 'J' || trade?.strategyTier === 'J' || /^J Strategy/i.test(String(trade?.strategyTierLabel || ''));
}

export const strategyKey = trade => (isJRecord(trade) ? 'j' : isSpreadRecord(trade) ? 'spread' : isScalpRecord(trade) ? 'scalp' : 'core');

export function isScalpRecord(trade) {
  return trade?.strategyFamily === 'SCALP' || trade?.strategyTier === 'SCALP' || /scalp/i.test(String(trade?.strategyTierLabel || ''));
}

// The strategy tag is the pill shown above the option name.
export function tradeTag(trade) {
  if (isJRecord(trade)) return 'j';
  if (isSpreadRecord(trade)) return 'spread';
  if (isScalpRecord(trade)) return 'scalp';
  const tier = String(trade?.strategyTier || trade?.shadowCohort || '').toUpperCase();
  const label = String(trade?.strategyTierLabel || '');
  if (tier === 'MANUAL' || /manual/i.test(label)) return 'manual';
  const named = label.match(/\b([345])\/5\b/) || tier.match(/^SHADOW_([345])_OF_5$/);
  if (named) return `${named[1]}of5`;
  if (tier === 'FULL') return '5of5';
  if (tier === 'CONTROLLED') return '4of5';
  if (tier === 'EXPERIMENTAL') return '3of5';
  const source = tradeSource(trade);
  if (source === 'legacy') return 'legacy';
  const passed = Number(trade?.entryMandatoryPassCount);
  if (source.startsWith('research') && [3, 4, 5].includes(passed)) return `${passed}of5`;
  return 'other';
}

export function filterJournal(rows, { strategy = 'all', source = 'all', tag = 'all' } = {}) {
  return rows.filter(row =>
    (strategy === 'all' || strategyKey(row) === strategy) &&
    (source === 'all' || tradeSource(row) === source) &&
    (tag === 'all' || tradeTag(row) === tag));
}
