import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './InfoTip.css';

// A small "i": hover with a mouse, or tap, to read the details. It may sit on a
// card that opens when tapped, so its own tap must not open the card.
export default function InfoTip({ label, children }) {
  const [place, setPlace] = useState(null);
  const pinned = useRef(false);
  const timer = useRef(0);
  const button = useRef(null);
  const bubble = useRef(null);
  const id = useId();

  const show = () => {
    window.clearTimeout(timer.current);
    const box = button.current.getBoundingClientRect();
    const width = Math.min(290, window.innerWidth - 24);
    const left = Math.max(12, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 12));
    // Open towards the side of the screen that has more room.
    const below = box.top < window.innerHeight / 2;
    setPlace({ width, left, ...(below ? { top: box.bottom + 6 } : { bottom: window.innerHeight - box.top + 6 }) });
  };
  const hide = () => { window.clearTimeout(timer.current); pinned.current = false; setPlace(null); };
  const leave = event => {
    if (event.pointerType === 'mouse' && !pinned.current) timer.current = window.setTimeout(hide, 200);
  };
  const open = Boolean(place);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!button.current?.contains(event.target) && !bubble.current?.contains(event.target)) hide(); };
    const escape = event => { if (event.key === 'Escape') hide(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [open]);

  return <>
    <button ref={button} type="button" className="info-tip" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={event => { event.preventDefault(); event.stopPropagation(); if (pinned.current) hide(); else { show(); pinned.current = true; } }}
      onPointerEnter={event => { if (event.pointerType === 'mouse') show(); }} onPointerLeave={leave} onBlur={hide}>
      <span aria-hidden="true">i</span>
    </button>
    {open && createPortal(<div ref={bubble} id={id} role="tooltip" className="info-tip-bubble" style={place}
      onClick={event => event.stopPropagation()} onPointerEnter={() => window.clearTimeout(timer.current)} onPointerLeave={leave}>{children}</div>, document.body)}
  </>;
}
