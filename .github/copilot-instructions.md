# FitFlow: shared instructions

These rules apply to every agent and every chat in this repository. Role-specific rules live in `.github/agents/`.

## What this is

FitFlow is a subscription-box shop with a customer area and a staff admin panel. Real customers place orders and receive emails through it, so data and money mistakes are costly.

- Next.js (App Router) with React and TypeScript; versions are in `package.json`.
- Tailwind CSS for styling, Zustand for client state (`store/`).
- Supabase for the database, auth and row-level security.
- Brevo for email, Speedy for delivery.
- pnpm is the only package manager.
- User-facing text is Bulgarian. Match the tone and wording of the existing copy.

## Where things live

| Path | Contents |
|---|---|
| `app/` | Pages and API routes |
| `components/` | UI components, grouped by area (`account/`, `admin/`, `order/`, ...) |
| `lib/data/` | Database queries. New queries go here, not in pages or components |
| `lib/auth/` | Session, permission and access checks |
| `lib/supabase/` | Supabase clients (browser, server, admin) and hand-written types in `types.ts` |
| `supabase/migrations/` | Database migrations; the source of truth for the schema |
| `supabase/schema.sql` | Reference copy of the schema |
| `docs/` | Workflow, release, hotfix and setup documentation |
| `notes/` | Feature plans. Git-ignored, so they stay on this machine |
| `issues/` | Problems found while working on something else, one file each, written to be pasted into a GitHub issue: `bug/` and `tech-dept/` |

## Commands

```bash
pnpm lint       # ESLint; also runs on every push through the pre-push hook
pnpm build      # Production build; this is also the type check
pnpm dev        # Local dev server; port depends on the worktree slot
pnpm db:start   # Start the local Supabase stack in Docker (needed by the tests)
pnpm test       # Playwright end-to-end tests in tests/e2e, against the local stack
```

`pnpm test` rebuilds the local database and starts its own copy of the app (port 3100 in slot 0, or 3100 + 10*N in slot N). It needs Docker and `pnpm db:start` first; if the local stack is not running it stops with a message saying so. Report that instead of working around it.

Linked worktrees need `pnpm worktree:slot auto` before `pnpm dev`, `pnpm db:*` or `pnpm test`. Agents may assign a slot in their own worktree and must report doing so; never choose slot 0 in a linked worktree or run database commands in another worktree. See `docs/worktrees.md`; two simultaneous test runs need `--workers=2` each.

The tests cover the public pages, access checks, guest and logged-in one-time orders, promo codes, registration and login, the admin orders list, and changes after checkout (customer and guest edits, cancellation, the staff review queue, the waybill reservation). They do not cover subscriptions (beyond carrying an order change over), Speedy offices, creating real waybills, email content, campaigns or cron jobs. Passing them does not show that a feature outside that list works. Say exactly which commands were run and how they ended.

Rules for tests in `tests/e2e/`:

- Import `test` and `expect` from `tests/e2e/fixtures.ts`, never from `@playwright/test`. For a second visitor in one test use the `secondPage` fixture, not `browser.newContext()`. The fixture blocks browser requests to any host other than the app and the local Supabase stack.
- The test server runs with the local Supabase keys, placeholder credentials for Brevo, Speedy and analytics, and every outgoing connection to another host blocked (`tests/e2e/env.ts`, `tests/e2e/block-outbound.mjs`). Never weaken or bypass these, and never point the tests at a hosted database.
- When the app starts reading a new environment variable that reaches an outside service, add it to `blockedServices` in `tests/e2e/env.ts`.
- When a change alters a journey the tests cover, update the tests in the same commit. A new customer or admin journey gets a test.
- Test data is invented. Never copy real customer names, emails or addresses into tests or `supabase/seed.sql`.

## Branches and commits

The full workflow is in `docs/workflow.md`. The parts that matter while developing:

- Work on a feature branch created from `dev`. Never commit on `dev`, `stage` or `main`.
- Agents commit locally and stop there. Do not push, open pull requests, merge, tag or rewrite history; the user does those.
- Do not bump the version, edit `CHANGELOG.md` or add a changeset. Those happen on `stage` at release time.
- Write commit messages as one plain sentence saying what changed for the user, like the existing history.

## Database

- Schema changes are new files in `supabase/migrations/`, named `YYYYMMDDHHMMSS_short_description.sql`. Never edit a migration that already exists.
- Never apply a migration, run SQL or run a script against a remote database. Write the file and report that it needs applying. The Supabase CLI in this repository is linked to a hosted project, so never run `supabase db push`, `supabase migration repair` or any command with `--linked`.
- The local stack is the exception: `pnpm db:reset` applies every migration to the local database, and a new migration must pass it.
- When a migration changes tables, columns or functions, update `lib/supabase/types.ts` and `supabase/schema.sql` to match.
- Every new table needs row-level security policies in the same migration.

## Safety

- Never read out, print, log or commit the contents of `.env*` files or any key or token.
- The service-role (admin) Supabase client is for server code only. Never import it into a client component.
- Every admin page and admin API route must check the caller's permissions through `lib/auth/`.
- Prices, discounts and totals are calculated and validated on the server. Never trust a value sent by the browser.
- The local dev server may be connected to a database with real customer data. Do not place orders, send emails, or create, change or delete records unless the user has said the environment is safe for that.

## Scope

- Change only what the task needs. Do not refactor or reformat nearby code.
- When you find a problem outside the task, do not fix it. Report it, and if it is worth its own issue, add a file for it in `issues/bug/` or `issues/tech-dept/` following `issues/README.md`.
- Do not add a dependency without the user's agreement.
