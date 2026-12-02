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
- [x] Phase B: `manage_products` is defined and clamped but product writes are still owner-only (`admin_upsert_products`); decide whether managers/staff may edit products (Update 3: yes, catalogue editors)
- [ ] Run `008` on the real Supabase project (SQL editor, one run) and spot-check `select employee_code, role, permissions from profiles`

## Phase B — control panels, permission-driven UI, roster importer
- [x] Nav, Home cards, top-bar search and Scan built from effective flags; server guards added for catalogue, product pages, scan and `/api/search` (`view_catalogue`); home route falls back to `/` when nothing is switched on
- [x] Owner console `/admin/employees`: Department pills (All, Sales & Marketing, Warehouse & Logistics, Production, Accounts & Admin), Status pills, search, Active switch, feature switches (auto-locked by the ceilings), role / department / reports-to pickers, ID cards
- [x] Manager console `/team` (375px friendly): add staff (department + reporting line set by the server, role limited to team roles, flags limited to what the manager holds), activate / deactivate, reset password, switches, card preview and print
- [x] `npm run import:staff`: INxxxx / VNxxxx IDs, phones and EM NO normalised (+91, spaces, hyphens, sci-notation floats, null, duplicates allowed), missing Organisation = Indfurn; 10 / 13 / 11 / 9 split verified against the real sheet; `staff-data/`, `*Staff*.xlsx`, `.local-supabase/` git-ignored
- [x] `local:smoke` 386 checks: doors, inactive IN1001, IN1026 allowed / denied matrix, VN1004 scope, zero price keys for IN1026 and IN1032 across HTML + RSC + JSON, server refusal of guarded routes, importer parsing and planning
- [ ] No "must change password" prompt yet for people whose password was set by a manager or the importer
- [x] `manage_products` still owner-only for writes (decided in Update 3: it now delegates product, photo, QR sticker and Home banner work)
- [ ] Run `import:staff` on the real Supabase (`--yes`) after `008` is applied there, then hand out the one-time passwords in person

## Update 1 — brand names, brand colour themes, Home hero, clean header (live management review)
- [x] Brand spelling on screen: WESTLA → **VESLA** (tagline *Vividly Modern*), WONDERWOOD → **Wonderwud** (*Furniture with natural character*), GENERAL → **General**. The Postgres enum values, migrations, RLS and stored data are unchanged; one place decides the text (`BRAND_DISPLAY`, `formatBrandLabel`, `parseBrand` in `src/lib/catalogue-shared.ts`, which replaced `BRAND_LABEL` in `types.ts`). Used by cards, badges, search hits, QR stickers, the product-form watermark, admin pages and the customer screens
- [x] Excel import accepts both spellings (VESLA / WESTLA, Wonderwud / WONDERWOOD, any case) and stores the enum value; the template example uses VESLA; `?brand=vesla` / `?brand=wonderwud` also resolve (middleware cookie too)
- [x] Three light colour themes as CSS tokens (`data-brand-theme="vesla" | "wonderwud" | "default"` in `globals.css`, with fading `@property` colours): VESLA terracotta and porcelain, Wonderwud forest and linen, default olive-charcoal and mist (Both, General and every neutral screen). New semantic tokens `primary`, `primary-hover`, `on-primary`, `tint`, `soft`; `Button`, `Badge`, `Switch`, form focus, nav (active tab, scan, sidebar), brand pills, category chips and every filled / selected control now use `primary` instead of the old charcoal `ink`
- [x] Theme follows the brand pool: `?brand=` on `/catalogue`, else the remembered pool (customer visit or last catalogue chosen) on Home, `/catalogue`, `/products/*`, `/p/*`; all other screens stay on `default` (`BrandThemeScope`, server-rendered so the first paint is right; client navigations keep the pool)
- [x] Home: one editorial hero card (brand badge when there is a photo, headline, "Explore collection" button, typographic fallback panel when there is none) replaces the two-tile brand grid; Quick actions (New customer visit first and full width, Scan QR, Orders, Customers, claims, My team) stay permission-gated
- [x] Quick-reference catalogue: with no customer visit and no `?brand=` the catalogue opens with "Choose your catalogue" (VESLA + General, Wonderwud + General, All brands, General only; the pool already showing is marked); the compact switcher takes over once chosen, searching skips the chooser, an active visit opens straight into its pool; the compact switcher scrolls the active pill into view on phones
- [x] Top bar: no "Start a customer visit" prompt on Home; price switch renamed **D2C / B2B** and shown only on catalogue and product screens for people with `view_dp`; avatar shows initials of `full_name`, its menu shows name, role and department
- [x] Admin hero banners: `/admin/settings` → Home banners, one optional photo per view (VESLA, Wonderwud, All brands, General only), WebP in the browser (`compressToWebp` got `maxDimension` / `targetMB`), stored as `banners/<view>-<stamp>.webp` in `product-images`, path saved in `app_settings.hero_banners` (no migration), signed on the server for Home; a new file name per upload (immutable 1-year cache), old file deleted; removal asks for a second tap
- [x] Tablet-first shell: the sidebar / bottom-bar switch moved from `md` (768px) to `lg` (1024px), so portrait tablets keep the full width and the bottom bar (at 768px the sidebar left ~510px and clipped the product page and hero); the customer pill and D2C / B2B switch sit under the search until `lg`. Owner decision 2026-12-01: keep the switch at 1024px
- [x] `local:smoke` gained a block for all of the above (names, spellings, import, themes per route, chooser, Home hero and header, banner storage and RLS); labels that said "Dealer view" now say "B2B view"
- [ ] Decision for the owner: the Home hero for a pool is only as good as its photo, so upload the four banners in `/admin/settings` before the expo (Home falls back to a typographic card without them)
- [x] People with `view_mrp` but neither the customer nor the order flag cannot read `app_settings`, so they always see the typographic Home hero (fixed by 009: every internal role reads the `hero_banners` key, and only that key)
- [ ] No logo artwork for VESLA / Wonderwud yet: the Home hero panel and the chooser set the names in the app typeface; swap in the logos when the owner supplies them

