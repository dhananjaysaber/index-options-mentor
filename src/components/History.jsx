import { useState } from 'react';
import InfoTip from './InfoTip.jsx';
import { explainTrade, isServerPractice, researchRecorder } from '../services/researchAnalysis.js';
import { versionName } from '../services/desktopViews.js';
import { groupForTotals, hideTestCopies, matchingCopy, moneyType, openedBy, sourceName, strategyKey, tradeLabel, tradeSource } from '../services/journalFilters.js';
import { countedTrades, resultExclusion } from '../engine/researchHours.js';
import { closeReason } from '../services/desktopViews.js';

// The server does not read the Scalp score again at the moment it sells, so say that instead of showing a bare dash.
// Held time falls back to the open and close times when the record has no figure of its own.
const heldText = trade => {
  if (trade?.heldMinutes != null) return `${trade.heldMinutes} min`;
  const a = Date.parse(trade?.openedAt), b = Date.parse(trade?.closedAt);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? `${Math.max(1, Math.round((b - a) / 60000))} min` : '—';
};
const notRecorded = trade => (['AWS', 'SERVER_PRACTICE'].includes(trade?.closedBy) ? 'Not recorded by the server' : '—');
const closedByName = who => ({ AWS: 'Server', SERVER_PRACTICE: 'Server (practice)', USER: 'You', MENTOR: 'Automatic' }[who] || who || 'USER / LEGACY');

export default function History({ history, allRecords, showSpread = true, emptyText = 'No completed trades are available yet. Saved journal history will appear here after it syncs.' }) {
  const [filter, setFilter] = useState('all');
  const allHistory = dedupeHistory(history);
  const chosen = allHistory.filter(trade => filter === 'all' ? true : strategyKey(trade) === filter);
  // A setup saved by both tests has one card. Each test's totals still count its own record.
  const displayHistory = hideTestCopies(chosen);
  const copies = chosen.length - displayHistory.length;
  const groups = groupForTotals(chosen);
  const countedNumber = countedTrades(displayHistory).length;
  const everything = allRecords || allHistory;

  return (
    <section className="panel history-panel history-panel-v2">
      <div className="panel-heading compact">
        <div><h2>Trade history</h2></div>
        <span className="muted">{displayHistory.length} records</span>
      </div>

      <div className="history-filter-tabs" role="group" aria-label="Trade journal strategy filter">
        <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button>
        <button type="button" className={filter === 'core' ? 'active' : ''} onClick={() => setFilter('core')}>13-point</button>
        <button type="button" className={filter === 'scalp' ? 'active' : ''} onClick={() => setFilter('scalp')}>Scalp</button>
        {showSpread && <button type="button" className={filter === 'spread' ? 'active' : ''} onClick={() => setFilter('spread')}>Spread</button>}
      </div>

      {displayHistory.some(trade => tradeSource(trade).startsWith('research')) && <p className="history-info-line">About the two tests
        <InfoTip label="What are the Score 60+ Test and Score 72+ Test?">
          <p><b>Two automatic practice tests.</b> They save pretend trades to test setups, including some that miss one or two of the 5 main checks. No real money.</p>
          <p><b>Score 60+ Test</b>: score 60 or more, at least 4 of 8 supporting checks, and the retest held. It closes a trade at 90 minutes if nothing else has closed it first.</p>
          <p><b>Score 72+ Test</b>: score 72 or more, no set number of supporting checks, and the retest has not failed. It has no 90-minute limit.</p>
          <p>Both can save the same trade. The list then shows it once, as the Score 72+ Test's record. Each test's totals still count its own record, so never add them together.</p>
        </InfoTip>
      </p>}

      {groups.map(group => {
        const summary = summariseHistory(group.rows);
        return (
          <section className="history-summary-group" data-group={group.id} key={group.id} aria-label={`${group.label} totals`}>
            <h3>{group.label}</h3>
            <div className="history-summary-grid">
              <SummaryMetric label="Total trades" value={summary.total} />
              <SummaryMetric label="Net P&L" value={`₹${formatMoney(summary.pnl)}`} tone={summary.pnl >= 0 ? 'positive' : 'negative'} />
              <SummaryMetric label="Wins" value={summary.wins} tone="positive" />
              <SummaryMetric label="Losses" value={summary.losses} tone="negative" />
              <SummaryMetric label="Win rate" value={`${summary.winRate.toFixed(0)}%`} />
              <SummaryMetric label="Avg R" value={formatR(summary.avgR)} tone={summary.avgR >= 0 ? 'positive' : 'negative'} />
            </div>
          </section>
        );
      })}

      {displayHistory.length > countedNumber && <p className="history-info-line">{displayHistory.length - countedNumber} {displayHistory.length - countedNumber === 1 ? 'trade' : 'trades'} not counted
        <InfoTip label="Why are some trades not counted?">These practice test trades were carried overnight or missed their close, so they are left out of the totals. Saved records are not changed.</InfoTip>
      </p>}

      {copies > 0 && <p className="history-info-line">{copies} matching test {copies === 1 ? 'copy is' : 'copies are'} not listed again. Nothing was deleted.</p>}

      <div className="premium-history-columns" aria-hidden="true"><span>Strategy / contract</span><span>Entry / exit</span><span>Quantity / source</span><span>Profit / loss</span><span>Details</span></div>
      {displayHistory.length === 0 ? (
        <div className="empty-state"><p>{emptyText}</p></div>
      ) : (
        <>
          <div className="history-list history-list-v2">
            {displayHistory.map(trade => <TradeCard key={trade.id || stableHistoryKey(trade)} trade={trade} everything={everything} />)}
          </div>
        </>
      )}
    </section>
  );
}

