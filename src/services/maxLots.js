// Maximum lots is held only on your server, so every phone and computer sees the same
// value and none can overwrite it just by being opened.
import { practiceCall } from './serverPractice.js';

export const INVALID_MAX_LOTS_TEXT = 'Enter a whole number, 1 or more, or leave it blank.';

/** Blank means no separate lot limit. Anything unclear is refused, never read as blank. */
export function readMaxLots(text) {
  const clean = String(text).trim();
  if (!clean) return { ok: true, value: null };
  const value = Number(clean);
  return /^\d+$/.test(clean) && Number.isSafeInteger(value) && value >= 1 ? { ok: true, value } : { ok: false };
}

export const maxLotsText = value => (value == null ? 'no separate lot limit' : `at most ${value} ${value === 1 ? 'lot' : 'lots'}`);
export const lotCount = lots => `${lots} ${lots === 1 ? 'lot' : 'lots'}`;

/** The server's saved value. `known` is false when the server does not report one yet. */
export function savedMaxLots(settings) {
  const known = Boolean(settings) && Object.hasOwn(settings, 'maxLots');
  return { known, value: known ? settings.maxLots : null };
}

export async function loadMaxLots(fetcher) {
  return savedMaxLots((await practiceCall(fetcher, 'practice-status', {})).practiceStatus.settings);
}

/** One save covers practice and real: the server keeps a single value. */
export async function saveMaxLots(fetcher, value) {
  const saved = savedMaxLots((await practiceCall(fetcher, 'practice-settings', { settings: { maxLots: value } })).settings);
  if (!saved.known || saved.value !== value) throw new Error('Your server did not confirm the new value.');
  return saved.value;
}

/** For an on-screen estimate only. The server decides the lots of every buy. */
export function limitEstimate(sizing, maxLots, lotSize) {
  if (!Number.isInteger(maxLots) || !(sizing?.lots > maxLots)) return sizing;
  const quantity = maxLots * lotSize;
  return { ...sizing, lots: maxLots, quantity, premiumCost: sizing.premiumCost * (quantity / sizing.quantity) };
}

// Practice and Real each keep their own minimum and maximum lots on the server.
// Practice talks only to "practice-" actions. Real uses the real settings action.
import { serverCall } from './serverPractice.js';
const readSettings = async (fetcher, mode) => mode === 'real'
  ? (await serverCall(fetcher, 'status')).settings
  : (await practiceCall(fetcher, 'practice-status', {})).practiceStatus.settings;

export async function loadModeLots(fetcher, mode) {
  const settings = await readSettings(fetcher, mode);
  const known = Boolean(settings) && Object.hasOwn(settings, 'maxLots') && Object.hasOwn(settings, 'minLots');
  return { known, min: known ? settings.minLots : null, max: known ? settings.maxLots : null };
}

/** key is 'minLots' or 'maxLots'. The server confirms the value it kept, or nothing is shown as saved. */
export async function saveModeLot(fetcher, mode, key, value) {
  const reply = mode === 'real'
    ? await serverCall(fetcher, 'settings', { settings: { [key]: value } })
    : await practiceCall(fetcher, 'practice-settings', { settings: { [key]: value } });
  if (!reply?.settings || !Object.hasOwn(reply.settings, key) || reply.settings[key] !== value) throw new Error('Your server did not confirm the new value.');
  return reply.settings[key];
}
