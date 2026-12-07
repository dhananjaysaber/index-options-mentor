import { useEffect, useRef, useState } from 'react';
import { INVALID_MAX_LOTS_TEXT, loadModeLots, readMaxLots, saveModeLot } from '../services/maxLots.js';
import { plainReason } from '../services/oneTapBuy.js';
import './ModeLots.css';

const fetcher = (url, init) => fetch(url, init);
const NAMES = { minLots: 'Minimum lots', maxLots: 'Maximum lots' };
const HELP = {
  minLots: 'Optional. A new buy is never smaller than this, even when your amount would buy fewer lots. Blank = no minimum.',
  maxLots: 'Optional. A new buy is never larger than this. Blank = no separate limit. It cannot be below the minimum.'
};

function LotBox({ mode, field, value, ready, onSaved }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const [note, setNote] = useState({ kind: '', message: '' });
  const [busy, setBusy] = useState(false);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setText(value == null ? '' : String(value)); }, [value]);
  const read = readMaxLots(text);
  const changed = ready && (!read.ok || read.value !== value);
  async function save() {
    if (!read.ok) { setNote({ kind: 'error', message: INVALID_MAX_LOTS_TEXT }); return; }
    setBusy(true); setNote({ kind: 'sending', message: 'Saving to your server…' });
    try {
      const kept = await saveModeLot(fetcher, mode, field, read.value);
      editing.current = false; onSaved(field, kept);
      setNote({ kind: 'done', message: `Saved: ${NAMES[field]} ${kept == null ? 'blank' : kept}.` });
    } catch (failure) {
      setNote({ kind: 'error', message: 'Not saved. ' + (failure.code ? plainReason(failure.code) : failure.message) });
    }
    setBusy(false);
  }
  return <div className="ml-box">
    <label><strong>{NAMES[field]}</strong><small>{HELP[field]}</small>
      <input type="text" inputMode="numeric" autoComplete="off" placeholder="Blank" value={text} disabled={!ready || busy}
        onChange={event => { editing.current = true; setText(event.target.value); setNote({ kind: '', message: '' }); }} /></label>
    <button type="button" disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : `Save ${NAMES[field].toLowerCase()}`}</button>
    {note.message && <p className={`ml-note is-${note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.message}</p>}
  </div>;
}

export default function ModeLots({ mode, draft, update, onSave, saving, saved, error }) {
  const real = mode === 'real';
  const key = real ? 'realTradeAmount' : 'practiceTradeAmount';
  const [lots, setLots] = useState({ known: false, min: null, max: null, problem: 'Reading from your server…' });
  useEffect(() => {
    let live = true, timer;
    async function look() {
      if (document.visibilityState === 'visible') {
        try { const read = await loadModeLots(fetcher, mode); if (live) setLots({ ...read, problem: read.known ? '' : 'Your server needs the update before this can be used.' }); }
        catch (failure) { if (live) setLots(old => ({ ...old, known: false, problem: 'Cannot read it from your server now. ' + failure.message })); }
      }
      if (live) timer = window.setTimeout(look, 15000);
    }
    void look();
    return () => { live = false; window.clearTimeout(timer); };
  }, [mode]);
  const onSaved = (field, value) => setLots(old => ({ ...old, [field === 'minLots' ? 'min' : 'max']: value }));
  return <section className={`ml-card${real ? ' is-real' : ''}`} aria-label={real ? 'Real money lots and amount' : 'Practice lots and amount'}>
    <header><span className={`ml-pill${real ? ' is-real' : ''}`}>{real ? 'REAL ORDERS' : 'PRETEND MONEY'}</span><strong>{real ? 'Real money' : 'Practice'} · lots and amount</strong></header>
    <div className="ml-box">
      <label><strong>Amount per trade (₹)</strong><small>Charges are extra. The server buys whole lots that fit this amount, between your minimum and maximum lots.</small>
        <input type="number" min="1" step="100" value={draft[key] ?? draft.tradeAmount} onChange={event => update(key, event.target.value)} /></label>
      <button type="button" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : saved ? 'Saved' : 'Save amount'}</button>
      {error && <p className="ml-note is-error" role="alert">{error}</p>}
    </div>
    <div className="ml-pair">
      <LotBox mode={mode} field="minLots" value={lots.min} ready={lots.known} onSaved={onSaved} />
      <LotBox mode={mode} field="maxLots" value={lots.max} ready={lots.known} onSaved={onSaved} />
    </div>
    {lots.problem && <p className="ml-note is-wait" role="status">{lots.problem}</p>}
  </section>;
}
