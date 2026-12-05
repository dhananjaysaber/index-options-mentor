import { useEffect, useState } from 'react';
import MoneySwitch from './MoneySwitch.jsx';
import { allowReal, chooseMoney, MONEY_CHANGED, readTrading } from '../services/moneyMode.js';

const fetcher = (url, init) => fetch(url, init);

/** The same switch in Settings. It reads your server itself and changes only the switch. */
export default function SettingsMoneySwitch({ hero = false, seg = false }) {
  const [read, setRead] = useState({ status: null, problem: '' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true, timer;
    async function look() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try { const status = await readTrading(fetcher); if (live) setRead({ status, problem: '' }); }
        catch (failure) { if (live) setRead({ status: null, problem: failure.message }); }
      }
      if (live) timer = window.setTimeout(look, 5000);
    }
    void look();
    return () => { live = false; window.clearTimeout(timer); };
  }, [round]);

  async function choose(mode) {
    let problem = '';
    try { await chooseMoney(fetcher, mode); }
    catch (failure) { problem = failure.message; }
    window.dispatchEvent(new Event(MONEY_CHANGED));
    setRound(value => value + 1);
    return problem;
  }
  async function allow(value) {
    let problem = '';
    try { await allowReal(fetcher, value); }
    catch (failure) { problem = failure.message; }
    window.dispatchEvent(new Event(MONEY_CHANGED));
    setRound(value => value + 1);
    return problem;
  }
  return <MoneySwitch server={{ ...read, choose, allow }} hero={hero} seg={seg} />;
}
