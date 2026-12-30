// Server practice and the live price sign-in. Practice uses only "practice-"
// requests, so nothing in this file can ask the server for a real order.
import { AFTER_TAP_PAUSE_MS, plainReason } from './oneTapBuy.js';

const PRICE_LOGIN = /^https:\/\/(api-t1|api)\.fyers\.in\/api\/v\d\/generate-authcode\?/;

const MESSAGES = {
  APP_SIGN_IN_REQUIRED: 'Sign in to the app again.',
  FYERS_SESSION_REQUIRED: 'Tap Connect FYERS in the app first, then try again.',
  FYERS_ACCOUNT_NOT_VERIFIED: 'Your FYERS login could not be checked. Connect FYERS again.',
  ACCOUNT_DOES_NOT_MATCH_AWS: 'This FYERS login does not match the account saved on your server.',
  TRADING_LOGIN_NEEDED: 'Tap Connect trading account first. Practice uses it only to read market information.',
  PRACTICE_NOT_AVAILABLE: 'Server practice is not running on your server.',
  PRICE_SIGN_IN_NOT_AVAILABLE: 'The live price sign-in is not available on your server.',
  PRICE_SIGN_IN_SERVICE_NOT_REACHABLE: 'Your server’s price service could not be reached. Nothing was opened.',
  PRICE_SIGN_IN_SERVICE_REFUSED: 'Your server would not start a sign-in. One may already be waiting. Wait a few minutes, then try again. Nothing was opened.',
  OUTSIDE_TRADING_WINDOW: 'It is outside the time you allow for new trades.',
  SPREAD_PAIR_ALREADY_OPEN: 'This strike pair is already open · another opens when a different pair is ready',
  SPREAD_ALREADY_OPEN: 'A spread is already open.',
  DAILY_LOSS_LIMIT_REACHED: 'The daily loss limit is reached, so no new spread is bought today.',
  NO_TRADE_PROPOSED: 'There is no trade to take right now. The checks are not all passing.',
  REWARD_RISK_TOO_LOW: 'No pair of strikes pays the reward you asked for at the live prices.',
  RISK_BUDGET_TOO_SMALL: 'One lot costs more than your risk limit.',
  NO_FLIPS_LEFT: 'No flips are left today.',
  SAME_SIDE_PAUSE: 'The same spread was closed a few minutes ago. A short pause is kept.',
  TRADE_CHANGED_LOOK_AGAIN: 'The proposal changed. Look at the new one and try again.',
  PRICE_MOVED_REFRESH_PLAN: 'The price moved. Look at the new proposal and try again.',
  PRICE_NOT_AVAILABLE: 'Live prices for the two legs are not fresh enough. Nothing was bought.',
  PRICE_SIGN_IN_ANSWER_NOT_RECOGNISED: 'Your server’s sign-in link was not recognised, so nothing was opened.'
};
export const OLD_SERVER = 'This did not work. If your server has not had the update for this yet, that is expected.';

