# Worktree slots

Linked worktrees otherwise share the same local Supabase containers, ports and
browser cookies. A reset in one can erase another worktree's database. Slots
give each worktree its own local stack and app ports.

| | Main checkout (slot 0) | Slot N (1-9) |
|---|---|---|
| Project | `fitflow` | `fitflow-sN` |
| Supabase ports | From `supabase/config.toml` | Each base port + 100*N |
| Dev | `http://localhost:3000` | `http://sN.localhost:3000+10*N` |
| Tests | `http://localhost:3100` | `http://localhost:3100+10*N` |

For example slot 1 uses dev port 3010, test port 3110 and API port 54421.
The main checkout remains slot 0. Choosing 0 in a linked worktree deliberately
shares its database and test port, including destructive resets.

## Set up

From your existing checkout, create a worktree and then work in that directory:

```bash
git worktree add ../fitflow-feature -b feature/my-feature dev
cd ../fitflow-feature
pnpm install
pnpm worktree:slot list
pnpm worktree:slot auto
pnpm db:start
pnpm db:reset
pnpm dev
```

In another terminal in the same worktree, use `pnpm test`. It resets that
slot's database. For two simultaneous test runs use `pnpm test --workers=2`
in each worktree to limit memory use. `pnpm worktree:slot` shows the URLs.
Before selecting a slot, inspect `list` for leftover stacks: automatic
assignment checks worktrees, not leftover Docker data. Choose a different
unused slot explicitly if necessary.

The Supabase CLI 2.76 reads `SUPABASE_PROJECT_ID` and
`SUPABASE_<SECTION>_<KEY>` overrides; the wrappers set them from the committed
`supabase/config.toml`. Assignment also writes a marked, ignored
`supabase/.env.local`, which the CLI loads for hand-typed commands. An existing
unmarked file is never overwritten. CLI flags, environment variables, CLI
versions and other commands can override this convenience: only `pnpm db:*`
and `pnpm test` are guaranteed to use the slot. This is local tooling, not a
security boundary. Do not use linked or remote database commands through it.
The wrapper reports only the name of a refused flag, but pnpm normally echoes
its arguments before the wrapper starts. Do not put credentials in command
arguments; `pnpm --silent db:...` also suppresses pnpm's command echo.

For slots 1-9, `pnpm dev` obtains local Supabase keys from that slot, but other
services such as Brevo, Speedy and analytics still use the normal environment
and may be real. Do not create orders or send emails unless it is safe.
Each stack uses several containers and considerable memory; stop unused stacks
with `pnpm db:stop`.

## Rebasing existing branches

After this work lands on `dev`, rebase each feature branch onto `dev` in its
own worktree. Conflicts may occur in the test setup's reset line and agent
instructions. Existing test setups that use `APP_PORT`, `APP_URL`,
`localSupabase()` and `appEnv()` inherit the slot settings; retain those
interfaces when resolving conflicts. Assign a slot before running the tests.

## Clean-up

Run `pnpm worktree:slot list` to see worktrees and Docker projects without an
owner. Before removing a worktree, check for uncommitted changes and detached
commits not reachable from a branch. In the worktree to remove, stop its own
stack and delete its local data with `pnpm db:stop --no-backup`. Then, from
another checkout, run `git worktree remove <path>`. Use `git worktree prune`
only for registrations whose directories are already gone.

For a leftover project with no worktree, inspect the project ID and data first.
The list shows a `pnpm exec supabase stop --project-id "<id>" --no-backup`
command for each; run it only when you intend to delete that project's data.
Do not use `--all`. Remove obsolete build or scratch folders only after
checking their contents and confirming they are no longer needed.
