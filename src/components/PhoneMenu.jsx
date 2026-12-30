import './PhoneMenu.css';
import { CloseIcon, SunIcon, MoonIcon, RefreshIcon, ReconnectIcon } from './PhoneMenuIcons.jsx';

const ICON = {
  core: 'M3 17l5-6 4 3 8-9M16 5h5v5',
  scalp: 'M13 2L4 14h7l-1 8 9-12h-7z',
  positions: 'M4 7h16M4 12h16M4 17h10',
  journal: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  analysis: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  archive: 'M3 7h18v4H3zM5 11v9h14v-9M10 15h4',
  list: 'M5 12l4 4 10-10',
  money: 'M12 2v20M17 6.5C17 4.6 14.8 4 12 4S7 5 7 7.5 9 10.5 12 11s5 1.5 5 3.5S14.8 18 12 18s-5-.8-5-3',
  wallet: 'M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7l11-4v4M16 14h2',
  practice: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8v4l3 2',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  guide: 'M4 5a2 2 0 012-2h6v18H6a2 2 0 01-2-2zM20 5a2 2 0 00-2-2h-6v18h6a2 2 0 002-2z'
};
function Icon({ name }) { return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[name]} /></svg>; }

export default function PhoneMenu({ view, section, strategyMode, onGo, onClose, positionCount, fyers, realOn, mode, setMode, theme, setTheme, alertsEnabled, toggleAlerts, refreshing, refreshSnapshot, showReconnect, authRequired, onReconnect }) {
  const item = (key, icon, label, active, go, badge) => <button type="button" key={key} className={`pm-item${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined} onClick={go}>
    <Icon name={icon} /><span>{label}</span>{badge ? <b className="pm-badge">{badge}</b> : null}
  </button>;
  const page = (id, icon, label, extra) => item(id, icon, label, view === id, () => onGo({ view: id }), extra);
  const setting = (id, icon, label) => item(id, icon, label, view === 'settings' && section === id, () => onGo({ view: 'settings', section: id }));
  return <aside className="iom-drawer" aria-label="Menu">
    <header className="pm-head"><div><span>OPTIONS MENTOR</span><strong>Menu</strong></div><button type="button" onClick={onClose} aria-label="Close menu"><CloseIcon /></button></header>
    <div className="pm-tiles">
      <div className={`pm-tile ${fyers === 'ok' ? 'is-good' : fyers === 'bad' ? 'is-warn' : ''}`}><span>FYERS</span><strong>{fyers === 'ok' ? 'Connected' : fyers === 'bad' ? 'Reconnect' : 'Offline'}</strong></div>
      <div className={`pm-tile ${realOn ? 'is-real' : ''}`}><span>Real money</span><strong>{realOn ? 'ON' : 'Off'}</strong></div>
    </div>
    <nav className="pm-nav">
      <h2>Practice</h2>
      {item('norule', 'practice', 'No Rule', view === 'norule', () => onGo({ view: 'norule' }))}
      <h2>Review</h2>
      {item('history', 'journal', 'Trade Journal', view === 'history', () => onGo({ view: 'history' }))}
      {item('analysis', 'analysis', 'Analysis', view === 'analysis' || view === 'archive-analysis', () => onGo({ view: 'analysis' }))}
      {item('archive', 'archive', 'Trade Archive', view === 'archive', () => onGo({ view: 'archive' }))}
      <h2>Learn</h2>
      {item('versions-guide', 'guide', 'Practice versions guide', view === 'versions-guide', () => onGo({ view: 'versions-guide' }))}
      <h2>Settings</h2>
      {item('settings-all', 'more', 'All settings', view === 'settings' && section !== 'settings-filters', () => onGo({ view: 'settings' }))}
      {item('settings-j', 'scalp', 'J Strategy settings', view === 'settings' && section === 'settings-filters', () => onGo({ view: 'settings', section: 'settings-filters' }))}
      {setting('settings-amount', 'wallet', 'Lots and amount')}
      {setting('settings-more', 'more', 'More settings')}
    </nav>
    <div className="pm-foot">
      <div className="pm-seg" role="group" aria-label="Select Basic or Advanced view"><button type="button" className={mode === 'simple' ? 'is-active' : ''} aria-pressed={mode === 'simple'} onClick={() => { setMode('simple'); onClose(); }}>Basic</button><button type="button" className={mode === 'advanced' ? 'is-active' : ''} aria-pressed={mode === 'advanced'} onClick={() => { setMode('advanced'); onClose(); }}>Advanced</button></div>
      <div className="pm-actions">
        <button type="button" onClick={() => setTheme(current => current === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <SunIcon /> : <MoonIcon />}<span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span></button>
        <button type="button" onClick={toggleAlerts}><i className="pm-dot" /><span>{alertsEnabled ? 'Alerts on' : 'Enable alerts'}</span></button>
        <button type="button" disabled={refreshing} onClick={refreshSnapshot}><RefreshIcon /><span>{refreshing ? 'Checking…' : 'Refresh market'}</span></button>
        {showReconnect && <button type="button" className={authRequired ? 'is-required' : ''} onClick={onReconnect}><ReconnectIcon /><span>{authRequired ? 'Reconnect FYERS now' : 'Reconnect FYERS'}</span></button>}
      </div>
    </div>
  </aside>;
}
