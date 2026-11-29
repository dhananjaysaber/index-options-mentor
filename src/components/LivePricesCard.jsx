import { useEffect, useState } from 'react';
import './TradingSetup.css';
import { serverCall, startPriceLogin } from '../services/serverPractice.js';

// The server needs its own daily FYERS sign-in to receive live prices.
export default function LivePricesCard() {
  const [state, setState] = useState({ kind: 'checking' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true, timer;
    async function look() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try {
          const data = await serverCall((url, init) => fetch(url, init), 'status');
          if (live) setState(typeof data?.livePrices?.receiving === 'boolean' ? { kind: data.livePrices.receiving ? 'on' : 'off' } : { kind: 'old' });
        } catch (failure) { if (live) setState({ kind: 'unknown', message: failure.message }); }
      }
      if (live) timer = window.setTimeout(look, 10000);
    }
    void look();
    document.addEventListener('visibilitychange', look);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, []);

  async function connect() {
    setBusy(true); setError('');
    try { window.location.assign(await startPriceLogin((url, init) => fetch(url, init))); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }

  const badge = { checking: 'Checking…', on: 'Prices arriving', off: 'No prices now', old: 'Server update needed', unknown: 'Not checked' }[state.kind];
  const lead = {
    checking: 'Checking whether your server is receiving prices.',
    on: 'Your server is receiving a fresh NIFTY price right now.',
    off: 'Your server has no fresh NIFTY price right now. Outside market hours this is normal. In market hours, tap Connect live prices.',
    old: 'Your server cannot report this yet. It needs the update for this button.',
    unknown: state.message
  }[state.kind];

  return <section className="settings-card live-setup-card live-prices-card" aria-label="Live prices">
    <header className="live-setup-header">
      <div><span className="live-setup-eyebrow">LIVE PRICES</span><h2>Prices to your server</h2></div>
      <span className={`prices-badge is-${state.kind}`} role="status">{badge}</span>
    </header>
    <p className="live-setup-lead">{lead}</p>
    <button className="live-setup-button" type="button" disabled={busy || state.kind === 'old'} onClick={connect}>{busy ? 'Opening FYERS…' : 'Connect live prices'}</button>
    <p>Do this each trading day. Sign in on the FYERS page, then come back to the app. Prices can take about 2 minutes to start. This sign-in is for prices and sends no order.</p>
    {error && <p className="live-setup-error" role="alert">{error}</p>}
  </section>;
}
