// Reads the Spread part of the server's practice status. Reading buys nothing.
// One shared reader serves every screen and the alerts, so the server is asked once, not once per screen.
import { useCallback, useEffect, useState } from 'react';
import { practiceCall, inMarketHours, createPracticeBuy } from '../services/serverPractice.js';
import { spreadFrom } from '../services/spreadView.js';

const fetcher = (url, init) => fetch(url, init);
const tapBuy = createPracticeBuy({ fetcher });
const shared = { state: { spread: null, problem: '', at: 0 }, listeners: new Set(), timer: 0, running: false };

async function look() {
  window.clearTimeout(shared.timer);
  if (document.visibilityState === 'visible') {
    try {
      const data = await practiceCall(fetcher, 'practice-status', {});
      shared.state = { spread: spreadFrom(data.practiceStatus), problem: '', at: Date.now() };
    } catch (failure) { shared.state = { ...shared.state, problem: failure.message }; }
    shared.listeners.forEach(listener => listener(shared.state));
  }
  if (shared.running) shared.timer = window.setTimeout(look, inMarketHours(Date.now()) ? 4000 : 15000);
}
const wake = () => { if (shared.running) void look(); };

function subscribe(listener) {
  shared.listeners.add(listener);
  if (!shared.running) { shared.running = true; document.addEventListener('visibilitychange', wake); void look(); }
  return () => {
    shared.listeners.delete(listener);
    if (!shared.listeners.size) { shared.running = false; window.clearTimeout(shared.timer); document.removeEventListener('visibilitychange', wake); }
  };
}

export default function useSpreadStatus() {
  const [state, setState] = useState(shared.state);
  const [busy, setBusy] = useState({});
  const [note, setNote] = useState('');
  useEffect(() => { setState(shared.state); return subscribe(setState); }, []);

  // Sells both legs together. It stays on screen until the server shows it closed.
  const sell = useCallback(async trade => {
    setBusy(old => ({ ...old, [trade.id]: true })); setNote('');
    try { await practiceCall(fetcher, 'practice-exit', { entryId: trade.id }); setNote('Sell sent for both legs. It stays here until the server shows it closed.'); }
    catch (failure) { setNote('The sale was not confirmed. ' + failure.message); }
    setBusy(old => ({ ...old, [trade.id]: false })); void look();
  }, []);

  const setAuto = useCallback(async on => {
    setNote('');
    try { await practiceCall(fetcher, 'practice-settings', { settings: { spreadAutoOpen: Boolean(on) } }); }
    catch (failure) { setNote('Not saved. ' + failure.message); }
    void look();
  }, []);

  // One limit at a time. The new number shows at once and is confirmed by the next reading; a refusal puts the old one back.
  const setLimit = useCallback(async (key, value) => {
    setNote('');
    if (shared.state.spread) {
      shared.state = { ...shared.state, spread: { ...shared.state.spread, settings: { ...shared.state.spread.settings, [key]: value } } };
      shared.listeners.forEach(listener => listener(shared.state));
    }
    try { await practiceCall(fetcher, 'practice-settings', { settings: { [key]: value } }); }
    catch (failure) { setNote('Not saved. ' + failure.message); }
    void look();
  }, []);

  // One tap, one practice spread. The server checks every rule again and uses its own live prices.
  const take = useCallback(async proposal => {
    setBusy(old => ({ ...old, take: true })); setNote('');
    const result = await tapBuy('SPREAD', { symbol: proposal.buy.symbol, quantity: proposal.quantity, buyPrice: proposal.debit }, shared.state.spread?.settings?.spreadRiskPerTrade || 3200);
    if (result.kind === 'done' || result.kind === 'warning') setNote('Practice spread bought. Both legs are being tracked below.');
    else if (result.kind !== 'ignored') setNote(result.message);
    setBusy(old => ({ ...old, take: false })); void look();
  }, []);
  return { ...state, busy, note, sell, setAuto, setLimit, take, refresh: look };
}
