// The one Paper / Real switch. Your server keeps it and enforces it: a Paper buy is
// refused while the server is on Real, and a real buy while it is on Paper. The app
// only shows the server's answer and sends the matching request.
import { practiceCall, serverCall } from './serverPractice.js';

export const isReal = money => money?.mode === 'REAL';

const tagged = (rows, real) => (Array.isArray(rows) ? rows : []).map(row => ({ ...row, real }));

/** One picture of both kinds of trade, from the server's own two reports. */
export function combine(practice, real) {
  const money = real?.money || practice.money;
  const onReal = isReal(money);
  // On Real, a missing real report must never be filled in from practice.
  if (onReal && !real) throw new Error('Your server did not report the real-money side. Nothing can be bought.');
  const side = onReal ? real : practice;
  return {
    ...practice, money, settings: side.settings, attentionRequired: side.attentionRequired,
    // What the buy will be judged by must come from the money that will buy.
    fundsShort: onReal ? real?.fundsShort || {} : {},
    filterWhy: side.filterWhy ?? practice.filterWhy, entryWhy: side.entryWhy ?? practice.entryWhy,
    positions: [...tagged(real?.positions, true).filter(row => row.state !== 'PREPARED'), ...tagged(practice.positions, false)],
    closedToday: [...tagged(real?.closedToday, true), ...tagged(practice.closedToday, false)],
    realAttention: real?.attentionRequired || null, partSales: real?.partSales || []
  };
}

/** The real side is read only when it can matter: on Real, unlocked, or holding a trade. */
export async function readTrading(fetcher) {
  const practice = (await practiceCall(fetcher, 'practice-status', {})).practiceStatus;
  const money = practice.money;
  const real = money && (isReal(money) || money.realAvailable || money.realOpen) ? await serverCall(fetcher, 'status') : null;
  return combine(practice, real);
}

export async function previewFor(fetcher, real, tradeAmount) {
  const data = real ? await serverCall(fetcher, 'preview', { tradeAmount }) : await practiceCall(fetcher, 'practice-preview', { tradeAmount });
  return data.preview.trades;
}

/** A sale goes to whichever money bought the trade, whatever the switch says now. */
export function sellTrade(fetcher, trade) {
  return trade.real ? serverCall(fetcher, 'exit', { entryId: trade.id }) : practiceCall(fetcher, 'practice-exit', { entryId: trade.id });
}

export async function chooseMoney(fetcher, mode) {
  const data = await serverCall(fetcher, 'money-mode', { mode });
  if (data?.money?.mode !== mode) throw new Error('The change was not confirmed. Check the switch again.');
  return data.money;
}

// The owner's "Allow real money" button. The server opens real buying for today only.
export async function allowReal(fetcher, allow) {
  const data = await serverCall(fetcher, 'real-money-allow', { allow });
  if (data?.money?.allowedToday !== allow) throw new Error('The change was not confirmed. Check Settings again.');
  return data.money;
}

export const MONEY_CHANGED = 'iom-money-changed';
