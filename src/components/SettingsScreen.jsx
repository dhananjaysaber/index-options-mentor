// The Settings screen. Wide screens add a status row and a menu showing one section
// at a time. Phones show the same sections as before. The sections keep the same
// place in both, so resizing a window never restarts them or loses typed text.
import { useEffect, useRef, useState } from 'react';
import DailyChecklist from './DailyChecklist.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import './DesktopViews.css';
import './SettingsCompact.css';
import './TerminalSettings.css';
import './SettingsPhone.css';
import { takeSettingsSection } from '../services/settingsSection.js';

const SECTIONS = [
  ['start', 'Daily checklist', 'Do this before the market', 'Do these every morning before 9:10 am India time, in order.'],
  ['settings-amount', 'Trade amount', 'How much each trade may use', 'How much each trade may use, and the most lots it can buy.'],
  ['settings-practice', 'Practice', 'Pretend money', 'Pretend money. No order goes to FYERS.'],
  ['settings-real', 'Real money', 'Real orders and checks', 'Real orders, trades and connection checks.'],
  ['settings-filters', 'Auto-buy and filters', 'Automatic buying and extra checks', 'Switch automatic buying on or off for Practice and Real money, and add optional checks that can stop an automatic buy. Filters are all off to begin with.'],
  ['mode-practice', 'Practice settings', 'Pretend money', 'Auto-buy and extra checks for Practice only.'],
  ['mode-real', 'Real settings', 'Real orders', 'Auto-buy, extra checks, trading account and the stop and exit test for Real money only.'],
  ['settings-more', 'More settings', 'Tests, copy details, sign out', 'Test recording, copy details and sign out.']
];

export default function SettingsScreen({ desktop, settings, onSave, initial }) {
  const [section, setSection] = useState(() => { const id = initial || takeSettingsSection('start'); return SECTIONS.some(([key]) => key === id) ? id : 'start'; });
  const [read, setRead] = useState(null);
  const body = useRef(null);

  useEffect(() => {
    const open = event => { if (SECTIONS.some(([id]) => id === event.detail)) setSection(event.detail); };
    window.addEventListener('iom-open-section', open);
    return () => window.removeEventListener('iom-open-section', open);
  }, []);
  useEffect(() => {
    const chosen = body.current?.querySelector(`#${section}`);
    if (chosen) chosen.open = true;
    if (section.startsWith('mode-')) body.current?.querySelectorAll('#settings-filters,#settings-real').forEach(fold => { fold.open = true; });
  }, [desktop, section]);
  useEffect(() => { if (!desktop) window.scrollTo?.(0, 0); }, [desktop, section]);

  const contents = desktop ? undefined : { display: 'contents' };
  const current = SECTIONS.find(([id]) => id === section);
  return <div className={`fyers-ref-page fyers-ref-settings${desktop ? ' dv-page dv-settings tm' : ''}`}>
    <h1>{desktop ? 'Settings' : current[1]}</h1>{!desktop && <p>{current[2]}</p>}
    {desktop && <div className="tm-status-wrap"><StatusRow read={read} settings={settings} /></div>}
    <div className={desktop ? 'dv-settings-layout' : undefined} style={contents}>
      {desktop && <nav className="dv-menu" aria-label="Settings sections">{SECTIONS.filter(([id]) => !id.startsWith('mode-') && !['settings-practice', 'settings-real', 'settings-filters'].includes(id)).map(([id, name, note]) =>
        <button type="button" key={id} aria-pressed={section === id} onClick={() => setSection(id)}><strong>{name}</strong><span>{note}</span></button>)}</nav>}
      <div className={desktop ? 'dv-section tm-content' : 'ph-section'} style={contents} data-section={section} ref={body}>
        {desktop && <header className="tm-title"><h2>{current[1]}</h2><p>{current[3]}</p></header>}
        <div className="dv-start" style={contents}><DailyChecklist onRead={setRead} /></div>
        <div id="fyers-ref-advanced-settings" className="fyers-ref-full-settings open"><SettingsPanel settings={settings} onSave={onSave} terminal={desktop} /></div>
      </div>
    </div>
  </div>;
}

// Only what the last check confirmed is shown. Anything else says Not confirmed.
function StatusRow({ read, settings }) {
  const unknown = [read ? 'Not confirmed' : 'Checking…', 'wait'];
  const fyers = read?.fyers;
  const orders = read?.orders;
  const login = orders?.tradingLogin;
  const prices = orders?.livePrices?.receiving;
  const auto = read?.practice?.settings;
  const known = auto && typeof auto.mentorAutoOpen === 'boolean' && typeof auto.scalpAutoOpen === 'boolean';
  const on = known ? [auto.mentorAutoOpen && '13-point', auto.scalpAutoOpen && 'Scalp'].filter(Boolean) : [];
  const chips = [
    ['FYERS', fyers?.authenticated === true && fyers.verified === true ? ['Connected', 'good'] : fyers?.authenticated === false ? ['Not connected', 'wait'] : unknown],
    ['Trading account', login?.signedInToday === true && !orders.waitingForTradingLogin ? ['Signed in today', 'good'] : login?.signedInToday === false ? ['Not signed in today', 'wait'] : unknown],
    ['Live prices', prices === true ? ['Arriving', 'good'] : prices === false ? ['Not arriving', 'wait'] : unknown],
    ['Trade amount on this device', [`₹${Number(settings.tradeAmount).toLocaleString('en-IN')}`, '']],
    ['Practice auto-buy', known ? [on.length ? `On · ${on.join(' and ')}` : 'Off', ''] : unknown],
    ['Real buying', orders?.realMoneyEnabled === true && orders.money?.mode === 'PAPER' ? ['Off · switch on Paper', ''] : orders?.realMoneyEnabled === true ? ['ON · real orders', 'bad'] : orders?.realMoneyEnabled === false && !orders.waitingForTradingLogin ? ['Off', ''] : unknown]
  ];
  return <div className="dv-status" role="status">{chips.map(([label, [value, kind]]) => <div key={label} className={kind === 'bad' ? 'tm-danger' : undefined}><span><i className={`tm-dot ${kind ? `dv-${kind}` : ''}`} aria-hidden="true" />{label}</span><strong className={kind ? `dv-${kind}` : ''}>{value}</strong></div>)}</div>;
}
