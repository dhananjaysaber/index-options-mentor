import { classifyManualResearchSetup, classifyResearchSetup } from '../engine/researchStrategy.js';
import { tradeFor } from '../services/mainScreenPractice.js';

import { lockedWord } from '../services/approval.js';
export function coreScreenRule(snapshot, marketDataReady) {
  const automatic = classifyResearchSetup(snapshot);
  const manual = classifyManualResearchSetup(snapshot);
  // The same two checks this button has always needed, including hard safety.
  // The two hard safety checks every 13-point buy needs, so the screen can say which one is missing.
  const parameters = Array.isArray(snapshot?.parameters) ? snapshot.parameters : [];
  const gate = (id, name) => ({ id, name, passed: parameters.find(row => row.id === id)?.gatePassed === true });
  const safety = { dataReady: Boolean(marketDataReady), gates: [gate('risk', 'Risk and room'), gate('liquidity', 'Option liquidity')] };
  return { automatic, manual, safety, side: snapshot?.option?.optionType || '', ready: Boolean(marketDataReady && automatic?.eligible) };
}

export default function CoreQuickActions({ snapshot, marketDataReady = true, position, onExit, server }) {
  const screen = coreScreenRule(snapshot, marketDataReady);
  const { automatic } = screen;
  const check = server.check('CORE', screen);
  const held = tradeFor(server.trades, 'CORE');
  const buying = server.pending.CORE === 'buy';
  const word = server.real ? 'REAL' : 'PRACTICE';
  const sellWord = held ? (held.real ? 'REAL' : 'PRACTICE') : position ? 'PRACTICE' : word;
  const qualification = held ? (held.real ? 'Real-money trade open' : 'Server practice trade open') : position ? 'App practice trade open'
    : !marketDataReady ? 'Waiting for fresh Mentor data'
      : automatic?.eligible ? automatic.label : screen.ready ? 'Manual research ready' : 'Waiting for safe setup';

  function sell() {
    if (held) { server.sell(held); return; }
    if (!position) return;
    onExit?.({
      closedBy: 'USER',
      reasonCode: 'MANUAL_EXIT',
      reason: 'Manual 13-point exit from the fixed quick-action bar.',
      mentorState: '13-POINT MANUAL EXIT'
    });
  }

  const open = Boolean(held || position);
  return (
    <div className="strategy-quick-actions core-quick-actions iom-fixed" role="group" aria-label={server.real ? '13-point real-money buy and sell. These send real orders.' : '13-point practice buy and sell. These do not send real orders.'}>
      <div className="strategy-quick-status">
        <span>13-POINT</span>
        <strong>{qualification}</strong>
        <small>{open ? `${(held || position).symbol || ''} · open` : Number.isFinite(Number(automatic?.score)) ? `Score ${automatic.score}/100` : 'Research only'}</small>
      </div>
      <button type="button" className="strategy-quick-buy iom-btn" disabled={check.blocked || buying} onClick={() => server.buy('CORE', screen)}>
        <span>{word} BUY</span>
        {!check.blocked && !buying
          ? <small className="buy-size"><span>{check.side} · {check.plan.lots} {check.plan.lots === 1 ? 'lot' : 'lots'}</span><b>₹{Number(check.plan.premiumCost || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</b></small>
          : <small>{buying ? 'Sending…' : lockedWord(check)}</small>}
      </button>
      <button type="button" className="strategy-quick-sell iom-btn" disabled={!open || Boolean(held && (held.selling || held.entry == null || server.pending.CORE === 'sell'))} onClick={sell}>
        <span>{sellWord} SELL</span>
        <small>{open ? 'Exit 13-point' : 'No 13-point open'}</small>
      </button>
    </div>
  );
}
