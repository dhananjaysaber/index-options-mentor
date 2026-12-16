import { useEffect, useState } from 'react';
import './EntryFilters.css';
import { serverCall } from '../services/serverPractice.js';

// Tested entry filters. Each one that is switched on stops a buy that fails it, automatic or by hand.
export const AUTO = [
  ['mentorAutoOpen', '13-point', 'Automatic buying', 'Lets 13-point buy by itself when its rules are met.'],
  ['scalpAutoOpen', 'Scalp', 'Automatic buying', 'Lets Scalp buy by itself when its rules are met.']
];
export const FILTERS = [
  ['filterScalpStop', 'Scalp', 'Bigger stop', 'Skips a Scalp trade when the stop is too tight (under half the recent average candle size).'],
  ['filterScalpCandle', 'Scalp', 'Strong candle', 'Skips a Scalp trade when the signal candle is weak (body under 60% of its full size).'],
  ['filterScalpVolume', 'Scalp', 'Volume spike', 'Skips a Scalp trade unless the signal candle traded on above-average volume (Nifty futures volume at least 1.2 times the last 20 candles).'],
  ['filterScalpRetest', 'Scalp', 'Retest first', 'Skips a Scalp trade on the first break. Buys only after the price has run past the break level and come back close to it.'],
  ['filterScalpMinStop', 'Scalp', 'Minimum stop', 'Skips a Scalp trade when the Nifty stop is under 10 points away. Tiny stops get knocked out by normal noise.'],
  ['filterScalpCutoff', 'Scalp', 'Late-day cutoff', 'No new Scalp trades from 2:30 pm onward (India time).'],
  ['filterCoreRoom', '13-point', 'Room check', 'Skips a 13-point trade when there are fewer than 75 points of room before the next barrier.'],
  ['filterCoreVolume', '13-point', 'Volume spike', 'Skips a 13-point trade unless the last finished candle traded on above-average volume (Nifty futures volume at least 1.2 times the last 20 candles).'],
  ['filterCoreTime', '13-point', 'Time blocks', 'No new 13-point trades from 12:30 to 1:00 pm, or from 3:00 pm onward (India time).']
];
const fetcher = (url, init) => fetch(url, init);

export default function EntryFilters() {
  const [real, setReal] = useState(null);
  const [practice, setPractice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    try { const data = await serverCall(fetcher, 'status'); setReal(data.settings || {}); } catch { setReal(null); }
    try { const data = await serverCall(fetcher, 'practice-status', {}); setPractice(data.practiceStatus?.settings || {}); } catch { setPractice(null); }
  }
  useEffect(() => { load(); }, []);

  async function change(action, key, value) {
    setBusy(true); setError('');
    try { await serverCall(fetcher, action, { settings: { [key]: value } }); await load(); window.dispatchEvent(new Event('iom-settings-changed')); }
    catch (failure) { setError(failure.message); }
    setBusy(false);
  }
  const sw = (settings, action, key, label, tone) => <label className={`ef-sw ${tone || ''}`}>
    <input type="checkbox" aria-label={label} checked={settings?.[key] === true} disabled={busy || !settings} onChange={event => change(action, key, event.target.checked)} /><i aria-hidden="true" />
  </label>;

  const row = ([key, strategy, name, copy]) => <section className="ef-row" key={key}>
      <div className="ef-text"><h3>{name === 'Automatic buying' ? strategy : `${strategy} · ${name}`}</h3><p className="tm-help">{copy}</p></div>
      <div className="ef-cell">{sw(practice, 'practice-settings', key, `${strategy} ${name} for Practice`)}</div>
      <div className="ef-cell">{sw(real, 'settings', key, `${strategy} ${name} for Real money`, 'is-red')}</div>
    </section>;
  // Spread is practice only: there is no Real switch, so it can never place a real order.
  const spreadRow = <section className="ef-row" key="spreadAutoOpen">
      <div className="ef-text"><h3>Spread</h3><p className="tm-help">Lets Spread buy by itself when all four rules are met. Practice only, with pretend money. Off by default.</p></div>
      <div className="ef-cell">{sw(practice, 'practice-settings', 'spreadAutoOpen', 'Spread Automatic buying for Practice')}</div>
      <div className="ef-cell"><small className="tm-help">Practice only</small></div>
    </section>;
  const jRow = <section className="ef-row" key="jAutoOpen">
      <div className="ef-text"><h3>J Strategy</h3><p className="tm-help">Lets J Strategy buy by itself when all four indicators agree on a closed 5-minute candle. Practice only, with pretend money. Off by default.</p></div>
      <div className="ef-cell">{sw(practice, 'practice-settings', 'jAutoOpen', 'J Strategy Automatic buying for Practice')}</div>
      <div className="ef-cell"><small className="tm-help">Practice only</small></div>
    </section>;
  const cols = <div className="ef-cols" aria-hidden="true"><span /><span>Practice</span><span className="is-red">Real money</span></div>;
  const card = (icon, title, sub, children) => <article className="ef-card"><header className="ef-head"><span className="ef-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg></span><div><h3>{title}</h3><p>{sub}</p></div></header>{children}</article>;

  return <div className="entry-filters">
    <p className="ef-intro">Filters are off unless you turn them on. A filter that is switched on stops any buy that fails it, whether automatic or by hand, and tells you why. With a filter off, nothing is stopped. Each trade is labelled with the filters it followed.</p>
    {card('M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3', 'Practice versions', 'Pretend trades only. Never sent to FYERS.',
      <section className="ef-row ef-one">
        <div className="ef-text"><h3>Try every filter version as practice</h3><p className="tm-help">When a setup appears, your server also opens a pretend trade for each version (20 in all: standard, every setup, single checks, stacks, early profit lock and three stop-fill tests). They run at the same time, even while real money is on. See them in Positions and in the Journal under Practice versions. <button type="button" className="ef-link" onClick={() => window.dispatchEvent(new CustomEvent('iom-go-view', { detail: 'versions-guide' }))}>How each version works →</button></p></div>
        <div className="ef-cell">{sw(practice, 'practice-settings', 'paperVariants', 'Run the practice versions')}</div>
      </section>)}
    {card('M13 2L4 14h7l-1 8 9-12h-7z', 'Automatic buying', <><span className="ef-sub-practice">Practice buys whenever its rules are met, with pretend money.</span><span className="ef-sub-real">Real buys only while real money is allowed today.</span></>, <>{cols}{AUTO.map(row)}{spreadRow}{jRow}</>)}
    {card('M3 5h18l-7 8v6l-4-2v-4z', 'Extra checks before a buy', 'Each check can stop a buy, automatic or by hand.', <>{cols}{FILTERS.map(row)}</>)}
    {(real === null || practice === null) && <p className="tm-help">Some switches could not be read from your server yet. If it has not had the update for this, that is expected.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
