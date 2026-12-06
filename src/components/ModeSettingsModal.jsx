// The gear button's settings, shown as a sheet over the page instead of a new page.
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import SettingsScreen from './SettingsScreen.jsx';
import './ModeModal.css';

export default function ModeSettingsModal({ section, settings, onSave, onClose }) {
  useEffect(() => {
    const key = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [onClose]);
  const real = section === 'mode-real';
  return createPortal(
    <div className={`mm-back${real ? ' is-real' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="mm-sheet" role="dialog" aria-modal="true" aria-label={real ? 'Real settings' : 'Practice settings'}>
        <button type="button" className="mm-close" aria-label="Close" onClick={onClose}>Done</button>
        <div className="mm-body"><SettingsScreen desktop={false} settings={settings} onSave={onSave} initial={section} /></div>
      </div>
    </div>, document.getElementById('root') || document.body);
}
