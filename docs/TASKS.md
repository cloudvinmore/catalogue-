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
- [x] Claim → optional customer link (done in M4)

## Dev tooling — local Supabase (no Docker, no cloud)
- [x] `npm run dev:local`: PGlite-backed Auth + PostgREST + Storage stand-in (`scripts/local-supabase/`), `.env.local` writer,
      Next.js dev server, login cheat sheet; migrations + `seed.sql` auto-applied (re-applied when the SQL changes)
- [x] Dev seed: EMP-001 super_admin, EMP-002 sales_staff, EMP-003 warehouse_staff; 8 products with colour variants + photos; 1 claim
- [x] `npm run local:reset` (wipe + rebuild), `npm run local:smoke` (160+ supabase-js and HTTP checks), `.local-supabase/` git-ignored
- [x] Shim extended for M4 (embedded `!inner` + embedded filters, `gst_cache` upserts, visiting-card path policy), checked in `smoke.ts` (164 checks); M5 payment webhook route still to do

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

## Login architecture (pre-M4)
- [x] Tunnel fixes: `allowedDevOrigins`, `/api/local-supabase/*` proxy for browser Supabase calls and signed image URLs (local only), `icon.svg`, stale `.next` cleanup in `dev:local`
- [x] Scanner reads QR + Code 128/39/93, Codabar, EAN-13/8, ITF in a wide box (`mode="id"`); `parseStaffIdScan` takes the bare Staff ID or the card QR text
- [x] `/admin/employees`: previews both codes per person; prints ID card (CR80, QR + barcode), full QR labels, ID-only QR labels, or Code 128 barcode labels
- [x] Two doors: `/login` (staff) and `/admin/login` (owner/admin); portal enforced server-side; `/admin/login` public by exact match, other `/admin/*` protected (replaced by `/owner/login` in Phase A)
- [x] `005_webauthn_passkeys.sql` (+ 001/002 mirrors, DB_SCHEMA): `user_passkeys`, `webauthn_challenges` with RLS (own rows only; challenges service-role only)
- [x] Passkeys: register from Account menu / `/account` / first-login banner; list + remove devices; staff 1-tap unlock after ID scan; owner 1-tap on `/admin/login`
- [x] Local shim: `admin/generate_link` + `verify` so passkey sign-in mints a real session (same calls as real Supabase)
- [x] `local:smoke` covers barcode parsing, portals/routes, and a software authenticator (register, assert, replay, counter rollback, tamper, origin, user verification, wrong portal)
- [ ] Test on a real phone over a Cloudflare tunnel (HTTPS): enable Face ID / fingerprint, sign out, unlock
- [ ] Production: set `NEXT_PUBLIC_APP_URL` to the real domain (passkeys are bound to it; changing domain means re-registering devices)

## Milestone 4 — Customers, returning lookup & GST health
- [x] Active session customer replaces the top-bar slot: pill (name, segment badge, brand, Switch / End), segment decides DP vs MRP (RETAIL/ARCHITECT locked to MRP-only columns)
- [x] Claim form: optional customer link (sales/admin; warehouse stays customer-free, enforced by RLS too)
- [x] `/api/customers/lookup` (GSTIN first, then mobile, POST only) + Returning visitor card + 1-tap start new visit (no duplicate profile)
- [x] Guided onboarding flow `/customers/new` (exact PRD order, no email, WhatsApp same-as-mobile, shipping same-as-billing, salesman assignment)
- [x] `/api/gst/verify`: Zod, rate limit, 30-day `gst_cache` (`cached: true`), Sandbox.co.in adapter + `GST_MOCK_MODE` (3 documented test GSTINs)
- [x] Health rating (HEALTHY / CAUTION / HIGH_RISK) from 12-month GSTR-1/3B timeline; autofill business name + billing address; never blocks saving
- [x] Visiting card front/back capture (WebP ~100KB, private `visiting-cards` bucket, own-folder path rule, manual entry only)
- [x] Session brand selection (Westla / Wonderwood / Both, GENERAL always included; returning dealers preselect their last brand) -> active customer -> catalogue
- [x] Interest tracking on product pages (categories + product ids appended to the visit, de-duplicated)
- [x] `/customers` directory (search + segment/GST filters) and `/customers/[id]` (timeline, GST card + refresh, signed card viewer, linked claims); hidden from warehouse
- [x] `/admin/leads`: date range / event tag / segment / GST health / salesman filters, card previews, visit badges, one-click `.xlsx` export
- [x] Migration `006_customer_visits.sql` (mirrored into 001/002), local seed of 4 customers, M4 smoke tests (RPCs, RLS, GST cache, pricing isolation)
- [ ] Not done (needs live credentials): confirm the Sandbox.co.in endpoints/fields with a real key and set `GST_MOCK_MODE=false`

