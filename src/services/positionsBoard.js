// What the Positions screen lists: real trades first, then your practice trade, then the
// paper variants. Only reads what the server reported. Nothing here can place an order.
const rows = value => (Array.isArray(value) ? value : []);
const shown = trade => trade && trade.state !== 'PREPARED';

export function boardGroups(status) {
  const all = rows(status?.positions).filter(shown);
  const real = all.filter(trade => trade.real === true);
  const practice = all.filter(trade => trade.real !== true).map(trade => ({ ...trade, label: 'Practice' }));
  const variants = rows(status?.variants).flatMap(variant => rows(variant.positions).filter(shown)
    .map(trade => ({ ...trade, real: false, variant: variant.key, label: variant.name })));
  return { real, paper: [...practice, ...variants] };
}

// The number on the Positions button is exactly the number of cards the screen lists.
// Practice versions are counted only when the All list shows them (the Positions setting, off by default).
export function versionsInAll() { try { return window.localStorage.getItem('iom-pos-versions') === '1'; } catch { return false; } }
export function openTotal(status, withVersions = true) { const g = boardGroups(status); return g.real.length + g.paper.filter(trade => withVersions || !trade.variant).length; }

export function gainOf(trade) {
  if (trade?.entry == null || trade?.lastPrice == null || !Number.isFinite(Number(trade.quantity))) return null;
  return (Number(trade.lastPrice) - Number(trade.entry)) * Number(trade.quantity);
}
