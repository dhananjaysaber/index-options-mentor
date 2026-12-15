import { useCallback, useState } from 'react';

// Filters stay as you set them while you move between tabs. They are kept in memory for the session and in
// the browser's session storage, and they start again from the defaults when the app is closed.
const memory = new Map();
const storeKey = key => `iom-filters-${key}`;

export function useKeptFilters(key, defaults) {
  const [value, setValue] = useState(() => {
    if (memory.has(key)) return memory.get(key);
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(storeKey(key)) || 'null');
      if (saved && typeof saved === 'object') return { ...defaults, ...saved };
    } catch { /* storage not available: start from the defaults */ }
    return defaults;
  });
  const update = useCallback(next => setValue(previous => {
    const chosen = typeof next === 'function' ? next(previous) : next;
    memory.set(key, chosen);
    try { window.sessionStorage.setItem(storeKey(key), JSON.stringify(chosen)); } catch { /* ignore */ }
    return chosen;
  }), [key]);
  return [value, update];
}
