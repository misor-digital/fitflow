/**
 * Editions Store
 *
 * Shared client-side cache of the special boxes on offer, used by Navigation and
 * the homepage. Same dedupe pattern as deliveryStore: concurrent requests share one
 * module-level promise. Unlike deliveryStore the freshness limit is the 60 seconds of
 * the API's HTTP cache, and `useActiveEditions` keeps the list fresh while the page stays
 * open (a poll timed to the moment the answer turns stale, plus a revalidation when the tab
 * becomes visible or the window gets focus), so a switched-off box does not stay in the
 * menu of an open tab.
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
 * The special boxes on offer. Loads them on mount and then keeps them fresh while the
 * page is open: the next poll is a timeout set for the moment the current answer turns
 * stale (the last fetch finished + EDITIONS_CACHE_TTL), set again after every fetch,
 * successful or not. Polling stops while the tab is hidden; when the tab becomes visible
 * or the window gets focus the list is revalidated at once (gated, deduped).
 */
export function useActiveEditions(): ActiveEditionCard[] {
  const editions = useEditionsStore((state) => state.editions);
  const fetchEditions = useEditionsStore((state) => state.fetchEditions);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const schedule = () => {
      clearTimeout(timer);
      if (stopped || document.visibilityState !== 'visible') return;
      // The small margin keeps a timer that fires a hair early from only finding the gate shut.
      // Without a finished fetch yet (nothing to measure from) the poll waits one full period.
      const wait = lastFetchedAt > 0 ? Math.max(lastFetchedAt + EDITIONS_CACHE_TTL - Date.now(), 0) + 100 : EDITIONS_CACHE_TTL;
      timer = setTimeout(refresh, wait);
    };

    const refresh = () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') {
        clearTimeout(timer);
        return;
      }
      fetchEditions().finally(schedule);
    };

    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchEditions]);

  return editions;
}
