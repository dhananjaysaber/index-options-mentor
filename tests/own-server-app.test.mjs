// Our own app server with fake Google, fake storage folders and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

process.env.APP_MAIN_ORIGIN = 'https://app.optionsmentor.in';
Object.assign(process.env, { AWS_PAPER_SYNC_SECRET: 'only-test-key-'.repeat(4), AWS_PAPER_SYNC_BASE: 'https://api.example.test' });
const OWN = 'https://app.optionsmentor.in', HOST = 'app.optionsmentor.in';
const { createApp, fileRecords, routeFor } = await import('../selfhost/server.mjs');
const { MAIN_ORIGIN } = await import('../netlify/functions/lib/appAuth.mjs');
const { setUpAppAuth, googleToken } = await import('./helpers/appSession.mjs');

// Fake Google only: sign-out records go to a real temporary folder.
setUpAppAuth({ ownRecords: true });
const work = await mkdtemp(path.join(os.tmpdir(), 'iom-own-'));
const site = path.join(work, 'site'), records = path.join(work, 'records');
await mkdir(path.join(site, 'assets'), { recursive: true });
await writeFile(path.join(site, 'index.html'), '<!doctype html><title>fake app</title>');
await writeFile(path.join(site, 'assets', 'a.js'), 'export default 1;');
await writeFile(path.join(work, 'secret.txt'), 'OUTSIDE');
const server = await createApp({ site, records });
await new Promise(done => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
test.after(async () => { server.close(); await rm(work, { recursive: true, force: true }); });

function ask(route, { method = 'GET', host = HOST, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: route, method, headers: { host, ...headers } }, response => {
      let text = '';
      response.on('data', part => { text += part; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('the app address is the own address, and a build without the setting keeps Netlify', async () => {
  assert.equal(MAIN_ORIGIN, OWN);
  const saved = process.env.APP_MAIN_ORIGIN;
  for (const value of ['', 'https://evil.test', 'http://app.optionsmentor.in']) {
    process.env.APP_MAIN_ORIGIN = value;
    const fresh = await import('../netlify/functions/lib/appAuth.mjs?address=' + encodeURIComponent(value));
    assert.equal(fresh.MAIN_ORIGIN, 'https://optionsmentor.netlify.app', value);
  }
  process.env.APP_MAIN_ORIGIN = saved;
});

test('app screens and files are served; nothing outside the site folder is', async () => {
  for (const route of ['/', '/trading-login?x=1']) assert.match((await ask(route)).text, /fake app/, route);
  const script = await ask('/assets/a.js');
  assert.equal(script.status, 200);
  assert.match(script.headers['cache-control'], /immutable/);
  assert.equal((await ask('/')).headers['cache-control'], 'no-cache');
  for (const route of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/.env', '/missing.js', '/.netlify/functions/orders/status']) {
    const reply = await ask(route);
    assert.ok(!reply.text.includes('OUTSIDE'), route);
    assert.equal(reply.status, 404, route);
  }
});

test('signed out: every private route is refused, and a different host name is never the main address', async () => {
  for (const route of ['/api/orders/status', '/api/orders/practice-status', '/api/journal', '/api/monitor/status', '/api/execution/status', '/api/fyers/quote', '/api/auth/session']) {
    assert.equal((await ask(route)).status, 401, route);
    assert.equal((await ask(route, { host: 'other.example' })).status, 403, route);
  }
  assert.equal((await ask('/api/orders/buy', { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' })).status, 403);
  assert.equal((await ask('/api/journal-maintenance', { method: 'POST', body: '{"action":"health"}' })).status, 401);
  assert.equal((await ask('/api/nothing')).status, 404);
  assert.equal(routeFor('/api/ordersx/buy'), null);
  assert.equal((await ask('/api/journal', { method: 'POST', headers: { origin: OWN }, body: 'x'.repeat(320000) })).status, 413);
});

test('sign in, then sign out all devices, using the folder record', async () => {
  const config = await ask('/api/auth/config');
  const nonce = JSON.parse(config.text).nonce;
  const login = await ask('/api/auth/login', {
    method: 'POST', headers: { origin: OWN, cookie: config.headers['set-cookie'][0].split(';')[0], 'content-type': 'application/json' },
    body: JSON.stringify({ credential: googleToken({ nonce }) })
  });
  assert.equal(login.status, 200);
  assert.equal(login.headers['set-cookie'].length, 2, 'both cookies arrive separately');
  const cookie = login.headers['set-cookie'].find(value => value.startsWith('__Host-iom_app=')).split(';')[0];
  assert.equal((await ask('/api/auth/session', { headers: { cookie } })).status, 200);
  // Signed in to the app but not connected to FYERS.
  assert.match((await ask('/api/orders/status', { headers: { cookie } })).text, /FYERS_SESSION_REQUIRED/);
  assert.equal((await ask('/api/auth/logout-all', { method: 'POST', headers: { cookie, origin: OWN } })).status, 200);
  assert.equal((await ask('/api/auth/session', { headers: { cookie } })).status, 401);
});

test('the folder record writes once when asked, and an unreadable record is an error', async () => {
  const store = fileRecords(path.join(work, 'other'));
  assert.equal(await store.get('sign-in-generation'), null);
  await Promise.all(['a', 'b', 'c'].map(value => store.set('sign-in-generation', value, { onlyIfNew: true })));
  const first = await store.get('sign-in-generation');
  await store.set('sign-in-generation', 'z', { onlyIfNew: true });
  assert.equal(await store.get('sign-in-generation'), first);
  await store.set('sign-in-generation', 'new');
  assert.equal(await store.get('sign-in-generation'), 'new');
  await mkdir(path.join(work, 'other', 'broken'));
  await assert.rejects(store.get('broken'));
  await assert.rejects(store.get('../secret'));
});
