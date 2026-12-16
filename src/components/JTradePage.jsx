import { useState } from 'react';
import useJStatus from '../hooks/useJStatus.js';
import ServerTradeCard from './ServerTradeCard.jsx';
import { serverCall } from '../services/serverPractice.js';
import { ageText, clock, headline, meterRows, optionLabel, plain, signed } from '../services/jView.js';
import { optionName } from '../services/desktopViews.js';
import './JTradePage.css';

const pct = (v, a, b) => Math.max(0, Math.min(100, (v - a) / (b - a) * 100));
function Track({ row }) {
  return <div className="jx-track" aria-hidden="true">
    {row.zones.map(([a, b, tone], i) => <u key={i} className={tone} style={{ left: pct(a, row.min, row.max) + '%', width: (pct(b, row.min, row.max) - pct(a, row.min, row.max)) + '%' }} />)}
    {row.marks.map(([at, label]) => <em key={label} style={{ left: pct(at, row.min, row.max) + '%' }}><s>{label}</s></em>)}
    {row.dot != null && Number.isFinite(Number(row.dot)) && <b style={{ left: pct(Number(row.dot), row.min, row.max) + '%' }} />}
  </div>;
}

// J Strategy page. Practice only: the server reads the closed Nifty 5-minute candle and buys by itself
// when all four readings agree. This page shows those readings and can sell. It cannot place a real order.
export default function JTradePage({ server }) {
  const { j, problem, busy, note, sell, setAuto } = useJStatus();
  const real = Boolean(server?.real);
  const [realNote, setRealNote] = useState('');
  const signal = j?.signal;
  const open = j?.open || [];
  const closed = j?.closedToday || [];
  const ready = Boolean(signal?.state === 'READY' && signal?.eligible);
  const tone = open.length ? 'open' : ready ? 'good' : 'wait';
  const rows = meterRows(signal);
  const score = Number(signal?.score) || 0;
  const side = signal?.side;
  const plan = signal?.plan;
  const other = side === 'PE' ? signal?.call : signal?.put;
  const unreachable = problem && !j;
  const chip = open.length ? 'TRADE OPEN' : ready ? 'APPROVED' : 'AWAITING';
  // On Real, the switch and the buy are the server's real-money ones; on Practice they are the practice ones. The header switch decides.
  const auto = real ? server?.status?.settings?.jAutoOpen === true : j?.settings?.jAutoOpen === true;
  const autoKnown = real ? server?.status?.settings != null : Boolean(j);
  const serverHeld = (server?.trades || []).find(trade => trade.strategy === 'J');
  const held = serverHeld ? null : open[0];
  const anyHeld = Boolean(serverHeld || held);
  const screen = { ready, side };
  const block = server?.check ? server.check('J', screen) : { blocked: true, label: 'Checking server', why: '' };
  const canBuy = !block.blocked && !anyHeld;
  const plain0 = block.plan;
  const closedAll = [...closed, ...((server?.status?.closedToday || []).filter(row => row.strategy === 'J').map(row => ({ id: row.id, symbol: row.symbol, state: 'CLOSED', pnl: row.pnl, exitReason: row.reason, real: row.real })))];
  async function changeAuto(on) {
    if (!real) return setAuto(on);
    setRealNote('');
    try { await serverCall((url, init) => fetch(url, init), 'settings', { settings: { jAutoOpen: Boolean(on) } }); }
    catch (failure) { setRealNote('Not saved. ' + failure.message); }
    server?.refresh?.();
  }
  return <div className="fyers-ref-page fyers-ref-scalp jx-page">
    <header className="jx-top">
      <div><h1>J Trade</h1><p>Nifty · 5-minute candle · the server watches and trades by itself</p></div>
      <div className="jx-modes"><span className={real ? 'real' : 'off'}>{real ? 'REAL MONEY' : 'Practice · pretend money'}</span><span className={auto ? 'on' : 'off'}>{real ? 'Real' : 'Practice'} auto · {autoKnown ? (auto ? 'ON' : 'OFF') : '—'}</span>{signal?.close != null && <span className="live"><i />CLOSE <b>{plain(signal.close)}</b></span>}</div>
    </header>

    <section className={`jx-hero ${tone}`} role="status">
      <div className="jx-hero-l">
        <span className={`jx-chip ${tone}`}>{unreachable ? 'SERVER NOT REACHABLE' : chip}</span>
        <div className="jx-side">{side ? <><i className={side === 'PE' ? 'dn' : 'up'}>{side === 'PE' ? '▼' : '▲'}</i>{ready ? 'BUY ' : 'WATCH '}{side === 'PE' ? 'PUT' : 'CALL'}</> : 'NO SIDE YET'}</div>
        {plan?.option && <div className="jx-contract">{optionLabel(plan.option)}{plan.option.ask != null && <> · ₹{plain(plan.option.ask)}</>}<small> · about 1% of Nifty</small></div>}
        <p>{unreachable ? `The server cannot be read right now. ${problem}` : headline(signal, open)}{!ready && !open.length && signal?.reasons?.[0] ? ` · ${signal.reasons[0]}` : ''}</p>
      </div>
      <dl className="jx-stats">
        <div><dt>SIGNAL SCORE</dt><dd>{score}<em>/4</em></dd></div>
        <div><dt>SIDE</dt><dd className={side === 'PE' ? 'dn' : ''}>{side === 'PE' ? 'PUT' : side === 'CE' ? 'CALL' : '—'}</dd></div>
        <div><dt>CANDLE CLOSED</dt><dd>{clock(signal?.candleTime)}</dd></div>
        <div><dt>READING AGE</dt><dd>{j ? ageText(j.readingAgeSeconds) : '—'}</dd></div>
      </dl>
      <div className={`jx-ring ${tone}`} style={{ '--d': score / 4 * 360 + 'deg' }} aria-label={`${score} of 4 conditions pass`}><div><b>{score}</b><small>of 4</small></div></div>
    </section>

    <div className="jx-sl"><span>THE 4 CONDITIONS · {side === 'PE' ? 'PUT SIDE' : 'CALL SIDE'}</span><b>{score} of 4 pass</b></div>
    <div className="jx-meters">
      {rows.map(row => <div key={row.id} className={`jx-meter ${row.state}`}>
        <div className="jx-mh"><span className="jx-mt">{row.name}</span><span className="jx-ms">{row.sub}</span><i>{row.state === 'pass' ? '✓' : '…'}</i></div>
        <div className="jx-mv">{row.value}<small>{row.unit}</small></div>
        <Track row={row} />
        <div className="jx-mn">{row.note}</div>
      </div>)}
    </div>

    <div className="jx-two">
      <section className="jx-box" aria-label="Trade plan">
        <div className="jx-bh"><span>TRADE PLAN</span><b>{held ? 'OPEN' : ready ? 'READY' : 'PREVIEW'}</b></div>
        <div className="jx-grid">
          <div><small>Contract</small><b>{plan?.option ? optionLabel(plan.option) : '—'}</b></div>
          <div><small>Entry (ask)</small><b>{plan?.option?.ask != null ? '₹' + plain(plan.option.ask) : '—'}</b></div>
          <div><small>Nifty stop</small><b className="d">{plan?.stop != null ? plain(plan.stop) : '—'}</b></div>
          <div><small>Size</small><b>Your lots and amount</b></div>
        </div>
        <p className="jx-note">The stop starts at the Supertrend line and moves with it. The trade is sold when Supertrend flips against it, the stop is touched, or at 3:18 pm. No fixed profit target. Put signals use the mirror rules, which are our own assumption.</p>
      </section>
      <section className="jx-box" aria-label="Other side">
        <div className="jx-bh"><span>{side === 'PE' ? 'CALL SIDE · WATCHING' : 'PUT SIDE · WATCHING'}</span><b>{other?.score ?? 0} of 4</b></div>
        <div className="jx-cs">{(other?.checks || []).map(check => <div key={check.id}><i>{check.pass ? '✓' : '–'}</i><b>{check.label}</b><span>{check.detail || check.reading}</span></div>)}
          {!other?.checks && <p className="jx-note">No reading yet.</p>}</div>
      </section>
    </div>

    <section className="jx-box jx-auto" aria-label="Automation">
      <div><b>Automation</b><small>{real ? 'REAL MONEY: when all four agree the server sends a real buy order to FYERS, with a stop order. Starts OFF. It switches itself OFF when you change the money switch.' : 'Practice: pretend money, no order goes to FYERS.'}</small></div>
      <label className="jx-switch"><input type="checkbox" checked={auto} disabled={!autoKnown} onChange={event => void changeAuto(event.target.checked)} aria-label={`J Strategy automatic buying for ${real ? 'Real money' : 'Practice'}`} /><span>{real ? 'Real' : 'Practice'} auto-buy</span></label>
    </section>
    {(note || realNote) && <p className="main-practice-note" role="status">{note || realNote}</p>}
    {serverHeld && <ServerTradeCard trade={serverHeld} server={server} />}
    {server?.messages?.J && <p className="main-practice-note" role="status">{server.messages.J.message}</p>}

    <section className="jx-box" aria-label="Today's J trades">
      <div className="jx-bh"><span>TODAY · J TRADES</span><b>{open.length + (serverHeld ? 1 : 0)} open · {closedAll.length} closed</b></div>
      {!open.length && !serverHeld && !closedAll.length && <p className="jx-note">No J trade yet today. They also show in Positions and the Journal.</p>}
      {[...open, ...closedAll].map(trade => <div className="jx-row" key={trade.id}>
        <span>{clock(trade.created)}</span><b>{optionName(trade.symbol).name.replace('NIFTY ', '')}</b><span>{trade.state === 'OPEN' ? 'Open' : trade.exitReason ? String(trade.exitReason).replace(/^J_/, '').replace(/_/g, ' ').toLowerCase() : 'Closed'}</span>
        <span className={Number(trade.pnl) >= 0 ? 'pos' : 'neg'}>{signed(trade.pnl)}</span></div>)}
    </section>

    {block.blocked && !anyHeld && block.why && ready && <p className="main-practice-note" role="status">{block.why}</p>}
    <div className="fyers-ref-actions"><div className="fyers-ref-scalp-order-actions iom-fixed">
      <button type="button" className={`fyers-ref-scalp-buy iom-btn${real ? ' is-real' : ''}`} disabled={!canBuy} onClick={() => void server.buy('J', screen)} title={block.blocked ? block.why : ''}>
        <span>{anyHeld ? 'TRADE OPEN' : canBuy ? `${real ? 'REAL' : 'PRACTICE'} BUY ${side}` : `BUY · ${String(block.label || 'WAIT').toUpperCase()}`}</span>
        <small>{canBuy && plain0 ? `${plain0.lots} lot${plain0.lots === 1 ? '' : 's'} · ₹${Number(plain0.premiumCost).toLocaleString('en-IN')}` : auto ? 'Server buys by itself' : 'Auto-buy is OFF'}</small></button>
      <button type="button" className="fyers-ref-scalp-sell iom-btn" disabled={!anyHeld || (held ? Boolean(busy[held.id] || held.exitRequested) : Boolean(server?.pending?.J === 'sell' || serverHeld?.selling))}
        onClick={() => (serverHeld ? server.sell(serverHeld) : held && sell(held))}>{(held ? busy[held.id] || held.exitRequested : server?.pending?.J === 'sell' || serverHeld?.selling) ? 'SELLING…' : `${serverHeld?.real ? 'REAL' : 'PRACTICE'} SELL`}</button>
    </div></div>
  </div>;
}
