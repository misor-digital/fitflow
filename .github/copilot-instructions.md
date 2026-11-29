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

## Commands

```bash
pnpm lint       # ESLint; also runs on every push through the pre-push hook
pnpm build      # Production build; this is also the type check
pnpm dev        # Local dev server on port 3000
pnpm test:e2e   # Playwright smoke tests in tests/e2e; starts the dev server if it is not running
```

The Playwright tests are read-only smoke tests: pages load and logged-out visitors are turned away. They do not cover placing orders, logging in or any admin action, so passing them does not show that a feature works. Say exactly which commands were run and how they ended.

Rules for tests in `tests/e2e/`:

- Import `test` and `expect` from `tests/e2e/fixtures.ts`, never from `@playwright/test`. The fixture blocks every request that is not a read and every request to another host.
- Do not weaken or bypass that guard, and do not write a test that submits a form, until a separate test database exists.
- The script is named `test:e2e` on purpose. Do not rename it to `test`: CI runs `pnpm test --if-present` and has no browsers or test database yet.

## Branches and commits

The full workflow is in `docs/workflow.md`. The parts that matter while developing:

- Work on a feature branch created from `dev`. Never commit on `dev`, `stage` or `main`.
- Agents commit locally and stop there. Do not push, open pull requests, merge, tag or rewrite history; the user does those.
- Do not bump the version, edit `CHANGELOG.md` or add a changeset. Those happen on `stage` at release time.
- Write commit messages as one plain sentence saying what changed for the user, like the existing history.

## Database

- Schema changes are new files in `supabase/migrations/`, named `YYYYMMDDHHMMSS_short_description.sql`. Never edit a migration that already exists.
- Never apply a migration, run SQL or run a script against a remote database. Write the file and report that it needs applying.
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
- Do not add a dependency without the user's agreement.
