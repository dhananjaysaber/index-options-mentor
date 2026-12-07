// The row under a page title: filter chips and a gear that opens that page's own settings.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './ModeModal.css';

const GEAR = 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37 1 .608 2.296.07 2.572-1.065z';

export function PageGear({ title, children }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const key = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', key);
    const before = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [open]);
  return <>
    <button type="button" className="mode-gear pg-gear" aria-label={title} onClick={() => setOpen(true)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={GEAR} /><circle cx="12" cy="12" r="3" /></svg>
    </button>
    {open && createPortal(<div className="mm-back" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="mm-sheet pg-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <button type="button" className="mm-close" onClick={() => setOpen(false)}>Done</button>
        <div className="mm-body"><h1 className="pg-title">{title}</h1>{children}</div>
      </div></div>, document.getElementById('root') || document.body)}
  </>;
}

export function MoneyChips({ value, onChange, options }) {
  return <div className="pg-chips" role="group" aria-label="Show">
    {options.map(([key, label, count]) => <button type="button" key={key} className={value === key ? 'active' : ''} aria-pressed={value === key} onClick={() => onChange(key)}>{label}{count != null ? <small>{count}</small> : null}</button>)}
  </div>;
}

export function GearRow({ title, note, children }) {
  return <div className="pg-row"><div><strong>{title}</strong>{note && <span>{note}</span>}</div>{children}</div>;
}
export function GearSwitch({ on, onChange, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`pg-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}><i /></button>;
}
