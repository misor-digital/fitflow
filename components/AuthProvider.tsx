'use client';

import { useEffect } from 'react';
import { createClient } from '@/lib/supabase/browser';
import { useAuthStore } from '@/store/authStore';
import type { AuthUser } from '@/store/authStore';

/**
 * Listens to Supabase auth state changes and syncs to the Zustand store.
 * Must be placed in the root layout (below <body>).
 * 
 * On mount: checks current session.
 * On auth change: updates store (login, logout, token refresh).
 */
export default function AuthProvider({ children }: { children: React.ReactNode }) {
  const { setUser, clear, setLoading } = useAuthStore();

  useEffect(() => {
    const supabase = createClient();
    let authRevision = 0;

    // Fetch profile and update store
    async function fetchAndSetProfile(userId: string, email: string) {
      const revision = ++authRevision;
      setLoading(true);
      try {
        // Fetch profile from a lightweight API endpoint
        const res = await fetch('/api/auth/profile');
        if (!res.ok) {
          console.error('[AuthProvider] Profile request failed:', res.status);
          if (revision === authRevision) clear();
          return;
        }

        const profile = await res.json();
        if (revision === authRevision) {
          const authUser: AuthUser = {
            id: userId,
            email,
            firstName: profile.first_name ?? '',
            lastName: profile.last_name ?? '',
            phone: profile.phone ?? null,
            userType: profile.user_type ?? 'customer',
            staffRole: profile.staff_role ?? null,
            avatarUrl: profile.avatar_url ?? null,
          };
          setUser(authUser);
        }
      } catch (error) {
        console.error('[AuthProvider] Could not load the profile:', error);
        if (revision === authRevision) {
          clear();
        }
      }
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'SIGNED_IN' && session?.user) {
          void fetchAndSetProfile(session.user.id, session.user.email ?? '');
        } else if (event === 'SIGNED_OUT') {
          authRevision += 1;
          clear();
        } else if (event === 'TOKEN_REFRESHED' && session?.user) {
          // Profile might have changed - refresh
          void fetchAndSetProfile(session.user.id, session.user.email ?? '');
        }
      }
    );

    async function initSession() {
      setLoading(true);
      const revision = authRevision;
      const { data: { session }, error } = await supabase.auth.getSession();

      if (revision !== authRevision) return;
      if (error) {
        console.error('[AuthProvider] Could not read the current session:', error);
        clear();
      } else if (session?.user) {
        await fetchAndSetProfile(session.user.id, session.user.email ?? '');
      } else {
        clear();
      }
    }

    void initSession();

    return () => {
      authRevision += 1;
      subscription.unsubscribe();
    };
  }, [setUser, clear, setLoading]);

  return <>{children}</>;
}
