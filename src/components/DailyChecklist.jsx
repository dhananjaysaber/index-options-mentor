import { useEffect, useState } from 'react';
import './TradingSetup.css';
import { dailySteps } from '../services/dailyStart.js';
import { getFyersLoginUrl } from '../services/apiBridge.js';
import { practiceCall, serverCall, startPriceLogin } from '../services/serverPractice.js';
import { startTradingLogin } from '../services/tradingLogin.js';

const fetcher = (url, init) => fetch(url, init);

export default function DailyChecklist() {
  const [read, setRead] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  // Reading only: it never changes a switch and never buys or sells.
  useEffect(() => {
    let live = true, timer, asking = false;
    async function look() {
      window.clearTimeout(timer);
      if (!asking && document.visibilityState === 'visible') {
        asking = true;
        let fyers = null, orders = null, practice = null, ordersProblem = '';
        try {
          const response = await fetch('/api/fyers/status', { cache: 'no-store' });
          const data = await response.json();
          if (response.ok && typeof data?.authenticated === 'boolean') fyers = data;
        } catch {}
        try { orders = await serverCall(fetcher, 'status'); } catch (failure) { ordersProblem = failure.message; }
        if (orders) { try { practice = (await practiceCall(fetcher, 'practice-status', {})).practiceStatus; } catch {} }
        if (live) setRead({ fyers, orders, practice, ordersProblem });
        asking = false;
      }
      if (live) timer = window.setTimeout(look, 20000);
    }
    void look();
    document.addEventListener('visibilitychange', look);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, []);

  async function open(kind, start) {
    setBusy(kind); setError('');
    try { window.location.assign(await start(fetcher)); }
    catch (failure) { setError(failure.message); setBusy(''); }
  }

  const view = read ? dailySteps({ ...read, now: Date.now() }) : null;
  return <section className="settings-card live-setup-card daily-card" aria-label="Daily start checklist">
    <header className="live-setup-header">
      <div><span className="live-setup-eyebrow">EACH TRADING DAY</span><h2>Daily start</h2></div>
    </header>
    <p className="daily-summary" role="status">{view ? view.summary : 'Checking your four steps…'}</p>
    {view && <ol className="daily-steps">{view.steps.map((row, index) => <li className={`daily-step is-${row.state}`} key={row.id}>
      <div className="daily-step-top"><strong>{index + 1}. {row.title}</strong><span className="daily-state">{row.label}</span></div>
      <p>{row.note}</p>
      {row.action === 'fyers' && <a className="live-setup-button daily-action" href={getFyersLoginUrl()}>Connect FYERS</a>}
      {row.action === 'trading' && <button className="live-setup-button daily-action" type="button" disabled={Boolean(busy)} onClick={() => open('trading', startTradingLogin)}>{busy === 'trading' ? 'Opening FYERS…' : 'Connect trading account'}</button>}
      {row.action === 'prices' && <button className="live-setup-button daily-action" type="button" disabled={Boolean(busy)} onClick={() => open('prices', startPriceLogin)}>{busy === 'prices' ? 'Opening FYERS…' : 'Connect live prices'}</button>}
    </li>)}</ol>}
    {error && <p className="live-setup-error" role="alert">{error}</p>}
    <p>This list only checks. It does not place trades or change any switch. It does not know market holidays.</p>
  </section>;
}
