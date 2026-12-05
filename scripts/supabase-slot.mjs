/**
 * Runs the Supabase CLI against this worktree's own local stack:
 * `node scripts/supabase-slot.mjs start | stop | status | db reset`.
 * Behind `pnpm db:start`, `pnpm db:stop`, `pnpm db:status` and `pnpm db:reset`.
 *
 * Slot 0 (the main checkout) runs the CLI exactly as before. A linked
 * worktree without a slot stops here, before anything is started or reset.
 */

import slots from './worktree-slot.cjs';

const { runSupabase } = slots;

try {
  process.exit(runSupabase(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
