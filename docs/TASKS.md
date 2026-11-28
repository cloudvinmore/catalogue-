# INDFURN Smart Catalogue — Task tracker

Deadline: Phase 1 live before **2026-12-10**. Tick items (`- [x]`) as they land.

## Setup
- [x] Install project skills (next-best-practices, vercel-react-best-practices, supabase-postgres-best-practices, frontend-design)
- [x] docs/PRD.md, CLAUDE.md, docs/TASKS.md, docs/DB_SCHEMA.md

## Milestone 1 — Core setup, database & auth
- [x] Next.js 15 + TS + Tailwind v4 + shadcn-style UI kit, `output: 'standalone'`, security headers
- [x] `.env.example`, `.gitignore` (env, skills temp), git init
- [x] `001_initial_schema.sql`: enums, 14 tables + doc_sequences, indexes, triggers, PI lock guard, `next_doc_number`, `admin_upsert_products`, buckets
- [x] `002_rls_policies.sql`: RLS on all tables, price-free views, dealer view, anon revoked, storage policies
- [x] `seed.sql`: app_settings defaults
- [x] Supabase clients (server / browser / service-role)
- [x] Middleware: session refresh, unauthenticated → `/login?next=`
- [x] Role helpers: `getSessionProfile`, `requireRole`, capability map
- [x] `/api/auth/employee-lookup` (greeting only, rate limited)
- [x] `/login`: scan ID card QR or type code → greeting → mandatory password
- [x] Sign out; inactive/unapproved/dealer accounts rejected on `/login`
- [x] Internal shell: top bar (search + scan placeholders), role-based nav, home tiles
- [x] `scripts/create-admin.ts` bootstrap

## Milestone 2 — Admin products, bulk upload & QR studio
- [x] Shared Zod schemas: product, variant, import row, employee, settings
- [x] `/admin/products` list: search, brand filter, hero thumbnails (signed URLs)
- [x] Product form: 3 brands, sub-brand, multi-category chips, tags, specs, prices, GST, pieces per set, active
- [x] Variants: colour name/hex, price delta, hero radio, multi-angle images
- [x] Client WebP compression (≤1200px, ~120KB) + optional Brand/SKU watermark
- [x] Save via `admin_upsert_products` (prune removed variants); delete product
- [x] Bulk import: template download → parse → per-row Zod preview → chunked upsert
- [x] `/admin/qr-studio`: select by brand/product/variant; A4 24 & 40, thermal 50x25 & 50x50; copies; set label
- [x] `/admin/employees`: create staff, activate/deactivate, reset password, ID card QR PDF
- [x] `/admin/settings`: advance discount rate, company profile, bank details, disclaimer, PI terms
- [x] `/p/[sku]` resolves product or variant SKU behind auth (price-free basic view until M3)
- [x] Dockerfile + docker-compose + README (setup, migrations, VPS hardening)
- [x] `npm run typecheck`, `npm run lint`, `npm run build` pass

## Milestone 3 — Catalogue, global search/QR & warehouse mode
- [x] `003_catalogue_search_claims.sql`: `products.search_text` (+trigram index, backfill), `catalogue_categories()`,
      claim review fields + stamp trigger, claim photos restricted to `claims/<uid>/`; 001/002 updated so re-runs stay safe
- [x] Persistent top bar: live search (name/SKU/colour SKU/colour/category/tag), category chips on focus, 1-tap scan
      button, active-customer slot (placeholder until M4), price-view toggle for sales/admin
- [x] `/catalogue`: Westla / Wonderwood / Both (GENERAL always included) + General-only chip; brand remembered in cookie
- [x] Product cards: lazy hero WebP (stable signed URLs, cached 5 h), brand badge, name, SKU, colour dots, role price
- [x] Product detail `/products/[id]` + `/p/[sku]` (product or colour SKU): swipe gallery, swatches swap photos + SKU (`?color=`)
- [x] Server-side price projection: warehouse → views only + `assertPriceFree`; sales/admin → MRP only by default,
      DP fetched only in "DP + MRP" mode (cookie). M4 replaces the toggle with the active customer's segment
