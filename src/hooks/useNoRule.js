// The No Rule page's data: the server's practice status (shared with every screen, so the server is asked once),
// its own all-days history (asked slowly), and buy and sell. Everything here is practice only.
import { useCallback, useEffect, useRef, useState } from 'react';
import useJStatus from './useJStatus.js';
import { createPracticeBuy, practiceCall } from '../services/serverPractice.js';

const fetcher = (url, init) => fetch(url, init);
const HISTORY_MS = 60000;

export default function useNoRule(tradeAmount) {
  const { norule, problem, busy, sell, refresh } = useJStatus();
  const [history, setHistory] = useState([]);
  const [buying, setBuying] = useState(false);
  const [message, setMessage] = useState('');
  const tap = useRef(null);
  if (!tap.current) tap.current = createPracticeBuy({ fetcher });

  const loadHistory = useCallback(async () => {
    try { const data = await practiceCall(fetcher, 'practice-norule-history', {}); setHistory(Array.isArray(data.history) ? data.history : []); } catch { /* keeps the last list */ }
  }, []);
  useEffect(() => {
    void loadHistory();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadHistory(); }, HISTORY_MS);
    return () => window.clearInterval(timer);
  }, [loadHistory]);

  const buy = useCallback(async side => {
    const pick = norule?.contracts?.[side];
    if (!pick) { setMessage('No price yet for that side. Wait a few seconds.'); return; }
    setMessage('');
    const result = await tap.current('NORULE', { symbol: pick.symbol, quantity: pick.quantity, buyPrice: pick.price }, Number(tradeAmount), () => setBuying(true));
    setBuying(false);
    if (result.kind === 'ignored') return;
    setMessage(result.kind === 'done' ? 'Practice trade opened. Sell it from its card when you decide.' : result.message);
    void refresh();
  }, [norule, tradeAmount, refresh]);

  const sellOne = useCallback(async trade => { await sell(trade); void loadHistory(); }, [sell, loadHistory]);
  return { norule, problem, busy, buying, message, history, buy, sell: sellOne };
}