export async function serverCall(fetcher, action, body) {
  const read = action === 'status';
  let response, data;
  try {
    response = await fetcher('/api/orders/' + action, read ? {} : { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-iom-action': 'live-orders' }, body: JSON.stringify(body) });
    data = await response.json();
  } catch { throw new Error('Your server could not be reached. Check your connection and try again.'); }
  if (!response.ok) {
    const failure = new Error(MESSAGES[data?.reason] || MESSAGES[data?.error] || (data?.reason ? plainReason(data.reason) : OLD_SERVER));
    failure.code = data?.reason || data?.error || '';
    throw failure;
  }
  return data;
}

export async function practiceCall(fetcher, action, body) {
  if (!action.startsWith('practice-')) throw new Error('Only practice requests are allowed here.');
  const data = await serverCall(fetcher, action, body);
  if (data?.practice !== true) throw new Error(OLD_SERVER);
  return data;
}

// Weekdays 9:15 to 3:30 India time. Market holidays are not known here.
export function inMarketHours(now) {
  const india = new Date(now + 330 * 60000);
  const minute = india.getUTCHours() * 60 + india.getUTCMinutes();
  return india.getUTCDay() >= 1 && india.getUTCDay() <= 5 && minute >= 555 && minute < 930;
}

// What the live price box shows. Green only while a fresh NIFTY price is arriving.
export function priceView(state, now) {
  if (state.kind === 'checking') return { tone: 'grey', badge: 'Checking…', button: 'Checking…', disabled: true, steps: ['Wait a few seconds.'] };
  if (state.kind === 'old') return { tone: 'amber', badge: 'Server update needed', button: 'Connect live prices', disabled: true, steps: ['Your server cannot report this yet. It needs the update for this button.'] };
  if (state.kind === 'unknown') return { tone: 'amber', badge: 'Cannot check', button: 'Connect live prices', disabled: false, steps: [state.message, 'This does not tell you whether prices are connected.'] };
  if (state.kind === 'on') return { tone: 'green', badge: '🟢 Connected', button: '✓ Live prices connected', disabled: true, steps: ['Prices are arriving. You do not need to tap anything.'] };
  if (inMarketHours(now)) return { tone: 'red', badge: '🔴 Not connected', button: 'Tap to connect live prices', disabled: false, steps: [
    'Tap the red button.', 'Sign in on the FYERS page.', 'Come back to this app and wait about 2 minutes. Do not tap again while waiting.', 'This turns green when prices arrive. If today is a market holiday, red is normal.'] };
  return { tone: 'grey', badge: '⚪ Market closed', button: 'Connect live prices', disabled: false, steps: [
    'No prices are arriving. This is normal while the market is closed.', 'Green cannot be shown until prices arrive, even if you have signed in.', 'On the next market day, check again after 9:15 am.'] };
}

/** The FYERS page to open for live prices. Anything that is not FYERS is refused. */
export async function startPriceLogin(fetcher) {
  const data = await serverCall(fetcher, 'prices-login', {});
  if (typeof data?.priceLoginUrl !== 'string' || !PRICE_LOGIN.test(data.priceLoginUrl)) throw new Error(MESSAGES.PRICE_SIGN_IN_ANSWER_NOT_RECOGNISED);
  return data.priceLoginUrl;
}

const UNCLEAR = { kind: 'unclear', message: 'The practice trade status is unclear. Check the practice trades below. No real order was sent.' };

function describe(order = {}) {
  if (order.duplicate && order.state === 'NOT_SENT') return { kind: 'refused', message: 'Nothing was bought for that tap.' };
  const text = {
    MANAGING: ['done', 'Practice buy filled. The practice stop is in place.'],
    PROTECTING: ['warning', 'Practice buy filled, but the practice stop is not in place yet.'],
    NO_FILL: ['refused', 'The practice buy was not filled. Nothing was bought.'],
    CLOSED: ['done', 'This practice trade has already closed. See the Journal.'],
    EXITING: ['warning', 'This practice trade is being sold.'],
    UNCLEAR: ['unclear', UNCLEAR.message]
  }[order.state] || ['waiting', 'Practice buy waiting. It is not filled yet.'];
  return { kind: text[0], message: text[1] };
}

// One tap, one practice buy: the same protection against repeats as the real button.
export function createPracticeBuy({ fetcher, uuid = () => crypto.randomUUID(), now = Date.now }) {
  const sending = new Set(), quietUntil = {}, unanswered = {};
  return async function tap(strategy, shown, tradeAmount, onSend = () => {}) {
    if (sending.has(strategy) || now() < (quietUntil[strategy] || 0)) return { kind: 'ignored' };
    sending.add(strategy);
    try {
      onSend();
      const key = [shown.symbol, shown.quantity].join('|');
      if (unanswered[strategy]?.key !== key) unanswered[strategy] = { key, id: uuid() };
      let result;
      try {
        const data = await practiceCall(fetcher, 'practice-buy', { intentId: unanswered[strategy].id, strategy, symbol: shown.symbol, quantity: shown.quantity, maxPrice: shown.buyPrice, tradeAmount });
        result = data.order ? describe(data.order) : UNCLEAR;
      } catch (failure) {
        // A reason code means a check stopped it before any practice order was made.
        result = /^[A-Z_]{3,60}$/.test(failure.code || '') && !/UNAVAILABLE_CHECK|NOT_ACCEPTED/.test(failure.code)
          ? { kind: 'refused', message: 'Practice buy refused: ' + (MESSAGES[failure.code] || plainReason(failure.code)) } : UNCLEAR;
      }
      if (result.kind !== 'unclear') delete unanswered[strategy];
      return result;
    } finally {
      sending.delete(strategy);
      quietUntil[strategy] = now() + AFTER_TAP_PAUSE_MS;
    }
  };
}
