// Counts the FYERS data calls this app server makes, so a refusal can say how busy we were.
// It only counts and writes one log line; it never changes, delays or retries a request.
const WINDOW_MS = 60000;

export function makeFyersCallLog(now = () => Date.now()) {
  const calls = [];   // { at, route }
  const trim = () => { const cut = now() - WINDOW_MS; while (calls.length && calls[0].at < cut) calls.shift(); };
  return {
    /** Remember one call going out. */
    record(route) { calls.push({ at: now(), route: String(route || '?') }); trim(); },
    /** Calls made in the last minute, in total and by route. */
    lastMinute() {
      trim();
      const byRoute = {};
      for (const c of calls) byRoute[c.route] = (byRoute[c.route] || 0) + 1;
      return { total: calls.length, byRoute };
    },
    /** The one line written when FYERS refuses a call. No token, no account detail. */
    refusalLine(route, failure) {
      const { total, byRoute } = this.lastMinute();
      const routes = Object.entries(byRoute).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r}=${n}`).join(' ');
      return `FYERS_REFUSED route=${route} scope=${failure?.limitScope || 'unknown'} callsLastMinute=${total} [${routes}]`;
    }
  };
}
