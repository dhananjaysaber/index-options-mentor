import { forwardToSqlite, setting } from './lib/journalBridge.mjs';
import { requireApp } from './lib/appAuth.mjs';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'
  } });
}

async function forwardToSheet(payload) {
  if (setting('JOURNAL_STORAGE') === 'sqlite') {
    try {
      return jsonResponse(await forwardToSqlite(payload));
    } catch {
      // A failed SQLite commit must remain in the browser retry queue.
      return jsonResponse({ ok: false, configured: true, error: 'Journal is temporarily unavailable.' }, 503);
    }
  }
  const webAppUrl = setting('JOURNAL_WEB_APP_URL');
  const sharedSecret = setting('JOURNAL_SHARED_SECRET');

  if (!webAppUrl || !sharedSecret) {
    return jsonResponse({ ok: false, configured: false, error: 'Journal is not configured.' }, 503);
  }

  try {
    const upstream = await fetch(webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, secret: sharedSecret }),
      redirect: 'follow'
    });

    const text = await upstream.text();
    let data;
    try { data = JSON.parse(text); }
    catch { data = { ok: false, error: 'Journal returned an unreadable response.' }; }

    if (!upstream.ok || !data?.ok) {
      return jsonResponse({ ok: false, configured: true, error: data?.error || 'Journal write failed.' }, 502);
    }

    return jsonResponse({ ...data, configured: true });
  } catch {
    return jsonResponse({ ok: false, configured: true, error: 'Journal is temporarily unavailable.' }, 502);
  }
}

export default async (request) => {
  const refused = await requireApp(request);
  if (refused) return refused;

  if (request.method === 'GET') {
    const url = new URL(request.url);
    if (url.searchParams.get('health') === '1') {
      return forwardToSheet({ action: 'health' });
    }

    const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get('limit')) || 500));
    const offset = Math.max(0, Math.min(1000000, Math.floor(Number(url.searchParams.get('offset')) || 0)));
    return forwardToSheet({ action: 'list_trades', limit, offset });
  }

  if (request.method === 'POST') {
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 300000) return jsonResponse({ ok: false, error: 'Journal event is too large.' }, 413);
      body = JSON.parse(raw || '{}');
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid journal request.' }, 400);
    }

    if (body?.action === 'journal_event') {
      if (!body?.event?.trade?.id || !body?.event?.type) {
        return jsonResponse({ ok: false, error: 'Journal event is incomplete.' }, 400);
      }
      return forwardToSheet({ action: 'journal_event', event: body.event });
    }

    if (body?.action === 'setup_decision') {
      if (!body?.setup?.id || !body?.setup?.sessionDate || !body?.setup?.side) {
        return jsonResponse({ ok: false, error: 'Setup decision is incomplete.' }, 400);
      }
      return forwardToSheet({ action: 'setup_decision', setup: body.setup });
    }

    return jsonResponse({ ok: false, error: 'Unknown journal action.' }, 400);
  }

  return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
};

export const config = {
  path: '/api/journal'
};
