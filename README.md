# Anil Kumble Stadium

Community sports club, membership, facility operations, and badminton matchmaking platform built with **Next.js 16**, **React 19**, **Prisma 7**, and **PostgreSQL**.

---

## Key Features

### Public Website & Stadium Events
- **Landing & Facility Directory** (`/`, `/facilities`, `/facilities/[badminton|gym|table-tennis|yoga|basketball]`) with live court/table statuses, crowd indicators, and provisional/confirmed facility schedules.
- **Public Events** (`/events`) allowing active members to browse and register for upcoming stadium events.
- **Membership Plans & Onboarding** (`/membership`, `/register`, `/login`) with unified sign-in redirecting staff/admins straight to their operational consoles.
- **About & Contact** (`/about`, `/contact`) driven by editable `ApplicationSetting` content.

### Member Portal (`/portal`)
- **Badminton & Table Tennis Matchmaking** (`/portal/games`, `/portal/games/[id]`):
  - `SINGLES` (2 players) and `DOUBLES` (2–4 players) games in `OPEN` or `APPROVAL` join mode.
  - Row-locked (`SELECT ... FOR UPDATE`) slot claiming to prevent double-booking the final slot, plus `Asia/Kolkata` past-slot and overlap checks.
  - Room PIN lookup (`/api/games/pin/lookup`), organizer participant removal & team approval, vacancy tracking, and automated waitlist cascades (`GameWaitlist`).
- **Player Discovery & Availability** (`/portal/find-players`, `/portal/availability`) and direct messaging (`/portal/messages`).
- **Facilities, Yoga & Basketball Interest** (`/portal/facilities`) for live court queues, morning-only yoga session registration, and shared-floor basketball interest registration.
- **Membership, Payments & Receipts** (`/portal/membership`, `/portal/receipts/[id]`) supporting Razorpay (when configured), signed server-side sandbox payments, and offline counter/UPI verification.
- **Profile & Notifications** (`/portal/profile`, `/portal/notifications`) with preference-aware in-app notifications.

### Staff Console (`/staff`)
- **Court & Table Status Management** (`/staff/courts`) for badminton (`B1`–`B4`) and table tennis (`TT1`–`TT2`).
- **Check-Ins & Membership Lookup** (`/staff/checkins`) for verifying member entry and counter status.
- **Game Attendance** (`/staff/attendance`) for marking `PRESENT` / `ABSENT` and tracking no-show flags.
- **Facility Issue Reporting** (`/staff/issues`) for logging and updating maintenance/floor issues.

### Admin & Super Admin Console (`/admin`)
- **Dashboard & Analytics** (`/admin`) with operational metrics and charts.
- **Member & Membership Management** (`/admin/members`, `/admin/members/[id]`, `/admin/memberships`) including expiry notifications and account status controls.
- **Staff Management** (`/admin/staff`) for creating/updating staff accounts, facility assignments, and password resets.
- **Payments & Refunds** (`/admin/payments`) for verifying offline payments and issuing refunds.
- **Facilities, Schedules & Content** (`/admin/facilities`, `/admin/content`, `/admin/settings`) for closures, schedules, facility imagery, and site settings.
- **Events, Yoga, Basketball & Games Moderation** (`/admin/events`, `/admin/yoga`, `/admin/basketball`, `/admin/games`) including explicit shared-floor basketball conversion (sets all 4 badminton courts to `BASKETBALL` mode until ended) and game PIN audits.
- **Reports & Audit Logs** (`/admin/reports`, `/admin/audit`) with CSV exports and `beforeState` / `afterState` audit trails.

---

## Tech Stack

- **Framework:** Next.js `16.4.6` (App Router, Turbopack in `dev`, Webpack in `build`)
- **UI:** React `19`, Tailwind CSS `v4`, `lucide-react`, `class-variance-authority`, `clsx`, `tailwind-merge`
- **Language & Validation:** TypeScript `5.9`, Zod `4`
- **Database & ORM:** PostgreSQL (local or Neon) with Prisma `7.10.1` (`@prisma/adapter-pg` + `pg`)
- **Testing & Linting:** Vitest `4`, ESLint `9` (`eslint-config-next`)
- **Package Manager:** `pnpm`

---

## Project Structure