## Milestone 5 — Cart → Quotation / locked PI → payment
- [x] Negotiation strip on `/products/[id]` and `/p/[sku]` (sales/owner only, never rendered or fetched for warehouse): qty stepper, `%` / `₹` per-unit discount, live net unit price + line total, Add / Update draft, one-tap prompt to start a visit when none is active; B2B sees DP only in Dealer view
- [x] Add to draft: server derives price from the segment (retail/architect MRP-only, DP never selected), recomputes everything with `src/lib/money.ts`, stores snapshots (sku, name, colour, image, base, discount, net, GST rate, line total); same colour again updates the line
- [x] `/orders` (filter by status group, document type, customer) and `/orders/[id]` draft editor: qty, discounts, remove (two-tap), notes, GST split (intra-state CGST+SGST by default / GSTIN 32, inter-state IGST), live summary; Orders in bottom nav + sidebar with a draft item badge, hidden from warehouse
- [x] Path A: quotation `QT-YYYY-NNNN` with no stock check, calm B2B policy reminder, PDF + WhatsApp share (Web Share API with file, `wa.me` fallback)
- [x] Path B: Verify stock for PI → PENDING_STOCK_CHECK → checklist with verified qty + notes → Confirm stock verified (`verified_by/at`) → two-tap Lock & generate PI `PI-YYYY-NNNN`; lock disabled until verified; locked PIs immutable (trigger + API); Create new revision clones into a fresh draft
- [x] `GET /api/docs/[id]/pdf`: A4 quotation (header, customer, items, GST summary, disclaimer) and PI (GSTIN, bill/ship to, GST table, advance block, bank + UPI, terms, signatory); download or `?inline=1`
- [x] Advance incentive: presets 25% / 50% / Full settlement / Custom, live discount + balance, overpayment refused (app + DB); `apply_advance` is atomic and idempotent
- [x] `/api/payments/create-link` (Razorpay adapter + `PAYMENT_MOCK_MODE`), 15–60 min expiry, QR, countdown, WhatsApp send; one payable link at a time
- [x] `/api/webhooks/razorpay`: constant-time HMAC-SHA256, UTR + method recorded, replay never double-credits; "Simulate payment paid (mock)" goes through the same signed route; offline cash / bank advance works on PI_LOCKED
- [x] Migration `007_orders_workflow.sql` (mirrored into 001/002, `docs/DB_SCHEMA.md`), M5 smoke tests (money, lifecycle, gate, immutability, webhook, offline, access control)
- [ ] Not done: product thumbnails on the quotation PDF (the PDF fonts/images pipeline is text-only for now); real Razorpay test-mode run (endpoints and webhook fields follow their docs, unverified without keys); company GSTIN, address and bank details must be entered in `/admin/settings` before PDFs are shared

## Phase A — 3-tier hierarchy (Owner → Managers → feature-controlled staff): schema, RLS, doors
- [x] `008_manager_hierarchy_permissions.sql` (blocks mirrored verbatim into 001/002): roles manager / accounts_staff / production_staff; `profiles.manager_id` (indexed),
      `profiles.permissions` (nine boolean flags); `app.has_permission`, `app.effective_permissions` ceilings, `public.my_permissions()`; backfill of role defaults
