import { useEffect, useRef, useState } from 'react';
import './TradingSetup.css';
import { dailySteps } from '../services/dailyStart.js';
import { getFyersLoginUrl } from '../services/apiBridge.js';
import { practiceCall, serverCall, startPriceLogin } from '../services/serverPractice.js';
import { startTradingLogin } from '../services/tradingLogin.js';

const fetcher = (url, init) => fetch(url, init);
const PRICE_WAIT_MS = 120000;
const ACT = {
  fyers: 'Connect FYERS', trading: 'Connect trading account', prices: 'Connect live prices',
  'practice-off': 'Turn practice auto-buy off', real: 'Open Real money', check: 'Check again'
};
const TAP = {
  fyers: 'Tap to connect', trading: 'Tap to connect', prices: 'Tap to connect',
  'practice-off': 'Tap to turn practice auto-buy off', real: 'Tap to open Real money', check: 'Tap to check again'
};

function openSection(id) {
  // The desktop Settings shows one section at a time, so it is told to switch.
  window.dispatchEvent(new CustomEvent('iom-open-section', { detail: id }));
  const section = document.getElementById(id);
  if (!section) return;
  section.open = true;
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function DailyChecklist({ onRead }) {
  const [read, setRead] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [priceTab, setPriceTab] = useState(null);
  const lookNow = useRef(() => Promise.resolve());
  const report = useRef(onRead);
  report.current = onRead;

  // Looking only reads. Nothing changes unless a step is tapped.
  useEffect(() => {
    let live = true, timer, running = null, again = false;
    async function readAll() {
      do {
        again = false;
        let fyers = null, orders = null, practice = null, ordersProblem = '';
        try {
          const response = await fetch('/api/fyers/status', { cache: 'no-store' });
          const data = await response.json();
          if (response.ok && typeof data?.authenticated === 'boolean') fyers = data;
        } catch {}
        try { orders = await serverCall(fetcher, 'status'); } catch (failure) { ordersProblem = failure.message; }
        if (orders) { try { practice = (await practiceCall(fetcher, 'practice-status', {})).practiceStatus; } catch {} }
        if (live) { const next = { fyers, orders, practice, ordersProblem, at: Date.now() }; setRead(next); report.current?.(next); }
      } while (again && live);
    }
    function look() {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') { timer = window.setTimeout(look, 20000); return Promise.resolve(); }
      // A look asked for during a read runs once more, so it cannot show older news.
      if (running) { again = true; return running; }
      running = readAll().finally(() => { running = null; if (live) timer = window.setTimeout(look, 20000); });
      return running;
    }
    // Coming back with the Back button must not leave a button stuck.
    function shown(event) { if (event.persisted) { setBusy(''); void look(); } }
    lookNow.current = look;
    void look();
    // A switch changed anywhere in Settings: read again now, so the top cards follow it.
    const changed = () => { void look(); };
    document.addEventListener('visibilitychange', look);
    window.addEventListener('pageshow', shown);
    window.addEventListener('iom-settings-changed', changed);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); window.removeEventListener('pageshow', shown); window.removeEventListener('iom-settings-changed', changed); };
  }, []);

  async function run(kind, work) {
    if (busy) return;
    setBusy(kind); setError('');
    try { await work(); setBusy(''); }
    catch (failure) { setError(failure.message); setBusy(''); }
  }

  const tradingLogin = () => run('trading', async () => { window.location.assign(await startTradingLogin(fetcher)); });

  // FYERS opens in a new tab so the app stays here. The tab must be opened at
  // the moment of the tap, or the phone's browser may block it.
  const priceLogin = () => {
    if (busy) return;
    const tab = window.open('', '_blank');
    if (tab) { tab.opener = null; try { tab.document.body.textContent = 'Opening FYERS…'; } catch {} }
    void run('prices', async () => {
      let url;
      try { url = await startPriceLogin(fetcher); }
      catch (failure) { tab?.close(); throw failure; }
      if (tab && !tab.closed) { tab.location.replace(url); setPriceTab({ at: Date.now() }); }
      else setPriceTab({ at: Date.now(), url });
    });
  };

  const practiceOff = () => run('practice-off', async () => {
    try { await practiceCall(fetcher, 'practice-settings', { settings: { mentorAutoOpen: false, scalpAutoOpen: false } }); }
    catch (failure) { throw new Error(`The change was not confirmed. ${failure.message}`); }
    finally { await lookNow.current(); }
  });

  const checkAgain = id => run(`check-${id}`, () => lookNow.current());

  const view = read ? dailySteps({ ...read, now: Date.now() }) : null;
  const waitingForPrices = priceTab && Date.now() - priceTab.at < PRICE_WAIT_MS;
  return <section className="settings-card live-setup-card daily-card" aria-label="Daily start checklist">
    <header className="live-setup-header">
      <div><span className="live-setup-eyebrow">EACH TRADING DAY</span><h2>Daily start</h2></div>
    </header>
    <p className="daily-summary" role="status">{view ? view.summary : 'Checking your four steps…'}</p>
    {view && <ol className="daily-steps">{view.steps.map((row, index) => {
      let action = row.state === 'done' ? null : row.action;
      // One price sign-in at a time.
      if (action === 'prices' && waitingForPrices) action = null;
      const working = busy && (busy === action || busy === `check-${row.id}`);
      const body = <>
        <span className="daily-badge" aria-hidden="true">{index + 1}</span>
        <span className="daily-step-top"><strong><span className="daily-num">{index + 1}. </span>{row.title}</strong><span className="daily-state">{row.label}</span></span>
        <span className="daily-note">{row.note}</span>
        <span className="daily-act">{working ? 'Please wait…' : ACT[action || 'check']}</span>
        <span className="daily-tap-line">{working ? (action ? 'Please wait…' : 'Checking…') : `${TAP[action || 'check']} ›`}</span>
      </>;
      const tap = { fyers: null, trading: tradingLogin, prices: priceLogin, 'practice-off': practiceOff, real: () => openSection('settings-real') }[action];
      return <li key={row.id}>
        {action === 'fyers'
          ? <a className={`daily-step is-${row.state}`} href={getFyersLoginUrl()}>{body}</a>
          : <button className={`daily-step is-${row.state}`} type="button" disabled={Boolean(busy)} onClick={tap || (() => checkAgain(row.id))}>{body}</button>}
        {row.id === 'prices' && row.state !== 'done' && priceTab && <div className="daily-help">
          {priceTab.url
            ? <><p>Your phone did not open a new tab.</p><a href={priceTab.url} target="_blank" rel="noopener noreferrer" onClick={() => setPriceTab({ at: Date.now() })}>Open FYERS sign-in ›</a></>
            : <p>FYERS opened in a new tab. After signing in, close that tab or switch back here. A plain “API setup” page does not show success or failure. This step turns green only when prices arrive.</p>}
        </div>}
      </li>;
    })}</ol>}
    {error && <p className="live-setup-error" role="alert">{error}</p>}
    <p>Checking never places a trade</p>
    {read && <p className="daily-checked">Last checked {new Date(read.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>}
  </section>;
}
