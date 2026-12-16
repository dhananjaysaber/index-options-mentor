import useJStatus from '../hooks/useJStatus.js';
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
export default function JTradePage() {
  const { j, problem, busy, note, sell, setAuto } = useJStatus();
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
  const auto = j?.settings?.jAutoOpen === true;
  const held = open[0];
  return <div className="fyers-ref-page fyers-ref-scalp jx-page">
    <header className="jx-top">
      <div><h1>J Trade</h1><p>Nifty · 5-minute candle · the server watches and trades by itself</p></div>
      <div className="jx-modes"><span className={auto ? 'on' : 'off'}>Practice auto · {j ? (auto ? 'ON' : 'OFF') : '—'}</span><span className="off">Real · not available</span>{signal?.close != null && <span className="live"><i />CLOSE <b>{plain(signal.close)}</b></span>}</div>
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
      <div><b>Automation</b><small>Practice only, pretend money. Real money is not available for J Strategy.</small></div>
      <label className="jx-switch"><input type="checkbox" checked={auto} disabled={!j} onChange={event => setAuto(event.target.checked)} aria-label="J Strategy automatic buying for Practice" /><span>Practice auto-buy</span></label>
    </section>
    {note && <p className="main-practice-note" role="status">{note}</p>}

    <section className="jx-box" aria-label="Today's J trades">
      <div className="jx-bh"><span>TODAY · J TRADES</span><b>{open.length} open · {closed.length} closed</b></div>
      {!open.length && !closed.length && <p className="jx-note">No J trade yet today. They also show in Positions and the Journal.</p>}
      {[...open, ...closed].map(trade => <div className="jx-row" key={trade.id}>
        <span>{clock(trade.created)}</span><b>{optionName(trade.symbol).name.replace('NIFTY ', '')}</b><span>{trade.state === 'OPEN' ? 'Open' : trade.exitReason ? String(trade.exitReason).replace(/^J_/, '').replace(/_/g, ' ').toLowerCase() : 'Closed'}</span>
        <span className={Number(trade.pnl) >= 0 ? 'pos' : 'neg'}>{signed(trade.pnl)}</span></div>)}
    </section>

    <div className="fyers-ref-actions"><div className="fyers-ref-scalp-order-actions iom-fixed">
      <button type="button" className="fyers-ref-scalp-buy iom-btn" disabled><span>{held ? 'TRADE OPEN' : ready ? `SERVER BUYS ${side}` : 'BUY · WAIT'}</span><small>{auto ? 'Server buys by itself' : 'Auto-buy is OFF'}</small></button>
      <button type="button" className="fyers-ref-scalp-sell iom-btn" disabled={!held || busy[held?.id] || held?.exitRequested} onClick={() => held && sell(held)}>{held?.exitRequested || busy[held?.id] ? 'SELLING…' : 'PRACTICE SELL'}</button>
    </div></div>
  </div>;
}
