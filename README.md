# FitFlow - Next.js Application

A modern subscription box e-commerce platform for active women, built with Next.js 15, TypeScript, Tailwind CSS, Supabase, and Zustand.

## Features

- **Order System** - Multi-step order flow with guest checkout and authenticated checkout
- **Order Tracking** - Track orders by email + order number
- **Preorder Conversion** - Convert legacy preorders to full orders via token-based links
- **Authentication** - Supabase Auth with email/password, session management, password reset
- **Admin Panel** - Staff dashboard for orders, promo codes, analytics, content, and settings
- **Promo Codes** - Database-driven promotional discount codes with validation
- **Dynamic Pricing** - Box prices and currency conversion managed via database
- **Address Management** - Save, edit, and reuse shipping addresses
- **Email Notifications** - Transactional emails via Brevo (confirmation, contacts sync)
- **Analytics** - Google Analytics 4 + Meta Pixel + Meta Conversions API (server-side)
- **GDPR Compliance** - Cookie consent banner with granular preferences
- **Responsive Design** - Mobile-first approach
- **Type Safety** - Full TypeScript with Supabase-generated types

## Tech Stack

- **Framework**: Next.js 15 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Database**: Supabase (PostgreSQL + Auth + RLS)
- **State Management**: Zustand with session persistence
- **Email**: Brevo (Sendinblue) transactional API
- **Analytics**: GA4 + Meta Pixel + Meta CAPI
- **Package Manager**: pnpm

## Project Structure

```
fitflow/
├── app/
│   ├── api/
│   │   ├── address/            # Address CRUD API
│   │   ├── admin/              # Admin API (orders, stats)
│   │   ├── auth/               # Auth helpers
│   │   ├── catalog/            # Box types, options, prices
│   │   ├── order/              # Order creation + tracking
│   │   ├── preorder/           # Legacy: link API only (preorder creation disabled)
│   │   └── promo/              # Promo code validation
│   ├── order/                  # Order flow (main customer journey)
│   │   ├── page.tsx            # Multi-step order page
│   │   ├── convert/            # Preorder-to-order conversion
│   │   ├── thank-you/          # Order confirmation
│   │   └── track/              # Order tracking by email
│   ├── admin/                  # Admin panel (staff only)
│   │   ├── analytics/          # Analytics dashboard
│   │   ├── content/            # Content management
│   │   ├── orders/             # Orders + legacy preorders view
│   │   ├── promo/              # Promo code management
│   │   ├── settings/           # Site configuration
│   │   └── staff/              # Staff management
│   ├── account/                # User account + profile
│   ├── auth/                   # Auth callback handler
│   ├── login/                  # Login page
│   ├── register/               # Registration page
│   ├── forgot-password/        # Password reset request
│   ├── reset-password/         # Password reset form
│   ├── setup-password/         # Initial password setup
│   ├── about/                  # About page
│   ├── faqs/                   # FAQ page
│   ├── cookies/                # Cookie policy
│   ├── privacy/                # Privacy policy
│   ├── terms/                  # Terms of service
│   ├── page.tsx                # Home / landing page
│   └── layout.tsx              # Root layout
├── components/
│   ├── order/                  # Order flow components
│   ├── admin/                  # Admin panel components
│   ├── Navigation.tsx          # Main navigation bar
│   ├── Footer.tsx              # Site footer
│   └── ...                     # Shared components
├── lib/
│   ├── analytics/              # GA4 + Meta tracking
│   ├── auth/                   # Auth DAL + session helpers
│   ├── consent/                # GDPR cookie consent
│   ├── constants/              # App constants + version
│   ├── data/                   # Database queries (catalog, prices, orders)
│   ├── email/                  # Email service + templates
│   ├── legal/                  # Legal content loaders
│   ├── order/                  # Order domain (types, validation, transform)
│   ├── catalog/                # Shared catalog domain (box types, pricing, validation)
│   ├── supabase/               # Supabase clients (browser, server, admin)
│   └── utils/                  # Shared utilities (rate limiting, sanitization)
├── store/
│   ├── authStore.ts            # Auth state (Zustand)
│   └── orderStore.ts           # Order form state (Zustand + sessionStorage)
├── supabase/
│   ├── schema.sql              # Complete schema reference (documentation only)
│   └── migrations/             # All database migrations (source of truth)
└── scripts/
    └── seed-super-admin.ts     # Seed initial super admin user
```

## Getting Started

### Prerequisites

- Node.js 18+
- pnpm (`npm install -g pnpm`)
- Supabase project (local or hosted)

### Installation

```bash
cd fitflow
pnpm install
```

### Environment Variables

Create `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

NEXT_PUBLIC_SITE_URL=http://localhost:3000

# Brevo (email)
BREVO_API_KEY=your-brevo-api-key
BREVO_SENDER_EMAIL=info@fitflow.bg
BREVO_SENDER_NAME=FitFlow

# Analytics
NEXT_PUBLIC_GA_MEASUREMENT_ID=G-XXXXXXXXXX
NEXT_PUBLIC_META_PIXEL_ID=your-pixel-id
META_CAPI_ACCESS_TOKEN=your-capi-token

# Cron Job Authentication
CRON_SECRET=your-cron-secret-here
ADMIN_EMAIL=admin@fitflow.bg

# Brevo Cron Notification Template IDs (optional - set after creating templates)
# BREVO_CRON_SUCCESS_TEMPLATE_ID=0
# BREVO_CRON_ERRORS_TEMPLATE_ID=0
# BREVO_CRON_FAILURE_TEMPLATE_ID=0
```

### Development

```bash
pnpm dev          # Start dev server (default port 3000)
pnpm dev --port 4000  # Custom port
```

### Production