- [x] `/scan`: continuous html5-qrcode, parses `/p/<SKU>` or raw SKU
- [x] Warehouse landing (big scan button + category chips only) and price-free product view with claim button
- [x] `/claims/new` (prefilled SKU, type, 1–4 compressed photos, notes) + `/claims` (mine) + `/admin/claims` review workflow
- [x] Verify warehouse network payloads contain no price fields (mock Supabase audit, see log)
- [ ] Negotiation strip (qty, `%`/`₹` discount, save to draft) — moved to M5: needs the M4 active customer + draft order
- [ ] Claim → optional customer link — moved to M4: needs the customers module

## Dev tooling — local Supabase (no Docker, no cloud)
- [x] `npm run dev:local`: PGlite-backed Auth + PostgREST + Storage stand-in (`scripts/local-supabase/`), `.env.local` writer,
      Next.js dev server, login cheat sheet; migrations + `seed.sql` auto-applied (re-applied when the SQL changes)
- [x] Dev seed: EMP-001 super_admin, EMP-002 sales_staff, EMP-003 warehouse_staff; 8 products with colour variants + photos; 1 claim
- [x] `npm run local:reset` (wipe + rebuild), `npm run local:smoke` (52 supabase-js checks), `.local-supabase/` git-ignored
- [ ] Extend the shim when M4/M5 need more (e.g. `gst_cache` upserts, payment webhook route): add a check to `smoke.ts` first

## Pre-M4 polish (real data, scanner, UI)
- [x] `products/` is git-ignored; `npm run import:products` (`scripts/import-real-products.ts`) turns it into 198 products /
      324 colours / 331 WebP photos (<=1200px, avg ~68 KB) across WESTLA / WONDERWOOD / GENERAL; `dev:local` and `local:reset` run it automatically
- [x] QR scanner rebuilt: serialised start/stop (Strict Mode safe), rear -> any -> front camera, switch camera, friendly insecure/denied/busy/no-camera states
      with Retry, "Scan from photo" (`scanFile`) fallback
- [x] UI redesign: alabaster/charcoal tokens, Instrument Sans, role-aware bottom nav (phone) + sidebar (desktop), image-first cards, photo brand tiles on Home,
      light login; warehouse payloads re-audited (0 price keys / ₹ in 19 responses)
- [ ] Prices for imported products are provisional: only the 35 GENERAL models in `OTHERS F.pdf` have a real price (read as DP, MRP = DP x 1.65 rounded);
      the other 163 carry placeholder prices and the tag `price-tbc`. Replace them (Excel import or the product form), then drop the tag.
- [ ] Confirm whether the PDF prices are DP or MRP, and whether they include GST

## Staff ID card login (pre-M4)
- [x] `004_staff_card_fields.sql` (organisation, doj, blood_group, emergency_phone; format checks) + same columns in 001 for fresh installs; DB_SCHEMA updated
- [x] `parseEmployeeQr`: company multi-line card text (also flattened), bare codes, `?emp=` URLs; extracts only the employee code
- [x] Phone normaliser (spaces, hyphens, +91, leading 0) and blood-group normaliser in `src/lib/validation/employee.ts`
- [x] `/admin/employees`: Organisation, Date of joining, Blood group, Emergency number on create and edit; ID card PDF has a "Full card QR" toggle (off = code-only)
- [x] Dev seed: IN1026 Thouheed Sha (warehouse_staff, `Store@12345`) + `.local-supabase/test-id-card-IN1026.png`; `local:smoke` now 62 checks
- [ ] Real staff: bulk-create from the staff Excel (needs the sheet columns; same fields as the form)

## Milestone 4 — Customers, returning lookup & GST health
- [ ] Replace top-bar customer slot + price toggle with the active session customer (segment decides DP vs MRP)
- [ ] Claim form: optional customer link (sales/admin)
- [ ] `/api/customers/lookup` (GSTIN first, then mobile) + Returning visitor card + start new visit
- [ ] Guided onboarding flow (exact PRD order, no email)
- [ ] `/api/gst/verify`: Zod, rate limit, 30-day `gst_cache`, Sandbox.co.in adapter + `GST_MOCK_MODE`
- [ ] Health rating (HEALTHY / CAUTION / HIGH_RISK) from 12-month GSTR-1/3B timeline; autofill name/address
- [ ] Visiting card front/back capture (WebP ~100KB, `visiting-cards` bucket)
- [ ] Session brand selection → active session customer → catalogue
- [ ] `/admin/leads`: filters + one-click `.xlsx` export

