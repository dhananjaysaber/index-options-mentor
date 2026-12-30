import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import './TradeRows.css';
import { sortTrades } from '../services/filterSheet.js';
import { groupPnl, groupSetups, resultPercent } from '../services/setupGroups.js';
import InfoTip from './InfoTip.jsx';
import { explainTrade, isServerPractice, researchRecorder } from '../services/researchAnalysis.js';
import { filterReadings, optionName, versionName } from '../services/desktopViews.js';
import { groupForTotals, hideTestCopies, matchingCopy, moneyType, openedBy, sourceName, strategyKey, tradeLabel, tradeSource } from '../services/journalFilters.js';
import { countedTrades, resultExclusion } from '../engine/researchHours.js';
import { closeReason } from '../services/desktopViews.js';
import { jReadingRows } from '../services/jView.js';
import { spreadRisk, spreadR, spreadStrikes, spreadRewardRisk } from '../services/spreadView.js';

// The server does not read the Scalp score again at the moment it sells, so say that instead of showing a bare dash.
// Held time falls back to the open and close times when the record has no figure of its own.
const heldText = trade => {
  if (trade?.heldMinutes != null) return `${trade.heldMinutes} min`;
  const a = Date.parse(trade?.openedAt), b = Date.parse(trade?.closedAt);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? `${Math.max(1, Math.round((b - a) / 60000))} min` : '—';
};
const notRecorded = trade => (['AWS', 'SERVER_PRACTICE'].includes(trade?.closedBy) ? 'Not recorded by the server' : '—');
const closedByName = who => ({ AWS: 'Server', SERVER_PRACTICE: 'Server (practice)', USER: 'You', MENTOR: 'Automatic' }[who] || who || 'USER / LEGACY');

export default function History({ history, allRecords, order = '', showSpread = true, emptyText = 'No completed trades are available yet. Saved journal history will appear here after it syncs.' }) {
  const [filter, setFilter] = useState('all');
  const allHistory = order ? sortTrades(dedupeHistory(history), order) : dedupeHistory(history);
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
          <section className="history-summary-group ts" data-group={group.id} key={group.id} aria-label={`${group.label} totals`}>
            <div className="ts-h"><span>{group.label}</span><span>{summary.wins} won · {summary.losses} lost</span></div>
            <div className="ts-g">
              <div><small>Trades</small><b>{summary.total}</b></div>
              <div><small>Net P&amp;L</small><b className={summary.pnl >= 0 ? 'up' : 'down'}>{summary.pnl < 0 ? '−' : summary.pnl > 0 ? '+' : ''}₹{Math.abs(Math.round(summary.pnl)).toLocaleString('en-IN')}</b></div>
              <div><small>Win rate</small><b>{summary.winRate.toFixed(0)}%</b></div>
              <div><small>Avg R</small><b className={summary.avgR >= 0 ? 'up' : 'down'}>{formatR(summary.avgR).replace('-', '−')}</b></div>
            </div>
          </section>
        );
      })}

      {displayHistory.length > countedNumber && <p className="history-info-line">{displayHistory.length - countedNumber} {displayHistory.length - countedNumber === 1 ? 'trade' : 'trades'} not counted
        <InfoTip label="Why are some trades not counted?">These practice test trades were carried overnight or missed their close, so they are left out of the totals. Saved records are not changed.</InfoTip>
      </p>}

      {copies > 0 && <p className="history-info-line">{copies} matching test {copies === 1 ? 'copy is' : 'copies are'} not listed again. Nothing was deleted.</p>}

      {displayHistory.length === 0 ? (
        <div className="empty-state"><p>{emptyText}</p></div>
      ) : (
        <>
          <TradeRows trades={displayHistory} everything={everything} />
        </>
      )}
    </section>
  );
}

