// The gear button's settings, shown as a sheet over the page instead of a new page.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import SettingsScreen from './SettingsScreen.jsx';
import './ModeModal.css';

export default function ModeSettingsModal({ section, settings, onSave, onClose }) {
  // Opens on the mode you are in. One tap moves to the other, so either mode's switches are always reachable.
  const [tab, setTab] = useState(section);
  useEffect(() => {
    const key = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [onClose]);
  const real = tab === 'mode-real';
  return createPortal(
    <div className={`mm-back${real ? ' is-real' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="mm-sheet" role="dialog" aria-modal="true" aria-label={real ? 'Real settings' : 'Practice settings'}>
        <button type="button" className="mm-close" aria-label="Close" onClick={onClose}>Done</button>
        <div className="mm-tabs" role="tablist" aria-label="Settings for">
          {[['mode-practice', 'Practice'], ['mode-real', 'Real'], ['settings-filters', 'Both']].map(([id, name]) => <button type="button" role="tab" aria-selected={tab === id} key={id} className={`${tab === id ? 'active ' : ''}${id === 'mode-real' ? 'is-real' : ''}`} onClick={() => setTab(id)}>{name}</button>)}
        </div>
        <div className="mm-body"><SettingsScreen key={tab} desktop={false} settings={settings} onSave={onSave} initial={tab} /></div>
      </div>
    </div>, document.getElementById('root') || document.body);
}
