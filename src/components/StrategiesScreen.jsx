import './StrategiesScreen.css';
import './SpreadPage.css';
import SpreadCard from './SpreadCard.jsx';
import SpreadClosedRows from './SpreadToday.jsx';
import useSpreadStatus from '../hooks/useSpreadStatus.js';
import { STATES, LIMITS, activeState, checkRows, nudge, payoffShape, plain, ratioText, rupees, signed, spreadName, statusText } from '../services/spreadView.js';

// Spread is practice only. It builds a defined-risk spread that fits the market (up: bull call, down: bear put,
// choppy: nothing), shows exactly what it would buy and every check it made, and buys only on your tap
// or, when the practice auto-buy switch is on, by itself. No real order is ever sent from here.
const TURNS = [
  ['Close the spread that is against us', 'Both legs are sold together.'],
  ['Wait for the new direction', 'It must stay confirmed for about a minute. One red candle is not enough.'],
  ['Open the opposite spread', 'Only if flips are left, the day is not choppy and the reward still pays 2 : 1.']
];

const Tick = ({ state }) => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="#d9b779" strokeOpacity=".5" strokeWidth="1.4" />
  {state === 'pass' ? <path d="M7.5 12.5l3 3 6-7" fill="none" stroke="#2ecc8f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    : state === 'wait' ? <path d="M8 12h.01M12 12h.01M16 12h.01" stroke="#e7b84a" strokeWidth="3" strokeLinecap="round" /> : <path d="M8 12h8" stroke="#9AA3B2" strokeWidth="2" strokeLinecap="round" />}</svg>;

function Payoff({ proposal, spot }) {
  const shape = payoffShape(proposal, spot);
  if (!shape) return null;
  const { bull } = shape;
  return <svg className="px-payoff" viewBox="0 0 600 270" role="img" aria-label={`Profit and loss at expiry for the proposed ${spreadName(proposal.kind)}`}>
    <defs>
      <linearGradient id="px-g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2ecc8f" stopOpacity=".55" /><stop offset="1" stopColor="#2ecc8f" stopOpacity=".04" /></linearGradient>
      <linearGradient id="px-g2" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ff8f98" stopOpacity=".5" /><stop offset="1" stopColor="#ff8f98" stopOpacity=".04" /></linearGradient>
      <linearGradient id="px-gl" x1="0" x2="1">{bull ? <><stop offset="0" stopColor="#ff8f98" /><stop offset=".55" stopColor="#d9b779" /><stop offset="1" stopColor="#2ecc8f" /></>
        : <><stop offset="0" stopColor="#2ecc8f" /><stop offset=".45" stopColor="#d9b779" /><stop offset="1" stopColor="#ff8f98" /></>}</linearGradient>
    </defs>
    <path d={shape.gain} fill="url(#px-g1)" /><path d={shape.loss} fill="url(#px-g2)" />
    <line x1="0" y1="150" x2="600" y2="150" stroke="#9AA3B2" strokeOpacity=".5" strokeDasharray="4 6" />
    <path d={shape.line} fill="none" stroke="url(#px-gl)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    {shape.spotX != null && <><line x1={shape.spotX} y1="22" x2={shape.spotX} y2="236" stroke="#d9b779" strokeOpacity=".8" strokeDasharray="3 5" /><text x={shape.spotX > 400 ? shape.spotX - 6 : shape.spotX + 6} y="18" textAnchor={shape.spotX > 400 ? 'end' : 'start'} className="px-t gold">Nifty now {plain(spot)}</text></>}
    <circle cx={shape.be} cy="150" r="5" fill="#0b1220" stroke="#e8ecf4" strokeWidth="2" />
    <text x={bull ? 12 : 588} y={shape.yL - 10} textAnchor={bull ? 'start' : 'end'} className="px-t loss">−{rupees(proposal.maxLoss)} most you can lose</text>
    <text x={bull ? 588 : 12} y={shape.yP - 12} textAnchor={bull ? 'end' : 'start'} className="px-t gain">+{rupees(proposal.maxProfit)} most you can make</text>
    <text x={bull ? shape.be - 14 : shape.be + 14} y="134" textAnchor={bull ? 'end' : 'start'} className="px-t">Break-even {plain(proposal.breakEven)}</text>
    <text x={shape.soldX} y="258" textAnchor="middle" className="px-t dim">{shape.soldStrike} sold</text>
    <text x={shape.boughtX} y="258" textAnchor="middle" className="px-t dim">{shape.boughtStrike} bought</text>
  </svg>;
}

function Stepper({ limit, value, onChange }) {
  const lowest = value <= limit.min, highest = value >= limit.max;
  return <div className="px-step">
    <button type="button" aria-label={`Lower ${limit.label}`} disabled={lowest} onClick={() => onChange(limit.key, nudge(limit, value, -1))}>−</button>
    <b>{limit.show(value)}</b>
    <button type="button" aria-label={`Raise ${limit.label}`} disabled={highest} onClick={() => onChange(limit.key, nudge(limit, value, 1))}>+</button>
  </div>;
}

export default function StrategiesScreen() {
  const { spread, problem, busy, note, sell, setAuto, setLimit, take } = useSpreadStatus();
  const signal = spread?.signal;
  const proposal = spread?.proposal;
  const settings = spread?.settings || {};
  const open = spread?.open || [];
  const closed = spread?.closedToday || [];
  const on = activeState(spread?.marketState);
  const day = spread?.dayResult;
  const canTake = Boolean(proposal && !spread?.blocked && !busy.take);
  return <div className="fyers-ref-page strat-page px-page">
    <section className="px-hero px-compact">
      <svg className="px-waves" viewBox="0 0 900 260" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 190C150 120 260 250 430 190S720 90 900 150V260H0Z" fill="#d9b779" fillOpacity=".07" />
        <path d="M0 215C160 160 290 262 450 214S740 130 900 190V260H0Z" fill="#d9b779" fillOpacity=".08" />
        <path d="M0 238C170 200 320 270 470 238S760 180 900 226V260H0Z" fill="#d9b779" fillOpacity=".1" />
        <path d="M0 238C170 200 320 270 470 238S760 180 900 226" fill="none" stroke="#d9b779" strokeOpacity=".5" strokeWidth="1.5" />
      </svg>
      <div className="px-hero-top"><h1 className="px-title">Spread</h1><span className="strat-pill">PRACTICE ONLY</span></div>
      <div className="px-states" aria-label="Market state">{STATES.map(state => <div key={state.key} className={'px-state' + (on === state.key ? ' on' : '')}>
        <small>{state.label.replace('Market ', '').replace('Choppy or unclear', 'Choppy').replace(/^./, c => c.toUpperCase())}{on === state.key ? ' · now' : ''}</small><strong>{state.name}</strong></div>)}</div>
      <div className="px-ribbon">
        <div role="status"><span>STATUS</span><strong>{statusText(spread, problem)}{open.length > 1 ? ` · ${open.length} open` : ''}</strong></div>
        <div><span>DAY RESULT</span><strong className={day == null ? '' : day >= 0 ? 'sp-up' : 'sp-down'}>{day == null ? '—' : signed(day)}</strong></div>
        <div><span>FLIPS</span><strong>{spread ? `${spread.flips} of ${plain(settings.spreadFlipsPerDay)}` : '—'}</strong></div>
      </div>
    </section>

    {open.length > 0 && <section className="px-open"><div className="px-card-h"><span className="px-eyebrow">OPEN NOW</span></div>
      {open.map(trade => <SpreadCard key={trade.id} trade={trade} onSell={sell} selling={Boolean(busy[trade.id])} />)}</section>}

    <div className="px-grid">
      <div className="px-col">
        <section className="px-card px-propose">
          <div className="px-card-h"><span className="px-eyebrow">PROPOSED TRADE</span>{proposal && <b className="px-ratio">{ratioText(proposal.ratio)}</b>}</div>
          {proposal ? <>
            <h2 className="px-h2">{spreadName(proposal.kind)}</h2>
            <Payoff proposal={proposal} spot={signal?.spot} />
            <div className="px-legs">
              <div><span>BUY LEG</span><strong>{proposal.buy.symbol}</strong><small>Ask {plain(proposal.buy.ask)}</small></div>
              <div><span>SELL LEG</span><strong>{proposal.sell.symbol}</strong><small>Bid {plain(proposal.sell.bid)}</small></div>
            </div>
            <div className="px-facts"><div><span>Amount required</span><b>{rupees(proposal.maxLoss)}</b></div><div><span>Max loss</span><b>{rupees(proposal.maxLoss)}</b></div><div><span>Max profit</span><b className="sp-up">{rupees(proposal.maxProfit)}</b></div>
              <div><span>Break-even</span><b>{plain(proposal.breakEven)}</b></div><div><span>Lots</span><b>{proposal.lots}</b></div></div>
            <p className="px-why"><b>Why:</b> the market is {proposal.side === 'CE' ? 'up' : 'down'}, trend and VWAP agree, both legs trade tightly, and the reward is {ratioText(proposal.ratio).replace(' : 1', '')}× the risk.</p>
            <button type="button" className="px-take" disabled={!canTake} onClick={() => take(proposal)}>{busy.take ? 'BUYING…' : 'TAKE THIS TRADE'}</button>
            <small className="px-hint">{spread?.blocked ? statusText(spread) + '. ' : ''}Practice money. Nothing is bought until you press the button, unless auto-buy is on.</small>
          </> : <>
            <h2 className="px-h2">No trade proposed</h2>
            <p className="px-why">{spread ? statusText(spread, problem) : 'The server has not sent its first reading yet.'}</p>
            {spread?.reasons?.length > 0 && <ul className="px-reasons">{spread.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
          </>}
          {note && <p className="px-note" role="status">{note}</p>}
        </section>
      </div>

      <div className="px-col">
        <section className="px-card">
          {(() => {
            const rows = checkRows(signal, proposal, settings.spreadMinRewardRisk);
            const passed = rows.filter(row => row.state === 'pass').length, waiting = rows.filter(row => row.state !== 'pass');
            return <>
              <div className="px-card-h"><span className="px-eyebrow">BEFORE IT ENTERS</span><span className="px-tag">{passed} OF {rows.length} PASS</span></div>
              <ol className="px-checks px-checks-compact">{rows.map(row => <li key={row.key} className={'px-' + row.state} title={row.text}><Tick state={row.state} />
                <strong>{row.name}</strong></li>)}</ol>
              <small className="px-checks-note">{waiting.length ? `Waiting on: ${waiting.map(row => row.name).join(' · ')}. All must pass.` : 'Every check passes.'}</small>
            </>;
          })()}
        </section>
        <section className="px-card">
          <div className="px-card-h"><span className="px-eyebrow">YOUR LIMITS</span></div>
          {spread ? <div className="px-set">{LIMITS.map(limit => <div key={limit.key}><span>{limit.label}</span><Stepper limit={limit} value={Number(settings[limit.key])} onChange={setLimit} /></div>)}</div>
            : <p className="px-why">Limits show once the server answers.</p>}
          {spread && <label className="px-auto"><input type="checkbox" checked={Boolean(settings.spreadAutoOpen)} onChange={event => setAuto(event.target.checked)} />
            <span className="px-switch"><i /></span>
            <span><strong>Practice auto-buy for Spread</strong><small>Starts switched off. Off: you press the button. On: it trades by itself when every check passes. Pretend money only; no real order is ever sent.</small></span></label>}
        </section>
      </div>
    </div>

    <section className="px-card px-today"><div className="px-card-h"><span className="px-eyebrow">TODAY · TRADES</span></div>
      {closed.length ? <SpreadClosedRows trades={closed} /> : <p className="px-why">No spread has closed yet today.</p>}
    </section>
    <details className="px-card px-turn px-fold">
      <summary><span className="px-eyebrow">WHEN THE MARKET TURNS</span><i aria-hidden="true" /></summary>
      <div className="px-flow">{TURNS.map(([title, text], index) => <div key={title}><b>{index + 1}</b><strong>{title}</strong><span>{text}</span></div>)}</div>
    </details>
  </div>;
}
