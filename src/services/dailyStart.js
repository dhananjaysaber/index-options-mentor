// The start-of-day checklist. It only reads. A step is "Done" only when the
// app or the server confirms it now; anything not confirmed is never green.
import { priceView } from './serverPractice.js';

const STATE_LABEL = { done: '✓ Done', todo: 'To do', waiting: 'Waiting' };
const step = (id, title, state, note, action = null) => ({ id, title, state, label: STATE_LABEL[state], note, action });

/**
 * fyers: reply of /api/fyers/status, or null if it could not be read.
 * orders: reply of the server status, or null. ordersProblem explains why.
 * practice: server practice status, or null.
 */
export function dailySteps({ fyers, orders, ordersProblem = '', practice, now }) {
  const appConnected = fyers?.authenticated === true && fyers.verified === true;
  const first = !fyers ? step('fyers', 'Connect FYERS', 'waiting', 'The app cannot check this right now.')
    : appConnected ? step('fyers', 'Connect FYERS', 'done', 'FYERS accepted your app sign-in just now.')
    : fyers.authenticated ? step('fyers', 'Connect FYERS', 'waiting', 'You may be signed in, but FYERS could not confirm it just now. Wait a minute.', 'fyers')
    : step('fyers', 'Connect FYERS', 'todo', 'Sign in to FYERS.', 'fyers');

  const blocked = !orders ? (fyers && !fyers.authenticated ? 'Do step 1 first.' : ordersProblem || 'Waiting for your server.') : '';
  const login = orders?.tradingLogin;
  const second = !orders || !login ? step('trading', 'Connect trading account', 'waiting', blocked || 'Your server did not report this sign-in.')
    : login.ready === false ? step('trading', 'Connect trading account', 'waiting', 'The one-time server setup for this button has not been done.')
    : login.signedInToday === true && !orders.waitingForTradingLogin ? step('trading', 'Connect trading account', 'done', 'Signed in today.')
    : step('trading', 'Connect trading account', 'todo', 'Sign in to FYERS.', 'trading');

  let third;
  if (!orders || typeof orders.livePrices?.receiving !== 'boolean') third = step('prices', 'Connect live prices', 'waiting', blocked || (orders?.waitingForTradingLogin ? 'Do step 2 first, so your server can report this.' : 'Your server did not report live prices.'));
  else {
    const view = priceView({ kind: orders.livePrices.receiving ? 'on' : 'off' }, now);
    third = view.tone === 'green' ? step('prices', 'Connect live prices', 'done', 'Prices are arriving.')
      : view.tone === 'red' ? step('prices', 'Connect live prices', 'todo', 'Sign in, come back here and wait about 2 minutes. On a market holiday, no prices is normal.', 'prices')
      : step('prices', 'Connect live prices', 'waiting', 'The market is closed. You can sign in, but this turns green only when prices arrive.', 'prices');
  }

  const title = 'Check before starting';
  const auto = practice?.settings;
  const realOff = orders?.realMoneyEnabled ? 'The switch is on Paper.' : 'Real buying is OFF.';
  let fourth;
  if (!orders || orders.waitingForTradingLogin || typeof orders.realMoneyEnabled !== 'boolean') fourth = step('check', title, 'waiting', blocked || 'Finish step 2 so the server can report these switches.');
  // With the Paper / Real switch on Paper, an unlocked server starts no new real buy.
  else if (orders.realMoneyEnabled && orders.money?.mode !== 'PAPER') fourth = step('check', title, 'todo', 'Real buying is ON. Real orders can be sent. Do not start a practice test until you have checked this.', 'real');
  else if (!auto || typeof auto.mentorAutoOpen !== 'boolean' || typeof auto.scalpAutoOpen !== 'boolean') fourth = step('check', title, 'waiting', `${realOff} Server practice auto-buy could not be checked.`);
  else {
    const on = [auto.mentorAutoOpen && '13-point', auto.scalpAutoOpen && 'Scalp'].filter(Boolean);
    fourth = on.length ? step('check', title, 'todo', `${realOff} Server practice auto-buy is ON for ${on.join(' and ')}. For your first test, turn it off.`, 'practice-off')
      : step('check', title, 'done', `${realOff} Both server practice auto-buy switches are off.`);
  }
  // A held real trade or a server warning must not hide behind a finished list.
  if (orders?.attentionRequired || orders?.mayHoldTrade || orders?.exitsAllowed && orders?.positions?.some(row => row.state !== 'PREPARED')) {
    fourth = step('check', title, 'todo', 'Your server reports a real trade or a warning. Check Real money here and your FYERS positions and orders now.', 'real');
  }

  const steps = [first, second, third, fourth];
  const done = steps.filter(row => row.state === 'done').length;
  const next = steps.findIndex(row => row.state !== 'done');
  const summary = next < 0 ? 'All 4 steps are done.'
    : `${done} of 4 done. ${steps[next].state === 'todo' ? 'Next' : 'Waiting on'}: step ${next + 1}, ${steps[next].title}.`;
  return { steps, done, summary };
}
