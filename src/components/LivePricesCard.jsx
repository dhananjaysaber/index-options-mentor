import { useEffect, useState } from 'react';
import './TradingSetup.css';
import { priceView, serverCall, startPriceLogin } from '../services/serverPractice.js';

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

  const view = priceView(state, Date.now());

  return <section className="settings-card live-setup-card live-prices-card" aria-label="Live prices">
    <header className="live-setup-header">
      <div><span className="live-setup-eyebrow">LIVE PRICES</span><h2>Prices to your server</h2></div>
      <span className={`prices-badge is-${view.tone}`} role="status">{view.badge}</span>
    </header>
    <button className={`live-setup-button prices-button is-${view.tone}`} type="button" disabled={busy || view.disabled} onClick={connect}>{busy ? 'Opening FYERS…' : view.button}</button>
    <ol className={`prices-steps${view.steps.length === 1 ? ' is-single' : ''}`}>{view.steps.map(step => <li key={step}>{step}</li>)}</ol>
    <p>The price sign-in is needed each trading day. It sends no order.</p>
    {error && <p className="live-setup-error" role="alert">{error}</p>}
  </section>;
}
