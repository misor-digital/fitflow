import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Check rate limit using Supabase-backed counter.
 * Returns true if the request is within limits.
 *
 * @param key - Unique identifier (e.g., "order:{ip}" or "promo:{ip}")
 * @param maxRequests - Max requests in the window
 * @param windowSeconds - Window duration in seconds
 */
export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  return runRateLimit(key, maxRequests, windowSeconds, true);
}

/**
 * Same as checkRateLimit, but fails CLOSED: when the counter cannot be read or
 * written, the request is refused. For operations that hold a limited resource
 * (such as stock reservations), where "no limit" is worse than a short outage.
 */
export async function checkRateLimitStrict(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  return runRateLimit(key, maxRequests, windowSeconds, false);
}

async function runRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  failOpen: boolean
): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin.rpc('check_rate_limit', {
      p_key: key,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      console.error('Rate limit check failed:', error);
      return failOpen; // checkRateLimit: don't block requests if rate limiting fails
    }

    return data as boolean;
  } catch (err) {
    console.error('Rate limit error:', err);
    return failOpen;
  }
}
