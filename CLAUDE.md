# INDFURN Smart Catalogue

Internal showroom/expo catalogue, customer profiling and Quotation/PI app for INDFURN (B2B furniture, Kerala).
Phase 1 (internal staff only) must ship before **2026-12-10**. Full spec: `docs/PRD.md`. Progress: `docs/TASKS.md`.
Schema reference: `docs/DB_SCHEMA.md`. Update TASKS.md (`- [x]`) as work lands.

## Stack
- Next.js 15 App Router + TypeScript (strict), React 19, `output: 'standalone'`
- Tailwind v4 (CSS-first tokens in `src/app/globals.css`) + shadcn-style components in `src/components/ui`, lucide-react
- Supabase: Postgres + Auth + Storage via `@supabase/ssr`. No ORM, no generated types (domain types in `src/lib/types.ts`)
- Zod 4 (shared client/server schemas in `src/lib/validation`) + React Hook Form
- `jspdf` + `qrcode` (sticker/ID PDFs), `html5-qrcode` (scanner), `xlsx` (SheetJS CDN build), `browser-image-compression`
- Integrations (M4/M5): Sandbox.co.in GSP + Razorpay Payment Links, both behind `GST_MOCK_MODE` / `PAYMENT_MOCK_MODE`

## Folder map
```
supabase/migrations/   001 schema+triggers+functions, 002 RLS+views+storage policies, 003 search+claims, 004 staff ID card fields; seed.sql
scripts/create-admin.ts  bootstrap first super_admin (service role)
scripts/local-supabase/ zero-Docker local Supabase (PGlite + Auth/REST/Storage shim), dev seed, `dev:local` runner. Dev tooling only: src/ never branches on it
src/middleware.ts       session refresh + redirect unauthenticated → /login (covers /p/[sku])
src/lib/supabase/       server.ts (RSC/actions), client.ts (browser), admin.ts (service role, server-only)
src/lib/auth/           roles.ts (capabilities), session.ts (getSessionProfile, requireRole)
src/lib/catalogue.ts    ROLE-AWARE reads (getViewer, listCatalogue, getProductDetail, resolveSku, searchProducts)
src/lib/catalogue-shared.ts  brand views, price mode, payload types (client-safe)
src/lib/price-guard.ts  assertPriceFree(): throws if a price-like key reaches a price-free viewer
src/lib/validation/     zod schemas shared by forms, server actions, bulk import, claims
src/lib/images/         WebP compression + canvas watermark (client only)
src/lib/qr/             QR payloads + A4/thermal sticker PDF builder
src/app/login/          Employee ID QR scan / typed code + mandatory password
src/app/(internal)/     authenticated shell: catalogue, products/[id], p/[sku], scan, claims; admin/* = super_admin only
```

## Non-negotiable rules
1. **Warehouse sees zero prices.** `warehouse_staff` must never receive `dp_price`, `mrp_price`, `price_delta`
   or any computed price in any payload (RSC props, JSON, action results). Warehouse code paths read ONLY
   `products_public` / `product_variants_public` (all reads go through `src/lib/catalogue.ts`, which runs
   `assertPriceFree` on warehouse payloads). Base tables `products` / `product_variants` are RLS-limited to
   `super_admin` + `sales_staff`. Never pass `key: undefined` for a price to a client component — the key is
   still serialized; spread it in only when present.
2. **DP is B2B-only.** When the active customer is `RETAIL` or `ARCHITECT_DESIGNER`, server code must select
   MRP-only columns; never ship `dp_price` to the client "hidden". Until M4, sales/admin price view comes from the
   `indfurn_price_mode` cookie (default MRP only; DP selected only in 'dealer' mode). `dealer_staff` (Phase 2) reads
   `products_dealer` where `dp_price` is NULL and only `marked_up_price` is set.
3. **QR never authenticates.** Employee ID QR only fills the employee code; Supabase password sign-in is always
   required. `/api/auth/employee-lookup` returns a greeting only (first name + designation), rate limited.
4. **Every server action / route handler** calls `requireRole(...)` (or `requireSession`) before doing work and
   validates input with Zod. Never trust client-provided role, price or totals.
5. **Service role key is server-only** (`src/lib/supabase/admin.ts` imports `server-only`). Use it only for
   auth admin (create/reset staff), gst_cache, payment webhooks. Everything else uses the user's session so RLS applies.
6. **Locked PIs are immutable** (DB trigger `app.guard_locked_order` + API guard). Revisions = new document.
7. **GENERAL brand is always included** in Westla/Wonderwood/Both views.
8. **No public data.** anon has no grants; all buckets private (serve via signed URLs). Offline PWA caching is
   for internal staff only; never cache for dealer roles.