// One trade card. The Journal and the Positions page show the same one.
export function TradeCard({ trade, everything }) {
  return (
    <details className="history-card-v2 history-card-expandable">
      <summary className="history-card-summary">
        <div className="history-card-head">
          <div><span className={`history-tier tier-${String(trade.strategyTier || 'legacy').toLowerCase()}`}>{tradeLabel(trade)}</span>{trade.paperVariant && <span className="history-version">{versionName(trade)}</span>}<strong>{trade.side} · {trade.symbol}</strong><small>{tradeSource(trade).startsWith('research') ? `Saved by ${sourceName(trade)}` : trade.initiatedBy ? openedBy(trade) : moneyType(trade) === 'Real money' ? 'Real-money trade' : 'Earlier simulation'} · {formatDateTime(trade.openedAt)}</small></div>
          {resultExclusion(trade)
            ? <div className="history-pnl excluded"><span>{resultExclusion(trade)}</span><strong>Not counted<CardInfo trade={trade} everything={everything} /></strong></div>
            : <div className={`history-pnl ${Number(trade.pnl) >= 0 ? 'positive' : 'negative'}`}><span>P&amp;L</span><strong>₹{formatMoney(trade.pnl)}{matchingCopy(trade, everything) && <CardInfo trade={trade} everything={everything} />}</strong><small>{formatR(trade.rAchieved)}</small></div>}
        </div>
        <div className="premium-history-prices"><span>₹{formatMoney(trade.entry)}</span><small>→ {resultExclusion(trade) === 'Missed close' ? 'no exit result' : `₹${formatMoney(trade.exit)}`}</small></div>
        <div className="premium-history-quantity"><span>{trade.quantity ?? '—'} qty</span><small>{isServerPractice(trade) ? sourceName(trade).toUpperCase() : `${sourceName(trade).toUpperCase()} · ${moneyType(trade).toUpperCase()}`}</small></div>
        <div className="history-card-open-hint"><span>View position details</span><i aria-hidden="true" /></div>
      </summary>

      <TradeDetails trade={trade} />
    </details>
  );
}

