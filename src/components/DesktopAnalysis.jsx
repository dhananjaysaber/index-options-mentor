// The wide-screen answers at the top of Analysis. One kind of trade at a time.
import { useState } from 'react';
import { Tiles, ViewButtons, result, tone } from './DesktopJournal.jsx';
import { dedupeHistory } from './History.jsx';
import { summariseTrades } from '../services/researchAnalysis.js';
import { countedTrades } from '../engine/researchHours.js';
import { tradeSource } from '../services/journalFilters.js';
import { TESTS, closeReason, isTuesday, rowsFor, shownViews, strategyName, whoBought } from '../services/desktopViews.js';

// Below this many trades the page says so instead of calling anything better.
const ENOUGH = 20;

export default function DesktopAnalysis({ history }) {
  const rows = countedTrades(dedupeHistory(history));
  // The two tests are separate choices here, so their results can never be added.
  const views = shownViews(rows).flatMap(view => view.id !== 'tests' ? [view] : TESTS
    .filter(([id]) => id !== 'researchOther' || rows.some(row => tradeSource(row) === id))
    .map(([id, name]) => ({ id, name, note: 'Research test. Not your trades.' })));
  const inside = id => (id.startsWith('research') ? rows.filter(row => tradeSource(row) === id) : rowsFor(rows, id));
  const [chosen, setChosen] = useState('');
  const view = views.find(row => row.id === chosen) || views.find(row => row.id === 'mine' && inside('mine').length) || views.find(row => inside(row.id).length) || views.find(row => row.id === 'mine');
  const list = inside(view.id);
  const all = summariseTrades(list);
  const research = view.id.startsWith('research');
  const count = `${all.total} ${all.total === 1 ? 'trade' : 'trades'}`;
  const headline = !all.total ? 'No closed trades here yet.'
    : `${all.pnl > 0 ? `Up ${result(all.pnl).slice(1)}` : all.pnl < 0 ? `Down ${result(all.pnl).slice(1)}` : 'No gain or loss'} after ${count}.${all.total < ENOUGH ? ' Too few trades to judge yet.' : ''}`;

  return <div className="dv">
    <div className="dv-boxes" role="group" aria-label="Which trades to analyse">{views.map(row =>
      <button type="button" key={row.id} aria-pressed={view.id === row.id} onClick={() => setChosen(row.id)}><strong>{row.name} <em>{inside(row.id).length}</em></strong><span>{row.note}</span></button>)}</div>
    <section className="dv-answer" aria-live="polite"><small>THE SHORT ANSWER · {view.name}</small><strong>{headline}</strong>
      {all.total > 0 && <p>{all.wins} won, {all.losses} lost. Before charges unless the saved result includes them.{all.total < ENOUGH ? ` With fewer than ${ENOUGH} trades, results can look good or bad just by chance.` : ' Past results do not show what happens next.'}</p>}</section>
    <Tiles trades={list} />
    {all.total > 0 && <div className="dv-questions">
      <Question title="1. How is each strategy doing?" first="Strategy" list={list} group={strategyName} always={['13-point', 'Scalp']} />
      {!research && <Question title="2. Auto buys or my own taps?" first="Who bought" list={list} group={whoBought} />}
      <Question title={`${research ? 2 : 3}. Why are trades closing?`} first="Why it closed" list={list} group={closeReason} />
      <Question title={`${research ? 3 : 4}. Are Tuesdays different?`} first="Days" list={list} group={trade => (isTuesday(trade) ? 'Tuesdays' : 'Other days')} always={['Tuesdays', 'Other days']} note="Tuesday is usually NIFTY expiry day. Holiday changes are not checked." />
    </div>}
  </div>;
}

function Question({ title, first, list, group, always = [], note = '' }) {
  const groups = new Map(always.map(name => [name, []]));
  for (const trade of list) { const name = group(trade); if (!groups.has(name)) groups.set(name, []); groups.get(name).push(trade); }
  return <section className="dv-card dv-table dv-question"><h2>{title}</h2>
    <table><thead><tr><th>{first}</th><th>Trades</th><th>Won / Lost</th><th className="dv-right">Average</th><th className="dv-right">Result</th></tr></thead><tbody>
      {[...groups].map(([name, trades]) => { const stats = summariseTrades(trades); return <tr key={name}><td>{name}</td><td>{stats.total}</td><td>{stats.total ? `${stats.wins} / ${stats.losses}` : '—'}</td>
        <td className={`dv-right ${tone(stats.avgPnl)}`}>{stats.total ? result(Math.round(stats.avgPnl * 100) / 100) : '—'}</td><td className={`dv-right ${tone(stats.pnl)}`}><strong>{stats.total ? result(stats.pnl) : '—'}</strong></td></tr>; })}
    </tbody></table>{note && <p className="dv-note">{note}</p>}</section>;
}
