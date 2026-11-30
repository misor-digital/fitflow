# [Tech Debt]: Reference schema is behind the migrations

Template: Tech Debt (`.github/ISSUE_TEMPLATE/tech-dept.yaml`)
Labels: `tech-debt`

### Context

`supabase/schema.sql` is described in the README as the complete schema reference, with the migrations as the source of truth. It no longer matches them. A database built from the migrations with `pnpm db:reset` has 30 tables in the `public` schema; `supabase/schema.sql` creates 24. These six are missing from the reference:

- `delivery_confirmation_reminders`
- `email_otp_verifications`
- `feedback_form_history`
- `feedback_forms`
- `feedback_responses`
- `order_price_history`

Only table names were compared. Columns, indexes, functions, policies and enum values were not, so the reference may be behind in those as well. `lib/supabase/types.ts` is written by hand from the same information and was not compared either.

Related cleanup in the same area:

- `supabase/migrations/add_promo_code_columns.sql` has no timestamp in its name, so the Supabase CLI skips it. Its columns are now created by the baseline migration `20251221000000_baseline_preorders_schema.sql`. The file can be removed once that is confirmed to be safe for the hosted databases.
- The README lists `SUPABASE_SERVICE_ROLE_KEY` among the environment variables, but the code reads `SUPABASE_SECRET_KEY`.

Possible ways to close this, to be decided in the issue:

- Regenerate `supabase/schema.sql` from the local database after `pnpm db:reset`, and add a check that fails when the two differ.
- Or drop the reference copy and point readers to the migrations and the local database.
- Generate the TypeScript types from the local database, as planned in `docs/supabase-type-generation.md`, instead of maintaining them by hand.

### Risk if not addressed

- Anyone reading the reference, including the Copilot agents, which are told to keep it up to date, works from a wrong picture of the database.
- A hand-written type that disagrees with the real table is not caught by the build, and shows up as a runtime error.
- The longer the gap grows, the harder it is to tell an intended difference from a mistake.

### Urgency

Low
