---
"fitflow": patch
---

Add a local test database so end-to-end tests can place orders and use the admin panel

The end-to-end tests now run against a local Supabase stack in Docker instead of being read-only. `pnpm db:start` starts it, and `pnpm test` rebuilds the database, starts its own copy of the app on port 3100 and runs the tests. They cover one-time orders as a guest and as a logged-in customer, with and without a promo code, registration with email confirmation, login, one customer being refused another's order, and the admin orders list and access checks. The test copy of the app cannot reach real services: it uses placeholder Brevo, Speedy and analytics credentials and every connection to an outside host fails, so no test run can send an email or create a waybill.

A baseline migration recreates the tables that were set up by hand before migrations existed, so the whole schema can be built from empty. It changes nothing on a database that already has them; on staging and production it should be marked as applied with `supabase migration repair --status applied 20251221000000`.

CI runs the tests on pull requests into `dev` and now reads the Supabase key from a secret, so it no longer appears in the logs. Problems found along the way are recorded in the new `issues/` folder. Nothing changes for customers or staff using the site.
