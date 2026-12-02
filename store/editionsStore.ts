/**
 * Editions Store
 *
 * Shared client-side cache of the active special boxes, used by Navigation and
 * the homepage. Same pattern as deliveryStore: fetched once, concurrent requests
 * are deduplicated (module-level promise), re-fetched after 5 minutes.
 */

import { create } from 'zustand';
import type { ActiveEditionCard } from '@/lib/editions/discovery';

interface EditionsState {
  /** Active editions in staff order; empty before the first fetch and on error */
  editions: ActiveEditionCard[];
  /** True after the first fetch completes (success or failure) */
  isLoaded: boolean;
  /** Trigger a fetch (deduped + TTL-gated) */
  fetchEditions: () => Promise<void>;
}

const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

let lastFetchedAt = 0;
let fetchPromise: Promise<void> | null = null;

export const useEditionsStore = create<EditionsState>((set, get) => ({
  editions: [],
  isLoaded: false,

  fetchEditions: async () => {
    if (get().isLoaded && Date.now() - lastFetchedAt < CACHE_TTL) return;
    if (fetchPromise) return fetchPromise;

    fetchPromise = (async () => {
      try {
        const res = await fetch('/api/editions/active');
        if (!res.ok) {
          set({ editions: [], isLoaded: true });
          return;
        }
        const data: unknown = await res.json();
        set({ editions: Array.isArray(data) ? (data as ActiveEditionCard[]) : [], isLoaded: true });
      } catch {
        set({ editions: [], isLoaded: true });
      } finally {
        lastFetchedAt = Date.now();
        fetchPromise = null;
      }
    })();

    return fetchPromise;
  },
}));
