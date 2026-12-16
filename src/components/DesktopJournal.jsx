// The wide-screen Journal: choose one kind of trade, see it in a table, open one beside it.
import { useState } from 'react';
import { TradeDetails } from './History.jsx';
import InfoTip from './InfoTip.jsx';
import { explainTrade, summariseTrades } from '../services/researchAnalysis.js';
import { hideTestCopies, matchingCopy, strategyKey, tradeSource } from '../services/journalFilters.js';
import { groupPnl, groupSetups } from '../services/setupGroups.js';
import { TESTS, closeReason, inDates, filterReadings, optionName, rowsFor, shownViews, strategyName, versionName, whoBought } from '../services/desktopViews.js';
import { ExportCsv } from './PageTools.jsx';
import './DesktopViews.css';

const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
export const amount = value => { if (!number(value)) return '—'; const n = Math.abs(Number(value)); return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`; };
export const result = value => (number(value) ? `${Number(value) > 0 ? '+' : Number(value) < 0 ? '−' : ''}${amount(value)}` : 'Not saved');
export const tone = value => (!number(value) || Number(value) === 0 ? '' : Number(value) > 0 ? 'dv-up' : 'dv-down');
const price = value => (number(value) ? Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const rText = value => (number(value) ? `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)}R` : '');
const when = (value, options) => { const d = new Date(value || NaN); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...options }); };
const date = trade => when(trade.openedAt || trade.closedAt, { day: 'numeric', month: 'short' });
const time = trade => when(trade.openedAt || trade.closedAt, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const keyOf = trade => trade.id || `${trade.symbol}|${trade.openedAt}|${trade.closedAt}`;

export function Tiles({ trades }) {
  const stats = summariseTrades(trades);
  return <div className="dv-tiles">
    <Tile label="Result" value={stats.total ? result(stats.pnl) : '—'} className={tone(stats.pnl)} />
    <Tile label="Closed trades" value={stats.total} />
    <Tile label="Won / Lost" value={`${stats.wins} / ${stats.losses}`} note={stats.total ? `${Math.round(stats.winRate)}% won` : ''} />
    <Tile label="Average per trade" value={stats.total ? result(Math.round(stats.avgPnl * 100) / 100) : '—'} className={tone(stats.avgPnl)} />
  </div>;
}
const Tile = ({ label, value, note = '', className = '' }) => <div className="dv-tile"><span>{label}</span><strong className={className}>{value}</strong>{note && <small>{note}</small>}</div>;

export function ViewButtons({ rows, views, value, onChoose }) {
  return <div className="dv-boxes" role="group" aria-label="Which trades to show">{views.map(view =>
    <button type="button" key={view.id} aria-pressed={value === view.id} onClick={() => onChoose(view.id)}>
      <strong>{view.name} <em>{rowsFor(rows, view.id).length}</em></strong><span>{view.note}</span>
    </button>)}</div>;
}

const testName = trade => TESTS.find(([id]) => id === tradeSource(trade))?.[1] || 'Test';

// What the saved numbers say, in everyday words. Nothing is guessed.
function plainWords(trade) {
  const lines = [];
  const pnl = Number(trade.pnl);
  if (number(trade.pnl)) lines.push(pnl > 0 ? `This trade made ${amount(pnl)}.` : pnl < 0 ? `This trade lost ${amount(pnl)}.` : 'This trade ended level.');
  const reason = closeReason(trade);
  lines.push(reason === 'Not saved' ? 'Why it closed was not saved.' : `Why it closed: ${reason}.`);
  const r = Number(trade.rAchieved);
  if (number(trade.rAchieved) && r !== 0) lines.push(`${rText(r)} means it ${r > 0 ? 'made' : 'lost'} about ${Math.abs(r).toFixed(2)} times the amount planned to be risked.`);
  if (number(trade.peakUnrealizedPnl) && Number(trade.peakUnrealizedPnl) > 0) lines.push(`The highest profit seen while it was open was ${amount(trade.peakUnrealizedPnl)}.`);
  return lines;
}

// The selected trade, with its analysis already open. It stays on screen while the list scrolls.
function SidePanel({ trade, isTest, copy }) {
  const analysis = explainTrade(trade);
  // The saved entry notes describe app practice and the tests, so server trades do not show them.
  const notes = tradeSource(trade) === 'serverPractice' ? [] : analysis.reasons;
  const who = whoBought(trade);
  const facts = [
    ['Bought → Sold', `${price(trade.entry)} → ${price(trade.exit)}`],
    ['Quantity', trade.quantity ?? '—'],
    ['Opened', `${date(trade)}, ${time(trade)}`],
    ['Held', number(trade.heldMinutes) ? `${Math.round(Number(trade.heldMinutes))} min` : '—'],
    ...filterReadings(trade),
    ...(number(trade.peakUnrealizedPnl) ? [['Highest profit seen', result(trade.peakUnrealizedPnl)]] : []),
    ...(number(trade.maxProfitGivebackPnl) ? [['Profit given back', amount(trade.maxProfitGivebackPnl)]] : [])
  ];
  return <aside className="dv-card dv-detail" aria-label="Selected trade">
    <small>Selected trade{isTest ? ` · ${testName(trade)}` : ''}</small>
    <strong className={`dv-money ${tone(trade.pnl)}`}>{result(trade.pnl)} <em>{rText(trade.rAchieved)}</em></strong>
    <p>{optionName(trade.symbol).name} · {strategyName(trade)}<br />Rules followed: <b>{versionName(trade)}</b><br />{isTest ? 'Saved by a research test' : who === 'Auto' ? 'Bought automatically' : who === 'You tapped' ? 'You tapped Buy' : 'Who bought: not saved'}<br />Closed: <b>{closeReason(trade)}</b></p>
    {copy && <p className="dv-note">The {testName(copy)} also saved this setup. It is listed once here.</p>}
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <section className="dv-why" aria-label="Analysis"><h2>Analysis</h2><small>{analysis.cohortLabel}</small>
      <ul>{plainWords(trade).map(line => <li key={line}>{line}</li>)}</ul>
      {notes.length > 0 && <><h3>Saved entry notes</h3><ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul></>}
    </section>
    <details className="dv-all" key={keyOf(trade)}><summary>All saved numbers</summary>
      <div className="history-panel history-panel-v2"><div className="history-card-v2"><TradeDetails trade={trade} showAnalysis={false} /></div></div>
    </details>
  </aside>;
}

export default function DesktopJournal({ rows, archive = false }) {
  const listed = hideTestCopies(rows);
  const views = shownViews(listed);
  const [chosen, setChosen] = useState('');
  const [strategy, setStrategy] = useState('all');
  const [dates, setDates] = useState('all');
  const [picked, setPicked] = useState('');
  const [openGroups, setOpenGroups] = useState({});
  const view = views.some(row => row.id === chosen) ? chosen : (views.find(row => rowsFor(listed, row.id).length)?.id || 'mine');
  const isTest = view === 'tests';
  const inView = rowsFor(listed, view);
  const list = inView.filter(trade => (strategy === 'all' || strategyKey(trade) === strategy) && inDates(trade, dates));
  const empty = inView.length ? 'No trades match these choices.' : archive ? 'No archived trades of this kind.' : 'No trades of this kind from 30 Nov yet. Older trades are in Trade Archive, in the ☰ menu.';
  const selected = list.find(trade => keyOf(trade) === picked) || list[0] || null;
  const copy = selected && isTest ? matchingCopy(selected, rows.filter(row => !listed.includes(row))) : null;
  const savedBy = trade => (matchingCopy(trade, rows.filter(row => !listed.includes(row))) ? 'Both tests' : testName(trade));

  return <div className="dv dv-journal">
    <div className="dv-main">
      <ViewButtons rows={listed} views={views} value={view} onChoose={id => { setChosen(id); setPicked(''); }} />
      <div className="dv-filters">
        <label>Strategy<select value={strategy} onChange={event => setStrategy(event.target.value)}><option value="all">All strategies</option><option value="core">13-point</option><option value="scalp">Scalp</option>{!archive && <option value="spread">Spread</option>}{!archive && <option value="j">J Strategy</option>}</select></label>
        <label>Dates<select value={dates} onChange={event => setDates(event.target.value)}><option value="all">{archive ? 'All archived dates' : 'All dates from 30 Nov'}</option>{!archive && <><option value="today">Today</option><option value="week">Last 7 days</option></>}</select></label>
      </div>
      <ExportCsv labelled trades={list} page={archive ? 'trade-archive' : 'trade-journal'} nameBits={[view, strategy === 'all' ? '' : strategy, dates === 'all' ? '' : dates]} />
      {isTest ? <p className="dv-notice"><strong>Each setup is listed once.</strong> For each test’s own score, open Analysis.
        <InfoTip label="What are the Score 60+ Test and Score 72+ Test?">
          <p><b>Score 60+ Test:</b> score 60 or more, at least 4 of 8 supporting checks, and the retest held. It closes a trade at 90 minutes if nothing else has closed it first.</p>
          <p><b>Score 72+ Test:</b> score 72 or more, no set number of supporting checks, and the retest has not failed. It has no 90-minute limit.</p>
          <p>If both saved a setup, this list shows the Score 72+ Test’s record. Matching uses option, side, buy price and time, so it is a match, not proof. Nothing is deleted.</p>
        </InfoTip></p> : <Tiles trades={list} />}
      <section className="dv-card dv-table" aria-label="Trades">
        {!list.length ? <p className="dv-empty">{empty}</p>
          : <table><thead><tr><th>{isTest ? 'Setup time' : 'When bought'}</th><th>Option</th><th>Rules followed</th><th>Bought → Sold</th><th>Why it closed</th><th className="dv-right">Result</th></tr></thead><tbody>
            {(view === 'variants' ? groupSetups(list) : list.map(trade => ({ key: keyOf(trade), items: [trade] }))).map(group => {
              const rowOf = (trade, child) => <tr key={keyOf(trade)} className={`${selected === trade ? 'dv-selected' : ''} ${child ? 'dvg-child' : ''}`} onClick={() => setPicked(keyOf(trade))}>
                <td>{date(trade)}<small>{time(trade)}</small></td>
                <td><button type="button" className="dv-link" aria-pressed={selected === trade} onClick={() => setPicked(keyOf(trade))}>{optionName(trade.symbol).name} ›</button><small>{optionName(trade.symbol).expiry}</small></td>
                <td>{versionName(trade)}<small>{isTest ? savedBy(trade) : whoBought(trade)}</small></td>
                <td>{price(trade.entry)} → {price(trade.exit)}<small>{trade.quantity ?? '—'} qty</small></td><td>{closeReason(trade)}</td><td className={`dv-right dv-money ${tone(trade.pnl)}`}>{result(trade.pnl)}<small>{rText(trade.rAchieved)}</small></td></tr>;
              if (group.items.length < 2) return rowOf(group.items[0], false);
              const open = Boolean(openGroups[group.key]);
              const total = groupPnl(group.items);
              const first = group.items[0];
              return [
                <tr key={`g-${group.key}`} className="dvg-head" onClick={() => setOpenGroups(v => ({ ...v, [group.key]: !open }))}>
                  <td>{date(first)}<small>{time(first)}</small></td>
                  <td><button type="button" className="dv-link" aria-expanded={open} onClick={() => setOpenGroups(v => ({ ...v, [group.key]: !open }))}>{open ? '▾' : '▸'} {optionName(first.symbol).name}</button><small>{optionName(first.symbol).expiry}</small></td>
                  <td>{group.items.length} versions · same setup<small>click to {open ? 'hide' : 'see each'}</small></td>
                  <td>—</td><td>—</td><td className={`dv-right dv-money ${tone(total)}`}>{result(total)}<small>all together</small></td></tr>,
                ...(open ? group.items.map(trade => rowOf(trade, true)) : [])
              ];
            })}
          </tbody></table>}
      </section>
    </div>
    {selected && <SidePanel trade={selected} isTest={isTest} copy={copy} />}
  </div>;
}
