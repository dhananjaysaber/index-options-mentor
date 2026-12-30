import { useState } from 'react';
import { optionName } from '../services/desktopViews.js';
import '../components/PositionsBoard.css';
import './TradeRows.css';
import './JTradePage.css';
import './NoRulePage.css';
import { summarise, bySide } from '../services/noRuleStats.js';
import NiftyStrategyChart from './NiftyStrategyChart.jsx';

const rupees = value => (Number.isFinite(Number(value)) ? '₹' + Math.round(Number(value)).toLocaleString('en-IN') : '—');
const plain = value => (Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');


const signedRupees = value => (Number.isFinite(Number(value)) ? (Number(value) >= 0 ? '+' : '−') + '₹' + Math.abs(Math.round(Number(value))).toLocaleString('en-IN') : '—');
const when = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).replace(',', ' ·'); };

// An open No Rule trade, drawn like the Positions cards. No stop line: you decide when it ends.
function OpenCard({ trade, onSell, selling }) {
  const option = optionName(trade.symbol);
  const gain = Number.isFinite(Number(trade.pnl)) ? Number(trade.pnl) : (Number(trade.lastPrice) - Number(trade.entry)) * Number(trade.quantity);
  return <section className="pb-card" aria-label="Open No Rule trade">
    <header><div className="pb-who"><div className="pb-tagrow"><b className="pb-chip">PRACTICE</b><strong>No Rule</strong></div><em className="pb-rules">Sells itself at 3:15 pm</em></div>
      <span className={`pb-pnl ${gain >= 0 ? 'pb-up' : 'pb-down'}`}>{signedRupees(gain)}</span></header>
    <h3 className="pb-contract">{option.name || trade.symbol}{option.expiry && <small>{option.expiry}</small>}</h3>
    <dl className="pb-grid"><div><dt>Qty</dt><dd>{trade.quantity}</dd></div><div><dt>Bought</dt><dd>{plain(trade.entry)}</dd></div><div><dt>Now</dt><dd>{plain(trade.lastPrice)}</dd></div></dl>
    <button type="button" className="pb-sell" disabled={selling} onClick={() => onSell?.(trade)}>{selling ? 'SELLING…' : 'SELL'}</button>
  </section>;
}
const ClosedRows = ({ trades }) => <div className="history-panel history-panel-v2"><div className="tr-list">{trades.map(trade => {
  const tone = Number(trade.pnl) > 0 ? 'up' : Number(trade.pnl) < 0 ? 'down' : '';
  return <div className="tr-row" key={trade.id}>
    <span className="tr-s">{when(trade.openedAt || trade.closedAt)}</span><span className="tr-s tr-r">No Rule · Server practice</span>
    <span className="tr-n">{optionName(trade.symbol).name}</span><span className={`tr-p ${tone}`}>{signedRupees(trade.pnl)}</span>
    <span className="tr-s">{trade.quantity} qty · {plain(trade.entry)} → {plain(trade.exit)}</span><span className="tr-s tr-r" />
  </div>; })}</div></div>;

// No Rule page. Practice only. Its own trades, its own history and its own numbers: nothing here appears in Positions or the Journal.
const Stat = ({ label, value, tone }) => <div><dt>{label}</dt><dd className={tone || ''}>{value}</dd></div>;
const tone = value => (Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : '');
const pct = value => (value == null ? '—' : value + '%');
const money = value => (value == null ? '—' : signedRupees(value));

