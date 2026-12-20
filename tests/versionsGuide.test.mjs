import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VERSION_GROUPS, VERSION_COUNT, RETIRED_VERSIONS } from '../src/services/versionsGuide.js';

const block = (py, name) => py.slice(py.indexOf(name + ' = ('), py.indexOf('\n)', py.indexOf(name + ' = (')));
const entries = text => [...text.matchAll(/^\s+\('([a-z-]+)', '([^']+)', '(?:SCALP|CORE)'/gm)].map(m => [m[1], m[2]]);

test('the guide lists exactly the Practice versions the server runs, with the same keys and names', () => {
  const py = fs.readFileSync(new URL('../aws/live/variants.py', import.meta.url), 'utf8');
  const server = entries(block(py, 'RUNNING_VARIANTS'));
  const guide = VERSION_GROUPS.flatMap(g => g.versions).map(v => [v.key, v.name]);
  assert.equal(server.length, 12);
  assert.equal(VERSION_COUNT, 12);
  assert.deepEqual([...guide].sort(), [...server].sort());
});

test('the guide says what we learned from every stopped version, and none of them is still running', () => {
  const py = fs.readFileSync(new URL('../aws/live/variants.py', import.meta.url), 'utf8');
  const stopped = entries(block(py, 'RETIRED_VARIANTS')).map(e => e[1]);
  const running = entries(block(py, 'RUNNING_VARIANTS')).map(e => e[1]);
  assert.equal(stopped.length, 8);
  assert.deepEqual(RETIRED_VERSIONS.flatMap(r => r.names).sort(), [...stopped].sort());
  assert.ok(!stopped.some(name => running.includes(name)));
  for (const r of RETIRED_VERSIONS) assert.ok(r.title && r.learned.length > 20, r.title);
});

test('every guide entry says what it takes, skips, how it exits and what you learn', () => {
  for (const v of VERSION_GROUPS.flatMap(g => g.versions)) for (const field of ['takes', 'skips', 'exit', 'learn']) assert.ok(v[field] && v[field].length > 5, `${v.key} ${field}`);
});

test('the guide is reachable from the phone menu, the desktop menu and Settings', () => {
  const app = fs.readFileSync(new URL('../src/AppV3.jsx', import.meta.url), 'utf8');
  const menu = fs.readFileSync(new URL('../src/components/PhoneMenu.jsx', import.meta.url), 'utf8');
  const filters = fs.readFileSync(new URL('../src/components/EntryFilters.jsx', import.meta.url), 'utf8');
  assert.match(app, /view === 'versions-guide' && <VersionsGuide/);
  assert.match(app, /label="Versions guide"/);
  assert.match(menu, /Practice versions guide/);
  assert.match(filters, /iom-go-view/);
});
