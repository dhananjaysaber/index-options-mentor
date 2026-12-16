import test from 'node:test';
import assert from 'node:assert/strict';
import { CSV_COLUMNS, csvFileName, tradesToCsv } from '../src/services/exportCsv.js';

const real = { id: 'r1', symbol: 'NSE:NIFTY26D0826100CE', side: 'CE', quantity: 195, entry: 87.6, exit: 67.8, pnl: -3861, strategyFamily: 'SCALP',
  executionMode: 'REAL', mode: 'LIVE', openedAt: '2026-12-08T05:59:35.000Z', closedAt: '2026-12-08T06:07:42.000Z', exitReason: 'BROKER_PROTECTIVE_STOP', closedBy: 'AWS' };

test('one header, one line per trade, in Indian time', () => {
  const lines = tradesToCsv([real]).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split(',').length, CSV_COLUMNS.length);
  assert.match(lines[1], /^2026-12-08,11:29:35,11:37:42,Real money,Scalp,/);
  assert.match(lines[1], /,87\.6,67\.8,-3861,/);
  assert.match(lines[1], /Stop loss,AWS/);
});

test('an empty list still gives the header, and nothing breaks on odd records', () => {
  assert.equal(tradesToCsv([]).trim().split('\r\n').length, 1);
  assert.equal(tradesToCsv(undefined).trim().split('\r\n').length, 1);
  assert.equal(tradesToCsv([null, {}]).trim().split('\r\n').length, 3);
});

test('commas and quotes are wrapped, and a leading = + - @ cannot run as a spreadsheet formula', () => {
  const lines = tradesToCsv([{ ...real, symbol: '=HYPERLINK("x","y")', closedBy: 'a,b' }]).trim().split('\r\n');
  assert.ok(lines[1].includes('"\'=HYPERLINK(""x"",""y"")"'));
  assert.ok(lines[1].includes('"a,b"'));
});

test('stop distance and who started it come from saved fields only', () => {
  const header = tradesToCsv([]).trim().split(',');
  const row = tradesToCsv([{ ...real, initiatedBy: 'USER', underlyingEntry: 26137.55, underlyingStop: 26103.741 }]).trim().split('\r\n')[1].split(',');
  assert.equal(row[header.indexOf('Stop distance (Nifty points)')], '33.8');
  assert.equal(row[header.indexOf('Started by')], 'You');
  const blank = tradesToCsv([real]).trim().split('\r\n')[1].split(',');
  assert.equal(blank[header.indexOf('Started by')], '');
  assert.equal(blank[header.indexOf('Stop distance (Nifty points)')], '');
});

test('file names say what was exported', () => {
  assert.match(csvFileName('positions', ['real', 'Scalp']), /^positions-real-scalp-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(csvFileName('Trade journal', ['all', '']), /^trade-journal-all-\d{4}-\d{2}-\d{2}\.csv$/);
});

import { closeReason } from '../src/services/desktopViews.js';
test('a stop that sold at a profit is labelled as locked profit, a losing stop stays Stop loss', () => {
  assert.equal(closeReason({ exitReason: 'PRACTICE_STOP', pnl: 1560 }), 'Trailing stop · profit locked');
  assert.equal(closeReason({ exitReason: 'BROKER_PROTECTIVE_STOP', pnl: -3861 }), 'Stop loss');
  assert.equal(closeReason({ exitReason: 'SCALP_TARGET', pnl: 500 }), 'Target reached');
});

test('the export names the version each trade belonged to, and the main plan when there is none', () => {
  const header = tradesToCsv([]).trim().split(',');
  const at = (trade, name) => tradesToCsv([trade]).trim().split('\r\n')[1].split(',')[header.indexOf(name)];
  const practice = { ...real, executionMode: 'SERVER_PRACTICE', mode: 'PRACTICE', initiatedBy: 'MENTOR' };
  assert.equal(at({ ...practice, paperVariant: 'scalp-widegap' }, 'Version'), 'Scalp · wider stop gap');
  assert.equal(at({ ...practice, paperVariant: 'scalp-widegap' }, 'Version type'), 'Stop-fill tests');
  assert.equal(at({ ...practice, paperVariant: 'Scalp · light stack' }, 'Version'), 'Scalp · light stack');
  assert.equal(at(practice, 'Version'), 'Main plan · Practice');
  assert.equal(at(real, 'Version'), 'Main plan · Real money');
  assert.equal(at(real, 'Held (minutes)'), '8.12');
  assert.equal(header[header.indexOf('Stop distance (Nifty points)') + 1], 'Version');
});
