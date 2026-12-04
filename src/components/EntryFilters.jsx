import { useEffect, useState } from 'react';
import './EntryFilters.css';
import { serverCall } from '../services/serverPractice.js';

// Tested entry filters. Each can only stop an automatic buy. Manual buys are never touched.
export const AUTO = [
  ['mentorAutoOpen', '13-point', 'Automatic buying', 'Lets 13-point buy by itself when its rules are met. Real money buys only while real money is allowed today.'],
  ['scalpAutoOpen', 'Scalp', 'Automatic buying', 'Lets Scalp buy by itself when its rules are met. Real money buys only while real money is allowed today.']
];
export const FILTERS = [
  ['filterScalpStop', 'Scalp', 'Bigger stop', 'Skips a Scalp trade when the stop is too tight (under half the recent average candle size).'],
  ['filterScalpCandle', 'Scalp', 'Strong candle', 'Skips a Scalp trade when the signal candle is weak (body under 60% of its full size).'],
  ['filterCoreRoom', '13-point', 'Room check', 'Skips a 13-point trade when there are fewer than 75 points of room before the next barrier.'],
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
    try { await serverCall(fetcher, action, { settings: { [key]: value } }); await load(); }
    catch (failure) { setError(failure.message); }
    setBusy(false);
  }
  const cell = (settings, action, key, label) => <label className="rm-toggle">
    <span>{label}</span>
    <span className="tm-state" aria-hidden="true">{settings ? (settings[key] === true ? 'ON' : 'OFF') : '—'}</span>
    <input type="checkbox" checked={settings?.[key] === true} disabled={busy || !settings} onChange={event => change(action, key, event.target.checked)} />
  </label>;

  const row = ([key, strategy, name, copy]) => <section className="ef-row" key={key}>
      <div className="ef-text"><h3>{strategy} · {name}</h3><p className="tm-help">{copy}</p></div>
      <div className="ef-switches">{cell(practice, 'practice-settings', key, 'Practice')}{cell(real, 'settings', key, 'Real money')}</div>
    </section>;

  return <div className="entry-filters">
    <p className="tm-help">Filters are OFF unless you turn them on. A filter only stops an automatic buy that would otherwise happen. Buying by hand is never stopped. Each trade is labelled with the filters it followed.</p>
    <h3 className="ef-group">Practice versions</h3>
    <section className="ef-row">
      <div className="ef-text"><h3>Try every filter version as practice</h3><p className="tm-help">When a setup appears, your server also opens a pretend trade for each version (standard, bigger stop, strong candle, room check, time blocks). They run at the same time, even while real money is on, and never send an order to FYERS. See them in Positions and in the Journal under Practice versions.</p></div>
      <div className="ef-switches">{cell(practice, 'practice-settings', 'paperVariants', 'Run the 6 practice versions')}</div>
    </section>
    <h3 className="ef-group">Automatic buying</h3>
    {AUTO.map(row)}
    <h3 className="ef-group">Extra checks before an automatic buy</h3>
    {FILTERS.map(row)}
    {(real === null || practice === null) && <p className="tm-help">Some switches could not be read from your server yet. If it has not had the update for this, that is expected.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
