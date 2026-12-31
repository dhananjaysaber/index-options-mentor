import { useState } from 'react';
import { optionName } from '../services/desktopViews.js';
import '../components/PositionsBoard.css';
import './TradeRows.css';
import './JTradePage.css';
import './NoRulePage.css';
import './BtstPage.css';

// An empty value is never a 0: no price shows as a dash.
const has = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const plain = value => (has(value) ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—');
const rupees = value => (has(value) ? '₹' + Math.round(Number(value)).toLocaleString('en-IN') : '—');
const signed = value => (has(value) ? (Number(value) >= 0 ? '+' : '−') + '₹' + Math.abs(Math.round(Number(value))).toLocaleString('en-IN') : '—');
const when = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).replace(',', ' ·'); };
const tone = value => (Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : '');

// One side (Call or Put) of today's BTST plan: the option marked at 9:20, the price that triggers the buy, and where it stands now.
function SideCard({ side, mark, closed = false }) {
  const key = side === 'CE';
  const reach = mark?.now != null && mark?.price ? Math.max(0, Math.min(100, Math.round(((mark.now - mark.price) / (mark.trigger - mark.price)) * 100))) : 0;
  const state = !mark ? 'Waiting for 9:20 am' : mark.skipped ? 'Skipped today' : mark.stopped ? 'Stop hit · done for today' : mark.bought ? 'Bought' : mark.done ? 'Done for today' : 'Waiting for ' + plain(mark.trigger);
  return <div className={`nr-side bt-side ${key ? 'up' : 'dn'}`}>
    <span className="nr-tag">{key ? '▲ CALL' : '▼ PUT'}</span>
    <b>{mark ? mark.name : '—'}</b>
    {mark && !mark.skipped ? <>
      <dl className="bt-nums"><div><dt>Marked</dt><dd>₹{plain(mark.price)}</dd></div><div><dt>Buys at</dt><dd>₹{plain(mark.trigger)}</dd></div><div><dt>{closed ? 'Close' : 'Now'}</dt><dd>₹{plain(mark.now)}</dd></div></dl>
      {!mark.done && <div className="bt-bar" aria-label={`${reach}% of the way to the buy price`}><i style={{ width: reach + '%' }} /></div>}
      <small className={`bt-state ${mark.bought ? 'bt-on' : ''}`}>{state}</small>
    </> : <small className="bt-state">{mark?.skipped ? mark.skipped : state}</small>}
  </div>;
}

function OpenCard({ trade, onSell, canTrade = true }) {
  const option = optionName(trade.symbol);
  const qty = Number(trade.quantity);
  const gain = has(trade.lastPrice) ? (Number(trade.lastPrice) - Number(trade.entry)) * qty : null;
  const priceLabel = trade.priceIsLive === false ? (canTrade ? 'Last' : 'Close') : 'Now';
  const risk = (Number(trade.entry) - Number(trade.stop)) * qty;
  return <section className="pb-card" aria-label="Open BTST trade">
    <header><div className="pb-who"><div className="pb-tagrow"><b className="pb-chip">PRACTICE</b><strong>BTST</strong></div><em className="pb-rules">Bought {when(trade.openedAt)}<br />Sells {trade.sellsAt}</em></div>
      <span className={`pb-pnl ${gain === null ? '' : gain >= 0 ? 'pb-up' : 'pb-down'}`}>{signed(gain)}</span></header>
    <h3 className="pb-contract">{option.name || trade.symbol}{option.expiry && <small>{option.expiry}</small>}</h3>
    <dl className="pb-grid"><div><dt>Qty</dt><dd>{trade.quantity}</dd></div><div><dt>Bought</dt><dd>{plain(trade.entry)}</dd></div><div><dt>{priceLabel}</dt><dd>{plain(trade.lastPrice)}</dd></div><div><dt>Stop</dt><dd>{plain(trade.stop)}</dd></div></dl>
    <dl className="pb-grid"><div><dt>Cost</dt><dd>{rupees(Number(trade.entry) * qty)}</dd></div><div><dt>Max loss</dt><dd>{rupees(risk)}</dd></div><div><dt>Marked</dt><dd>{plain(trade.marked)}</dd></div><div><dt>Nifty</dt><dd>{plain(trade.niftyNow)}</dd></div></dl>
    <button type="button" className="pb-sell" disabled={!canTrade} onClick={() => onSell?.(trade)}>{canTrade ? 'SELL NOW' : 'MARKET CLOSED · SELL FROM 9:15 AM'}</button>
  </section>;
}

