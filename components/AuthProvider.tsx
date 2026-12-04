'use client';

import { useEffect } from 'react';
import { createClient } from '@/lib/supabase/browser';
import { useAuthStore } from '@/store/authStore';
import { useOrderStore } from '@/store/orderStore';
import type { AuthUser } from '@/store/authStore';

/**
 * The order draft (sessionStorage) belongs to the account that typed it, so it
 * is not shown to another account in the same tab.
 *
 * - The draft has an owner who is not `userId`: another customer's draft, so
 *   the whole draft and the last-order record (it holds an email) are dropped.
 * - The draft has no owner and `userId` has just signed in (a guest's draft,
 *   or none): the box, the answers and the promo code stay, as the guest keeps
 *   ordering as the customer, but the contact and delivery details typed
 *   before signing in are dropped. A conversion keeps them: they come from the
 *   preorder, not from whoever sat at the keyboard.
 * - The draft is the signed-in customer's own: left alone (reloads, tab focus
 *   and token refreshes do not clear it).
 */
function reconcileOrderDraft(userId: string, justSignedIn: boolean) {
  const order = useOrderStore.getState();
  if (order.draftOwnerId && order.draftOwnerId !== userId) {
    order.reset();
    sessionStorage.removeItem('fitflow-last-order');
  } else if (!order.draftOwnerId && justSignedIn && !order.conversionToken) {
    order.clearPersonalDetails();
  }
}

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

    // Check initial session
    async function initSession() {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();

      if (session?.user) {
        // Signed in as someone else than the draft's owner (e.g. in another tab)
        reconcileOrderDraft(session.user.id, false);
        await fetchAndSetProfile(session.user.id, session.user.email ?? '');
      } else {
        clear();
      }
    }

    // Fetch profile and update store
    async function fetchAndSetProfile(userId: string, email: string) {
      try {
        // Fetch profile from a lightweight API endpoint
        const res = await fetch('/api/auth/profile');
        if (res.ok) {
          const profile = await res.json();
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
        } else {
          clear();
        }
      } catch {
        clear();
      }
    }

    initSession();

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === 'SIGNED_IN' && session?.user) {
          // A repeated SIGNED_IN for the account already signed in (e.g. on
          // tab focus) is not a new sign-in.
          const justSignedIn = useAuthStore.getState().user?.id !== session.user.id;
          reconcileOrderDraft(session.user.id, justSignedIn);
          await fetchAndSetProfile(session.user.id, session.user.email ?? '');
        } else if (event === 'SIGNED_OUT') {
          clear();
          // Nothing typed or ordered while signed in stays for the next visitor.
          useOrderStore.getState().reset();
          sessionStorage.removeItem('fitflow-last-order');
        } else if (event === 'TOKEN_REFRESHED' && session?.user) {
          // Profile might have changed - refresh
          await fetchAndSetProfile(session.user.id, session.user.email ?? '');
        }
      }
    );

    return () => {
      subscription.unsubscribe();
    };
  }, [setUser, clear, setLoading]);

  return <>{children}</>;
}
