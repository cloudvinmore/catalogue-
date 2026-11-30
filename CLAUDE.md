# INDFURN Smart Catalogue

Internal showroom/expo catalogue, customer profiling and Quotation/PI app for INDFURN (B2B furniture, Kerala).
Phase 1 (internal staff only) must ship before **2026-12-10**. Full spec: `docs/PRD.md`. Progress: `docs/TASKS.md`.
Schema reference: `docs/DB_SCHEMA.md`. Update TASKS.md (`- [x]`) as work lands.

## Stack
- Next.js 15 App Router + TypeScript (strict), React 19, `output: 'standalone'`
- Tailwind v4 (CSS-first tokens in `src/app/globals.css`) + shadcn-style components in `src/components/ui`, lucide-react
- Supabase: Postgres + Auth + Storage via `@supabase/ssr`. No ORM, no generated types (domain types in `src/lib/types.ts`)
- Zod 4 (shared client/server schemas in `src/lib/validation`) + React Hook Form
- `jspdf` + `qrcode` (sticker/ID/order PDFs), `html5-qrcode` (scanner), `xlsx` (SheetJS CDN build), `browser-image-compression`; Sandbox.co.in GSP + Razorpay Payment Links behind `GST_MOCK_MODE` / `PAYMENT_MOCK_MODE`

## Folder map
```
supabase/migrations/   001 schema+functions, 002 RLS+views+storage, 003 search+claims, 004 staff card fields, 005 passkeys, 006 customer visits (M4 RPCs); seed.sql
scripts/local-supabase/ zero-Docker local Supabase (PGlite + Auth/REST/Storage shim), dev seeds, `dev:local` runner. Dev tooling only: the only src/ code aware of it is `src/lib/supabase/local-proxy.ts` (no-op with a real Supabase URL)
scripts/create-admin.ts, src/middleware.ts  bootstrap first super_admin; session refresh + redirect unauthenticated → /login (covers /p/[sku])
src/lib/supabase/       server.ts (RSC/actions), client.ts (browser), admin.ts (service role, server-only)
src/lib/auth/           roles.ts (capabilities), session.ts (getSessionProfile, requireRole), portal.ts (which door a role may use)
src/lib/catalogue.ts    ROLE-AWARE reads (getViewer, listCatalogue, getProductDetail, resolveSku, searchProducts). getViewer is the ONE place that decides price mode
src/lib/catalogue-shared.ts, price-guard.ts  brand views/price mode/payload types (client-safe); assertPriceFree() throws if a price key reaches a price-free viewer
src/lib/customer-session.ts  active visit: signed httpOnly cookie `indfurn_visit` (names the visit only; customer/segment re-read through RLS every request)
src/lib/customers.ts, leads.ts  sales/admin reads: returning lookup, directory, detail, expo leads (server-only, RLS applies)
src/lib/gst/            types + rateGstHealth, deterministic mock, adapter (Sandbox.co.in + 30-day gst_cache via service role)
src/lib/validation/, images/, qr/  zod schemas shared by forms/actions/import; WebP compression + watermark (client); QR payloads + sticker PDFs
src/lib/orders.ts, money.ts, payments/adapter.ts, pdf/order-pdf.ts  M5: server order logic, paise maths (shared with the browser preview), Razorpay + mock, A4 PDFs
src/lib/webauthn/       passkeys: rp.ts (rpID/origin from the host, allowlisted), store.ts (service role), client.ts (browser)
src/app/login/          STAFF portal (sales/warehouse): scan ID card barcode or QR / typed ID, then Face ID / fingerprint or password
src/app/admin/login/    OWNER/ADMIN portal (super_admin): ID + password or 1-tap Face ID / fingerprint, no scanner
src/app/(internal)/     authenticated shell: catalogue, products/[id], p/[sku], scan, claims, customers (new, [id]); orders (list, [id]); admin/* = super_admin only (admin/leads = expo leads + .xlsx)
src/app/api/            auth/employee-lookup, webauthn/*, customers/{lookup,search} (POST only, PII never in URLs), gst/verify (sales/admin, rate limited), search, orders/{items,[id]}, docs/[id]/pdf, payments/{create-link,mock-pay}, webhooks/razorpay (public, HMAC)
```

## Non-negotiable rules
1. **Warehouse sees zero prices.** `warehouse_staff` must never receive `dp_price`, `mrp_price`, `price_delta`
   or any computed price in any payload (RSC props, JSON, action results). Warehouse code paths read ONLY
   `products_public` / `product_variants_public` (all reads go through `src/lib/catalogue.ts`, which runs
   `assertPriceFree` on warehouse payloads). Base tables `products` / `product_variants` are RLS-limited to
   `super_admin` + `sales_staff`. Never pass `key: undefined` for a price to a client component: the key is still serialized.