- [x] Hard ceilings in Postgres: view_dp ⇒ view_mrp, warehouse/production roles and departments never get prices/customers/orders (trigger clamp + CHECK constraints +
      `has_permission`); `products` needs view_dp, new `products_mrp` view and `product_variants` need view_mrp; customers/orders/claims RLS driven by flags
- [x] Manager writes: `profiles_insert_manager` / `profiles_update_manager` (own team, team roles only) + `app.guard_profile_write` (never grant a flag you lack, no role defaults loophole)
- [x] Doors: `/admin/login` removed; unlisted `/owner/login` (owner only, noindex, no scanner); `/login` for managers + staff (IN… / VN…), no owner link; wrong door, unknown,
      inactive and unapproved IDs all get the identical answer (lookup, password, passkey); sign-out and signed-out redirects always go to `/login`
- [x] `src/lib/auth/permissions.ts` (`canAccess`, `getHomeRouteForUser`, `effectivePermissions`, defaults), `requirePermission` / `authorizePermission`; pages, actions and
      API routes gated by flags; middleware gates `/admin/*` (owner) and `/team/*` (owner, managers); `guardPricePayload` (no DP key for MRP-only viewers)
- [x] Local: shim calls zero-argument RPCs; dev seed VN1001 manager (no DP) + VN1002 accounts on that team; `local:smoke` 300 checks (TS↔SQL parity over 120 cases,
      manager escalation, ceilings, doors over HTTP, manager passkey → /team)
- [x] Phase B: see the "Phase B" section below (team console, owner console, staff importer)
- [ ] Phase B: `manage_products` is defined and clamped but product writes are still owner-only (`admin_upsert_products`); decide whether managers/staff may edit products
- [ ] Run `008` on the real Supabase project (SQL editor, one run) and spot-check `select employee_code, role, permissions from profiles`

## Phase B — control panels, permission-driven UI, roster importer
- [x] Nav, Home cards, top-bar search and Scan built from effective flags; server guards added for catalogue, product pages, scan and `/api/search` (`view_catalogue`); home route falls back to `/` when nothing is switched on
- [x] Owner console `/admin/employees`: Department pills (All, Sales & Marketing, Warehouse & Logistics, Production, Accounts & Admin), Status pills, search, Active switch, feature switches (auto-locked by the ceilings), role / department / reports-to pickers, ID cards
- [x] Manager console `/team` (375px friendly): add staff (department + reporting line set by the server, role limited to team roles, flags limited to what the manager holds), activate / deactivate, reset password, switches, card preview and print
- [x] `npm run import:staff`: INxxxx / VNxxxx IDs, phones and EM NO normalised (+91, spaces, hyphens, sci-notation floats, null, duplicates allowed), missing Organisation = Indfurn; 10 / 13 / 11 / 9 split verified against the real sheet; `staff-data/`, `*Staff*.xlsx`, `.local-supabase/` git-ignored
- [x] `local:smoke` 386 checks: doors, inactive IN1001, IN1026 allowed / denied matrix, VN1004 scope, zero price keys for IN1026 and IN1032 across HTML + RSC + JSON, server refusal of guarded routes, importer parsing and planning
- [ ] No "must change password" prompt yet for people whose password was set by a manager or the importer
- [ ] `manage_products` still owner-only for writes (decision pending)
- [ ] Run `import:staff` on the real Supabase (`--yes`) after `008` is applied there, then hand out the one-time passwords in person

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
- [x] 2026-11-30 (M4, local Supabase): migration 006 applied to PGlite along with 001/002/seed; `local:smoke` = 166 checks pass (visit RPCs,
      customer/visit/gst_cache RLS, warehouse blocked from customer tables, RPCs, `/customers*`, `/api/customers/*`, `/api/gst/verify`, `/admin/leads`;
      GST mock ratings + 30-day cache; visiting-card path policy + signed URLs; claims customer link; leads filters). Over HTTP, a sales session with an active
      RETAIL or ARCHITECT visit gets zero `dp_price` keys/values in `/catalogue`, `/products/[id]`, `/p/[sku]`, their RSC payloads and `/api/search`, even
      with a forged `indfurn_price_mode=dealer` cookie (control: a B2B visit does carry DP). Warehouse with a valid-looking visit cookie: no customer, no prices.
