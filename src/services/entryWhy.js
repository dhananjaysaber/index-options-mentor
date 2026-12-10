// One plain answer to "why can or can't I buy right now?", shared by the Scalp and Trade screens.
import { strategyName } from './mainScreenPractice.js';

const BAD = new Set(['Server not checked', 'Real is locked', 'Switch not read', 'Needs attention', 'Not available', 'Blocked by filter']);
const cap = text => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '');
const FOOT = 'Change filters in Settings → Extra checks before a buy.';

/** tone: good (buy accepted), bad (refused, with the reason), wait (no setup yet), info (a trade is open). */
export function explainEntry({ check, status, strategy, held, buying, screenReason = '', safety = null }) {
  const view = status?.filterWhy?.[strategy];
  const rows = Array.isArray(view?.rows) ? view.rows : [];
  const context = `${held?.real || status?.money?.mode === 'REAL' ? 'Real money' : 'Practice'} · ${strategyName(strategy)}`;
  const anyOn = rows.some(row => row.on);
  const base = { rows, foot: FOOT, context };
  if (held) return { ...base, tone: 'info', chip: 'TRADE OPEN', headline: `A ${strategyName(held.strategy)} ${held.real ? 'real-money' : 'practice'} trade is open`, detail: 'Only one trade is allowed at a time. Sell it before a new buy.' };
  if (buying) return { ...base, tone: 'info', chip: 'SENDING', headline: 'Sending your buy…', detail: 'Wait for the server to confirm.' };
  if (!check.blocked) {
    const plan = check.plan;
    const size = plan ? ` ${plan.lots} ${plan.lots === 1 ? 'lot' : 'lots'} · ₹${Number(plan.premiumCost || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}.` : '';
    return { ...base, tone: 'good', chip: 'ACCEPTED', headline: anyOn ? 'All your switched-on checks pass' : 'Ready to buy. No extra checks are switched on', detail: `The setup is ready and the server will accept this buy.${size}` };
  }
  if (check.filter) return { ...base, tone: 'bad', chip: 'NOT ACCEPTED', headline: `${cap(check.filter.blockedName)} filter is blocking this buy`, detail: `${cap(check.filter.blockedText)}. A filter you switched on needs this to pass.` };
  const detail = check.why !== check.label ? check.why : (screenReason || 'The strategy has not produced a trade yet. Filters are checked once it does.');
  if (BAD.has(check.label)) return { ...base, tone: 'bad', chip: 'NOT ACCEPTED', headline: check.label, detail };
  // 13-point: the strategy has a manual setup but a hard safety check or fresh data is missing. Say which.
  if (safety && check.label === 'Waiting' && !screenReason.startsWith('Wait') && !screenReason.includes('only during')) {
    if (!safety.dataReady) return { ...base, tone: 'wait', chip: 'WAITING', headline: 'Waiting for fresh market data', detail: 'The Mentor reading is not fresh yet. The buy opens when it updates.' };
    const missing = safety.gates.filter(gate => !gate.passed);
    if (missing.length) {
      const names = missing.map(gate => gate.name).join(' and ');
      const safetyRows = safety.gates.map(gate => ({ key: 'safety-' + gate.id, name: gate.name, tag: 'SAFETY', on: true, state: gate.passed ? 'pass' : 'fail', text: gate.passed ? 'passed' : 'not passed yet' }));
      return { ...base, rows: [...safetyRows, ...rows], tone: 'wait', chip: 'WAITING', headline: 'Waiting for the safety checks', detail: `Both safety checks must pass first. ${names} ${missing.length > 1 ? 'have' : 'has'} not.` };
    }
  }
  const headline = check.label === 'Waiting' || check.label === 'Not ready' || check.label === 'Server waiting' ? 'No setup to buy yet' : check.label;
  return { ...base, tone: 'wait', chip: 'WAITING', headline, detail };
}