2. **DP is B2B-only.** Never ship `dp_price` to the client "hidden". `getViewer()` decides: active RETAIL/ARCHITECT_DESIGNER visit => server selects
   MRP-only columns and the DP toggle is locked (the `indfurn_price_mode` cookie is ignored, `setPriceMode` refuses 'dealer'); active B2B visit => DP + MRP
   (cookie may drop to MRP for presenting); no active customer => cookie-driven, default MRP only. Warehouse never resolves a customer.
   `dealer_staff` (Phase 2) reads `products_dealer` where `dp_price` is NULL and only `marked_up_price` is set.
3. **A scan never authenticates.** The ID card barcode (Staff ID only) and QR (full details) only fill in the employee code.
   Sign-in always needs the password OR a verified passkey (Face ID / fingerprint, user verification required). Never read
   role/password from scanned text. `/api/auth/employee-lookup` is portal-aware and returns only first name, designation and
   whether a passkey exists; rate limited.
4. **Every server action / route handler** calls `requireRole(...)` (or `requireSession`) before doing work and
   validates input with Zod. Never trust client-provided role, price or totals.
5. **Service role key is server-only** (`src/lib/supabase/admin.ts` imports `server-only`). Use it only for
   auth admin (create/reset staff, minting the session after a verified passkey), passkey/challenge storage, gst_cache, payment links + the signed webhook. Everything else uses the user's session so RLS applies.
6. **Locked PIs are immutable** (DB triggers `guard_locked_order` / `guard_locked_items` + API guard). Revisions = new document.
7. **GENERAL brand is always included** in Westla/Wonderwood/Both views.
8. **No public data.** anon has no grants; all buckets private (signed URLs). Offline PWA caching: internal staff only, never dealer roles.
9. Secrets never use `NEXT_PUBLIC_`; `.env*` is git-ignored (except `.env.example`). 10. Money: `numeric` in DB, rounded in one place (`src/lib/money.ts`), shown in `en-IN` ₹.

## Customers, visits and GST (Milestone 4)
- Customer data (`customers`, `customer_visits`, visiting cards, `gst_cache`) is **sales/admin only**: warehouse is blocked at the page (`requireRole`), the API
  (`authorize` -> 403) and RLS; `/admin/leads` is `super_admin` only; Customers is hidden from warehouse in `src/lib/nav.ts`.
- Onboarding and "Start new visit" use the RPCs `create_customer_with_visit` / `start_customer_visit` (atomic, security invoker), then `activateVisit` sets the
  visit cookie + brand pool. Lookup is GSTIN first, then mobile; duplicates are blocked and point to the returning-visit card. Mobile/GSTIN travel in POST bodies only.
- The visit cookie is cleared on sign-in, sign-out and passkey sign-in, and `getActiveCustomer` only honours a visit whose `handled_by` is the signed-in user (shared tablets).
- GST health is computed server-side (cache-first), never trusted from the client, never blocks saving. `GST_MOCK_MODE` defaults to true (`32AABCH1234A1Z5` healthy,
  `32CAUTN1234A1Z5` caution, `32RISKY1234A1Z5` high risk). The Sandbox.co.in endpoints in `src/lib/gst/adapter.ts` are unverified against live credentials.

## Orders, quotations, PIs and payments (Milestone 5)
- Sales/owner only (warehouse: 403 on every route, redirect on pages, no Orders tab). Mutations are JSON routes (`/api/orders/items`, `PATCH /api/orders/[id]`, one `op` per call).
- Prices are GST-EXCLUSIVE. All figures come from `src/lib/money.ts` in paise; the server recomputes from the DB and the segment (B2B = DP, retail/architect = MRP, DP never selected for them).
  A client sends product, colour, qty and discount only: never a price, tier or total (extra keys are dropped). `line_total = net × qty`, GST per line, `grand = Σ line + GST`.
- Lifecycle is enforced in SQL (`007_orders_workflow.sql`): status machine trigger, items editable only in DRAFT, PI lock needs `STOCK_VERIFIED`, locked PIs immutable even for admin. Revisions are NEW drafts.
- Advance: `apply_advance` (atomic, idempotent per payment id): discount = `round2(advance_paid × rate/100)`, balance = `max(0, total − advance − discount)`; overpayment refused; "Full settlement" = max advance with balance 0.
- Webhook `/api/webhooks/razorpay` is public but trusts only the HMAC-SHA256 of the raw body (constant-time). `PAYMENT_MOCK_MODE` must be exactly `true` to mock; "Simulate payment" posts a SIGNED event to that same route.

