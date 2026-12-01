import { useEffect, useId, useRef, useState } from 'react';
import { INVALID_MAX_LOTS_TEXT, loadMaxLots, maxLotsText, readMaxLots, saveMaxLots } from '../services/maxLots.js';

const fetcher = (url, init) => fetch(url, init);
const shownValue = value => (value == null ? '' : String(value));

export default function MaxLotsField() {
  const id = useId();
  const [saved, setSaved] = useState(null); // null until read from the server
  const [text, setText] = useState('');
  const [note, setNote] = useState({ kind: '', message: 'Reading from your server…' });
  const [saving, setSaving] = useState(false);
  const editing = useRef(false);
  const savedAt = useRef(0);

  // Reading saves nothing. What you are typing is never replaced by a new reading.
  useEffect(() => {
    let live = true, timer;
    async function look() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        const askedAt = Date.now();
        try {
          const read = await loadMaxLots(fetcher);
          if (live && askedAt > savedAt.current) {
            if (!read.known) {
              setSaved(null);
              setNote({ kind: 'waiting', message: 'Your server needs the update before this can be used.' });
            } else {
              setSaved({ value: read.value });
              if (!editing.current) setText(shownValue(read.value));
              // An old "Saved" note goes once the server holds a different value.
              setNote(old => old.kind === 'waiting' || old.kind === '' || (old.kind === 'done' && old.value !== read.value) ? { kind: 'read', message: '' } : old);
            }
          }
        } catch (failure) {
          if (live && askedAt > savedAt.current) { setSaved(null); setNote({ kind: 'waiting', message: 'Cannot read it from your server now. ' + failure.message }); }
        }
      }
      if (live) timer = window.setTimeout(look, 10000);
    }
    void look();
    document.addEventListener('visibilitychange', look);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener('visibilitychange', look); };
  }, []);

  const read = readMaxLots(text);
  const changed = Boolean(saved) && (!read.ok || read.value !== saved.value);

  async function save() {
    if (!saved || saving) return;
    if (!read.ok) { setNote({ kind: 'error', message: INVALID_MAX_LOTS_TEXT }); return; }
    setSaving(true);
    setNote({ kind: 'sending', message: 'Saving to your server…' });
    try {
      const value = await saveMaxLots(fetcher, read.value);
      savedAt.current = Date.now();
      editing.current = false;
      setSaved({ value });
      setText(shownValue(value));
      setNote({ kind: 'done', value, message: `Saved on your server: ${maxLotsText(value)} for new buys.` });
    } catch (failure) {
      savedAt.current = Date.now();
      setNote({ kind: 'error', message: 'The change was not confirmed. ' + failure.message });
    }
    setSaving(false);
  }

  return (
    <div className="settings-field max-lots-field">
      <span><label htmlFor={id}><strong>Maximum lots</strong></label><small>Optional. Leave blank for no separate lot limit. Your server buys the lower of this and what your amount allows. One value for practice and real, manual and automatic. New buys only. It has its own Save button.</small></span>
      <input id={id} type="text" inputMode="numeric" autoComplete="off" placeholder={saved ? 'Blank = no separate limit' : ''} value={text} disabled={!saved || saving}
        onChange={event => { editing.current = true; setText(event.target.value); setNote({ kind: 'read', message: '' }); }} />
      <button type="button" className="live-setup-button max-lots-save" disabled={!changed || saving} onClick={save}>{saving ? 'Saving…' : 'Save maximum lots'}</button>
      {saved && <small className="max-lots-current">Now on your server: {maxLotsText(saved.value)}.{changed ? ' Your change is not saved yet.' : ''}</small>}
      {note.message && <p className={`max-lots-note is-${note.kind}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.message}</p>}
    </div>
  );
}
