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
- [ ] Persistent top bar: global search (name/SKU/category), category chips, scan button, active customer pill
- [ ] `/catalogue`: brand pills Westla / Wonderwood / Both (+GENERAL) and General-only chip
- [ ] Product cards: lazy hero WebP, brand badge, name, SKU, colour dots, segment-appropriate price
- [ ] Product detail `/products/[id]` + `/p/[sku]`: gallery, colour swatches swap images + variant SKU
- [ ] Negotiation strip (sales/admin): qty, `%`/`₹` discount, net unit + line total, save to draft (logs interest)
- [ ] Server-side price projection by active customer segment (no DP for retail/architect)
- [ ] `/scan`: continuous html5-qrcode, parses `/p/<SKU>` or raw SKU
- [ ] Warehouse landing (search + big scan button) and price-free product view
- [ ] `/claims/new` (prefilled SKU, type, customer link, 1–4 photos, notes) + `/admin/claims` workflow
- [ ] Verify warehouse network payloads contain no price fields

## Milestone 4 — Customers, returning lookup & GST health
- [ ] `/api/customers/lookup` (GSTIN first, then mobile) + Returning visitor card + start new visit
- [ ] Guided onboarding flow (exact PRD order, no email)
- [ ] `/api/gst/verify`: Zod, rate limit, 30-day `gst_cache`, Sandbox.co.in adapter + `GST_MOCK_MODE`
- [ ] Health rating (HEALTHY / CAUTION / HIGH_RISK) from 12-month GSTR-1/3B timeline; autofill name/address
- [ ] Visiting card front/back capture (WebP ~100KB, `visiting-cards` bucket)
- [ ] Session brand selection → active session customer → catalogue
- [ ] `/admin/leads`: filters + one-click `.xlsx` export

## Milestone 5 — Cart → Quotation / locked PI → payment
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
- [ ] Live Supabase end-to-end: create admin, sign in, add product with photos, import Excel, print stickers, scan one
- [ ] Live check: warehouse login → network payloads contain no price fields