// The full saved record of one trade. The desktop Journal shows the same one.
export function TradeDetails({ trade, showAnalysis = true }) {
  return (
    <div className="history-card-details">
      <div className="history-metrics-v2">
        {strategyKey(trade) === 'spread' ? (
          <>
            <Metric label="Strategy" value={/BEAR_PUT/.test(String(trade.spreadKind)) ? 'Bear put spread' : 'Bull call spread'} />
            <Metric label="Net cost (max loss)" value={`₹${formatMoney(Number(trade.maxLoss) * Number(trade.quantity))}`} />
            <Metric label="Max profit" value={`₹${formatMoney(Number(trade.maxProfit) * Number(trade.quantity))}`} />
            <Metric label="Break-even" value={formatNumber(trade.breakEven)} />
            <Metric label="Buy leg" value={`${trade.spreadLegs?.buy?.symbol || '—'} · in ${formatNumber(trade.spreadLegs?.buy?.entry)} · out ${formatNumber(trade.spreadLegs?.buy?.exit)}`} />
            <Metric label="Sell leg" value={`${trade.spreadLegs?.sell?.symbol || '—'} · in ${formatNumber(trade.spreadLegs?.sell?.entry)} · out ${formatNumber(trade.spreadLegs?.sell?.exit)}`} />
            <Metric label="Buy leg result" value={trade.legPnl?.buy == null ? '—' : `₹${formatMoney(trade.legPnl.buy)}`} />
            <Metric label="Sell leg result" value={trade.legPnl?.sell == null ? '—' : `₹${formatMoney(trade.legPnl.sell)}`} />
            <Metric label="Lots" value={trade.lots ?? '—'} />
          </>
        ) : isScalpTrade(trade) ? (
          <>
            <Metric label="Entry method" value={trade.entryMethod || (trade.initiatedBy === 'MENTOR' ? 'AUTO' : 'MANUAL')} />
            <Metric label="Scalp score" value={trade.scalpScoreAtEntry ?? trade.score ?? '—'} />
            <Metric label="Checks" value={trade.scalpChecksPassCount != null ? `${trade.scalpChecksPassCount}/${trade.scalpChecksTotal || 7}` : '—'} />
            <Metric label="Auto-qualified" value={trade.scalpAutoEligibleAtEntry === true ? 'YES' : trade.scalpAutoEligibleAtEntry === false ? 'NO' : '—'} />
            <Metric label="3m trigger" value={formatNumber(trade.scalpTrigger)} />
            <Metric label="NIFTY stop" value={formatNumber(trade.underlyingStop)} />
            <Metric label="NIFTY target" value={formatNumber(trade.underlyingTarget)} />
            <Metric label="3m body" value={formatPercent01(trade.scalpBodyRatioAtEntry)} />
            <Metric label="Extension" value={formatNumber(trade.scalpExtensionAtEntry)} />
            <Metric label="Entry" value={`₹${formatMoney(trade.entry)}`} />
            <Metric label={resultExclusion(trade) === 'Missed close' ? 'Last price seen · not an exit' : 'Exit'} value={`₹${formatMoney(trade.exit)}`} />
            <Metric label="Held" value={heldText(trade)} />
          </>
        ) : (
          <>
            <Metric label="Entry score" value={trade.score ?? '—'} />
            <Metric label="Entry gates" value={trade.entryMandatoryPassCount != null ? `${trade.entryMandatoryPassCount}/5` : '—'} />
            <Metric label="Entry confirms" value={trade.entryConfirmationPassCount != null ? `${trade.entryConfirmationPassCount}/8` : '—'} />
            <Metric label="Entry" value={`₹${formatMoney(trade.entry)}`} />
            <Metric label={resultExclusion(trade) === 'Missed close' ? 'Last price seen · not an exit' : 'Exit'} value={`₹${formatMoney(trade.exit)}`} />
            <Metric label="Held" value={heldText(trade)} />
          </>
        )}
        {trade.peakUnrealizedPnl != null && <Metric label="Peak observed profit" value={`₹${formatMoney(trade.peakUnrealizedPnl)}`} tone="positive" />}
        {trade.maxProfitGivebackPnl != null && <Metric label="Profit given back" value={`₹${formatMoney(trade.maxProfitGivebackPnl)}`} />}
        {(trade.coreOptionTrailFloorPnlAtExit != null || trade.scalpOptionTrailFloorPnlAtExit != null) &&
          <Metric label="Runner / profit floor at exit" value={`₹${formatMoney(trade.coreOptionTrailFloorPnlAtExit ?? trade.scalpOptionTrailFloorPnlAtExit)}`} />}
        {trade.coreTargetIndexTrailStopAtExit != null &&
          <Metric label="Protected NIFTY stop at exit" value={formatNumber(trade.coreTargetIndexTrailStopAtExit)} />}
        {trade.lastUnderlyingQuoteAtExit &&
          <Metric label="NIFTY quote at exit" value={formatDateTime(trade.lastUnderlyingQuoteAtExit)} />}
        {trade.lastOptionQuoteAtExit && <Metric label="Option quote at exit" value={formatDateTime(trade.lastOptionQuoteAtExit)} />}
        {trade.optionExitQuoteAgeMs != null &&
          <Metric label="Quote age at exit" value={`${Math.max(0, Math.round(Number(trade.optionExitQuoteAgeMs) / 1000))} sec`} />}
        <Metric label="Best R" value={trade.bestR == null ? '—' : formatR(trade.bestR)} tone={Number(trade.bestR) > 0 ? 'positive' : ''} />
        <Metric label="Worst R" value={trade.worstR == null ? '—' : formatR(trade.worstR)} tone={Number(trade.worstR) < 0 ? 'negative' : ''} />
      </div>

      <div className="history-lifecycle-v2">
        <div><span>Opened</span><strong>{formatDateTime(trade.openedAt)}</strong></div>
        <div><span>Closed</span><strong>{formatDateTime(trade.closedAt)}</strong></div>
        <div><span>Closed by</span><strong>{closedByName(trade.closedBy)}{trade.exitMethod ? ` · ${trade.exitMethod}` : ''}</strong></div>
        <div><span>Exit reason</span><strong>{trade.exitReasonCode ? humanReason(trade.exitReasonCode) : closeReason(trade)}</strong></div>
        {isScalpTrade(trade) && <div><span>Exit scalp score</span><strong>{trade.scalpScoreAtExit ?? notRecorded(trade)}</strong></div>}
        {isScalpTrade(trade) && <div><span>Exit checks</span><strong>{trade.scalpChecksPassAtExit != null ? `${trade.scalpChecksPassAtExit}/7` : notRecorded(trade)}</strong></div>}
      </div>

      {(trade.mentorSuggestionAtEntry || trade.mentorSuggestionAtExit) && (
        <div className="history-mentor-notes">
          {trade.mentorSuggestionAtEntry && <p><span>Mentor at entry</span>{trade.mentorSuggestionAtEntry}</p>}
          {trade.mentorSuggestionAtExit && <p><span>Mentor at exit</span>{trade.mentorSuggestionAtExit}</p>}
        </div>
      )}
      {showAnalysis && <TradeAnalysisPanel trade={trade} />}
    </div>
  );
}