- [x] 2026-11-30 (M4): `typecheck`, `lint`, `build` clean. Browser pass at 375px and desktop: onboarding, returning-visitor card, GST card (healthy / caution /
      high risk), active-customer pill in `/catalogue` (dealer = DP + MRP, retail = MRP only with the Dealer toggle locked), `/customers`, `/customers/[id]`,
      `/admin/leads`. Found and fixed: onboarding form overflowed 375px (`w-full`), and an active visit survived sign-out (cookie now cleared on sign-in / sign-out /
      passkey sign-in, and a visit only activates for the user who started it).
- [ ] Not verified: `.xlsx` download clicked in a real browser (SheetJS output checked in Node: 16 columns); real Sandbox.co.in responses; real-Supabase run of 006
- [x] 2026-11-30 (M5, local Supabase): `007` applied to the existing local DB and proven on an empty PGlite database (fresh install, second run, 007 alone, numbered migrations in reverse order). `local:smoke` = 241 checks pass, including draft maths vs the shared money functions, retail/architect forged price + tier ignored (MRP only), quotation, stock gate (app 409 + DB trigger), locked-PI immutability (even admin delete), signed webhook (bad/tampered/missing signature, wrong amount, 4x replay = one credit), mock-paid path, expired link, offline cash, full settlement to Rs 0, warehouse 403 on every order/PDF/payment route and no Orders link anywhere in its shell.
- [x] 2026-11-30 (M5): Quotation and PI PDFs rendered to images and read: correct totals, GST split, advance block, terms. Browser pass at 375px and desktop: strip, draft, quotation, stock check, locked PI, payment link + mock paid. Found and fixed: strip and order page overflowed at 375px (grid min-content), blank thumbnails (crop), hydration-unsafe countdown, immediate line removal.
- [ ] Not verified: a real browser download/share of the PDF on a phone (Web Share API with files), real Razorpay test mode, `npm run build` of the final state (see below)
- [x] 2026-11-30 (Phase A): 008 tested in PGlite on a fresh install (twice), on an M5 database with only 008 run (SQL editor case: enum values added and used in one
      transaction), with 001–008 re-run and in reverse order; 49 SQL checks (ceilings, CHECK constraints with the trigger off, manager escalation, cross-team writes, role-change
      defaults). Applied by `dev:local` to the existing local DB; `local:smoke` 300/300 with the app up; `typecheck`, `lint`, `build` clean.
- [ ] Not verified (Phase A): browser pass of `/login` and `/owner/login` at 375px; the password sign-in redirect (server action) is covered by code review only, the passkey
      path that shares `getHomeRouteForUser` is covered by smoke
- [x] 2026-11-30 (Phase B): `typecheck`, `lint`, `build` clean; `local:smoke` 386/386 with the app up, also after importing the real roster into the local DB twice (38 created + 5 seed users updated, then 43 updated, 0 created). Browser pass at 375px: `/login`, `/owner/login`, `/admin/employees`, `/team` as VN1004 (add, deactivate, MRP cascade) and IN1026 (no prices; Customers refused with the denied banner); password sign-in lands on `/team` (closes the Phase A "not verified" item for managers).
- [ ] Not verified (Phase B): the password sign-in server action is not driven by smoke (door rule, lookup and passkey routes are); owner-console create / update actions only through shared code paths, not clicked; ID card PDF print not clicked in a real browser; importer against a non-local Supabase