## Update 3 — catalogue editors (manage_products), claim name + colour picker and short video, structured specs
- [x] `009_catalogue_editor_and_claim_video.sql` (idempotent; `009:claims`, `009:upsert`, `009:bucket` mirrored into 001, `009:access` into 002, parity in smoke): products / variants writes, `admin_upsert_products` and `product-images` writes (only `products/` and `banners/`) follow `manage_products`; `app_settings` split only for `hero_banners` (read: internal, write: `manage_products`); everything else keeps its owner / flag rules
- [x] `damage_claims.video_path` (format CHECK), private `claim-videos` bucket (15 MB, mp4 / webm / quicktime, own folder, `log_claims`, read own or owner, owner delete), `claim-photos` uploads now need `log_claims`, trigger `app.guard_claim_evidence` (photos and clip must be in the logger's folder)
- [x] Gates: middleware allowlist (`/admin/products/*`, `/admin/qr-studio` for owner or `manage_products`; any other `/admin` path owner only), `/admin` layout admits editors, owner pages (`employees`, `leads`, `claims`, `settings`) check `requireRole(['super_admin'])` themselves; product, import, QR and banner pages and actions use `manage_products`
- [x] Nav: editors see Products and QR stickers only (admin tab strip, sidebar "Manage", Home "Manage the catalogue"); a pure editor gets a Products tab and lands on `/admin/products`; Edit product on product pages for editors
- [x] Home banners moved to `/admin/products/banners` (owner and editors; `/admin/settings` links there); settings actions are owner-only and no longer touch banners
- [x] `/claims/new`: type a product name (live, `/api/search?colours=1`, typo-tolerant fallback `search_products_fuzzy`: "sutton" finds "Sutten"), tap its colour swatch (required for 2+ colours) to fill the colour SKU; Scan button beside it (`/scan?then=claim` comes straight back); typing a SKU still works; a scanned product SKU asks for the colour
- [x] Optional short video: checked in the browser (type, 15 MB), uploaded to `claim-videos`, re-checked by `createClaim` against the stored file, removable (`discardClaimVideo`); player on `/claims` and `/admin/claims` with an "Open the video file" fallback
- [x] Structured specs in the product form (Frame material, Leg / base type, Dimensions, Finish / upholstery, Weight, Warranty + more details), stored flat in `products.specs`; old `material` reads as Frame material; spec table on the product page for sales and warehouse; prices refused in specs (warehouse sees them); Excel template gains frame_material, leg_base, finish (old material column still accepted)
- [x] Local tooling: storage shim serves byte ranges (206 / 416), `middlewareClientMaxBodySize` 16 MB only when Supabase is local, `/api/local-supabase/*` skips middleware; dev seed EMP-006 catalogue editor (`Catalogue@12345`)
- [ ] Owner decision: which real staff get `manage_products` (switch it on in `/admin/employees`; the person needs MRP and dealer price, and never Warehouse / Production)
- [ ] Run `009` on the real Supabase (SQL editor, one run, after 008); check the `claim-videos` bucket shows the 15 MB limit and the three video types
- [ ] Not done: video compression or trimming in the browser (clips upload as recorded, so long iPhone 4K clips hit the 15 MB limit fast); iPhone HEVC `.mov` may not play in desktop Chrome (the review card links to the file)

## Milestone 6 — PWA offline, QA & deploy
- [x] Two installable apps: staff manifest (`/manifest.webmanifest`, start `/`) and owner manifest (`/owner/manifest.webmanifest`, start `/owner/login`, noindex, no-store) linked only from `/owner/login`; staff + owner icon sets (`npm run icons`); owner app reopened with a live session lands on `/admin/employees`
- [x] Static-only service worker (`public/sw.js`): `/_next/static`, icons and an offline page; pages, RSC and API never cached; dev mode caches nothing; registered only in a secure context
- [x] `InstallAppButton`: native install on Chrome / Edge / Android, two-step Add to Home Screen guide on iOS; on `/login`, `/account` (not for the owner) and `/owner/login`
- [ ] Offline product JSON / thumbnails (the old Serwist plan): deliberately NOT done; caching priced data on shared tablets needs a per-user design first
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
- [x] 2026-12-01 (Update 1): `typecheck`, `lint`, `build` clean. `local:smoke` 416 pass, 3 fail: the 3 are old local-database state, not this change (IN1001 is active because the real roster was imported into the local DB, so "IN1001 (inactive)" fails twice; the leads date-filter check sees customers left by earlier smoke runs); `npm run local:reset` clears them but also wipes the imported roster. The 24 checks added for Update 1 all pass (names and spellings, Excel import, theme per route, chooser, Home hero and header, D2C / B2B, banner storage and RLS, warehouse Home has no hero or prices).
- [x] 2026-12-01 (Update 1): browser pass at 375px and 768px as sales (EMP-002) and owner (EMP-001): Home (typographic hero in all four pools, and with an uploaded photo), the chooser, `/catalogue` and a product page in VESLA, Wonderwud and General themes, client-side switching between pools (palette fades in ~0.35s, no reload), `/admin/settings` banner upload through the real compress, upload and save path, replace and remove. Found and fixed: the hero and chooser clipped at 768px (the sidebar left ~510px; the shell breakpoint moved to `lg`), the search squeezed to "Search p" by the inline pill and switch at 768px, the product page button and SKU overflowing their cards at 768px (same cause), the active brand pill scrolled off the edge on phones, `<html>` dropping to the default palette between theme changes, and a `bg-ink/80` class mangled by a bulk replace.
- [ ] Not verified (Update 1): the banner upload was driven by script (a generated 1800 x 1000 image handed to the file input), not the native file picker; no real phone or iPad; Safari and Firefox fall back to an instant palette switch where `@property` colour fades are unsupported; the owner's real banner photos; the Cloudflare tunnel
- [x] 2026-12-01 (Update 3): 009 tested in PGlite (66 checks): fresh install, full re-run, 009 alone twice, upgrade from the committed 001–008 with old data (legacy claim photo path still reviewable), every migration re-run in reverse order, mirror parity, and per-role RLS (editor writes products / images / banners only; warehouse, sales, accounts, manager without DP refused; editor cannot touch profiles, customers, orders, claims review, company settings; clip and photo folder trigger; fuzzy search price-free, anon refused). Applied by `dev:local` to the existing local DB. `local:smoke` 489 pass, 3 fail (the same 3 stale-local-DB checks as Update 1: imported IN1001 is active, old smoke customers); the ~73 new checks all pass, including the real server actions over HTTP (`saveProduct` by the editor, `createClaim` with a name + colour pick and a clip, refusals for someone else's clip / a non-video path / a never-uploaded clip, `reviewClaim` refused by the action itself), a 12 MB clip through the app proxy, byte ranges, and zero price keys for the warehouse spec table and `/api/search?colours=1`. `typecheck`, `lint`, `build` clean. Browser at 375px: claim form name search ("sutton" → Sutten Upholstered Chair via the typo-tolerant fallback), colour swatch fills `WW-UPH-SUTTEN-GRN`, video section.
- [ ] Not verified (Update 3): a real video recorded and uploaded from a phone (iPhone .mov / Android .mp4) and played back on iOS Safari; the product form specs card and `/admin/products/banners` were not clicked through in a browser (covered by the server action and HTTP checks); an action's own guard is only reachable over HTTP through a page the caller may open (`reviewClaim`), the others are refused by middleware first
- [x] 2026-12-01 (Delivered-Order Claims, Migration `010`): Added `010_delivered_order_claims.sql` (mirrored verbatim into `001`/`002` via `010:claims` & `010:access`), `delivered_at`/`delivered_by` + `mark_order_delivered` on `/orders` & `/orders/[id]` (plus "Returns & Damage Claims" panel & `+ Log Return / Damage Claim` action), `order_id`/`order_item_id`/`quantity` + strict `guard_claim_order` & `list_claimable_orders` RPC, `GET /api/claims/eligible-orders`, Smart 2-Way Delivered-Order `/claims/new`, linked PI badges on `/claims`, `/admin/claims`, `/customers/[id]`, and `seed-dev.ts` `ensureDeliveredOrderSample`. Verified in PGlite (fresh install `001..010`, idempotent re-run 2x, pre-010 -> `010` upgrade with legacy row preservation, `001`/`002` mirror parity, `anon` execute revocation), `typecheck`, `lint`, `build`, and `local:smoke` (`PASS=495, FAIL=3, SKIP=0` — all 20 delivered-order/claim checks passed; the 3 failures are the same pre-existing non-reset `.local-supabase` data artifacts: `embedded !inner` old smoke customers and imported active `IN1001`).
- [ ] Run `010_delivered_order_claims.sql` on real Supabase (SQL editor, after `009`).
- [x] 2026-12-02 (PWA, two apps): `typecheck`, `lint`, `build` clean (the running dev:local was stopped first). `local:smoke` against one fresh `dev:local`: 512 pass, 3 fail; the 3 are the same stale local-DB checks as since Update 1 (imported active IN1001 twice, old smoke customers in the leads date filter), not this change. The first run died with `fetch failed` when `next dev` hit its memory threshold and restarted mid-run; the rerun completed. The 18 new PWA checks all pass: both manifests (JSON, ids, start URLs, icon sets, owner noindex + no-store), all 9 icons public PNGs, `/sw.js` public JS with `no-cache`, offline page, `/login` with zero `/owner/*` references, `/owner/login` linking only the owner manifest / icons / title, staff screens never naming the owner app, owner `/account` without the staff install card, owner reopen -> `/admin/employees`, salesperson on the owner door -> `/catalogue`, and zero prices for EMP-003, IN1026 and IN1032 across 28 HTML + RSC + JSON + app-file responses each. `public/sw.js` routing checked in Node with mocked caches / fetch (46 cases: prod caches only static files, every page / RSC / API / POST passes through, offline navigations get the offline page, dev caches no chunks).
- [ ] Not verified (PWA): a real install on Android Chrome, desktop Chrome / Edge and iOS Safari (the app's embedded browser refuses service workers, so the worker and the install prompt were not exercised in a browser); that two same-origin apps with different `id`s install side by side on the owner's phone; the `InstallAppButton` UI itself (it renders only where the browser offers an install)
- [x] 2026-12-02 (Design audit + motion): `DESIGN.md` added; muted text and a new `field` outline token now pass WCAG AA in all six theme/mode pairs (script-checked); duplicate controls removed (top-bar Scan and theme, strip Profile / Orders, Home quick links already in the nav, repeated "Show all orders" / catalogue links on Orders, product-page Scan next, owner's Bulk import button); sentence-case copy and exact brand casing (no CSS uppercase on Wonderwud / General); 44px touch targets on phones and tablets; `motion` (lazy) for gliding indicators, swatch crossfade, discount drawer, slide-down search, account menu and iOS install sheet; CSS title reveal, grid stagger, press and number tick. Five smoke checks that asserted the old Title Case copy, the Home "Scan QR" quick link or the warehouse Home scan card were updated to the new design. `typecheck`, `lint`, `build` clean; `local:smoke` 512 pass, 3 fail (the same 3 stale local-DB checks as since Update 1), including zero prices for EMP-003 / IN1026 / IN1032. Browser pass at 375, 768, 1024 and 1280px in light and dark (sales EMP-002, owner EMP-001).
- [ ] Not verified (Design audit): a real phone / iPad pass (motion feel, safe areas); Safari and Firefox motion; reduced-motion on a device
- [x] 2026-12-02 (Launch plan Phase 1, migration `011`): `011_launch_hardening_and_expo_flows.sql` mirrored into 001/002, claims bridge (`search_claimable_orders`, `claim_link_labels`, no service role in `claims.ts`), 011 seeds, 18 DB smoke checks. PGlite: fresh install, chain re-run twice, 001+002 alone, upgrade from committed 001-010 (same schema as fresh). `typecheck`, `lint`, `build`, `local:reset`, `local:smoke` 535 pass, 0 fail.
- [ ] Run `011_launch_hardening_and_expo_flows.sql` on real Supabase (after `010`); first run the legacy DP-order query in `docs/DB_SCHEMA.md`.
- [ ] Not verified (Phase 1): real Supabase; `/claims` and `/claims/new` not clicked through in a browser (HTTP smoke only).
- [x] 2026-12-02 (Launch plan Phase 2): no dead-end links (`ROUTE_PERMISSION` / `canOpen`, `?next=` back to the product, `/?denied=<flag>` messages), no VESLA / Wonderwud split and a "MRP locked" chip for retail and architect visits, tablet customer view (signed `indfurn_present` cookie, 4-digit exit PIN, five wrong PINs sign out). `typecheck`, `lint`, `build`, `local:reset`, `local:smoke` 550 pass, 0 fail. Browser pass on dev:local at 375 / 768 / 1024 (PIN sheet, long-press exit, wrong PIN, lockout, product -> returning customer -> same product).
- [ ] Not verified (Phase 2): a real phone or tablet (long press under iOS / Android touch), a screen reader on the exit handle, the 4-hour cookie expiry.
- [ ] Owner decision (Phase 2): customer view ends by itself after 4 hours, returning the tablet to staff screens without the PIN.
- [x] 2026-12-02 (Launch plan Phase 3): `/claims/new` is one private search (POST only, 15 per page, keyset "Load more", date chips, `data-claim-order`); adaptive Home hero (frame follows the first slide, stacked on tablets, 5/7 from 1280px, focal point); banner manager with size guide, warnings, Phone / Tablet / Desktop preview and tap-to-set focal point. `typecheck`, `lint`, `build`, `local:reset`, `local:smoke` 560 pass, 0 fail. Browser pass on dev:local: 16:9, 3:2 and 21:9 banners uploaded and measured on Home at 375 / 768 / 1024 / 1280; `/claims/new` as IN1026 (375) and EMP-002 (768).
- [ ] Not verified (Phase 3): real devices; the native file picker (files were handed to the input by script); real photographs; swipe on touch hardware; the warehouse "last 14 days" empty note in a browser.
- [ ] Owner decision (Phase 3): the plan's minimum heights (240px phone, 420px desktop) override the banner's shape on a 375px phone (about 1.42:1) and at 1280px (about 1.3:1), so 16:9 art is cropped there.
- [x] 2026-12-02 (Launch plan Phase 4): visit channels (visit history, expo leads + .xlsx), "Who's calling?" phone-order start, 30-second quick capture + "Complete profile" (Incomplete filter and Profile column), visit handover with "Handed to you" on Home, live "Payment received". `typecheck`, `lint`, `build`, `local:reset`, `local:smoke` 569 pass, 0 fail. Browser pass on dev:local: 375 (phone order, new caller, quick capture, complete profile, handover), 768 (receiver continues the visit), 1024 (payment found by polling).
- [ ] Not verified (Phase 4): real devices; GSTIN check and visiting-card upload inside "Complete profile" and the duplicate-GSTIN message (not clicked); the .xlsx opened in Excel; real Razorpay.