9. Secrets never use `NEXT_PUBLIC_`. `.env*` is git-ignored (except `.env.example`).
10. Money: `numeric` in DB, round to 2 decimals in one place (`src/lib/money.ts`), display with `en-IN` ₹ format.

## Roles
`super_admin` (everything) · `sales_staff` (catalogue, customers, cart/QT/PI, payments, claims) ·
`warehouse_staff` (search, scan, price-free product view, claims) · Phase 2: `dealer_owner`, `dealer_staff`.
A role only counts when `profiles.is_active` and `approval_status = 'APPROVED'` (`app.role()` returns NULL otherwise).

## Auth details
Staff sign in with a synthetic email `<employee_code lowercased>@staff.indfurn.local` + password
(`src/lib/auth/employee.ts`). Admin creates staff from `/admin/employees` (service role `auth.admin.createUser`).
The company ID card QR holds readable multi-line text (`Staff Name: ...`, `Staff ID: IN1026`, `Designation`, `Organisation`, `Department`,
`DOJ`, `Blood Group`, `Phone No`, `EM NO`). `parseEmployeeQr` extracts ONLY the `employee_code` from it (also accepts bare codes and `?emp=` URLs);
role, active status and the password always come from Supabase, never from the QR. `buildStaffCardText` produces the card text for printing
(admin can switch to a code-only QR). Phones are normalised (`normalizePhone`) and card fields live on `profiles` (migration 004).
The owner (`super_admin`) signs in with ID + password; carrying a card is optional.

## Look and feel
Quiet showroom: alabaster canvas `#FAF9F7`, white hairline surfaces, charcoal `#18181B` text AND primary actions (no coloured buttons).
Colour is reserved for brands (Westla slate-navy, Wonderwood teak, General stone, shown as a dot beside the name) and the product photos.
One typeface (Instrument Sans), sentence case, no all-caps labels. Navigation: `src/lib/nav.ts` is the single role-aware list; phones get the
fixed bottom bar (Scan is the filled item), desktop the sidebar. Cards are image-first (1:1 crop biased low to hide baked-in titles; the detail
gallery shows the whole 4:5 photo). Tokens live in `src/app/globals.css`.

## Conventions
- Server Components by default; `'use client'` only for interactive leaves. Async `params`/`searchParams`/`cookies()`.
- Mutations = Server Actions in `actions.ts` next to the route, returning `{ ok: true, ... } | { ok: false, error }`.
- Product writes go through RPC `admin_upsert_products(jsonb, prune)` (atomic product + variants).
- Images are stored as Storage object paths (not URLs). Product photos: `signImagePaths` (batched, 6 h URLs reused
  for 5 h so phones can cache). Claim photos are per-user: `signPrivatePaths`, never the shared cache.
- SKU codes are uppercase (DB trigger normalises). Categories are free-text arrays, matched case-sensitively as entered.
- UI copy: sentence case, plain verbs ("Save product", not "Submit"). Mobile-first; test at 375px.

## Commands
```
npm run dev          # http://localhost:3000
npm run typecheck    # tsc --noEmit
npm run lint
npm run build
npm run create-admin # interactive: first super_admin (needs SUPABASE_SERVICE_ROLE_KEY in .env.local)
npm run dev:local    # local Supabase (PGlite, no Docker/cloud) + Next.js; writes .env.local, prints logins (EMP-001/002/003)
npm run local:reset  # wipe + re-seed .local-supabase (stop dev:local first)
npm run import:products # real catalogue from products/ (git-ignored) -> products, colours, WebP photos; dev:local runs it for you
npm run local:smoke  # self-test of the running local Supabase via supabase-js (62 checks)
```
Local dev: `npm run dev:local` re-applies 00_platform + migrations + seed.sql automatically when those files change (hash in `.local-supabase/state.json`), so new migrations need no manual step. The shim runs every request as the caller's Postgres role, so RLS is real; if the app starts using a PostgREST/Storage feature the shim lacks, extend `scripts/local-supabase/` and add a check to `smoke.ts`.
Migrations: run `001_*.sql` … `004_*.sql` in order, then `supabase/seed.sql` in the Supabase SQL editor (all
idempotent; keep them re-runnable in any order). Test SQL changes in PGlite with stubbed `auth`/`storage` before
handing them over. After changing SQL, update `docs/DB_SCHEMA.md`.

## Project skills (.claude/skills)
next-best-practices, vercel-react-best-practices, supabase-postgres-best-practices, frontend-design.
Load supabase-postgres-best-practices before any SQL/RLS change.
