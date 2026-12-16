// Turns the trades a screen is showing into a CSV file. Nothing is sent anywhere: the file is made in the browser.
import { moneyType, tradeLabel } from './journalFilters.js';
import { closeReason, strategyName, versionName } from './desktopViews.js';
import { versionOf, VERSION_GROUPS } from './filterSheet.js';

const ZONE = 'Asia/Kolkata';
const parts = (value, options) => {
  const stamp = Date.parse(value || '');
  return Number.isFinite(stamp) ? new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hourCycle: 'h23', ...options }).format(stamp) : '';
};
const day = value => { const [d, m, y] = parts(value, { day: '2-digit', month: '2-digit', year: 'numeric' }).split('/'); return y ? `${y}-${m}-${d}` : ''; };
const clock = value => parts(value, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const number = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? '' : Number(value));
// The version a trade belonged to, by its saved version name. Trades with no version are the main plan itself.
const versionLabel = t => {
  const known = versionOf(t);
  if (known) return known.label;
  if (typeof t.paperVariant === 'string' && t.paperVariant) return t.paperVariant;
  if (moneyType(t) === 'Real money') return 'Main plan · Real money';
  return t.initiatedBy === 'MENTOR' ? 'Main plan · Practice' : '';
};
const versionGroup = t => { const known = versionOf(t); const group = known && VERSION_GROUPS.find(([key]) => key === known.group); return group ? group[1] : ''; };
const heldMinutes = t => { const a = Date.parse(t.openedAt || ''), b = Date.parse(t.closedAt || ''); return Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round((b - a) / 600) / 100 : ''; };
const rounded = (value, places = 2) => (number(value) === '' ? '' : Math.round(number(value) * 10 ** places) / 10 ** places);

export const CSV_COLUMNS = [
  ['Date', t => day(t.openedAt)],
  ['Opened', t => clock(t.openedAt)],
  ['Closed', t => clock(t.closedAt)],
  ['Money', t => moneyType(t)],
  ['Strategy', t => strategyName(t)],
  ['Rules followed', t => versionName(t)],
  ['Label', t => tradeLabel(t)],
  ['Started by', t => (t.initiatedBy === 'USER' ? 'You' : t.initiatedBy === 'MENTOR' ? 'Server (automatic)' : '')],
  ['Entry method', t => t.entryMethod || ''],
  ['Side', t => t.side || ''],
  ['Option', t => t.symbol || ''],
  ['Quantity', t => number(t.quantity)],
  ['Bought at', t => number(t.entry)],
  ['Sold at', t => number(t.exit)],
  ['Result (Rs)', t => rounded(t.pnl)],
  ['Result before charges (Rs)', t => rounded(t.grossPnl)],
  ['Result in R', t => rounded(t.rAchieved)],
  ['Why it closed', t => closeReason(t)],
  ['Closed by', t => t.closedBy || ''],
  ['Score at entry', t => number(t.scalpScoreAtEntry ?? t.score)],
  ['Nifty at entry', t => rounded(t.underlyingEntry)],
  ['Nifty stop', t => rounded(t.underlyingStop)],
  ['Stop distance (Nifty points)', t => (number(t.underlyingEntry) === '' || number(t.underlyingStop) === '' ? '' : rounded(Math.abs(number(t.underlyingEntry) - number(t.underlyingStop)), 1))],
  // Added at the end so older exports keep the same column order.
  ['Version', versionLabel],
  ['Version type', versionGroup],
  ['Held (minutes)', heldMinutes]
];

// A cell that starts with = + - or @ is made text, so a spreadsheet never runs it as a formula.
const cell = value => {
  let text = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function tradesToCsv(trades) {
  const rows = (Array.isArray(trades) ? trades : []).map(trade => CSV_COLUMNS.map(([, read]) => { try { return cell(read(trade || {})); } catch { return ''; } }).join(','));
  return [CSV_COLUMNS.map(([name]) => cell(name)).join(','), ...rows].join('\r\n') + '\r\n';
}

export function csvFileName(page, bits = []) {
  const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());
  return [slug(page), ...bits.map(slug).filter(Boolean), stamp].join('-') + '.csv';
}

export function downloadCsv(fileName, trades) {
  // The byte-order mark makes Excel read the rupee and dot characters correctly.
  const blob = new Blob(['﻿', tradesToCsv(trades)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
