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
