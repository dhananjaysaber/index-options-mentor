import { useSyncExternalStore } from 'react';

// The wide-screen layouts. Phones and tablets keep the earlier screens.
const QUERY = '(min-width:1024px)';
const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(QUERY) : null);

export default function useDesktop() {
  return useSyncExternalStore(
    notify => { const list = media(); list?.addEventListener('change', notify); return () => list?.removeEventListener('change', notify); },
    () => Boolean(media()?.matches),
    () => false);
}