```bash
pnpm build        # Build for production
pnpm start        # Start production server
pnpm lint         # Run ESLint
```

## Pages & Routes

| Route | Description |
|-------|-------------|
| `/` | Landing page with CTA to order flow |
| `/order` | Box, required selections and delivery details |
| `/order/confirm` | Review and confirm the order or subscription |
| `/order/track` | Track order by email + order number |
| `/order/convert?token=...` | Convert legacy preorder to order |
| `/order/thank-you` | Order confirmation page |
| `/login` | Login |
| `/register` | Registration |
| `/account` | User profile |
| `/account/edit` | Edit profile |
| `/account/security` | Change password |
| `/admin` | Admin dashboard |
| `/admin/orders` | Orders management |
| `/admin/orders/legacy` | Legacy preorders view |
| `/admin/promo` | Promo code management |
| `/about`, `/faqs` | Info pages |

## API Routes

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/api/order` | Create a new order |
| `GET` | `/api/order/track` | Track order by email + order number |
| `POST` | `/api/preorder/link` | Link historical preorder to account |
| `GET/POST` | `/api/address` | Address CRUD |
| `GET` | `/api/catalog/prices` | Box prices with optional promo |
| `GET` | `/api/catalog/options` | Form options (sports, colors, etc.) |
| `GET` | `/api/promo/validate` | Validate promo code |
| `GET/POST` | `/api/admin/*` | Admin endpoints (staff only) |

## Database

The database is managed via Supabase with PostgreSQL and Row Level Security (RLS).

**Tables**: `orders`, `order_status_history`, `preorders` (legacy), `box_types`, `promo_codes`, `options`, `site_config`, `user_profiles`, `addresses`, `rate_limits`

**Key functions**: `generate_order_id()`, `calculate_box_prices()`, `check_rate_limit()`, `increment_promo_usage()`, `enforce_single_default_address()`, `ensure_default_on_delete()`

See [supabase/schema.sql](supabase/schema.sql) for the complete schema reference. Migrations in `supabase/migrations/` are the source of truth.

## Architecture Notes

### Order Flow
1. Customer selects a box, dietary requirements and any required clothing sizes, enters delivery details, and reviews the order on `/order/confirm`.
2. One-time orders support guests; subscriptions require an account. Authenticated customers can save and reuse addresses.
3. Optional personalization is offered after checkout. Eligible one-time orders use a short-lived, single-use token; subscription preferences require an authorized session.
4. The server validates prices, discounts and delivery fees. If a reviewed promo is no longer valid, the customer can remove it and retry.

### Preorder → Order Conversion
Legacy preorders can be converted to full orders via token-based links. The conversion flow prefills order data from the preorder, and the customer completes the shipping address step.

## Scripts

```bash
pnpm dev             # Start development server
pnpm build           # Build for production
pnpm start           # Start production server
pnpm lint            # Run ESLint
pnpm test            # Run the end-to-end tests (needs the local database)
pnpm db:start        # Start the local Supabase stack in Docker
pnpm db:stop         # Stop it
pnpm db:reset        # Rebuild the local database from the migrations and seed
```

### End-to-end tests

The tests in `tests/e2e/` use Playwright and run against a local Supabase stack, never against a hosted database. They cover public pages and access checks; guest and customer one-time checkout; subscription checkout with address, office and locker delivery; saved addresses, promos and staff ownership; revealed boxes; post-checkout personalization and token handling; selected conversion and generated-order cases; registration/login; and the admin orders list.

Speedy selection is simulated, inline authentication uses a locally seeded code, and external services are blocked. The tests do not establish that live email or Speedy integration, the full subscription lifecycle, waybills, campaigns, or complete cron workflows work.

Setup, once per machine (Docker must be installed and running):

```bash
pnpm exec playwright install chromium
pnpm db:start        # the first start downloads the Docker images
```

Then:

```bash
pnpm test
```

Each run rebuilds the local database from `supabase/migrations/` and `supabase/seed.sql`, creates the test accounts, builds the guarded production app and starts it on port 3100. Tests run serially by default. A dev server you already have running on port 3000 is left alone and is never used by the tests. Set `E2E_SKIP_DB_RESET=1` to keep the database between runs while writing a test.

How the tests are kept away from real data and real services:

- The test server is started with the local Supabase URL and keys, and with placeholders for the Brevo, Speedy and analytics credentials, so the values in `.env` are not used (`tests/e2e/env.ts`).
- The test server refuses to start unless Supabase is a local address, and every connection it makes to a host other than this machine fails (`tests/e2e/block-outbound.mjs`). No test run can send an email, create a waybill or report an analytics event.
- In the browser, every test imports `test` from `tests/e2e/fixtures.ts`, which blocks service workers and requests to any host other than the app and the local Supabase stack.

Emails sent by the local auth service, such as the registration confirmation, are caught by Mailpit at http://127.0.0.1:54324. Supabase Studio for the local database is at http://127.0.0.1:54323.

### Local database

`pnpm db:reset` builds the whole schema from empty. The first migration, `20251221000000_baseline_preorders_schema.sql`, recreates the tables and functions that were set up by hand before migrations were introduced. It does nothing on a database that already has the `preorders` table. On staging and production it should be marked as applied instead of being run:

```bash
supabase migration repair --status applied 20251221000000
```

## Documentation

Additional docs are in the `docs/` directory:
- [Auth Setup](docs/auth-setup.md)
- [Email Setup](docs/email-setup.md)
- [GDPR Cookie Consent](docs/gdpr-cookie-consent.md)
- [Meta CAPI Setup](docs/meta-capi-setup.md)
- [Database Refactor](docs/database-refactor.md)
- [Releases](docs/releases.md)
- [Rollback](docs/rollback.md)

## License

This project is private and proprietary.

---

**Built with care for FitFlow**
