// Runs the app on our own server instead of Netlify. The same gateway code does
// every sign-in, signature and one-use check; this file only serves the app's
// files and hands each /api request to that code. It listens on this computer
// only, so a web server with HTTPS has to sit in front of it.
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, writeFile, rename, link, unlink, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OWN_ADDRESS = 'https://app.optionsmentor.in';
// The largest gateway limit is 300,000 bytes; each route still applies its own.
const MAX_BODY = 310000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const SECURITY = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000'
};

/** The "sign out all devices" record, kept in a private folder. */
export function fileRecords(folder) {
  const file = key => {
    if (!/^[a-z-]{1,60}$/.test(key)) throw Error('INVALID_RECORD_NAME');
    return path.join(folder, key);
  };
  return {
    async get(key) {
      try { return await readFile(file(key), 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error; // Unreadable means locked, never "no record".
      }
    },
    async set(key, value, options = {}) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const target = file(key), temporary = target + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
      await writeFile(temporary, String(value), { mode: 0o600, flag: 'wx' });
      if (!options.onlyIfNew) { await rename(temporary, target); return { modified: true }; }
      try { await link(temporary, target); return { modified: true }; }
      catch (error) {
        if (error.code === 'EEXIST') return { modified: false };
        throw error;
      } finally { await unlink(temporary); }
    }
  };
}

async function loadRoutes() {
  const names = ['auth', 'fyers', 'monitor', 'execution', 'orders', 'journal', 'journal-maintenance'];
  const entries = await Promise.all(names.map(async name =>
    [name, (await import(`../netlify/functions/${name}.mjs`)).default]));
  return new Map(entries);
}

/** Which gateway answers a path. Two have no sub-routes. */
export function routeFor(pathname) {
  if (pathname === '/api/journal') return 'journal';
  if (pathname === '/api/journal-maintenance') return 'journal-maintenance';
  return pathname.match(/^\/api\/(auth|fyers|monitor|execution|orders)\/[A-Za-z0-9_/-]*$/)?.[1] ?? null;
}

function readBody(incoming) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    incoming.on('data', part => {
      size += part.length;
      if (size > MAX_BODY) { reject(Error('BODY_TOO_LARGE')); incoming.pause(); return; }
      parts.push(part);
    });
    incoming.on('end', () => resolve(Buffer.concat(parts)));
    incoming.on('error', reject);
    incoming.on('aborted', () => reject(Error('ABORTED')));
  });
}

export async function createApp({ site, records }) {
  if (process.env.APP_MAIN_ORIGIN !== OWN_ADDRESS) throw Error('APP_MAIN_ORIGIN_MUST_BE_THE_OWN_ADDRESS');
  const auth = await import('../netlify/functions/lib/appAuth.mjs');
  if (auth.MAIN_ORIGIN !== OWN_ADDRESS) throw Error('APP_ADDRESS_NOT_APPLIED');
  auth.setRecordStore(fileRecords(records));
  const routes = await loadRoutes();
  const root = path.resolve(site);

  function send(response, status, headers, body, head) {
    response.writeHead(status, { ...SECURITY, ...headers });
    response.end(head ? undefined : body);
  }
  const refuse = (response, status, error) => send(response, status,
    { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }, JSON.stringify({ error }));

  async function api(incoming, response, url, handler) {
    const headers = new Headers();
    for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
      const name = incoming.rawHeaders[index];
      if (!name.startsWith(':')) headers.append(name, incoming.rawHeaders[index + 1]);
    }
    const hasBody = !['GET', 'HEAD'].includes(incoming.method);
    let body;
    if (hasBody) {
      try { body = await readBody(incoming); }
      catch { response.shouldKeepAlive = false; return refuse(response, 413, 'BODY_TOO_LARGE'); }
    }
    const result = await handler(new Request(url, { method: incoming.method, headers, ...(hasBody ? { body } : {}) }));
    const out = {};
    for (const [name, value] of result.headers) if (name !== 'set-cookie') out[name] = value;
    const cookies = result.headers.getSetCookie();
    if (cookies.length) out['set-cookie'] = cookies;
    out['cache-control'] ??= 'no-store';
    send(response, result.status, out, Buffer.from(await result.arrayBuffer()), incoming.method === 'HEAD');
  }

  async function page(incoming, response, pathname) {
    if (!['GET', 'HEAD'].includes(incoming.method)) return refuse(response, 405, 'METHOD_NOT_ALLOWED');
    let name;
    try { name = decodeURIComponent(pathname); } catch { return refuse(response, 400, 'BAD_PATH'); }
    if (name.includes('\0') || name.split(/[\\/]/).some(part => part.startsWith('.'))) return refuse(response, 404, 'NOT_FOUND');
    let target = path.resolve(root, '.' + name);
    if (target !== root && !target.startsWith(root + path.sep)) return refuse(response, 404, 'NOT_FOUND');
    const isFile = await stat(target).then(found => found.isFile(), () => false);
    if (!isFile) {
      // App screens such as /trading-login open the app. A missing file does not.
      if (path.extname(name)) return refuse(response, 404, 'NOT_FOUND');
      target = path.join(root, 'index.html');
    }
    const type = TYPES[path.extname(target)] || 'application/octet-stream';
    const cache = target.startsWith(path.join(root, 'assets') + path.sep) ? 'public, max-age=31536000, immutable' : 'no-cache';
    send(response, 200, { 'content-type': type, 'cache-control': cache }, await readFile(target), incoming.method === 'HEAD');
  }

  const server = http.createServer(async (incoming, response) => {
    try {
      if (!incoming.url?.startsWith('/') || incoming.url.startsWith('//')) return refuse(response, 400, 'BAD_PATH');
      const host = String(incoming.headers.host || '').toLowerCase();
      if (!/^[a-z0-9.-]{1,200}(:\d{1,5})?$/.test(host)) return refuse(response, 400, 'BAD_HOST');
      // Only the real host name counts as the main address; any other is refused by the gateway.
      const base = host === new URL(OWN_ADDRESS).host ? OWN_ADDRESS : 'http://' + host;
      const url = new URL(base + incoming.url);
      if (url.pathname.startsWith('/api/')) {
        const route = routeFor(url.pathname);
        if (!route) return refuse(response, 404, 'NOT_FOUND');
        return await api(incoming, response, url, routes.get(route));
      }
      if (url.pathname.startsWith('/.netlify/')) return refuse(response, 404, 'NOT_FOUND');
      await page(incoming, response, url.pathname);
    } catch {
      // No error text leaves the server or reaches its log from here.
      if (!response.headersSent) refuse(response, 500, 'APP_SERVER_ERROR');
      else response.destroy();
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const port = Number(process.env.IOM_APP_PORT || 9080);
  const server = await createApp({
    site: process.env.IOM_SITE_DIR || path.join(here, '..', 'site'),
    records: process.env.IOM_RECORD_DIR || '/var/lib/index-options-app'
  });
  server.listen(port, '127.0.0.1', () => console.log('App server listening on this computer only, port ' + port));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