// One "i" beside the result holds what used to be extra lines on the card.
function CardInfo({ trade, everything }) {
  const excluded = resultExclusion(trade);
  const twin = matchingCopy(trade, everything);
  return <InfoTip label={`Details about ${trade.symbol}`}>
    {excluded && <p><b>Not counted: {excluded}.</b> It is left out of the totals.</p>}
    {excluded && Number.isFinite(trade.pnl) && <p>Saved result: ₹{formatMoney(trade.pnl)} · {formatR(trade.rAchieved)}. The record is not changed.</p>}
    {twin && <p>Likely the same trade as one in {sourceName(twin)}.</p>}
  </InfoTip>;
}

function TradeAnalysisPanel({ trade }) {
  const [open, setOpen] = useState(false);
  const analysis = explainTrade(trade);

  return (
    <div className="history-trade-analysis">
      <button type="button" onClick={() => setOpen(value => !value)}>
        {open ? 'Hide analysis' : 'Analyse trade'}
      </button>
      {open && (
        <div className="history-analysis-copy">
          <strong>{analysis.cohortLabel}</strong>
          <ul>
            {analysis.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function isScalpTrade(trade) {
  return trade?.strategyFamily === 'SCALP' || trade?.strategyTier === 'SCALP' || /scalp/i.test(String(trade?.strategyTierLabel || ''));
}

function summariseHistory(allRows) {
  const rows = countedTrades(allRows);
  const total = rows.length;
  const pnl = rows.reduce((sum, trade) => sum + (Number(trade?.pnl) || 0), 0);
  const wins = rows.filter(trade => Number(trade?.pnl) > 0).length;
  const losses = rows.filter(trade => Number(trade?.pnl) < 0).length;
  const rValues = rows.map(trade => Number(trade?.rAchieved)).filter(Number.isFinite);
  const avgR = rValues.length ? rValues.reduce((sum, value) => sum + value, 0) / rValues.length : 0;
  return { total, pnl, wins, losses, winRate: total ? (wins / total) * 100 : 0, avgR };
}

function SummaryMetric({ label, value, tone = '' }) {
  return <div className={`history-summary-card ${tone}`}><span>{label}</span><strong>{value}</strong></div>;
}

export function dedupeHistory(history) {
  const rows = Array.isArray(history) ? history : [];
  const map = new Map();

  for (const trade of rows) {
    if (!trade) continue;
    const key = stableHistoryKey(trade);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, trade);
      continue;
    }
    map.set(key, richerTrade(existing, trade));
  }

  return [...map.values()].sort((a, b) => {
    const aTime = new Date(a.closedAt || a.openedAt || 0).getTime();
    const bTime = new Date(b.closedAt || b.openedAt || 0).getTime();
    return bTime - aTime;
  });
}

function stableHistoryKey(trade) {
  if (trade?.id) {
    const signature = historySignature(trade);
    return signature ? `sig:${signature}` : `id:${trade.id}`;
  }
  return `sig:${historySignature(trade) || Math.random()}`;
}

function historySignature(trade) {
  const symbol = String(trade?.symbol || '').trim();
  const opened = normaliseTime(trade?.openedAt);
  const closed = normaliseTime(trade?.closedAt);
  if (!symbol || !opened || !closed) return '';
  return [
    researchRecorder(trade) || '',
    symbol,
    opened,
    closed,
    numberKey(trade?.entry),
    numberKey(trade?.exit),
    String(trade?.side || '')
  ].join('|');
}

function normaliseTime(value) {
  if (!value) return '';
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? String(time) : String(value);
}

function numberKey(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(4) : '';
}

function richerTrade(a, b) {
  const score = row => Object.values(row || {}).filter(value => value !== null && value !== undefined && value !== '').length;
  const richer = score(b) >= score(a) ? b : a;
  const other = richer === b ? a : b;
  return { ...other, ...richer };
}

function Metric({ label, value, tone = '' }) { return <div><span>{label}</span><strong className={tone}>{value}</strong></div>; }
function formatMoney(value) { const n = Number(value); return Number.isFinite(n) ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'; }
function formatNumber(value) { const n = Number(value); return Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'; }
function formatPercent01(value) { const n = Number(value); return Number.isFinite(n) ? `${Math.round(n * 100)}%` : '—'; }
function formatR(value) { const n = Number(value); return Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${n.toFixed(2)}R` : '—'; }
function formatDateTime(value) { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }

function humanReason(code) {
  const map = {
    STRUCTURE_INVALIDATED: 'Hard stop / structure invalidated',
    MISSED_CLOSE: 'Missed close · no result counted',
    STRATEGY_DETERIORATION: 'Strategy deterioration',
    PROFIT_PROTECTION_EXIT: 'Runner profit protection',
    CORE_OPTION_PROFIT_TRAIL: '13-Point runner option-profit trailing exit',
    CORE_TARGET_INDEX_TRAIL: '13-Point target-based NIFTY trailing stop',
    SCALP_OPTION_PROFIT_TRAIL: 'Scalp option-profit trailing exit',
    SCALP_TRAILING_STOP: 'Scalp index-R trailing exit',
    TARGET_REACHED: 'Legacy target exit',
    TARGET_APPROACHING: 'Legacy target zone exit',
    MANUAL_EXIT: 'Manual exit',
    ONE_R_REACHED: 'Legacy 1R protection',
    RUNNER_HOLD: 'Manual exit while runner intact',
    RUNNER_PULLBACK: 'Manual exit during runner pullback',
    APPROACHING_ONE_R: 'Manual exit approaching 1R',
    STRUCTURE_WEAKENING: 'Structure weakening',
    STRUCTURE_INTACT: 'Manual exit while intact',
    STRUCTURAL_TARGET_REACHED: 'Structural target reached',
    RESEARCH_1_5R_EXIT: 'Research +1.5R exit',
    RESEARCH_TIME_EXIT: 'Research time exit',
    SESSION_EXIT: 'Session close exit',
    SCALP_STOP: 'Scalp hard stop',
    SCALP_TARGET: 'Scalp +1R target',
    SCALP_TIME_EXIT: 'Scalp time exit',
    SCALP_CONTEXT_EXIT: 'Scalp context exit',
    SCALP_PROFIT_PROTECT: 'Scalp profit protection',
    SCALP_WEAKENING: 'Scalp weakening',
    SCALP_HOLD: 'Scalp hold'
  };
  return map[code] || code || 'Manual exit';
}
