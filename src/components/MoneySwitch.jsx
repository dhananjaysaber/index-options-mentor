import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './MoneyToggle.css';
import './ModeModal.css';

/** One Real money toggle. It shows only what your server reports. */
export default function MoneySwitch({ server, hero = false, seg = false }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const toggle = useRef(null);
  useEffect(() => {
    if (!asking) return undefined;
    const key = event => { if (event.key === 'Escape') { setAsking(false); toggle.current?.focus(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [asking]);
  const status = server.status;
  const money = status?.money;
  const cls = `ms${hero ? ' ms-hero' : ''}`;
  if (!status) return <section className={cls} aria-label="Real money"><p role="status">{server.problem || 'Checking real money…'}</p></section>;
  if (!money) return <section className={cls} aria-label="Real money"><p>Real money needs the server update.</p></section>;
  const on = money.mode === 'REAL';
  const unreadable = money.mode !== 'REAL' && money.mode !== 'PAPER';
  const autos = [status.settings?.mentorAutoOpen && '13-point', status.settings?.scalpAutoOpen && 'Scalp', status.settings?.jAutoOpen && 'J Strategy'].filter(Boolean);
  const cannot = !on && !money.canAllow && !money.realAvailable;

  async function turnOn() {
    setBusy(true); setProblem(''); setAsking(false);
    let failure = '';
    if (!money.allowedToday) failure = await server.allow(true);
    if (!failure) failure = await server.choose('REAL');
    setProblem(failure);
    setBusy(false); window.dispatchEvent(new Event('iom-settings-changed'));
  }
  async function turnOff() {
    setBusy(true); setProblem('');
    setProblem(await server.allow(false));
    setBusy(false); window.dispatchEvent(new Event('iom-settings-changed'));
  }
  const press = () => { if (busy) return; if (on) void turnOff(); else { setProblem(''); setAsking(true); } };

  if (seg) return <div className={`ms-seg ${on ? 'is-real' : 'is-off'}`} role="group" aria-label="Money">
    <div className="ms-seg-track">
      <button type="button" className={!on ? 'is-on' : ''} aria-pressed={!on} disabled={busy} onClick={() => { if (on) void turnOff(); }}>Practice</button>
      <button type="button" className={on ? 'is-on' : ''} aria-pressed={on} disabled={busy || cannot} onClick={() => { if (!on) { setProblem(''); setAsking(true); } }}>Real</button>
    </div>
    {asking && !on && createPortal(<div className="ms-modal-back" onMouseDown={event => { if (event.target === event.currentTarget) setAsking(false); }}>
      <div className="ms-modal-card" role="alertdialog" aria-modal="true" aria-label="Turn real money on">
        <p>Turn real money ON for today?</p>
        <small>Buy taps will send real orders to FYERS until midnight tonight.</small>
        <div><button type="button" disabled={busy} onClick={() => setAsking(false)}>Cancel</button><button type="button" className="ms-yes" disabled={busy} onClick={turnOn}>Turn ON</button></div>
      </div></div>, document.getElementById('root') || document.body)}
    {problem && <p className="ms-warn" role="alert">{problem}</p>}
  </div>;
  return <section className={`${cls} ${on ? 'is-real' : 'is-off'}`} aria-label="Real money">
    <div className="ms-row">
      <div className="ms-text">
        <strong>Real money</strong>
        <p role="status">{busy ? 'Waiting for your server…'
          : unreadable ? 'The switch could not be read. Nothing new can be bought. Turn it off to reset.'
            : on ? `ON. Buy sends a real order to FYERS. Real automatic buying: ${autos.length ? autos.join(' and ') : 'off'}. It switches itself off at midnight tonight, India time.`
              : cannot ? 'Off. Real money is locked on your server.'
                : hero ? 'Off. No real order can be sent. Switch on to allow real buys until midnight tonight, India time. It switches itself off every night.' : ''}</p>
      </div>
      <button type="button" ref={toggle} role="switch" aria-checked={on} aria-label="Real money" className="ms-switch" disabled={busy || cannot} onClick={press}><i /></button>
    </div>
    {money.realOpen && !on && <p className="ms-warn" role="alert">A real trade is still open. Your server still manages it with real orders.</p>}
    {asking && !on && <div className="ms-ask" role="alertdialog" aria-label="Turn real money on">
      <p>Turn real money ON for today?</p>
      <small>Buy taps will send real orders to FYERS until midnight tonight. Real automatic buying stays as you set it in Auto-buy and filters.</small>
      <div><button type="button" disabled={busy} onClick={() => setAsking(false)}>Cancel</button><button type="button" className="ms-yes" disabled={busy} onClick={turnOn}>Turn ON</button></div>
    </div>}
    {status.partSales?.length > 0 && <p className="ms-warn" role="alert">Part of a real trade was sold outside the app. Check Settings → Real money and FYERS now.</p>}
    {!on && status.realAttention && <p className="ms-warn" role="alert">A real trade needs attention. Check FYERS now.</p>}
    {problem && <p className="ms-warn" role="alert">{problem}</p>}
  </section>;
}
