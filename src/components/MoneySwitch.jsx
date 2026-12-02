import { useState } from 'react';

/** The Paper / Real switch. It shows only what your server reports. */
export default function MoneySwitch({ server }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const status = server.status;
  const money = status?.money;
  if (!status) return <section className="fyers-ref-card money-switch" aria-label="Paper or real money"><p role="status">{server.problem || 'Checking the Paper / Real switch…'}</p></section>;
  if (!money) return <section className="fyers-ref-card money-switch" aria-label="Paper or real money"><p>Paper only. The Paper / Real switch needs the server update.</p></section>;
  const mode = money.mode;
  const autos = [status.settings?.mentorAutoOpen && '13-point', status.settings?.scalpAutoOpen && 'Scalp'].filter(Boolean);

  async function choose(value) {
    setBusy(true); setProblem(''); setAsking(false);
    setProblem(await server.choose(value));
    setBusy(false);
  }

  return <section className={`fyers-ref-card money-switch ${mode === 'REAL' ? 'is-real' : 'is-paper'}`} aria-label="Paper or real money">
    <div className="money-switch-buttons" role="group" aria-label="Choose Paper or Real">
      <button type="button" aria-pressed={mode === 'PAPER'} disabled={busy} onClick={() => choose('PAPER')}>Paper</button>
      <button type="button" aria-pressed={mode === 'REAL'} disabled={busy || mode !== 'PAPER' || !money.realAvailable} onClick={() => { setProblem(''); setAsking(true); }}>Real</button>
    </div>
    <p role="status">{busy ? 'Waiting for your server…'
      : mode === 'REAL' ? `REAL MONEY. Buy sends a real order to FYERS. Real automatic buying: ${autos.length ? `ON for ${autos.join(' and ')}` : 'off'}. Goes back to Paper tomorrow.`
        : mode === 'PAPER' ? `Paper money. No new order goes to FYERS.${money.realAvailable ? '' : ' Real is locked on your server.'}`
          : 'The switch could not be read. Nothing new can be bought. Tap Paper to reset it.'}</p>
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
