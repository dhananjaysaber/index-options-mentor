import { useEffect, useRef, useState } from 'react';

/** The Paper / Real switch. It shows only what your server reports. */
export default function MoneySwitch({ server, showLock = false }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const realButton = useRef(null);
  // Escape cancels the question and returns to the Real button.
  useEffect(() => {
    if (!asking) return undefined;
    const key = event => { if (event.key === 'Escape') { setAsking(false); realButton.current?.focus(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [asking]);
  const status = server.status;
  const money = status?.money;
  if (!status) return <section className="fyers-ref-card money-switch" aria-label="Paper or real money"><p role="status">{server.problem || 'Checking the Paper / Real switch…'}</p></section>;
  if (!money) return <section className="fyers-ref-card money-switch" aria-label="Paper or real money"><p>Paper only. The Paper / Real switch needs the server update.</p></section>;
  const mode = money.mode;
  const autos = [status.settings?.mentorAutoOpen && '13-point', status.settings?.scalpAutoOpen && 'Scalp'].filter(Boolean);

  async function allow(value) {
    setBusy(true); setProblem(''); setAsking(false);
    setProblem(await server.allow(value));
    setBusy(false);
  }
  async function choose(value) {
    setBusy(true); setProblem(''); setAsking(false);
    setProblem(await server.choose(value));
    setBusy(false);
  }

  return <section className={`fyers-ref-card money-switch ${mode === 'REAL' ? 'is-real' : 'is-paper'}`} aria-label="Paper or real money">
    <div className="money-switch-buttons" role="group" aria-label="Choose Paper or Real">
      <button type="button" aria-pressed={mode === 'PAPER'} disabled={busy} onClick={() => choose('PAPER')}>Paper</button>
      <button type="button" ref={realButton} aria-pressed={mode === 'REAL'} disabled={busy || mode !== 'PAPER' || !money.realAvailable} onClick={() => { setProblem(''); setAsking(true); }}>Real</button>
    </div>
    <p role="status">{busy ? 'Waiting for your server…'
      : mode === 'REAL' ? `REAL MONEY. Buy sends a real order to FYERS. Real automatic buying: ${autos.length ? `ON for ${autos.join(' and ')}` : 'off'}. Goes back to Paper tomorrow.`
        : mode === 'PAPER' ? `Paper money. No new order goes to FYERS.${money.realAvailable ? '' : money.canAllow ? ' Real is locked. Tap Allow real money in Settings.' : ' Real is locked on your server.'}`
          : 'The switch could not be read. Nothing new can be bought. Tap Paper to reset it.'}</p>
    {showLock && money.canAllow && <div className={`money-switch-lock ${money.allowedToday ? 'is-open' : ''}`} aria-label="Allow real money">
      <p role="status"><b>{money.allowedToday ? 'Real money is allowed for today.' : 'Real money is locked.'}</b> {money.allowedToday ? 'Real buys can go to FYERS once you pick Real. It locks itself at midnight India time.' : 'Tap Allow real money to let real buys go to FYERS today. It locks itself again at midnight India time.'}</p>
      {money.allowedToday
        ? <button type="button" disabled={busy} onClick={() => allow(false)}>Lock real money</button>
        : <button type="button" className="money-switch-yes" disabled={busy} onClick={() => allow(true)}>Allow real money</button>}
    </div>}
    {mode !== 'REAL' && money.realOpen && <p className="money-switch-warning" role="alert">A real trade is still open. Your server still manages it with real orders.</p>}
    {asking && mode !== 'REAL' && <div className="money-switch-ask" role="alertdialog" aria-label="Confirm real money">
      <p>Use real money? Your Buy taps will send real orders. Real automatic buying starts off.</p>
      <button type="button" className="money-switch-yes" disabled={busy} onClick={() => choose('REAL')}>Yes, use real money</button>
      <button type="button" disabled={busy} onClick={() => setAsking(false)}>Stay on Paper</button>
    </div>}
    {status.partSales?.length > 0 && <p className="money-switch-warning" role="alert">Part of a real trade was sold outside the app. Check Settings → Real money and FYERS now.</p>}
    {mode !== 'REAL' && status.realAttention && <p className="money-switch-warning" role="alert">A real trade needs attention. Check FYERS now.</p>}
    {problem && <p className="money-switch-warning" role="alert">{problem}</p>}
  </section>;
}
