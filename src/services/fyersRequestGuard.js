// Shared browser-side FYERS request coordinator. Preserves the same API and
// research logic while preventing duplicate reads and retry storms on 429.
// Only a confirmed daily allowance is persisted across tabs. Short FYERS
// throttles are isolated to the affected route; no token is stored here.
import { FYERS_REFRESH } from './fyersRefreshPolicy.js';

const COOLDOWN_KEY = 'iom-fyers-data-cooldown-v1';
const INDIA_OFFSET_MS = 330 * 60000;
const protectedRoutes = new Set([
  '/api/fyers/quote',
  '/api/fyers/history',
  '/api/fyers/option-chain',
  '/api/fyers/research-history',
  '/api/fyers/mentor-snapshot'
]);
const pending = new Map();
const recentlyCompleted = new Map();
const routeBackoff = new Map();
const SHORT_BACKOFF_MS = 30000;   // was 2.5 s: FYERS keeps refusing while we keep asking
const BURST_WINDOW_MS = 300000;   // 3 refusals inside 5 minutes ...
const BURST_PAUSE_MS = 600000;    // ... pause every FYERS data request for 10 minutes, in every tab
const BUDGET_KEY = 'iom-fyers-request-log-v1';
const BUDGET_WINDOW_MS = 60000;
// FYERS Data allowance is 500 a minute on Prime and 50 on Standard (shared by everything on the account).
// Stay well under it so a second tab or a burst can never reach the "blocked for the day" rule.
export const FYERS_BUDGET_PER_MINUTE = FYERS_REFRESH.tier === 'prime' ? 240 : 40;
const recentRefusals = [];

function cooldownState() {
  try {
    const value = JSON.parse(localStorage.getItem(COOLDOWN_KEY) || 'null');
    // A temporary rate limit from an older app build must NOT disable the
    // entire Prime feed for three minutes after upgrading this deployment.
    if (value?.kind === 'temporary') {
      localStorage.removeItem(COOLDOWN_KEY);
      return null;
    }
    if (value?.until > Date.now()) return value;
    if (value) localStorage.removeItem(COOLDOWN_KEY);
  } catch {}
  return null;
}

export function nextMarketOpenIST(now = Date.now()) {
  // Work in shifted UTC to avoid device time zone / DST ambiguity.
  const ist = new Date(now + INDIA_OFFSET_MS);
  let candidate = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 9, 15) - INDIA_OFFSET_MS;
  if (candidate <= now) candidate += 86400000;
  while ([0, 6].includes(new Date(candidate + INDIA_OFFSET_MS).getUTCDay())) candidate += 86400000;
  return candidate;
}

export function readFyersCooldown() { return cooldownState(); }

// Call only from an explicit user recheck after FYERS confirms their Prime upgrade.
export function clearFyersCooldown() {
  try { localStorage.removeItem(COOLDOWN_KEY); } catch {}
}

function saveCooldown(kind, message, route) {
  const now = Date.now();
  if (kind === 'temporary') {
    // A snapshot or candle throttle must not stop the independent 1s
    // NIFTY quote stream or automatic paper-position monitoring.
    const until = now + SHORT_BACKOFF_MS;
    recentRefusals.push(now);
    while (recentRefusals.length && now - recentRefusals[0] > BURST_WINDOW_MS) recentRefusals.shift();
    if (recentRefusals.length >= 3) {
      const pauseUntil = now + BURST_PAUSE_MS;
      try { localStorage.setItem(COOLDOWN_KEY, JSON.stringify({ kind: 'burst', until: pauseUntil, message })); } catch {}
      window.dispatchEvent(new CustomEvent('mentor:fyers-rate-limit', { detail: { kind: 'burst', until: pauseUntil, route, message } }));
      return;
    }
    if (route) routeBackoff.set(route, { kind, until, message });
    window.dispatchEvent(new CustomEvent('mentor:fyers-rate-limit', {
      detail: { kind, until, route, message }
    }));
    return;
  }
  const until = nextMarketOpenIST(now);
  const old = cooldownState();
  if (old && old.until >= until) return;
  try { localStorage.setItem(COOLDOWN_KEY, JSON.stringify({ kind, until, message })); } catch {}
  window.dispatchEvent(new CustomEvent('mentor:fyers-rate-limit', {
    detail: { kind, until, route, message }
  }));
}

