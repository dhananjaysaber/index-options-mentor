// Reads the Spread part of the server's practice status. Reading buys nothing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { practiceCall, inMarketHours } from '../services/serverPractice.js';
import { spreadFrom } from '../services/spreadView.js';

const fetcher = (url, init) => fetch(url, init);

export default function useSpreadStatus() {
  const [state, setState] = useState({ spread: null, problem: '', at: 0 });
  const [busy, setBusy] = useState({});
  const [note, setNote] = useState('');
  const look = useRef(() => {});
  useEffect(() => {
    let live = true, timer;
    async function run() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try {
          const data = await practiceCall(fetcher, 'practice-status', {});
          if (live) setState({ spread: spreadFrom(data.practiceStatus), problem: '', at: Date.now() });
        } catch (failure) { if (live) setState(old => ({ ...old, problem: failure.message })); }
      }
      if (live) timer = window.setTimeout(run, inMarketHours(Date.now()) ? 4000 : 15000);
    }
    look.current = run; void run();
    document.addEventListener('visibilitychange', run);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', run); };
  }, []);

  // Sells both legs together. It stays on screen until the server shows it closed.
  const sell = useCallback(async trade => {
    setBusy(old => ({ ...old, [trade.id]: true })); setNote('');
    try { await practiceCall(fetcher, 'practice-exit', { entryId: trade.id }); setNote('Sell sent for both legs. It stays here until the server shows it closed.'); }
    catch (failure) { setNote('The sale was not confirmed. ' + failure.message); }
    setBusy(old => ({ ...old, [trade.id]: false })); void look.current();
  }, []);

  const setAuto = useCallback(async on => {
    setNote('');
    try { await practiceCall(fetcher, 'practice-settings', { settings: { spreadAutoOpen: Boolean(on) } }); }
    catch (failure) { setNote('Not saved. ' + failure.message); }
    void look.current();
  }, []);
  return { ...state, busy, note, sell, setAuto, refresh: () => look.current() };
}