const Rows = ({ trades }) => <div className="history-panel history-panel-v2"><div className="tr-list">{trades.map(trade => <div className="tr-row" key={trade.id}>
  <span className="tr-s">{when(trade.openedAt)}</span><span className="tr-s tr-r">BTST · {trade.reason}</span>
  <span className="tr-n">{optionName(trade.symbol).name}</span><span className={`tr-p ${tone(trade.pnl)}`}>{signed(trade.pnl)}</span>
  <span className="tr-s">{trade.quantity} qty · {plain(trade.entry)} → {plain(trade.exit)}</span><span className="tr-s tr-r" />
</div>)}</div></div>;

// BTST: Buy Today, Sell Tomorrow. Practice only. Its own lots, trades and history; nothing here goes to FYERS, Positions or the Journal.
export default function BtstPage({ nifty, expiry, lots = 1, lotSize = null, marks = {}, open = [], history = [], canTrade = true, message = '', onLots, onSell }) {
  const [pending, setPending] = useState(null);
  const count = pending ?? lots;
  const change = next => { const value = Math.max(1, Math.min(20, next)); setPending(value); Promise.resolve(onLots?.(value)).finally(() => setPending(null)); };
  return <div className="fyers-ref-page fyers-ref-scalp jx-page nr-page bt-page">
    <header className="jx-top">
      <div><h1>BTST</h1><p>Practice only. Buy today, sell tomorrow at 9:25 am. The server marks, buys and sells for you.</p></div>
      <div className="jx-modes"><span className="off">Practice · pretend money</span>{nifty != null && <span className="live"><i />NIFTY <b>{plain(nifty)}</b></span>}</div>
    </header>
    <section className="jx-box bt-lots" aria-label="BTST lots">
      <div className="jx-bh"><span>LOTS PER TRADE</span><b>{expiry || 'Weekly expiry'}</b></div>
      <div className="bt-step"><button type="button" aria-label="Fewer lots" onClick={() => change(count - 1)} disabled={count <= 1}>−</button>
        <strong>{count}<small>{count === 1 ? 'lot' : 'lots'}</small></strong>
        <button type="button" aria-label="More lots" onClick={() => change(count + 1)} disabled={count >= 20}>+</button>
        <span>{lotSize ? `${count * lotSize} qty each trade` : 'Quantity shows once today’s options are marked'}</span></div>
    </section>
    <div className="jx-sl nr-sl"><span>TODAY’S PLAN</span><b>Marked after 9:20 am</b></div>
    <div className="nr-sides"><SideCard side="CE" mark={marks.CE} closed={!canTrade} /><SideCard side="PE" mark={marks.PE} closed={!canTrade} /></div>
    <p className="jx-note nr-note">Each side is the option priced nearest ₹62.5, and only if it is between ₹50 and ₹75. It buys when that option rises 50% from its marked price, once per side per day. Stop loss is 50% below the buying price. No target: it sells at 9:25 am the next market day.</p>
    {message && <p className="main-practice-note" role="status">{message}</p>}
    <section className="jx-box" aria-label="Open BTST trades">
      <div className="jx-bh"><span>OPEN · BTST</span><b>{open.length} open</b></div>
      {!open.length && <p className="jx-note">No open BTST trade.</p>}
      {open.map(trade => <OpenCard key={trade.id} trade={trade} onSell={onSell} canTrade={canTrade} />)}
    </section>
    <section className="jx-box" aria-label="BTST history">
      <div className="jx-bh"><span>BTST · HISTORY</span><b>{history.length} closed</b></div>
      {history.length ? <Rows trades={history} /> : <p className="jx-note">Closed BTST trades will list here.</p>}
    </section>
  </div>;
}