// Shared across tabs through localStorage. Returns false when this minute's allowance is used up.
export function takeRequestBudget(now = Date.now(), limit = FYERS_BUDGET_PER_MINUTE, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!storage) return true;
  try {
    const log = (JSON.parse(storage.getItem(BUDGET_KEY) || '[]') || []).filter(t => Number.isFinite(t) && now - t < BUDGET_WINDOW_MS);
    if (log.length >= limit) return false;
    log.push(now);
    storage.setItem(BUDGET_KEY, JSON.stringify(log));
  } catch { /* storage unavailable: do not block trading data over bookkeeping */ }
  return true;
}

function refusedResponse(state) {
  const daily = state.kind === 'daily';
  return new Response(JSON.stringify({
    code: 'FYERS_RATE_LIMIT',
    limitScope: daily ? 'daily' : 'temporary',
    error: daily
      ? 'FYERS Standard daily allowance exhausted. Requests are paused until the next market session; a manual retry cannot restore today\'s quota.'
      : state.kind === 'burst'
        ? 'FYERS asked us to slow down several times. Data requests are paused for a few minutes so FYERS does not block the account for the day.'
        : 'FYERS is rate limiting requests. Automatic requests are paused briefly to protect the allowance.',
    authRequired: false
  }), { status: 429, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export function installFyersRequestGuard() {
  if (typeof window === 'undefined' || window.__iomFyersRequestGuard) return;
  window.__iomFyersRequestGuard = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input, init = {}) => {
    let url;
    try {
      const raw = typeof input === 'string' ? input : input?.url || '';
      url = new URL(raw, window.location.origin);
    } catch {
      return nativeFetch(input, init);
    }
    const isProtected = url.origin === window.location.origin
      && protectedRoutes.has(url.pathname)
      && (!init.method || String(init.method).toUpperCase() === 'GET');
    if (!isProtected) return nativeFetch(input, init);

    const globalDaily = cooldownState();
    if (globalDaily) return refusedResponse(globalDaily);
    const routeState = routeBackoff.get(url.pathname);
    if (routeState?.until > Date.now()) return refusedResponse(routeState);
    if (routeState) routeBackoff.delete(url.pathname);

    const key = url.toString();
    const now = Date.now();
    const cached = recentlyCompleted.get(key);
    if (cached && cached.until > now) return cached.response.clone();
    if (pending.has(key)) return (await pending.get(key)).clone();

    if (!takeRequestBudget()) {
      // Over this minute's allowance: reuse the last good answer if it is recent, otherwise wait.
      if (cached && now - cached.until < 30000) return cached.response.clone();
      return refusedResponse({ kind: 'temporary' });
    }
    const request = (async () => {
      const response = await nativeFetch(input, init);
      if (response.status === 429) {
        let payload = {};
        try { payload = await response.clone().json(); } catch {}
        const msg = String([payload?.detail, payload?.error].filter(Boolean).join(' '));
        const daily = payload?.limitScope === 'daily'
          || /5[,.]?000\s*requests\s*\/\s*day|daily (?:api )?(?:request )?limit|requests\/day/i.test(msg);
        saveCooldown(daily ? 'daily' : 'temporary', msg, url.pathname);
      } else if (response.ok) {
        const fast = FYERS_REFRESH.tier === 'prime';
        // Prime's 4-second completed-candle refresh must NEVER receive a
        // 20-second-old cached candle response from our own client guard.
        const cacheMs = url.pathname === '/api/fyers/history' ? (fast ? 600 : 20000)
          : url.pathname === '/api/fyers/mentor-snapshot' ? (fast ? 500 : 5000)
          : url.pathname === '/api/fyers/research-history' ? 60000
          : url.pathname === '/api/fyers/quote' ? (fast ? 100 : 1000) : 10000;
        recentlyCompleted.set(key, { until: Date.now() + cacheMs, response: response.clone() });
        if (recentlyCompleted.size > 25) {
          for (const [item, value] of recentlyCompleted) {
            if (value.until <= Date.now()) recentlyCompleted.delete(item);
          }
          if (recentlyCompleted.size > 25) recentlyCompleted.delete(recentlyCompleted.keys().next().value);
        }
      }
      return response;
    })();

    pending.set(key, request);
    try { return (await request).clone(); }
    finally { if (pending.get(key) === request) pending.delete(key); }
  };
}
