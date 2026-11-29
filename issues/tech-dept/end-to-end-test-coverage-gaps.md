# [Tech Debt]: End-to-end tests do not cover subscriptions, Speedy delivery, emails, campaigns or cron jobs

Template: Tech Debt (`.github/ISSUE_TEMPLATE/tech-dept.yaml`)
Labels: `tech-debt`

### Context

The end-to-end tests added in #268 and #270 cover the public pages, the access checks on `/account` and `/admin`, one-time orders delivered to an address (guest and logged in, with and without a promo code), registration and login, and finding an order in the admin list.

The following are not covered. Each needs something the current setup does not have, which is why they were left out.

| Area | What is not tested | What it needs first |
|---|---|---|
| Subscriptions | Creating, pausing, cancelling and changing frequency; the orders generated for each cycle | Tests only; the local database is enough |
| Delivery to a Speedy office or automat | Choosing an office, the price for each method, the saved office on the order | The office picker is an embedded Speedy page, which the tests block. Needs a stand-in for it |
| Waybills and courier pickup | Creating and cancelling waybills, the dispatch panel, tracking updates | A stand-in for the Speedy API. Today every call to it fails by design |
| Emails | That an order confirmation is sent, and what it contains | A stand-in for Brevo that records what would have been sent. Today the call is blocked and the app carries on |
| Email campaigns | Building recipients, sending, unsubscribe, webhooks | The same Brevo stand-in |
| Cron jobs | Order generation, delivery reminders, tracking | Calling the cron routes from a test with the test `CRON_SECRET`; some also need the Speedy and Brevo stand-ins |
| Admin actions | Changing an order's status, applying a promo code, creating a customer, managing addresses, settings | Tests only |
| Preorder conversion | Converting a legacy preorder by token link | Seed data for a preorder with a valid token |
| Account pages | Editing the profile, managing addresses, changing the password, password reset | Tests only; password reset needs the email stand-in |
| Prices | Combinations of box type, promo code, delivery method and free-shipping threshold | Better as unit tests on the server-side calculation than as browser tests |

Two limits of the current setup are worth fixing along the way:

- The tests run against the dev server, so the production build is never exercised by them.
- The Tester agent checks acceptance criteria in the app started with `pnpm dev`, which may be connected to real data. A script that starts the app against the local database for manual checks, reusing `tests/e2e/env.ts`, would let it check criteria that create or change records.

Suggested order: subscriptions and admin order actions first, because they need no new tooling and involve money; then a Brevo stand-in, which unlocks emails, campaigns and password reset together; then Speedy.

### Risk if not addressed

- A change that breaks subscriptions, waybills or customer emails passes CI. These are the parts where a mistake costs money or reaches customers.
- Agents and reviewers may read a green test run as "the feature works" for areas the tests never touch.
- Bugs keep being found by customers or staff instead of by the tests. The first run of the order tests already found one (see `issues/bug/order-refused-without-profile-phone.md`).

### Urgency

Medium
