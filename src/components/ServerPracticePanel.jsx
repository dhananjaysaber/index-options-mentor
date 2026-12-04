import { useEffect, useRef, useState } from 'react';
import './TradingSetup.css';
import { plainReason } from '../services/oneTapBuy.js';
import InfoTip from './InfoTip.jsx';
import { createPracticeBuy, practiceCall } from '../services/serverPractice.js';
import { lotCount, maxLotsText, savedMaxLots } from '../services/maxLots.js';

const STRATEGIES = [['CORE', '13-point'], ['SCALP', 'Scalp']];
const FRESH_MS = 6000;
const fetcher = (url, init) => fetch(url, init);
const money = value => value != null && Number.isFinite(Number(value)) ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value)) : '—';

export default function ServerPracticePanel({ tradeAmount, chosen, unsaved, terminal = false, extra = null}) {
  const [status, setStatus] = useState(null);
  const [problem, setProblem] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [outcomes, setOutcomes] = useState({});
  const [buying, setBuying] = useState({});
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const tapBuy = useRef(null);
  const lookNow = useRef(() => {});
  const sentAmount = useRef(null);
  const [amountProblem, setAmountProblem] = useState('');
  if (!tapBuy.current) tapBuy.current = createPracticeBuy({ fetcher });
  const saved = Number(tradeAmount);
  // Until an amount is saved on this device, practice uses the server's amount.
  const amount = chosen ? saved : Number(status?.settings.tradeAmount);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Reading status and prices saves nothing and buys nothing.
  useEffect(() => {
    let live = true, timer, asking = false;
    async function look() {
      window.clearTimeout(timer);
      if (!asking && document.visibilityState === 'visible') {
        asking = true;
        try {
          let data = await practiceCall(fetcher, 'practice-status', {});
          // Automatic buying uses the amount held on the server. Send the saved amount
          // once for each change, so two open screens cannot keep overwriting each other.
          if (live && chosen && saved > 0 && sentAmount.current !== saved) {
            if (Number(data.practiceStatus.settings.tradeAmount) !== saved) {
              try {
                await sendAmount(saved);
                data = await practiceCall(fetcher, 'practice-status', {});
              } catch (failure) {
                if (failure.code === 'AMOUNT_LIMIT_EXCEEDED') sentAmount.current = saved;
                if (live) setAmountProblem(failure.message);
              }
            } else { sentAmount.current = saved; if (live) setAmountProblem(''); }
          }
          if (live) { setStatus(data.practiceStatus); setProblem(''); }
          const use = chosen ? saved : Number(data.practiceStatus.settings.tradeAmount);
          if (use > 0) {
            const askedAt = Date.now();
            try {
              const shown = await practiceCall(fetcher, 'practice-preview', { tradeAmount: use });
              if (live) setPreview({ amount: use, askedAt, trades: shown.preview.trades });
            } catch { if (live) setPreview(null); }
          }
        } catch (failure) { if (live) { setStatus(null); setPreview(null); setProblem(failure.message); } }
        asking = false;
      }
      if (live) timer = window.setTimeout(look, 4000);
    }
    lookNow.current = look;
    void look();
    document.addEventListener('visibilitychange', look);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, [saved, chosen]);

  async function buy(strategy, shown) {
    const result = await tapBuy.current(strategy, shown, preview.amount, () => {
      setBuying(value => ({ ...value, [strategy]: true }));
      setOutcomes(value => ({ ...value, [strategy]: { kind: 'sending', message: 'Sending your practice buy…' } }));
    });
    if (result.kind === 'ignored') return;
    setBuying(value => ({ ...value, [strategy]: false }));
    setOutcomes(value => ({ ...value, [strategy]: result }));
    void lookNow.current();
  }

  async function sendAmount(value) {
    await practiceCall(fetcher, 'practice-settings', { settings: { tradeAmount: value } });
    sentAmount.current = value;
    setAmountProblem('');
  }

  async function change(action, body, unclear) {
    setBusy(true); setError('');
    try { await practiceCall(fetcher, action, body); }
    catch (failure) { setError(`${unclear} ${failure.message}`); }
    finally { setBusy(false); void lookNow.current(); }
  }

  // Switching on also sends the saved amount. Switching off never depends on it.
  const auto = (key, on) => on && chosen && amount > 0 ? { [key]: on, tradeAmount: amount } : { [key]: on };

  return <section className="settings-card live-setup-card practice-card" aria-label="Server practice">
    <header className="live-setup-header">
      <div><span className="live-setup-eyebrow">SERVER PRACTICE</span><h2>Practise in the live market</h2></div>
      <span className="practice-badge">PRACTICE · PRETEND MONEY</span>
    </header>
    <p className="practice-banner" role="note">No order is sent to FYERS.<InfoTip label="How server practice works">It uses live prices and the same trading rules and limits as real: whole lots that fit your saved Trade amount, up to your Maximum lots, one buy open at a time, the same stops and profit protection, new buys until 3:15 and forced selling from 3:18.</InfoTip></p>
    {!status && <p className="live-setup-note" role="status">{problem || 'Checking server practice…'}</p>}
    {status?.attentionRequired && <p className="live-setup-error" role="alert">A practice trade needs attention. This can happen when fresh prices stop. This is practice only.</p>}

    {status && <>
      <div className="live-setup-budget"><span>Automatic buying amount on your server</span><strong>{money(status.settings.tradeAmount)}</strong><small>{Number(status.settings.tradeAmount) === saved ? 'Same as your saved Trade amount.' : chosen ? `Your saved Trade amount here is ${money(saved)}.` : `Practice uses this server amount. To use ${money(saved)}, tap Save settings under Trade amount.`}<InfoTip label="About the practice amount">Manual and automatic practice buys use your saved Trade amount. A new phone changes nothing until you tap Save settings there. Practice assumes you have enough money for it. Each phone or computer saves its own amount; once saved, opening this page sends it to your server.</InfoTip></small></div>
      {savedMaxLots(status.settings).known && <p className="live-setup-note practice-max-lots">Maximum lots on your server: {maxLotsText(status.settings.maxLots)}.</p>}
      {unsaved && <p className="live-setup-note" role="status">Your new Trade amount is not saved. Tap Save settings under Trade amount.</p>}
      {chosen && Number(status.settings.tradeAmount) !== saved && <div className="live-setup-error" role="alert"><p>Automatic practice buying uses {money(status.settings.tradeAmount)}, not {money(saved)}. {amountProblem}</p><button className="live-setup-button" type="button" disabled={busy} onClick={() => change('practice-settings', { settings: { tradeAmount: saved } }, 'The amount was not changed.')}>Use {money(saved)}</button></div>}
      <div className="live-setup-buy-list">
        {STRATEGIES.map(([strategy, name]) => {
          const current = preview && preview.amount === amount && now - preview.askedAt <= FRESH_MS ? preview.trades[strategy] : null;
          const shown = current?.available ? current : null;
          const outcome = outcomes[strategy];
          return <div className="live-setup-plan practice-plan" role="region" aria-label={`${name} practice buy`} key={strategy}>
            <span className="practice-tag">PRACTICE · {name}</span>
            {shown ? <>
              <h3>{shown.symbol}</h3>
              <div className="live-setup-plan-grid">
                <Stat label="Quantity" value={`${shown.quantity} (${shown.lots} ${shown.lots === 1 ? 'lot' : 'lots'})`} />
                <Stat label="Pretend cost" value={money(shown.premiumCost)} />
                <Stat label="Buy price shown" value={money(shown.buyPrice)} />
                <Stat label="Initial stop price" value={money(shown.initialStop)} />
              </div>
            </> : <p>{current ? plainReason(current.reason).replace('real buy', 'practice buy') : 'Waiting for a current price.'}</p>}
            <button className="live-setup-button practice-buy" type="button" disabled={!shown || Boolean(status.attentionRequired) || Boolean(buying[strategy])} onClick={() => buy(strategy, shown)}>{buying[strategy] ? 'Waiting…' : `Practice buy · ${name}${shown ? ` · ${lotCount(shown.lots)}` : ''}`}</button>
            {outcome && <p className={`live-setup-outcome is-${outcome.kind}`} role="status">{outcome.message}</p>}
          </div>;
        })}
      </div>

      <div className="live-setup-step"><h3>Open practice trades</h3>
        {!status.positions.length && <p>None.</p>}
        {status.positions.map(position => {
          const gain = position.entry != null && position.lastPrice != null ? (position.lastPrice - position.entry) * position.quantity : null;
          return <div className="live-setup-position practice-position" key={position.id}>
            <div><span className="practice-tag">PRACTICE · {position.strategy === 'CORE' ? '13-point' : 'Scalp'}</span><strong>{position.symbol}</strong>
              <p>{position.entry != null ? `Quantity ${position.quantity} · bought ${money(position.entry)} · last seen ${money(position.lastPrice)} · stop ${money(position.stop)}` : 'Waiting for the practice buy to fill.'}</p>
              {gain != null && <p>Open result about {money(gain)}, before charges.</p>}
              {position.selling && <p>Practice sale in progress.</p>}
            </div>
            <button className="live-setup-button practice-exit" type="button" disabled={busy || position.entry == null} onClick={() => change('practice-exit', { entryId: position.id }, 'The practice sale was not confirmed.')}>Close practice trade</button>
          </div>;
        })}
      </div>

      {status.needsChecking?.length > 0 && <div className="live-setup-step"><h3>Practice trades needing a check</h3>{status.needsChecking.map(trade => <p key={trade.id}>{trade.symbol} · quantity {trade.quantity}: not closed on the day it was opened. No profit or loss was recorded.</p>)}</div>}

      {terminal ? <div className="tm-practice-auto">
        <section className="tm-step"><span className="tm-badge" aria-hidden="true">1</span><div className="tm-step-text"><h3>13-point practice auto-buy</h3><p className="tm-help">Allow 13-point to buy in practice.</p></div><div className="tm-step-control"><Auto title="13-point practice auto-buy" checked={Boolean(status.settings.mentorAutoOpen)} disabled={busy} onChange={checked => change('practice-settings', { settings: auto('mentorAutoOpen', checked) }, 'The setting change was not confirmed.')} /></div></section>
        <section className="tm-step"><span className="tm-badge" aria-hidden="true">2</span><div className="tm-step-text"><h3>Scalp practice auto-buy</h3><p className="tm-help">Allow Scalp to buy in practice.</p></div><div className="tm-step-control"><Auto title="Scalp practice auto-buy" checked={Boolean(status.settings.scalpAutoOpen)} disabled={busy} onChange={checked => change('practice-settings', { settings: auto('scalpAutoOpen', checked) }, 'The setting change was not confirmed.')} /></div></section>
        {extra}
      </div> : <details className="live-setup-details"><summary>Automatic practice buying</summary><p>Works with the app closed, while the Paper / Real switch is on Paper. One trade at a time, manual or automatic.</p>
        <Auto title="13-point automatic practice buying" checked={Boolean(status.settings.mentorAutoOpen)} disabled={busy} onChange={checked => change('practice-settings', { settings: auto('mentorAutoOpen', checked) }, 'The setting change was not confirmed.')} />
        <Auto title="Scalp automatic practice buying" checked={Boolean(status.settings.scalpAutoOpen)} disabled={busy} onChange={checked => change('practice-settings', { settings: auto('scalpAutoOpen', checked) }, 'The setting change was not confirmed.')} />
      </details>}
    </>}
    {error && <p className="live-setup-error" role="alert">{error}</p>}
    <p>Closed trades show in the Journal as “Server practice”.<InfoTip label="What practice cannot show">Results are before charges. Practice cannot show whether FYERS would accept, fill or trigger a real order the same way, and it has no part fills. A real FYERS stop can work while your server is down; a practice stop cannot. The app’s own paper switches, under More settings, are separate.</InfoTip></p>
  </section>;
}

function Stat({ label, value }) { return <div className="live-setup-stat"><span>{label}</span><strong>{value}</strong></div>; }
function Auto({ title, checked, disabled, onChange }) { return <label className="live-setup-toggle"><span>{title}</span><span className="tm-state" aria-hidden="true">{checked ? 'ON' : 'OFF'}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>; }