## Roles
`super_admin` (everything) · `sales_staff` (catalogue, customers, orders/QT/PI, payments, claims) · `warehouse_staff` (search, scan, price-free product view, claims) ·
Phase 2: `dealer_owner`, `dealer_staff`. A role counts only when `profiles.is_active` and `approval_status = 'APPROVED'` (`app.role()` is NULL otherwise).

## Sign-in doors and passkeys
- `/login` = staff portal (`sales_staff`, `warehouse_staff`). `/admin/login` = owner/admin portal (`super_admin`). The rule lives in `src/lib/auth/portal.ts`
  and is enforced on the server (sign-in action, lookup, passkey routes); the other door answers with a pointer, never a session.
  Middleware: `/admin/login` is public by EXACT match; every other `/admin/*` stays protected.
- Passkeys (WebAuthn, `@simplewebauthn`): register after a normal sign-in (`/account`); `login/verify` checks challenge, origin, rpID, signature, counter and user verification, then
  mints a normal session (admin `generateLink` + `verifyOtp`). rpID/origin: localhost, `*.trycloudflare.com` (non-prod), the `NEXT_PUBLIC_APP_URL` host, `WEBAUTHN_ALLOWED_HOSTS`.
- Dev tunnel: `allowedDevOrigins` lets `*.trycloudflare.com` load `/_next/*`; a local Supabase URL is proxied via `/api/local-supabase/*`.

## Auth details
Staff sign in with a synthetic email `<employee_code lowercased>@staff.indfurn.local` + password (`src/lib/auth/employee.ts`); admin creates staff from `/admin/employees`.
The ID card QR is readable multi-line text; `parseEmployeeQr` extracts ONLY the `employee_code` (also bare codes, `?emp=` URLs). Role, active status and password always
come from Supabase. `buildStaffCardText` prints the card (admin can switch to a code-only QR). Card fields live on `profiles` (migration 004). Owner card is optional.

## Look and feel
Quiet showroom: alabaster canvas `#FAF9F7`, white hairline surfaces, charcoal `#18181B` text AND primary actions (no coloured buttons). Colour is reserved for brands (Westla
slate-navy, Wonderwood teak, General stone, a dot beside the name) and product photos. One typeface (Instrument Sans), sentence case, no all-caps labels. `src/lib/nav.ts` is the
single role-aware nav list (phones: 5-tab bottom bar, Scan filled; desktop: sidebar). Cards are image-first (1:1 crop biased low to hide baked-in titles).

## Conventions
- Server Components by default; `'use client'` only for interactive leaves. Async `params`/`searchParams`/`cookies()`. Mutations = Server Actions in `actions.ts`
  next to the route, returning `{ ok: true, ... } | { ok: false, error }`.
- Product writes: RPC `admin_upsert_products`. SKUs are uppercase (trigger); categories free-text, case-sensitive. Images are Storage paths, not URLs: product photos via
  `signImagePaths` (shared 5 h cache), claim photos and visiting cards per-user via `signPrivatePaths`.
- UI copy: sentence case, plain verbs ("Save product", not "Submit"). Mobile-first; test at 375px.

## Commands
```
npm run dev          # http://localhost:3000
npm run typecheck | lint | build   # tsc --noEmit | eslint | next build
npm run create-admin # first super_admin (needs SUPABASE_SERVICE_ROLE_KEY in .env.local)
npm run dev:local    # local Supabase (PGlite, no Docker/cloud) + Next.js; writes .env.local, prints logins (EMP-001/002/003)
npm run local:reset  # wipe + re-seed .local-supabase (stop dev:local first); import:products = real catalogue from products/ (dev:local runs it)
npm run local:smoke  # self-test of the running local Supabase + app (240+ checks; the HTTP, passkey, M4 and M5 checks need dev:local up)
```
Local dev: `dev:local` re-applies 00_platform + migrations + seed.sql when they change. The shim runs each request as the caller's Postgres role (RLS is real); if the app needs a
PostgREST/Storage feature it lacks, extend `scripts/local-supabase/` and add a check to `smoke.ts`. Migrations: run `001_*.sql` … `007_*.sql` in order, then `supabase/seed.sql`
(idempotent, any order). Test SQL in PGlite first. After changing SQL, update `docs/DB_SCHEMA.md`.

## Project skills (.claude/skills)
next-best-practices, vercel-react-best-practices, supabase-postgres-best-practices, frontend-design, web-design-guidelines, unslop-ui. Load supabase-postgres-best-practices
before any SQL/RLS change. New screens: frontend-design while building, then web-design-guidelines (a11y/UX audit) and unslop-ui (cut AI-looking copy and chrome) as a final pass.
