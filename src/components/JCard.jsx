import { plain, signed } from '../services/jView.js';
import { optionName } from '../services/desktopViews.js';
import './JCard.css';

// One open J trade: the live result, the Nifty stop, and one sell button. Practice only.
export default function JCard({ trade, onSell, selling }) {
  const tone = trade.pnl == null ? '' : trade.pnl >= 0 ? 'jx-up' : 'jx-down';
  const side = trade.side === 'PE' ? 'PUT' : 'CALL';
  return <section className="jx-card" aria-label={`Open J Strategy ${side.toLowerCase()}`}>
    <header>
      <div><span className="jx-chip">J STRATEGY · {side} · PRACTICE</span><strong>{optionName(trade.symbol).name}</strong><small>{trade.lots} lot{trade.lots === 1 ? '' : 's'} · qty {trade.quantity}</small></div>
      <div className="jx-act"><span className={`jx-pnl ${tone}`}>{signed(trade.pnl)}</span>
        <button type="button" className="jx-sell" disabled={selling || trade.exitRequested} onClick={() => onSell(trade)}>{selling || trade.exitRequested ? 'SELLING…' : 'SELL'}</button></div>
    </header>
    {trade.pnl == null && <p className="jx-line">Live prices are not fresh, so the result is not shown. Nothing is guessed.</p>}
    <div className="jx-facts">
      <div><span>Bought at</span><b>{plain(trade.entry)}</b></div>
      <div><span>Sell price now</span><b>{plain(trade.now?.bid)}</b></div>
      <div><span>Nifty stop (trails)</span><b>{plain(trade.stop)}</b></div>
    </div>
    <p className="jx-line">It sells when Supertrend flips against the trade, the stop is touched, or at 3:18 pm. No fixed target.</p>
  </section>;
}
