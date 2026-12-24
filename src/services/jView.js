// J Strategy is practice only. These helpers turn the server's J status into plain words.
// Nothing here can place an order; selling goes through the practice sell request.
export { isJRecord } from './journalFilters.js';
export { rupees, signed, plain } from './spreadView.js';

export const J_CHECKS = [
  ['supertrend', 'Supertrend', 'Candle is on the trend side of the Supertrend line'],
  ['rsi', 'RSI', 'RSI is strong (above 70 for a call, below 30 for a put)'],
  ['pivot', 'Pivot', 'Close is beyond yesterday’s R1 (call) or S1 (put)'],
  ['band', 'Bollinger band', 'Close is outside the 20-candle band']
];

export function jFrom(practiceStatus) {
  const j = practiceStatus?.j;
  if (!j) return null;
  return { settings: j.settings || {}, signal: j.signal || null, readingAgeSeconds: j.readingAgeSeconds ?? null, problem: j.problem || '', open: j.open || [], closedToday: j.closedToday || [] };
}

export const sideName = side => (side === 'CE' ? 'Call (CE)' : side === 'PE' ? 'Put (PE)' : 'No side yet');

// One row per indicator for the leading side. The server sends each check's reading and pass.
export function checkRows(signal) {
  const side = signal?.side;
  const checks = side === 'CE' ? signal?.call?.checks : side === 'PE' ? signal?.put?.checks : (signal?.call?.checks || signal?.put?.checks);
  return J_CHECKS.map(([id, name, rule]) => {
    const found = Array.isArray(checks) ? checks.find(check => check.id === id) : null;
    return { id, name, rule, reading: found?.reading ?? '—', detail: found?.detail || '', state: found ? (found.pass ? 'pass' : 'wait') : 'unknown' };
  });
}

export function headline(signal, open) {
  if (open?.length) return 'J trade open';
  if (!signal) return 'Waiting for the server’s first reading';
  if (signal.state === 'READY' && signal.eligible) return `Ready · ${sideName(signal.side)}`;
  if (signal.state === 'READY') return 'All four agree · not tradable right now';
  return `Waiting · ${Number(signal.score) || 0} of 4 agree`;
}

// "Reading age" is how old the server's last Nifty reading is. It is shown as measured, never guessed.
export function ageText(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return 'age not known';
  const s = Math.round(Number(seconds));
  return s < 60 ? `${s} s old` : `${Math.floor(s / 60)} min ${s % 60} s old`;
}

// Filter readings shown on a saved J trade.
export function jReadingRows(trade) {
  const r = trade?.jReadings;
  if (!r || typeof r !== 'object') return [];
  const rows = [];
  if (r.supertrend) rows.push(['Supertrend line', `${r.supertrend.line} (${r.supertrend.dir > 0 ? 'up' : 'down'})`]);
  if (r.rsi != null) rows.push(['RSI', String(r.rsi)]);
  if (r.pivots) rows.push(['Yesterday R1 / S1', `${r.pivots.r1} / ${r.pivots.s1}`]);
  if (r.bollinger) rows.push(['Bollinger upper / lower', `${r.bollinger.upper} / ${r.bollinger.lower}`]);
  if (trade.jStop != null) rows.push(['Starting stop (Nifty)', String(trade.jStop)]);
  return rows;
}

const f0 = v => (v == null || !Number.isFinite(Number(v)) ? '—' : Math.round(Number(v)).toLocaleString('en-IN'));
const gap = (a, b) => (a == null || b == null || !Number.isFinite(Number(a)) || !Number.isFinite(Number(b)) ? null : Number(a) - Number(b));

