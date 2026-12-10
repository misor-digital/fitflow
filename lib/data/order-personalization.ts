/**
 * Order personalization (post-checkout) - Data Access Layer
 *
 * Server-only lookup for the thank-you page popup, authorized by a one-time
 * token. Saving goes through the shared order change handling
 * (`lib/order-edit/service.ts`), which checks the token again in the write.
 * Uses supabaseAdmin (service_role) so guest orders (no session) are supported.
 */

import 'server-only';

import { supabaseAdmin } from '@/lib/supabase/admin';
import { isOrderEditable } from '@/lib/order/changes';
import type { OrderRow } from '@/lib/supabase/types';

/**
 * Look up an order by its one-time personalization token.
 * Security-sensitive - NOT cached.
 *
 * Returns null if the token is unknown, expired, or the order is no longer
 * in an editable status (pending or confirmed).
 */
export async function getOrderByPersonalizationToken(
  token: string,
): Promise<OrderRow | null> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('personalization_token', token)
    .single();

  if (error || !data) {
    if (error && error.code !== 'PGRST116') {
      console.error('Error fetching order by personalization token:', error);
    }
    return null;
  }

  // Token expiry
  if (data.personalization_token_expires_at) {
    const expiresAt = new Date(data.personalization_token_expires_at);
    if (expiresAt < new Date()) {
      return null;
    }
  }

  // Order must still be editable
  if (!isOrderEditable(data.status)) {
    return null;
  }

  return data as OrderRow;
}
