import { useEffect, useRef, useState } from 'react';
import './TradingSetup.css';
import './RealMoney.css';
import { createOneTapBuy, plainReason } from '../services/oneTapBuy.js';
import { startTradingLogin } from '../services/tradingLogin.js';
import { lotCount, maxLotsText, savedMaxLots } from '../services/maxLots.js';

const STRATEGIES = [['CORE', '13-point'], ['SCALP', 'Scalp']];
// The figures beside a Buy button are never more than a few seconds old.
const FRESH_MS = 6000;

export default function LiveOrderPanel({ tradeAmount, chosen, unsaved, terminal = false }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [outcomes, setOutcomes] = useState({});
  const [buying, setBuying] = useState({});
  const [now, setNow] = useState(Date.now);
  const running = useRef(false);
  const tapBuy = useRef(null);
  if (!tapBuy.current) tapBuy.current = createOneTapBuy({ fetcher: (url, init) => fetch(url, init) });
  const amount = Number(tradeAmount);
  const lastSaved = useRef({ amount, chosen });
  const [amountWaiting, setAmountWaiting] = useState(false);
  const enabled = status?.realMoneyEnabled === true;
  // With the switch, `enabled` means your server's lock is open; the switch then decides.
  const mode = status?.money?.mode;
  const onPaper = Boolean(status?.money) && mode !== 'REAL';
  const exitsAllowed = enabled || status?.exitsAllowed === true;
  const heldWhileOff = !enabled && exitsAllowed && Boolean(status?.positions?.some(position => position.state !== 'PREPARED'));
  const money = value => Number.isFinite(Number(value)) && value != null ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value)) : '—';

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Keeps the option, quantity and cost beside each Buy button current. It saves
  // and sends nothing, and never uses the lock that Exit needs.
  useEffect(() => {
    let live = true, timer, asking = false;
    async function look() {
      window.clearTimeout(timer);
      if (!asking && document.visibilityState === 'visible' && amount > 0) {
        asking = true;
        const askedAt = Date.now();
        try {
          const data = await api('preview', { tradeAmount: amount });
          if (live) setPreview({ amount, askedAt, trades: data.preview.trades, ...(Object.hasOwn(data.preview, 'maxLots') ? { maxLots: data.preview.maxLots } : {}) });
        } catch { if (live) setPreview(null); }
        if (enabled) await quietRefresh();
        asking = false;
      }
      if (live) timer = window.setTimeout(look, enabled ? 3000 : 15000);
    }
    if (status !== null) void look();
    return () => { live = false; window.clearTimeout(timer); };
  }, [amount, enabled, status !== null]);

  // Read-only status checks run on entry and when returning to the app.
  // Never restore a cached ON/OFF flag or automatically repeat an order action.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void run(refresh);
    };
    const timer = window.setTimeout(check, 0);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  // Automatic real buying uses the amount held on the server. It is sent when you save a
  // new amount here, never just because this screen was opened on another device.
  useEffect(() => {
    const before = lastSaved.current;
    lastSaved.current = { amount, chosen };
    if (chosen && amount > 0 && (before.amount !== amount || !before.chosen)) setAmountWaiting(true);
  }, [amount, chosen]);
  const serverAmount = Number(status?.settings?.tradeAmount);
  const amountDiffers = chosen && amount > 0 && Number.isFinite(serverAmount) && serverAmount !== amount;
  const sendAmount = () => run(async () => { await api('settings', { settings: { tradeAmount: amount } }); await refresh(); });
  useEffect(() => {
    if (!amountWaiting || busy || !status?.settings || status.waitingForTradingLogin) return;
    setAmountWaiting(false);
    if (amountDiffers) void sendAmount();
  }, [amountWaiting, busy, status]);
  // Switching on also sends the saved amount. Switching off never depends on it.
  const auto = (key, on) => on && chosen && amount > 0 ? { [key]: on, tradeAmount: amount } : { [key]: on };
  // The newest value the server has sent: the price reading is renewed most often.
  const limit = savedMaxLots(preview && Object.hasOwn(preview, 'maxLots') ? preview : status?.settings);

  async function api(action, payload) {
    let response, data;
    try {
      response = await fetch('/api/orders/' + action, action === 'status' ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-iom-action': 'live-orders' }, body: JSON.stringify(payload)
      });
      data = await response.json();
    } catch {
      throw new Error(action === 'exit'
        ? 'The trade status is unclear. Check your FYERS orders before trying again.'
        : 'The trading server could not be reached. Check your connection and try again.');
    }
    if (!response.ok) {
      const messages = {
        FYERS_SESSION_REQUIRED: 'Connect FYERS on this page, then check the connection again.',
        FYERS_ACCOUNT_NOT_VERIFIED: 'Your FYERS login could not be checked. Reconnect FYERS and try again.',
        TRADING_LOGIN_NEEDED: 'Connect your trading account first.',
        ACCOUNT_DOES_NOT_MATCH_AWS: 'This FYERS login does not match the trading account saved on your server.'
      };
      const fallback = action === 'settings' ? 'The setting change could not be confirmed. Refresh the connection to check your current settings.'
        : action === 'exit'
          ? 'The trade status is unclear. Check your FYERS orders before trying again.'
          : 'The trading connection could not be checked. Try again shortly.';
      throw new Error(messages[data.error] || fallback);
    }
    return data;
  }

  async function run(action) {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(failure.message || 'This step could not finish. Please try again.'); }
    finally { running.current = false; setBusy(false); }
  }
  async function refresh() { setStatus(null); setStatus(await api('status')); }
  async function quietRefresh() { try { setStatus(await api('status')); } catch {} }
  async function buy(strategy, shown) {
    // One tap: no confirmation and no Submit step. An ignored repeat changes nothing.
    const result = await tapBuy.current(strategy, shown, preview.amount, () => {
      setBuying(value => ({ ...value, [strategy]: true }));
      setOutcomes(value => ({ ...value, [strategy]: { kind: 'sending', message: 'Order waiting. Sending to your server…' } }));
    });
    if (result.kind === 'ignored') return;
    setBuying(value => ({ ...value, [strategy]: false }));
    setOutcomes(value => ({ ...value, [strategy]: result }));
    await quietRefresh();
  }

  const badge = status ? status.waitingForTradingLogin ? 'Waiting for sign-in' : enabled ? onPaper ? 'Switch on Paper' : 'Buying is ON' : 'Buying is OFF' : 'Connection not checked';
  const lead = !status ? 'Your connection is checked automatically when you open this page or return to the app.' : status.waitingForTradingLogin ? 'Your server is waiting for the trading account sign-in. It cannot send any order until you connect.' : enabled && onPaper ? 'Real money is unlocked on your server, but the switch is on Paper. No new real buy can be made.' : enabled ? 'Real-money buying is enabled. One tap on Buy sends a real order. There is no second screen.' : 'Your server is connected. Real-money buying is switched off, so the Buy buttons are disabled.';
  const signInText = !status?.tradingLogin ? 'Sign in with FYERS for your trading app. Do this each trading day.' : !status.tradingLogin.ready ? 'The one-time server setup for this button has not been done yet.' : status.tradingLogin.signedInToday && !status.waitingForTradingLogin ? 'Signed in today.' : 'Not signed in today. Tap Connect trading account and sign in with FYERS.';
  const autoLocked = !enabled || onPaper;
  const openTrades = status?.positions || [];

  return <section className={`rm${terminal ? ' tm-real' : ''}`} aria-label="Real-money trading setup">
    <header className="rm-top">
      <div><span className="rm-eyebrow">REAL MONEY</span><p className="rm-lead">{lead}</p></div>
      <span className={`rm-badge ${enabled && !onPaper ? 'is-on' : 'is-off'}`}>{badge}</span>
    </header>

    {(status?.attentionRequired && !status.mayHoldTrade) || status?.mayHoldTrade || status?.partSales?.length > 0 ? <div className="rm-alerts" role="alert">
      {status?.mayHoldTrade ? <p>Your server may be holding a trade and cannot manage it until you connect. Check your positions and open stop or sell orders in FYERS now.</p> : status?.attentionRequired && <p>A trade needs attention. Check your positions and any open stop or sell orders in FYERS before continuing.</p>}
      {status?.partSales?.map(sale => <p key={sale.id}>{partSaleWarning(sale)}</p>)}
    </div> : null}
    {status?.waitingForTradingLogin && <p className="rm-note" role="status">{status.buyingAfterLogin ? 'Warning: real-money buying is switched ON on your server. After you connect, Buy and any automatic buying you left on can send real orders.' : 'Real-money buying is switched off on your server. Connecting does not turn it on.'}</p>}
    {heldWhileOff && <p className="rm-note" role="status">Buying is off. Stops and sales for trades your server already holds still send real orders to FYERS.</p>}

    <section className="rm-step" aria-label="Connection">
      <div className="rm-step-head"><span className="rm-num">1</span><div><h3>Connection</h3><p>{signInText}</p></div></div>
      <div className="rm-facts" aria-live="polite">
        <Fact label="Trading connection" value={status ? status.waitingForTradingLogin ? 'Sign-in needed' : 'Connected' : 'Not checked'} />
        <Fact label="Real buying" value={status ? status.waitingForTradingLogin ? 'Paused' : enabled ? onPaper ? 'OFF (Paper)' : 'ON' : 'OFF' : 'Not checked'} />
        <Fact label="Stop and exit test" value={status ? status.actualBrokerAcceptanceVerified ? 'Verified' : 'Not yet verified' : 'Not checked'} />
      </div>
      <div className="rm-actions">
        <button className="rm-btn" type="button" disabled={busy || status?.tradingLogin?.ready === false} onClick={() => run(async () => { window.location.assign(await startTradingLogin((url, init) => fetch(url, init))); })}>Connect trading account</button>
        <button className="rm-btn is-quiet" type="button" disabled={busy} onClick={() => run(refresh)}>{busy ? 'Please wait…' : 'Refresh connection'}</button>
      </div>
      {status && !status.waitingForTradingLogin && !status.actualBrokerAcceptanceVerified && <p className="rm-small">The connection is working. One real trade is still needed to prove the stop and automatic exit.</p>}
    </section>

    <section className="rm-step" aria-label="Buy">
      <div className="rm-step-head"><span className="rm-num">2</span><div><h3>Buy with one tap</h3><p>Sends a real order. If the price rises a little first, it can pay up to 1% more than shown, never more than your Trade amount or Maximum lots.</p></div></div>
      <p className="rm-amount"><strong>{money(tradeAmount)}</strong> per trade{limit.known ? <> · <strong>{maxLotsText(limit.value)}</strong></> : null}<small>{unsaved ? ' Your new amount is not saved yet. Tap Save settings under Trade amount.' : ' Brokerage and other charges are extra.'}</small></p>
      {amountDiffers && <div className="rm-alerts" role="alert"><p>Automatic real-money buying on your server still uses {money(serverAmount)}, not {money(amount)}.</p><button className="rm-btn" type="button" disabled={busy} onClick={sendAmount}>Use {money(amount)} on server</button></div>}
      <div className="rm-buy-row">
        {STRATEGIES.map(([strategy, name]) => {
          const current = preview && preview.amount === amount && now - preview.askedAt <= FRESH_MS ? preview.trades[strategy] : null;
          const shown = current?.available ? current : null;
          const outcome = outcomes[strategy];
          return <div className="rm-buy" role="region" aria-label={`${name} real-money buy`} key={strategy}>
            <div className="rm-buy-head"><span className="rm-tag">{name}</span>{shown && <h4>{shown.symbol}</h4>}</div>
            {shown ? <>
              <dl>
                <div><dt>Quantity</dt><dd>{shown.quantity} ({shown.lots} {shown.lots === 1 ? 'lot' : 'lots'})</dd></div>
                <div><dt>Cost</dt><dd>{money(shown.premiumCost)} + charges</dd></div>
                <div><dt>Buy price</dt><dd>{money(shown.buyPrice)}</dd></div>
                <div><dt>Stop price</dt><dd>{money(shown.initialStop)}</dd></div>
              </dl>
            </> : <p className="rm-small">{current ? plainReason(current.reason) : enabled ? 'Waiting for a current price.' : 'No current price to show.'}</p>}
            <button className="rm-btn is-buy" type="button" disabled={!shown || !enabled || onPaper || Boolean(status?.attentionRequired) || Boolean(buying[strategy])} onClick={() => buy(strategy, shown)}>{buying[strategy] ? 'Order waiting…' : `Buy ${name}${shown ? ` · ${lotCount(shown.lots)}` : ''}`}</button>
            {outcome && <p className={`rm-outcome is-${outcome.kind}`} role={['warning', 'unclear'].includes(outcome.kind) ? 'alert' : 'status'}>{outcome.message}</p>}
          </div>;
        })}
      </div>
      {!status && <p className="rm-small">Waiting for the connection check. If it fails, use Refresh connection to try again.</p>}
    </section>

    <section className="rm-step" aria-label="Automatic buying">
      <div className="rm-step-head"><span className="rm-num">3</span><div><h3>Automatic buying</h3><p>{autoLocked ? (!enabled ? 'Unavailable while real-money buying is switched off.' : 'Unavailable while the switch is on Paper.') : 'Your server buys by itself when a strategy signals. Moving the Paper / Real switch turns both off.'}</p></div></div>
      <div className="rm-toggles"><AutoToggle title="13-point automatic buying" checked={!onPaper && Boolean(status?.settings?.mentorAutoOpen)} disabled={busy || autoLocked || !status} onChange={checked => run(async () => { await api('settings', { settings: auto('mentorAutoOpen', checked) }); await quietRefresh(); })} />
      <AutoToggle title="Scalp automatic buying" checked={!onPaper && Boolean(status?.settings?.scalpAutoOpen)} disabled={busy || autoLocked || !status} onChange={checked => run(async () => { await api('settings', { settings: auto('scalpAutoOpen', checked) }); await quietRefresh(); })} /></div>
    </section>

    {(openTrades.length > 0 || status?.needsChecking?.length > 0) && <section className="rm-step" aria-label="Open real trades">
      <div className="rm-step-head"><span className="rm-num">4</span><div><h3>Real trades on your server</h3><p>What your server is holding or waiting on right now.</p></div></div>
      {status.needsChecking?.map(trade => <div className="rm-trade" key={trade.id}><div><strong>{trade.symbol} · quantity {trade.quantity}</strong><p>All or part of this trade was sold outside the app. Total profit or loss was not recorded. Check this trade in FYERS.</p></div></div>)}
      {openTrades.map(position => <div className="rm-trade" key={position.id}><div><strong>{position.strategy === 'CORE' ? '13-point' : 'Scalp'} · {position.symbol}</strong><p>{status.partSales?.some(sale => sale.id === position.id && !sale.managing) ? 'Locked after a part sale. Your server is not managing this trade. Check FYERS.' : position.state === 'PREPARED' ? 'Plan only — no purchase confirmed.' : position.state === 'MANAGING' ? 'Position is being managed by your server.' : position.state === 'SUBMIT_REQUESTED' ? 'Order waiting — not confirmed as bought.' : 'Check the latest order status in FYERS.'}</p></div>{position.state !== 'PREPARED' && <button className="rm-btn is-exit" type="button" disabled={busy || !exitsAllowed || status.partSales?.some(sale => sale.id === position.id && !sale.managing)} onClick={() => run(async () => { await api('exit', { entryId: position.id }); await quietRefresh(); })}>Exit this real position</button>}</div>)}
    </section>}

    {error && <div className="rm-alerts" role="alert"><strong>This step could not finish</strong><p>{error}</p></div>}
  </section>;
}

function partSaleWarning(sale) {
  const locked = 'The app is not managing this trade yet: the stop will not trail, and the app will not sell it at the end of the day. Check FYERS now.';
  if (sale.managing) return `Part of ${sale.symbol} was sold outside the app. The app reduced its stop and is managing the remaining quantity ${sale.held} again, including trailing and end-of-day selling. Check FYERS.`;
  return sale.stopReduced
    ? `Part of ${sale.symbol} was sold outside the app. FYERS showed quantity ${sale.held} left, and the app reduced its stop to ${sale.held} at the same stop price. ${locked}`
    : `Part of ${sale.symbol} was sold outside the app and quantity ${sale.held} was left. The app has NOT confirmed a smaller stop: it may still be for quantity ${sale.stopQuantity}. ${locked}`;
}
function Fact({ label, value }) { return <div className="rm-fact"><span>{label}</span><strong>{value}</strong></div>; }
function AutoToggle({ title, checked, disabled, onChange }) { return <label className="rm-toggle"><span>{title}</span><span className="tm-state" aria-hidden="true">{checked ? 'ON' : 'OFF'}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>; }