export default function NoRulePage({ snapshot, nifty, vix, expectedMove, contracts, open = [], closed = [], history = [], onBuy, onSell, busy = {}, buying = false, message = '' }) {
  const [side, setSide] = useState('CE');
  const pick = contracts?.[side];
  const canBuy = Boolean(pick) && !buying;
  const today = summarise(closed), all = summarise(history), split = bySide(history);
  const todayBox = <section className="jx-box" aria-label="Today's No Rule trades">
    <div className="jx-bh"><span>TODAY · NO RULE</span><b>{open.length} open · {closed.length} closed</b></div>
    {!open.length && !closed.length && <p className="jx-note">No trade yet today.</p>}
    {open.map(trade => <OpenCard key={trade.id} trade={trade} onSell={onSell} selling={Boolean(busy[trade.id])} />)}
    {closed.length > 0 && <ClosedRows trades={closed} />}
  </section>;
  const card = key => {
    const item = contracts?.[key];
    return <button type="button" key={key} className={`nr-side ${key === 'CE' ? 'up' : 'dn'}${side === key ? ' on' : ''}`} aria-pressed={side === key} onClick={() => setSide(key)}>
      <span className="nr-tag">{key === 'CE' ? '▲ CALL' : '▼ PUT'}</span>
      <b>{item ? item.name : '—'}</b>
      <span className="nr-price">{item ? '₹' + plain(item.price) : 'Waiting for a price'}</span>
      <small>{item ? `${item.lots} ${item.lots === 1 ? 'lot' : 'lots'} · qty ${item.quantity} · cost ${rupees(item.cost)}` : ''}</small>
    </button>;
  };
  return <div className="fyers-ref-page fyers-ref-scalp jx-page nr-page">
    <header className="jx-top">
      <div><h1>No Rule</h1><p>Practice only. You decide when to buy and sell. No entry rules, no checks.</p></div>
      <div className="jx-modes"><span className="off">Practice · pretend money</span>{nifty != null && <span className="live"><i />NIFTY <b>{plain(nifty)}</b></span>}</div>
    </header>
    <div className="jx-sl nr-sl"><span>PICK A SIDE</span><b>Strike chosen by the server</b></div>
    <div className="nr-sides">{card('CE')}{card('PE')}</div>
    <p className="jx-note nr-note">{vix != null ? `India VIX ${plain(vix)}${expectedMove ? ` · Nifty is expected to move about ±${Math.round(expectedMove)} points in a day` : ''}. ` : ''}Nothing here goes to FYERS. You can open as many trades as you like. Any still open at 3:15 pm are sold by the server.</p>
    {message && <p className="main-practice-note" role="status">{message}</p>}
    <section className="fyers-ref-card fyers-ref-scalp-chart nr-chart"><NiftyStrategyChart snapshot={snapshot} pivotOnly defaultTimeframe="5" availableTimeframes={['3', '5', '15']} /></section>
    {todayBox}
    <section className="jx-box nr-an" aria-label="No Rule analysis">
      <div className="jx-bh"><span>NO RULE · ANALYSIS</span><b>{all.trades} closed trades</b></div>
      <table className="nr-table"><thead><tr><th /><th>Today</th><th>All days</th></tr></thead><tbody>
        <tr><td>Trades</td><td>{today.trades}</td><td>{all.trades}</td></tr>
        <tr><td>Win rate</td><td>{pct(today.winRate)}</td><td>{pct(all.winRate)}</td></tr>
        <tr><td>Net P&amp;L</td><td className={tone(today.net)}>{today.trades ? money(today.net) : '—'}</td><td className={tone(all.net)}>{all.trades ? money(all.net) : '—'}</td></tr>
        <tr><td>Average win</td><td>{money(today.avgWin)}</td><td>{money(all.avgWin)}</td></tr>
        <tr><td>Average loss</td><td>{money(today.avgLoss)}</td><td>{money(all.avgLoss)}</td></tr>
        <tr><td>Best / worst</td><td>{money(today.best)} / {money(today.worst)}</td><td>{money(all.best)} / {money(all.worst)}</td></tr>
        <tr><td>Calls</td><td colSpan="2">{split.CE.trades} trades · {pct(split.CE.winRate)} won · <span className={tone(split.CE.net)}>{split.CE.trades ? money(split.CE.net) : '—'}</span></td></tr>
        <tr><td>Puts</td><td colSpan="2">{split.PE.trades} trades · {pct(split.PE.winRate)} won · <span className={tone(split.PE.net)}>{split.PE.trades ? money(split.PE.net) : '—'}</span></td></tr>
      </tbody></table>
    </section>
    <section className="jx-box" aria-label="No Rule history">
      <div className="jx-bh"><span>NO RULE · HISTORY</span><b>all days</b></div>
      {history.length ? <ClosedRows trades={history} /> : <p className="jx-note">Closed No Rule trades will list here.</p>}
    </section>
    <div className="fyers-ref-actions"><div className="fyers-ref-scalp-order-actions iom-fixed nr-one">
      <button type="button" className="fyers-ref-scalp-buy iom-btn" disabled={!canBuy} onClick={() => onBuy?.(side)}>
        <span>{buying ? 'SENDING…' : `PRACTICE BUY ${side === 'CE' ? 'CALL' : 'PUT'}`}</span>
        <small>{pick ? `${pick.lots} ${pick.lots === 1 ? 'lot' : 'lots'} · ${rupees(pick.cost)}` : 'Waiting for a price'}</small></button>
    </div></div>
  </div>;
}