```text
.
├── prisma/
│   ├── schema.prisma          # PostgreSQL data model & enums (generated to ./generated/prisma)
│   ├── migrations/            # Prisma SQL migrations
│   └── seed.ts                # Core facilities, plans, schedules, super admin & demo data seeder
├── public/                    # Static assets
├── src/
│   ├── app/                   # Next.js App Router pages & REST API route handlers (/api/*)
│   ├── components/            # UI primitives, layouts, auth, portal, staff, admin & event components
│   ├── domain/                # Pure domain rules (game state machine, permissions, time, unit tests)
│   ├── lib/                   # Shared utilities (Prisma client singleton, export helpers)
│   └── server/                # Server-side services (games, payments, memberships, staff, events, audit)
├── tests/
│   └── integration/           # PostgreSQL integration & concurrency tests
├── prisma.config.ts           # Prisma CLI configuration (loads .env)
├── next.config.ts             # Next.js configuration & security headers
└── vitest.config.mts          # Vitest configuration
```

---

## Getting Started

### 1. Prerequisites
- **Node.js** `>= 20.9.0`
- **pnpm** (lockfile is `pnpm-lock.yaml`)
- **PostgreSQL** database (local PostgreSQL or hosted Neon/Supabase Postgres)

### 2. Install Dependencies
```bash
pnpm install
```
`postinstall` automatically runs `prisma generate` to generate the Prisma Client into `generated/prisma/`.

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```

Key variables in `.env.example`:

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (pooled URL supported) |
| `DIRECT_URL` | Direct non-pooled PostgreSQL URL for Prisma migrations (optional if `DATABASE_URL` is direct) |
| `TEST_DATABASE_URL` | Dedicated PostgreSQL database URL used by integration tests |
| `SEED_ADMIN_EMAIL` | Email for the bootstrapped `SUPER_ADMINISTRATOR` account |
| `SEED_ADMIN_PASSWORD` | Password for the bootstrapped `SUPER_ADMINISTRATOR` account |
| `SEED_DEMO_DATA` | Set `"true"` in local development to seed demo admin, staff, and member accounts (ignored when `NODE_ENV=production`) |
| `SEED_DEMO_PASSWORD` | Password used for seeded demo accounts (`>= 8` chars) |
| `SANDBOX_PAYMENT_SECRET` | Server secret for signing sandbox payment callbacks |
| `CRON_SECRET` | Bearer/secret token protecting `POST /api/cron/reminders` |
| `APP_URL` | Public base URL without trailing slash (e.g., `http://localhost:3000`) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Optional Razorpay test/live keys; leave blank to use the sandbox payment workflow |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | Optional Supabase Storage configuration (default bucket: `avatars`) |

### 4. Apply Migrations & Seed the Database
```bash
pnpm db:migrate:deploy
pnpm db:seed
```
For local schema development with new migrations, use `pnpm db:migrate` (`prisma migrate dev`).

### 5. Run the Development Server
```bash
pnpm dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Available Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `pnpm dev` | `next dev` | Start local development server |
| `pnpm build` | `next build --webpack` | Build production bundle |
| `pnpm start` | `next start` | Run built production server |
| `pnpm vercel-build` | `prisma generate && prisma migrate deploy && next build --webpack` | Production build + migration deploy pipeline |
| `pnpm lint` | `eslint .` | Run ESLint across the repository |
| `pnpm typecheck` | `tsc --noEmit` | Run TypeScript type checking |
| `pnpm test` | `vitest run` | Run unit and integration test suites |
| `pnpm db:generate` | `prisma generate` | Generate Prisma Client |
| `pnpm db:migrate` | `prisma migrate dev` | Create/apply development migrations |
| `pnpm db:migrate:deploy` | `prisma migrate deploy` | Apply pending migrations |
| `pnpm db:push` | `prisma db push` | Push schema directly without migrations |
| `pnpm db:seed` | `tsx prisma/seed.ts` | Seed core data, super admin, and optional demo data |

---

## Testing & Quality Checks

Run static checks and unit tests:
```bash
pnpm typecheck
pnpm lint
pnpm exec vitest run src/
```

Run the full test suite (including PostgreSQL concurrency & integration tests in `tests/integration/stadium.test.ts` — requires `TEST_DATABASE_URL` pointing to a running PostgreSQL test database):
```bash
pnpm test
```

Build for production:
```bash
pnpm build
```

---

## Additional Documentation

- [REQUIREMENTS.md](./REQUIREMENTS.md) — Business rules, membership access rules, matchmaking invariants, and role permissions
- [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) — Relational schema overview
- [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) — API endpoints and payloads
- [SECURITY.md](./SECURITY.md) — Security controls, session handling, and payment signature checks
- [TESTING.md](./TESTING.md) — Test suite breakdown and verification notes
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Deployment guide for Vercel + PostgreSQL
- [CHANGELOG.md](./CHANGELOG.md) — Project change history
