// The Trade, Scalp and Positions screens use your server's trades, so one record decides
// what is open. The server's Paper / Real switch decides which money a new buy uses.
import { useEffect, useRef, useState } from 'react';
import { createPracticeBuy, inMarketHours } from '../services/serverPractice.js';
import { createOneTapBuy } from '../services/oneTapBuy.js';
import { chooseMoney, isReal, MONEY_CHANGED, previewFor, readTrading, sellTrade } from '../services/moneyMode.js';
import { amountFor } from '../services/modeAmounts.js';
import { buyBlock, openTrades, tradeFor } from '../services/mainScreenPractice.js';

const fetcher = (url, init) => fetch(url, init);

export function useServerPractice(settings, appTradeOpen) {
  const [read, setRead] = useState({ status: null, statusAt: 0, preview: null, previewAt: 0, problem: '' });
  const [messages, setMessages] = useState({});
  const [pending, setPending] = useState({});
  const tapBuy = useRef(null);
  const tapReal = useRef(null);
  const lookNow = useRef(() => {});
  // A reading asked for before the last tap is out of date and is thrown away.
  const tappedAt = useRef(0);
  if (!tapBuy.current) tapBuy.current = createPracticeBuy({ fetcher });
  if (!tapReal.current) tapReal.current = createOneTapBuy({ fetcher });
  const chosen = Boolean(settings.tradeAmountChosen);
  // The amount saved for the money the server is on now: Practice and Real keep their own.
  const saved = amountFor(settings, isReal(read.status?.money));

  // Reading status and prices saves nothing and buys nothing.
  useEffect(() => {
    let live = true, timer, asking = false, again = false;
    async function look() {
      window.clearTimeout(timer);
      if (asking) { again = true; return; }
      if (document.visibilityState === 'visible') {
        asking = true;
        try {
          const askedAt = Date.now();
          const status = await readTrading(fetcher);
          const real = isReal(status.money);
          const outdated = () => !live || askedAt <= tappedAt.current;
          if (!outdated()) setRead(old => ({ ...old, status, statusAt: askedAt, problem: '' }));
          const amount = chosen ? saved : Number(status.settings.tradeAmount);
          // No price is needed while a trade is open: no second buy is allowed.
          let preview = null; const previewAt = Date.now();
          if (!status.positions.length && amount > 0 && inMarketHours(previewAt)) {
            try { preview = { amount, real, trades: await previewFor(fetcher, real, amount) }; }
            catch (failure) { preview = { amount, real, problem: failure.message, trades: {} }; }
          }
          if (!outdated()) setRead(old => ({ ...old, preview, previewAt }));
        } catch (failure) { if (live) setRead({ status: null, statusAt: 0, preview: null, previewAt: 0, problem: failure.message }); }
        asking = false;
      }
      // Outside market hours nothing can be bought, so it asks less often.
      const wait = again ? 0 : inMarketHours(Date.now()) ? 4000 : 12000;
      again = false;
      if (live) timer = window.setTimeout(look, wait);
    }
    lookNow.current = look;
    void look();
    // The switch was changed in Settings: read again at once.
    const changed = () => { tappedAt.current = Date.now(); setRead(old => ({ ...old, preview: null, previewAt: 0, statusAt: 0 })); void look(); };
    document.addEventListener('visibilitychange', look);
    window.addEventListener(MONEY_CHANGED, changed);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); window.removeEventListener(MONEY_CHANGED, changed); };
  }, [saved, chosen]);

  const say = (strategy, message) => setMessages(old => ({ ...old, [strategy]: message }));

  // When the server stops showing a trade, replace the old "filled" or "sell sent" note.
  const heldBefore = useRef({});
  useEffect(() => {
    if (!read.status) return;
    for (const strategy of ['CORE', 'SCALP', 'J']) {
      const held = tradeFor(openTrades(read.status), strategy);
      const before = heldBefore.current[strategy];
      if (before && !held) say(strategy, { kind: 'done', message: before.real ? 'The real trade has closed. Check FYERS and the Journal.' : 'The practice trade has closed. See the Journal.' });
      heldBefore.current[strategy] = held;
      // An old "closed" note must not sit under the buttons while a trade is open.
      if (!held && openTrades(read.status).length) setMessages(old => old[strategy]?.kind === 'done' ? { ...old, [strategy]: null } : old);
    }
  }, [read.status]);

  async function buy(strategy, screen) {
    const block = buyBlock({ ...read, now: Date.now(), appTradeOpen, strategy, screen, chosen, saved });
    if (block.blocked) return;
    // The same reading gave the price and the money, and the server checks the money again.
    const result = await (block.real ? tapReal : tapBuy).current(strategy, block.plan, block.amount, () => {
      setPending(old => ({ ...old, [strategy]: 'buy' }));
      say(strategy, { kind: 'sending', message: block.real ? 'Sending your REAL MONEY buy…' : 'Sending your practice buy…' });
    });
    if (result.kind === 'ignored') return;
    // What was read before the tap is now out of date: wait for a new reading.
    tappedAt.current = Date.now();
    setRead(old => ({ ...old, preview: null, previewAt: 0, statusAt: 0 }));
    say(strategy, result);
    setPending(old => ({ ...old, [strategy]: '' }));
    void lookNow.current();
  }

  async function sell(trade) {
    const strategy = trade.strategy;
    if (pending[strategy] === 'sell') return;
    setPending(old => ({ ...old, [strategy]: 'sell' }));
    try {
      await sellTrade(fetcher, trade);
      say(strategy, { kind: 'waiting', message: `${trade.real ? 'Real' : 'Practice'} sell sent. The trade stays here until the server shows it closed.` });
    } catch (failure) { say(strategy, { kind: 'unclear', message: trade.real ? 'The real sale was NOT confirmed. Check your FYERS orders now.' : 'The practice sale was not confirmed. ' + failure.message }); }
    setPending(old => ({ ...old, [strategy]: '' }));
    void lookNow.current();
  }

  /** Returns '' once the server confirms the change, otherwise why it did not happen. */
  async function choose(mode) {
    let problem = '';
    try { await chooseMoney(fetcher, mode); }
    catch (failure) { problem = failure.message; }
    tappedAt.current = Date.now();
    setRead(old => ({ ...old, preview: null, previewAt: 0, statusAt: 0 }));
    setMessages({});
    void lookNow.current();
    return problem;
  }

  return {
    real: isReal(read.status?.money), choose,
    status: read.status, problem: read.problem, messages, pending,
    trades: openTrades(read.status),
    check: (strategy, screen) => buyBlock({ ...read, now: Date.now(), appTradeOpen, strategy, screen, chosen, saved }),
    buy, sell, refresh: () => lookNow.current()
  };
}