## Milestone 5 — Cart → Quotation / locked PI → payment
- [ ] Negotiation strip on product page (qty, `%`/`₹` discount, net unit + line total, save to draft, log interest)
- [ ] `/orders/[id]` draft: qty + `%`/`₹` discount per line, subtotal, discounts, CGST+SGST / IGST, grand total
- [ ] Quotation `QT-YYYY-NNNN`: B2B policy reminder, PDF with disclaimer, WhatsApp share
- [ ] PI path: PENDING_STOCK_CHECK → verified qty + notes → STOCK_VERIFIED (verified_by/at)
- [ ] Lock & generate PI `PI-YYYY-NNNN`: snapshot, PI_LOCKED, PDF with bank details, WhatsApp share
- [ ] Advance calculator (rate from settings) + offline cash/bank advance
- [ ] `/api/payments/create-link`: Razorpay Payment Links adapter + `PAYMENT_MOCK_MODE`, expiry, QR, countdown
- [ ] `/api/webhooks/razorpay`: constant-time HMAC, idempotent, ADVANCE_PAID / FULLY_PAID
- [ ] API guard tests for locked PI edits

## Milestone 6 — PWA offline, QA & deploy
- [ ] Serwist service worker: app shell, product JSON, thumbnails; internal roles only
- [ ] Online/offline badge
- [ ] Mobile/tablet expo stress test (375px, 768px, flaky network)
- [ ] Vercel production deploy + env vars
- [ ] Docker image build + VPS (UFW, SSH keys, Caddy HTTPS)

## Verification log
- [x] 2026-11-28: migrations 001/002/seed run twice in PGlite (idempotent); RLS checks pass — warehouse gets no rows from
      `products`/`product_variants` and no price columns in views, anon denied on tables and views, PI lock trigger blocks
      total/item edits but allows advance recording, `admin_upsert_products` admin-only, keeps photos, re-assigns hero on prune.
- [x] 2026-11-28: `npm run typecheck`, `npm run lint`, `npm run build` pass; unauthenticated `/`, `/admin/*`, `/p/<SKU>`, `/scan` redirect to `/login`.
- [x] 2026-11-28 (M3): 003 tested in PGlite on the M2 schema (upgrade path) and with 001/002/003 re-run in mixed orders;
      search_text backfill leaves `updated_at` untouched; categories RPC denied to anon; warehouse cannot update claims;
      claim-photo uploads outside `claims/<own uid>/` rejected; admin review stamps reviewer + time.
- [x] 2026-11-28 (M3): app run against a mock Supabase whose base tables return PRICED rows to every role. Warehouse:
      40 responses (HTML + RSC flight payload for 17 screens, 3 search calls) contain zero price values, price keys or ₹.
      Sales in MRP-only mode: no DP values anywhere; DP appears only in DP + MRP mode. Hidden product 404 for non-admins.
      End-to-end claim at 375px: WebP compression (36 KB) → upload → submit → My claims → admin review → resolved.
- [x] 2026-11-28 (M3): typecheck, lint, build clean.
- [ ] Live Supabase end-to-end: create admin, sign in, add product with photos, import Excel, print stickers, scan one
- [ ] Live check: warehouse login → browser DevTools network shows no price fields (repeat the mock audit on real data)
- [x] 2026-11-28 (local Supabase): `npm run dev:local` verified end to end in the browser against the PGlite stand-in —
      sign in as EMP-001/002/003 (ID lookup, password, session cookies, sign out); `/admin/products` (embedded
      `product_variants(*)`, signed hero photos), `/catalogue`, `/scan`, `/claims/new` (browser WebP upload to Storage →
      claim saved → thumbnail), all `/admin/*` pages, price toggle; warehouse HTML/RSC/JSON for catalogue, product,
      `/p/<SKU>`, search and claims contain no price keys or ₹; `local:reset` and a force-killed server recover cleanly;
      sessions survive a reset (fixed user ids). `local:smoke` 52/52, typecheck and lint clean.
