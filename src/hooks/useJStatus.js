// Reads the J Strategy part of the server's practice status. Reading buys nothing.
// One shared reader serves every screen and the alerts, so the server is asked once, not once per screen.
import { useCallback, useEffect, useState } from 'react';
import { practiceCall, inMarketHours } from '../services/serverPractice.js';
import { jFrom } from '../services/jView.js';
import { noRuleFrom } from '../services/noRuleView.js';
import { btstFrom } from '../services/btstView.js';

const fetcher = (url, init) => fetch(url, init);
const shared = { state: { j: null, norule: null, btst: null, problem: '', at: 0 }, listeners: new Set(), timer: 0, running: false };

async function look() {
  window.clearTimeout(shared.timer);
  if (document.visibilityState === 'visible') {
    try {
      const data = await practiceCall(fetcher, 'practice-status', {});
      shared.state = { j: jFrom(data.practiceStatus), norule: noRuleFrom(data.practiceStatus), btst: btstFrom(data.practiceStatus), problem: '', at: Date.now() };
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

export default function useJStatus() {
  const [state, setState] = useState(shared.state);
  const [busy, setBusy] = useState({});
  const [note, setNote] = useState('');
  useEffect(() => { setState(shared.state); return subscribe(setState); }, []);

  // Sells the trade. It stays on screen until the server shows it closed.
  const sell = useCallback(async trade => {
    setBusy(old => ({ ...old, [trade.id]: true })); setNote('');
    try { await practiceCall(fetcher, 'practice-exit', { entryId: trade.id }); setNote('Sell sent. It stays here until the server shows it closed.'); }
    catch (failure) { setNote('The sale was not confirmed. ' + failure.message); }
    setBusy(old => ({ ...old, [trade.id]: false })); void look();
  }, []);

  const setAuto = useCallback(async on => {
    setNote('');
    try { await practiceCall(fetcher, 'practice-settings', { settings: { jAutoOpen: Boolean(on) } }); }
    catch (failure) { setNote('Not saved. ' + failure.message); }
    void look();
  }, []);
  return { ...state, busy, note, sell, setAuto, refresh: look };
}
