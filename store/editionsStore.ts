/**
 * Editions Store
 *
 * Shared client-side cache of the special boxes on offer, used by Navigation and
 * the homepage. Same dedupe pattern as deliveryStore: concurrent requests share one
 * module-level promise. Unlike deliveryStore the freshness limit is the 60 seconds of
 * the API's HTTP cache, and `useActiveEditions` revalidates while the page stays open
 * (every minute while visible, and when the tab becomes visible or the window gets
 * focus), so a switched-off box does not stay in the menu of an open tab.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import type { ActiveEditionCard } from '@/lib/editions/discovery';

interface EditionsState {
  /** Special boxes on offer in staff order; empty before the first fetch */
  editions: ActiveEditionCard[];
  /** True after the first fetch completes (success or failure) */
  isLoaded: boolean;
  /** Trigger a fetch (deduped + gated to once per EDITIONS_CACHE_TTL) */
  fetchEditions: () => Promise<void>;
}

/** Equals the API's `max-age`: never show an answer older than the HTTP cache allows */
export const EDITIONS_CACHE_TTL = 60 * 1000;

let lastFetchedAt = 0;
let fetchPromise: Promise<void> | null = null;

export const useEditionsStore = create<EditionsState>((set, get) => ({
  editions: [],
  isLoaded: false,

  fetchEditions: async () => {
    if (get().isLoaded && Date.now() - lastFetchedAt < EDITIONS_CACHE_TTL) return;
    if (fetchPromise) return fetchPromise;

    fetchPromise = (async () => {
      try {
        const res = await fetch('/api/editions/active');
        if (!res.ok) {
          // A failed refresh keeps what is on screen; before the first answer nothing is offered
          set({ isLoaded: true });
          return;
        }
        const data: unknown = await res.json();
        set({ editions: Array.isArray(data) ? (data as ActiveEditionCard[]) : [], isLoaded: true });
      } catch {
        set({ isLoaded: true });
      } finally {
        lastFetchedAt = Date.now();
        fetchPromise = null;
      }
    })();

    return fetchPromise;
  },
}));

/**
 * The special boxes on offer. Loads them on mount and revalidates every minute while
 * the page is visible and whenever the tab becomes visible or the window regains focus.
 */
export function useActiveEditions(): ActiveEditionCard[] {
  const editions = useEditionsStore((state) => state.editions);
  const fetchEditions = useEditionsStore((state) => state.fetchEditions);

  useEffect(() => {
    fetchEditions();

    const revalidate = () => {
      if (document.visibilityState === 'visible') fetchEditions();
    };
    const timer = setInterval(revalidate, EDITIONS_CACHE_TTL);
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [fetchEditions]);

  return editions;
}