// Four condition cards for the leading side. Distances are in Nifty points; nothing is invented when a reading is missing.
// Each card says what the rule needs, what it is now and how far away it is (fill = how close to passing).
const clamp = v => Math.max(0, Math.min(100, v));
export function meterRows(signal) {
  const side = signal?.side === 'PE' ? 'PE' : 'CE';
  const put = side === 'PE';
  const r = signal?.readings || {};
  const close = signal?.close;
  const checks = Object.fromEntries(((put ? signal?.put?.checks : signal?.call?.checks) || []).map(check => [check.id, check]));
  const stGap = gap(close, r.supertrend?.line);
  const level = put ? r.pivots?.s1 : r.pivots?.r1;
  const pvGap = gap(close, level);
  const band = put ? r.bollinger?.lower : r.bollinger?.upper;
  const bbGap = gap(close, band);
  const state = id => (checks[id] ? (checks[id].pass ? 'pass' : 'wait') : 'unknown');
  const pts = v => (v == null ? '—' : `${f0(Math.abs(v))} pts`);
  // Points still to travel before the rule passes (put: close must fall; call: close must rise).
  const toGo = g => (g == null ? null : put ? g : -g);
  const tag = (st, away, text) => (st === 'pass' ? 'PASS' : st === 'unknown' ? '—' : away != null && away > 0 ? text(away) : 'WAITING');
  const fill = (st, away, scale) => (st === 'pass' ? 100 : st === 'unknown' || away == null ? 0 : clamp(100 - Math.max(0, away) / scale * 100));
  const stState = state('supertrend'), rsiState = state('rsi'), pvState = state('pivot'), bbState = state('band');
  const rsiAway = r.rsi == null ? null : put ? r.rsi - 30 : 70 - r.rsi;
  const pvAway = toGo(pvGap), bbAway = toGo(bbGap);
  const dir = r.supertrend ? (r.supertrend.dir > 0 ? 'green' : 'red') : null;
  const need = put ? 'red' : 'green';
  return [
    { id: 'supertrend', name: 'Supertrend', sub: '10 · 3', state: stState, icon: put ? '📉' : '📈', hue: dir, value: dir ? (dir === 'green' ? 'Green' : 'Red') : '—', unit: dir ? (dir === 'green' ? 'trend up' : 'trend down') : '',
      needParts: [`Needs `, need, ` for a ${put ? 'put' : 'call'}`], nowText: dir ? ` · it is ` : '', nowHue: dir,
      tagText: stState === 'pass' ? 'PASS' : stState === 'unknown' ? '—' : 'WAITING', fill: stState === 'pass' ? 100 : 0,
      capL: stGap == null ? 'Waiting for the reading' : `Candle ${pts(stGap)} ${stGap >= 0 ? 'above' : 'below'} line`, capR: r.supertrend ? f0(r.supertrend.line) : '' },
    { id: 'rsi', name: 'RSI', sub: put ? '14 · below 30' : '14 · above 70', state: rsiState, icon: '⚡', hue: null, value: r.rsi == null ? '—' : String(r.rsi), unit: 'momentum',
      needParts: [`Needs `, put ? 'below 30' : 'above 70', r.rsi == null ? '' : rsiAway > 0 ? ` · ${rsiAway.toFixed(1)} more to ${put ? 'fall' : 'rise'}` : ''],
      tagText: tag(rsiState, rsiAway, a => `${a.toFixed(1)} AWAY`), fill: rsiState === 'pass' ? 100 : r.rsi == null ? 0 : clamp((put ? (50 - r.rsi) / 20 : (r.rsi - 50) / 20) * 100),
      capL: r.rsi == null ? 'Waiting for the reading' : put ? 'Falls toward 0' : 'Rises toward 100', capR: `trigger ${put ? 30 : 70}` },
    { id: 'pivot', name: put ? 'Pivot S1' : 'Pivot R1', sub: put ? 'close below' : 'close above', state: pvState, icon: '🎯', hue: null, value: pvGap == null ? '—' : f0(Math.abs(pvGap)), unit: put ? 'pts vs S1' : 'pts vs R1',
      needParts: [`Needs close `, `${put ? 'under' : 'over'} ${f0(level)}`, close == null ? '' : ` · last close ${f0(close)}`],
      tagText: tag(pvState, pvAway, a => `${f0(a)} PTS AWAY`), fill: fill(pvState, pvAway, 80),
      capL: close == null ? 'Waiting for yesterday’s levels' : `Last close ${f0(close)}`, capR: level == null ? '' : `${put ? 'S1' : 'R1'} ${f0(level)}` },
    { id: 'band', name: 'Bollinger band', sub: put ? 'close below lower' : 'close above upper', state: bbState, icon: '〰', hue: null, value: bbGap == null ? '—' : f0(Math.abs(bbGap)), unit: put ? 'pts vs lower' : 'pts vs upper',
      needParts: [`Needs close `, `${put ? 'under' : 'over'} ${f0(band)}`, close == null ? '' : bbAway > 0 ? ` · ${f0(bbAway)} more to ${put ? 'fall' : 'rise'}` : ''],
      tagText: tag(bbState, bbAway, a => `${f0(a)} PTS AWAY`), fill: fill(bbState, bbAway, 60),
      capL: close == null ? 'Waiting for the reading' : `Last close ${f0(close)}`, capR: band == null ? '' : `${put ? 'lower' : 'upper'} ${f0(band)}` }
  ];
}

export const clock = seconds => (seconds ? new Date(seconds * 1000).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
export const optionLabel = option => (option ? `NIFTY ${option.strike} ${option.optionType}` : '—');
