// The wide-screen Journal: choose one kind of trade, see it in a table, open one beside it.
import { useState } from 'react';
import { TradeDetails } from './History.jsx';
import InfoTip from './InfoTip.jsx';
import { summariseTrades } from '../services/researchAnalysis.js';
import { isScalpRecord, tradeSource } from '../services/journalFilters.js';
import { TESTS, closeReason, inDates, optionName, pairTests, rowsFor, shownViews, strategyName, whoBought } from '../services/desktopViews.js';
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

export default function DesktopJournal({ rows, archive = false }) {
  const views = shownViews(rows);
  const [chosen, setChosen] = useState('');
  const [strategy, setStrategy] = useState('all');
  const [dates, setDates] = useState('all');
  const [picked, setPicked] = useState('');
  const view = views.some(row => row.id === chosen) ? chosen : (views.find(row => rowsFor(rows, row.id).length)?.id || 'mine');
  const inView = rowsFor(rows, view);
  const list = inView.filter(trade => (strategy === 'all' || (strategy === 'scalp') === isScalpRecord(trade)) && inDates(trade, dates));
  const empty = inView.length ? 'No trades match these choices.' : archive ? 'No archived trades of this kind.' : 'No trades of this kind from 30 Nov yet. Older trades are in Trade Archive, in the ☰ menu.';
  const lines = view === 'tests' ? pairTests(list) : [];
  const records = view === 'tests' ? lines.flatMap(line => Object.values(line.results)) : list;
  const selected = records.find(trade => keyOf(trade) === picked) || records[0] || null;
  const open = trade => <button type="button" className="dv-link" aria-pressed={selected === trade} onClick={() => setPicked(keyOf(trade))}>{optionName(trade.symbol).name} ›</button>;
  const tests = TESTS.filter(([id]) => id !== 'researchOther' || records.some(trade => tradeSource(trade) === id));

  return <div className="dv">
    <ViewButtons rows={rows} views={views} value={view} onChoose={id => { setChosen(id); setPicked(''); }} />
    <div className="dv-filters">
      <label>Strategy<select value={strategy} onChange={event => setStrategy(event.target.value)}><option value="all">All strategies</option><option value="core">13-point</option><option value="scalp">Scalp</option></select></label>
      <label>Dates<select value={dates} onChange={event => setDates(event.target.value)}><option value="all">{archive ? 'All archived dates' : 'All dates from 30 Nov'}</option>{!archive && <><option value="today">Today</option><option value="week">Last 7 days</option></>}</select></label>
    </div>
    {view === 'tests' ? <>
      <p className="dv-notice"><strong>One line is one market setup.</strong> If two tests saved it, both results are on that line. <strong>Never add them together.</strong>
        <InfoTip label="What are the Score 60+ Test and Score 72+ Test?">
          <p><b>Score 60+ Test:</b> score 60 or more, at least 4 of 8 supporting checks, and the retest held. It closes a trade at 90 minutes if nothing else has closed it first.</p>
          <p><b>Score 72+ Test:</b> score 72 or more, no set number of supporting checks, and the retest has not failed. It has no 90-minute limit.</p>
          <p>Lines are matched by option, side, buy price and time. This is a match, not proof.</p>
        </InfoTip></p>
      <div className="dv-test-totals">{tests.map(([id, name]) => <section key={id} aria-label={`${name} totals`}><h3>{name}</h3><Tiles trades={records.filter(trade => tradeSource(trade) === id)} /></section>)}</div>
    </> : <Tiles trades={list} />}
    <div className="dv-split">
      <section className="dv-card dv-table" aria-label="Trades">
        {!list.length ? <p className="dv-empty">{empty}</p> : view === 'tests'
          ? <table><thead><tr><th>Setup time</th><th>Option</th><th>Strategy</th>{tests.map(([id, name]) => <th key={id}>{name}</th>)}</tr></thead><tbody>
            {lines.map(line => <tr key={keyOf(line.first)}><td>{date(line.first)}<small>{time(line.first)}</small></td><td><strong>{optionName(line.first.symbol).name}</strong><small>{optionName(line.first.symbol).expiry}</small></td><td>{strategyName(line.first)}</td>
              {tests.map(([id, name]) => { const record = line.results[id]; return <td key={id}>{record
                ? <button type="button" className={`dv-link ${tone(record.pnl)}`} aria-pressed={selected === record} aria-label={`${name} ${result(record.pnl)}, open details`} onClick={() => setPicked(keyOf(record))}>{result(record.pnl)} ›<small>{rText(record.rAchieved)}</small></button>
                : <span className="dv-muted">Not saved by this test</span>}</td>; })}
            </tr>)}</tbody></table>
          : <table><thead><tr><th>When bought</th><th>Option</th><th>Strategy</th><th>Who bought</th><th>Bought → Sold</th><th>Why it closed</th><th className="dv-right">Result</th></tr></thead><tbody>
            {list.map(trade => <tr key={keyOf(trade)} className={selected === trade ? 'dv-selected' : ''}><td>{date(trade)}<small>{time(trade)}</small></td><td>{open(trade)}<small>{optionName(trade.symbol).expiry}</small></td><td>{strategyName(trade)}</td><td>{whoBought(trade)}</td>
              <td>{price(trade.entry)} → {price(trade.exit)}<small>{trade.quantity ?? '—'} qty</small></td><td>{closeReason(trade)}</td><td className={`dv-right dv-money ${tone(trade.pnl)}`}>{result(trade.pnl)}<small>{rText(trade.rAchieved)}</small></td></tr>)}
          </tbody></table>}
      </section>
      {selected && <aside className="dv-card dv-detail" aria-label="Selected trade">
        <small>Selected trade{view === 'tests' ? ` · ${TESTS.find(([id]) => id === tradeSource(selected))?.[1] || 'Test'}` : ''}</small>
        <strong className={`dv-money ${tone(selected.pnl)}`}>{result(selected.pnl)}</strong>
        <p>{optionName(selected.symbol).name} · {strategyName(selected)}<br />{view === 'tests' ? 'Saved by a research test' : whoBought(selected) === 'Auto' ? 'Bought automatically' : whoBought(selected) === 'You tapped' ? 'You tapped Buy' : 'Who bought: not saved'}<br />Closed: {closeReason(selected)}</p>
        <div className="history-panel history-panel-v2"><div className="history-card-v2" key={keyOf(selected)}><TradeDetails trade={selected} /></div></div>
      </aside>}
    </div>
  </div>;
}