// One short row per trade (or per setup, when several Practice versions took it). Tapping opens a screen with everything else.
const rowWhen = (value, withDate = true) => {
  const d = new Date(value || NaN);
  if (Number.isNaN(d.getTime())) return '—';
  const zone = { timeZone: 'Asia/Kolkata' };
  const time = d.toLocaleString('en-IN', { ...zone, hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
  return withDate ? `${d.toLocaleString('en-IN', { ...zone, day: 'numeric', month: 'short' })} · ${time}` : time;
};
const signedMoney = value => {
  const n = Number(value);
  return Number.isFinite(n) ? `${n > 0 ? '+' : n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '—';
};
const pctText = trade => { const p = resultPercent(trade); return p == null ? '' : ` (${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}%)`; };
const toneOf = value => (Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : '');
const rowTag = trade => (trade.paperVariant || isServerPractice(trade) ? versionName(trade) : tradeLabel(trade));
const spreadTitle = trade => {
  const strike = symbol => optionName(symbol).name.match(/NIFTY (\d+)/)?.[1];
  const buy = trade.spreadLegs?.buy?.symbol, sell = trade.spreadLegs?.sell?.symbol;
  return `${/BEAR_PUT/.test(String(trade.spreadKind)) ? 'Bear put' : 'Bull call'} ${strike(buy) || '—'}/${(strike(sell) || '—').slice(-3)}`.trim();
};
const optionText = trade => (strategyKey(trade) === 'spread' && trade.spreadLegs ? spreadTitle(trade) : optionName(trade.symbol).name);

function TradeRow({ trade, onOpen }) {
  const excluded = resultExclusion(trade);
  return (
    <button type="button" className="tr-row" onClick={onOpen} aria-label={`${optionText(trade)}, ${rowTag(trade)}. Open details`}>
      <span className="tr-s">{rowWhen(trade.openedAt || trade.closedAt)}</span>
      <span className="tr-s tr-r tr-tag">{rowTag(trade)}</span>
      <span className="tr-n">{optionText(trade)}</span>
      {excluded ? <span className="tr-p">Not counted</span> : <span className={`tr-p ${toneOf(trade.pnl)}`}>{signedMoney(trade.pnl)}{pctText(trade)}</span>}
      <span className="tr-s">{trade.quantity ?? '—'} qty · {formatMoney(trade.entry)} → {excluded === 'Missed close' ? '—' : formatMoney(trade.exit)}</span>
      <span className="tr-s tr-r">{Number.isFinite(Number(trade.rAchieved)) ? formatR(trade.rAchieved).replace('-', '−') : ''}</span>
    </button>
  );
}

function GroupRow({ group, onOpen }) {
  const first = group.items[0];
  const total = groupPnl(group.items);
  return (
    <button type="button" className="tr-row tr-group" onClick={onOpen} aria-label={`${group.items.length} versions took this setup. Show each version`}>
      <span className="tr-s">{rowWhen(first.openedAt || first.closedAt)}</span>
      <span className="tr-s tr-r tr-gold">{group.items.length} versions · same setup</span>
      <span className="tr-n">{optionText(first)}</span>
      <span className={`tr-p ${toneOf(total)}`}>{signedMoney(total)}</span>
      <span className="tr-s">avg {signedMoney(total / group.items.length)} per version</span>
      <span className="tr-s tr-r">tap to see each ›</span>
    </button>
  );
}

// Closed trades added up by the version of the rules that took them, best first. Shown on the Scalp tab.
export function VersionSummary({ trades }) {
  const rows = useMemo(() => {
    const byName = new Map();
    for (const trade of Array.isArray(trades) ? trades : []) {
      if (!trade || resultExclusion(trade)) continue;
      const name = versionName(trade);
      const row = byName.get(name) || { name, count: 0, net: 0 };
      row.count += 1;
      row.net += Number.isFinite(Number(trade.pnl)) ? Number(trade.pnl) : 0;
      byName.set(name, row);
    }
    return [...byName.values()].sort((a, b) => b.net - a.net);
  }, [trades]);
  if (rows.length < 2) return null;
  const all = rows.reduce((sum, row) => sum + row.net, 0);
  return (
    <section className="tr-ver" aria-label="Result by version">
      <div className="tr-ver-head"><span>By version</span><span>Trades</span><span>Net</span><span>Avg</span></div>
      {rows.map(row => (
        <div className="tr-ver-row" key={row.name}>
          <span className="tr-ver-name">{row.name}</span>
          <span className="tr-ver-n">{row.count}</span>
          <span className={`tr-ver-net ${toneOf(row.net)}`}>{signedMoney(row.net)}</span>
          <span className={`tr-ver-avg ${toneOf(row.net)}`}>{signedMoney(row.net / row.count)}</span>
        </div>
      ))}
      <div className="tr-ver-row tr-ver-total"><span className="tr-ver-name">All versions</span><span className="tr-ver-n">{rows.reduce((n, row) => n + row.count, 0)}</span><span className={`tr-ver-net ${toneOf(all)}`}>{signedMoney(all)}</span><span /></div>
    </section>
  );
}

export function TradeRows({ trades, everything }) {
  const [stack, setStack] = useState([]);
  const groups = useMemo(() => groupSetups(trades), [trades]);
  const push = view => setStack(list => [...list, view]);
  const back = () => setStack(list => list.slice(0, -1));
  return (
    <>
      <div className="tr-list">
        {groups.map(group => group.items.length > 1
          ? <GroupRow key={group.key} group={group} onOpen={() => push({ group })} />
          : <TradeRow key={group.key} trade={group.items[0]} onOpen={() => push({ trade: group.items[0] })} />)}
      </div>
      {stack.length > 0 && <TradeScreen view={stack[stack.length - 1]} onBack={back} onOpen={push} everything={everything} />}
    </>
  );
}

// Kept so any other page that shows one trade still works.
export function TradeCard({ trade, everything }) {
  return <TradeRows trades={[trade]} everything={everything} />;
}

const clockOf = value => (value ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');

function plainLines(trade) {
  const lines = [];
  const pnl = Number(trade.pnl);
  if (Number.isFinite(pnl)) lines.push(pnl > 0 ? `This trade made ₹${formatMoney(pnl)}.` : pnl < 0 ? `This trade lost ₹${formatMoney(Math.abs(pnl))}.` : 'This trade ended level.');
  const reason = closeReason(trade);
  lines.push(reason === 'Not saved' ? 'Why it closed was not saved.' : `Why it closed: ${reason}.`);
  const isSpread = strategyKey(trade) === 'spread';
  const r = isSpread ? spreadR(trade) : Number(trade.rAchieved);
  const story = isSpread ? spreadStrikes(trade) : null;
  if (story) lines.push(`It bought ${story.bought} and sold ${story.sold}${story.gap ? `, ${story.gap}` : ''}. The amount required to open it was ₹${formatMoney(spreadRisk(trade).maxLoss)}, and that is also the most it could lose.`);
  if (Number.isFinite(r) && r !== 0) lines.push(`${formatR(r).replace('-', '−')} means it ${r > 0 ? 'made' : 'lost'} about ${Math.abs(r).toFixed(2)} times the amount ${isSpread ? 'paid to open it' : 'planned to be risked'}.`);
  if (Number(trade.peakUnrealizedPnl) > 0) lines.push(`The highest profit seen while it was open was ₹${formatMoney(trade.peakUnrealizedPnl)}${trade.peakAt ? ` at ${clockOf(trade.peakAt)}` : ''}.`);
  if (strategyKey(trade) === 'j' && Number(trade.maxProfitGivebackPnl) > 0) lines.push(`It sold ₹${formatMoney(trade.maxProfitGivebackPnl)} below its best, because J sells on the trailing Nifty stop, not on a profit target.`);
  if (strategyKey(trade) === 'j' && trade.stopTouchedAt) lines.push(`The Nifty stop was first touched at ${clockOf(trade.stopTouchedAt)}${trade.stopTouchedNifty != null ? ` (Nifty ${formatNumber(trade.stopTouchedNifty)})` : ''}; it sold at ${clockOf(trade.closedAt)}.`);
  return lines;
}

function TradeScreen({ view, onBack, onOpen, everything }) {
  useEffect(() => {
    const key = event => { if (event.key === 'Escape') onBack(); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [onBack]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="tr-screen" role="dialog" aria-modal="true" aria-label={view.group ? 'Versions that took this setup' : 'Trade details'}>
      <div className="tr-screen-in">
        <button type="button" className="tr-back" onClick={onBack}>‹ Back</button>
        {view.group ? <GroupBody group={view.group} onOpen={onOpen} /> : <TradeBody trade={view.trade} everything={everything} />}
      </div>
    </div>,
    document.body
  );
}

function GroupBody({ group, onOpen }) {
  const first = group.items[0];
  const total = groupPnl(group.items);
  return (
    <>
      <div className="tr-top">
        <div className="tr-title">{optionText(first)}</div>
        <div className="tr-meta">{group.items.length} versions took this setup · {rowWhen(first.openedAt)}</div>
        <div className={`tr-big ${toneOf(total)}`}>{signedMoney(total)}</div>
        <div className="tr-meta">All versions together · average {signedMoney(total / group.items.length)} per version. Each version is its own pretend account.</div>
      </div>
      <div className="tr-list">{group.items.map(trade => <TradeRow key={trade.id || `${trade.openedAt}|${trade.paperVariant}`} trade={trade} onOpen={() => onOpen({ trade })} />)}</div>
    </>
  );
}

const strikeSpread = trade => strategyKey(trade) === 'spread';

function TradeBody({ trade, everything }) {
  const excluded = resultExclusion(trade);
  const readings = filterReadings(trade);
  const twin = matchingCopy(trade, everything || []);
  const spread = strikeSpread(trade);
  const strikes = spread ? spreadStrikes(trade) : null;
  const rValue = spread ? spreadR(trade) : (Number.isFinite(Number(trade.rAchieved)) ? Number(trade.rAchieved) : null);
  const facts = [
    ...(strikes ? [['Bought', strikes.bought], ['Sold', strikes.sold]] : []),
    ['Bought → Sold', `₹${formatMoney(trade.entry)} → ${excluded === 'Missed close' ? 'no exit result' : `₹${formatMoney(trade.exit)}`}${spread ? ' (net, per unit)' : ''}`],
    ['Quantity', trade.quantity ?? '—'],
    ...(spread ? [['Amount required', `₹${formatMoney(spreadRisk(trade).maxLoss)}`]] : []),
    ['Result in R', rValue != null ? formatR(rValue).replace('-', '−') : '—'],
    ['Held', heldText(trade)],
    ['Why it closed', closeReason(trade)],
    ['Rules followed', versionName(trade)],
    ['Opened', formatDateTime(trade.openedAt)],
    ['Closed', formatDateTime(trade.closedAt)]
  ];
  return (
    <>
      <div className="tr-top">
        <div className="tr-title">{optionText(trade)}</div>
        <div className="tr-meta">{rowTag(trade)} · {moneyType(trade)} · {rowWhen(trade.openedAt)}</div>
        {excluded ? <div className="tr-big">Not counted<small>{excluded}</small></div> : <div className={`tr-big ${toneOf(trade.pnl)}`}>{signedMoney(trade.pnl)}{pctText(trade)}</div>}
      </div>
      {facts.map(([label, value]) => <div className="tr-kv" key={label}><span>{label}</span><span>{value}</span></div>)}
      {twin && <p className="tr-note">Likely the same trade as one in {sourceName(twin)}.</p>}
      {readings.length > 0 && <details className="tr-more"><summary>Filter readings at entry</summary>{readings.map(([label, value]) => <div className="tr-kv" key={label}><span>{label}</span><span>{value}</span></div>)}</details>}
      <details className="tr-more"><summary>In plain words</summary><ul>{plainLines(trade).map(line => <li key={line}>{line}</li>)}</ul></details>
      <details className="tr-more"><summary>All saved numbers</summary><div className="history-panel history-panel-v2"><div className="history-card-v2"><TradeDetails trade={trade} /></div></div></details>
    </>
  );
}

// The full saved record of one trade. The desktop Journal shows the same one.
export function TradeDetails({ trade, showAnalysis = true }) {
  return (
    <div className="history-card-details">
      <div className="history-metrics-v2">
        {strategyKey(trade) === 'j' ? (
          <>
            <Metric label="Strategy" value={`J Strategy · ${trade.side === 'PE' ? 'Put' : 'Call'}`} />
            <Metric label="Signal candle" value={trade.signalCandle ? new Date(trade.signalCandle * 1000).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '—'} />
            {jReadingRows(trade).map(([label, value]) => <Metric key={label} label={label} value={value} />)}
            <Metric label="Lots" value={trade.lots ?? '—'} />
            <Metric label="Stop at sale (Nifty)" value={trade.jStopAtExit != null ? formatNumber(trade.jStopAtExit) : '—'} />
            <Metric label="Nifty at sale" value={trade.exitNifty != null ? formatNumber(trade.exitNifty) : 'Not saved'} />
            <Metric label="Stop first touched" value={trade.stopTouchedAt ? `${clockOf(trade.stopTouchedAt)}${trade.stopTouchedNifty != null ? ` · Nifty ${formatNumber(trade.stopTouchedNifty)}` : ''}` : 'Not saved'} />
            <Metric label="Worst while open" value={trade.worstUnrealizedPnl != null ? (Number(trade.worstUnrealizedPnl) < 0 ? '−' : '') + `₹${formatMoney(Math.abs(Number(trade.worstUnrealizedPnl)))}` : 'Not saved'} />
          </>
        ) : strategyKey(trade) === 'spread' ? (
          <>
            <Metric label="Strategy" value={/BEAR_PUT/.test(String(trade.spreadKind)) ? 'Bear put spread' : 'Bull call spread'} />
            <Metric label="Amount required" value={`₹${formatMoney(spreadRisk(trade).maxLoss)}`} />
            <Metric label="Max loss" value={`₹${formatMoney(spreadRisk(trade).maxLoss)}`} />
            <Metric label="Max profit" value={`₹${formatMoney(spreadRisk(trade).maxProfit)}`} />
            <Metric label="Break-even" value={formatNumber(trade.breakEven)} />
            <Metric label="Reward : risk" value={spreadRewardRisk(trade) == null ? '—' : `${spreadRewardRisk(trade).toFixed(2)} : 1`} />
            <Metric label="Buy leg" value={`${spreadStrikes(trade)?.bought || '—'} · out ${formatNumber(trade.spreadLegs?.buy?.exit)}`} />
            <Metric label="Sell leg" value={`${spreadStrikes(trade)?.sold || '—'} · out ${formatNumber(trade.spreadLegs?.sell?.exit)}`} />
            <Metric label="Strike gap" value={spreadStrikes(trade)?.gap || '—'} />
            <Metric label="Expiry" value={spreadStrikes(trade)?.expiry || '—'} />
            <Metric label="Nifty when opened" value={trade.spotAtEntry != null ? formatNumber(trade.spotAtEntry) : 'Not saved'} />
            <Metric label="Setup level (Nifty)" value={trade.level != null ? formatNumber(trade.level) : 'Not saved'} />
            <Metric label="Nifty stop" value={trade.underlyingStop != null ? formatNumber(trade.underlyingStop) : 'Not saved'} />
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
        {strategyKey(trade) !== 'j' && <Metric label="Best R" value={trade.bestR == null ? (strikeSpread(trade) ? 'Not saved' : '—') : formatR(trade.bestR)} tone={Number(trade.bestR) > 0 ? 'positive' : ''} />}
        {strategyKey(trade) !== 'j' && <Metric label="Worst R" value={trade.worstR == null ? (strikeSpread(trade) ? 'Not saved' : '—') : formatR(trade.worstR)} tone={Number(trade.worstR) < 0 ? 'negative' : ''} />}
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
