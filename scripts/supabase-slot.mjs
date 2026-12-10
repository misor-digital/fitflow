/**
 * Runs the Supabase CLI against this worktree's own local stack:
 * `node scripts/supabase-slot.mjs start | stop | status | db reset`.
 * Behind `pnpm db:start`, `pnpm db:stop`, `pnpm db:status` and `pnpm db:reset`.
 *
 * Slot 0 passes arguments through. Nonzero slots reject flags that select a
 * different stack or workdir. An unslotted linked worktree stops here.
 */

import slots from './worktree-slot.cjs';

const { runSupabase } = slots;

try {
  process.exit(runSupabase(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
