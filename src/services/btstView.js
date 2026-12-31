// BTST: turns the server's practice status into what the page draws. Reading buys nothing. Practice only.
import { optionName } from './desktopViews.js';

const MARKING_ENDS = 9 * 60 + 35;   // the server only marks from 9:20 to 9:35 am (India time)

const minutesIST = now => {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).formatToParts(new Date(now));
  const get = type => Number(parts.find(part => part.type === type)?.value);
  return get('hour') * 60 + get('minute');
};

const markFrom = (mark, over) => {
  if (!mark) return over ? { skipped: 'No price was marked today' } : null;
  if (mark.state === 'SKIPPED') return { skipped: mark.reason || 'Skipped today' };
  return {
    name: optionName(mark.symbol).name, price: mark.price, trigger: mark.trigger, now: Number.isFinite(Number(mark.now)) ? Number(mark.now) : null,
    bought: mark.state === 'BOUGHT' && !mark.stopped, stopped: Boolean(mark.stopped), done: mark.state === 'BOUGHT'
  };
};

export function btstFrom(practiceStatus, now = Date.now()) {
  const b = practiceStatus?.btst;
  if (!b) return null;
  const over = minutesIST(now) >= MARKING_ENDS;
  return {
    lots: Number.isFinite(Number(b.lots)) ? Number(b.lots) : 1,
    lotSize: Number.isFinite(Number(b.lotSize)) ? Number(b.lotSize) : null,
    expiry: (() => { const date = b.marks?.CE?.expiry || b.marks?.PE?.expiry; const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(date || ''); return m ? 'Expiry ' + Number(m[1]) + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2]) - 1] : ''; })(),
    nifty: Number.isFinite(Number(b.nifty)) ? Number(b.nifty) : null,
    problem: b.problem || '',
    canTrade: b.canTrade !== false,
    marks: { CE: markFrom(b.marks?.CE, over), PE: markFrom(b.marks?.PE, over) },
    open: (b.open || []).map(trade => ({ ...trade, sellsAt: 'tomorrow 9:25 am' })),
    history: (b.history || []).map(trade => ({ ...trade, reason: trade.exitReason === 'BTST_STOP_HIT' ? 'stop hit' : trade.exitReason === 'BTST_MANUAL_EXIT' ? 'sold by you' : 'sold 9:25 am' }))
  };
}

const WORDS = { NO_OPEN_BTST_TRADE: 'That trade is not open any more.', INVALID_SETTINGS: 'That number of lots is not allowed (1 to 20).' };
export const btstWords = code => WORDS[code] || '';
