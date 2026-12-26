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

## Update 5 — the ten UX states (system status on every daily screen)
- [x] Shared pieces: `EmptyState` (`ui/empty-state.tsx`), skeletons (`ui/skeleton.tsx`: `Skeleton`, `LoadingRegion`, `SkeletonRows`, `SkeletonListPanel`, `SkeletonChips`), `SuccessNotice` / `ErrorNotice` (`ui/notice.tsx`), `useSlowStatus` / `useBusyLabel` / `uploadPhaseLabel` (`src/lib/use-slow-status.ts`, 3 s "Taking longer than usual on this network… still working"), `focusFirstInvalid` / `issuesByField` (`src/lib/form-focus.ts`), `src/lib/search-normalize.ts`
- [x] Empty states, CTAs gated by `canOpen`: catalogue, customers (incl. `?incomplete=1`), orders (active customer and all; Open catalogue / Start a visit only when allowed), claims, claim search, team, admin products, admin leads, admin claims
- [x] Loading: shape-matched `loading.tsx` for Home (scoped by the `(home)` route group so other refusals stay 307), catalogue, product, customers, customer, orders, order, claims, new claim; skeleton rows replace spinners in global search, phone-order sheet, claim search, `/scan` lookup. Smoke's refusal checks accept the in-stream redirect (`refusedTo`)
- [x] Errors: `(internal)/error.tsx` + `global-error.tsx` (`ErrorPanel`: offline / server / screen cause, Try again + Back to Home, digest only, never the message); inline `ErrorNotice` with Retry for searches, GST check, PDF build, payment link; order steps name what failed
- [x] Offline: `OfflineStrip` in the shell (what still works, Check connection ping), `offline.html` checks before reloading (`indfurn-offline-v2`); `sw.js` still caches no pages / API
- [x] Slow network: step labels + 3 s note on claim submit, photo / video / visiting card / product photo / banner uploads (Preparing photo 2 of 4 → Uploading → Saving), GST check, PDF build, payment link, add to draft, repeat order, saves
- [x] No results: tidy dashes / spaces / `#`, SKU ↔ words retry (`alternateSearch`) in catalogue and search API, `+91` / leading 0 and spaced GSTIN in customer search; recovery: Clear search + Scan QR + category chips, Quick capture (30 sec) / New customer, claim search Reset date filter + Scan product QR (no cross-customer hints)
- [x] Denied: Home names the switch and who controls it, Go to my start screen + Dismiss; `/scan` camera denied / insecure / none opens a typed code-or-name lookup (price-free `/api/search`) and explains how to re-enable the camera
- [x] Session expired / idle lock: `src/lib/form-draft.ts` (`indfurn_draft:<userId>:<route>`, sessionStorage, 2 h TTL, password / PIN / token / price keys dropped), `DraftKeeper` purges other people's drafts on first render, flushes on lock and on a 401 (`fetchJson` → `/login?expired=1`), doors say the draft was kept; restored with "Restored your unsaved draft" + Discard on onboarding / quick capture, complete profile, claim reason + notes, product form text
- [x] Validation: `Field` wires `<id>-error`, `aria-invalid`, `aria-describedby`; per-field messages + focus first invalid on onboarding, complete profile, claim form, change password, product form; sign-in errors under their field; discount error under the input; clearer mobile / GSTIN / discount wording
- [x] Success: Added to draft + View draft (N items), Visit started / lead saved flash, order steps flash the next step, Claim submitted with `CLM-` reference + View on order + Log another claim, Profile completed, Password updated, banner saved

## Update 6 — optional product QR on locked PIs and claims
- [x] Shared price-free label: `src/lib/qr/product-labels.ts` (`productLabelSticker`: brand, name, colour, SKU, `<APP_URL>/p/<SKU>`, built field by field) used by the QR studio, the product QR card, orders and claims; facts read from `products_public` / `product_variants_public` only (`src/lib/qr/label-info.ts`, `assertPriceFree`)
- [x] Locked PI (`PI_LOCKED` / `ADVANCE_PAID` / `FULLY_PAID`): optional **Print product QR** sheet in the Document card (tick lines, 1 per item | Match order qty with 1 to 100 steppers, A4 grid / Thermal 50×25 / 50×50); the PI PDF is untouched
- [x] Claims: **Print QR** on each claim with a SKU in `/claims` (warehouse included) and in the order's claims panel. PDFs built in the browser (jsPDF + qrcode, no CDN)

## Update 7 — hero videos, minimal hero overlay, everyone lands on Home
- [x] Migration 012: private `hero-videos` bucket (MP4 / WebM, 25 MB, internal read, `manage_products` write under `banners/`); `product-images` unchanged (photos stay image-only). Local proxy body limit 26 MB. CSP `media-src` already allows `'self' blob: data:` + the Supabase origin
- [x] `HeroSlideMeta` gains `kind?: 'image' | 'video'` and `posterPath?` (old slides read as images); `heroSlideSchema` is a strict image | video union
- [x] Banner manager accepts `image/*,video/mp4,video/webm`: reads size + a 0.5 s WebP poster in the browser (`src/lib/images/video-poster.ts`), 25 MB check with an export tip, uploads clip + poster, "Video" badge, preview, reorder, delete (both files removed)
- [x] `HomeHero`: `<video muted playsInline>` with poster; only the slide on screen plays, paused when scrolled away / tab hidden, poster image under reduced motion; a video advances on `ended` (single video loops), progress bar follows the clip, a broken clip falls back to its poster and the timer
- [x] Overlay: phones show only a glass "Explore collection" pill + dots (no badge, headline or scrim on the media); tablets keep the media clear with a slim bar (title + Explore + prev / next); desktop shows a short headline, no paragraph
- [x] Sign-in lands everyone on Home (`getHomeRouteForUser` = `/`; safe `?next=` still wins, e.g. a scanned `/p/<SKU>`). The old role screens live on as `getStartScreenForUser` (Home denied note). Owner Home has an Admin console card; warehouse Home shows the price-free hero + Scan QR / Log a claim / Browse catalogue

## Milestone 6 — PWA offline, QA & deploy
- [x] Two installable apps: staff manifest (`/manifest.webmanifest`, start `/`) and owner manifest (`/owner/manifest.webmanifest`, start `/owner/login`, noindex, no-store) linked only from `/owner/login`; staff + owner icon sets (`npm run icons`); owner app reopened with a live session lands on `/admin/employees`
- [x] Static-only service worker (`public/sw.js`): `/_next/static`, icons and an offline page; pages, RSC and API never cached; dev mode caches nothing; registered only in a secure context
- [x] `InstallAppButton`: native install on Chrome / Edge / Android, two-step Add to Home Screen guide on iOS; on `/login`, `/account` (not for the owner) and `/owner/login`
- [ ] Offline product JSON / thumbnails (the old Serwist plan): deliberately NOT done; caching priced data on shared tablets needs a per-user design first
- [x] Online/offline badge (Launch plan Phase 5)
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
- [x] 2026-12-02 (Launch plan Phase 5, code): trusted client IP and per-account sign-in limiter with reset rescue, temporary passwords (`/change-password`), nonce CSP, tunnel / proxy / cookie-secret hardening, 30-minute idle lock, fail-closed customer-view expiry, offline badge and safe retry, `docs/LAUNCH_RUNBOOK.md`.
- [ ] Phase 5 verification: `typecheck`, `lint`, `build`, `local:reset` passed; last complete `local:smoke` was 578 pass, 1 fail (a dev-mode-only handover assertion, since rewritten). Still to run: a full green smoke, the browser CSP pass at 375 / 768 / 1024 / 1280, and the production-mode (`npm run start`) CSP check.

- [x] 2026-12-03 (Update 4, phone testing): Gallery Alabaster / Obsidian Carbon app palette (all six palettes AA-checked), VESLA / Wonderwud palettes on catalogue and product screens only (Home included in the neutral set), customer view and its PIN removed, in-flow quote card on the product page (no overlap at 375 with Discount open or closed), Walk-in | Phone call on Home + caller card (continue draft, start phone order, view / repeat recent orders via `repeatOrderToDraft`, call, WhatsApp), `?locked=manual` vs `?locked=idle`, `PasswordInput` eye toggle everywhere + change password on `/account`, editorial cards and hairline lists. `typecheck`, `lint`, `build` pass. `local:smoke` 583 pass, 3 fail: the known local-DB "embedded !inner" failure, and two Home theme checks that still expected the brand palette on Home (updated afterwards and confirmed against the running app, not re-run in a full pass). Browser pass on dev:local: 375 light/dark (login, Home phone mode, product quote card measured for overlap), 768 light/dark (VESLA catalogue, Home after catalogue, orders); no CSP violations.
- [ ] Not verified (Update 4): real phones; the caller card's Recent orders list with real data (smoke fixtures are cancelled, so it was empty in the browser; covered by smoke); Wonderwud catalogue in a browser (smoke only); `/account` change password in a browser (typecheck only); owner door with `?locked=manual` in a browser (smoke only).

- [x] 2026-12-03: Digital Marketing role (`marketing_staff`) and `manage_media` split from `manage_products` (migration 013), media-only product editor, Home shortcuts, Sales Manager defaults.
- [ ] Not verified (013): the new screens in a browser or on a device; migration on Supabase Cloud.

## Phase 2 (after Dec 10)
- [ ] #3 Compare tray
- [ ] #6 Follow-up reminders
- [ ] #8 Owner pulse
- [ ] #10 Shortlist lookbook
- [ ] #11 Ask warehouse
- [ ] #12 Dispatch board
- [ ] #13 Claim resolution loop
- [ ] #14 Architect projects
- [ ] #15 Scale and finish storytelling
- [ ] #16 Price-change flag
- [ ] #17 Dealer-price view audit
- [ ] PDF thumbnails (decided: PDFs stay text and table only for launch)
- [ ] Offline catalogue thumbnails (needs a per-user cache design)

## Not verified (launch)
- [ ] Real iPhone / iPad / Android: PWA install, passkeys, idle lock with a sleeping screen, camera, offline badge
- [ ] Real Supabase Cloud: migrations 001-011, storage, auth password rules
- [ ] Real Razorpay and real GST provider
- [ ] Behind the real proxy: client IP, `TRUSTED_PROXY_HOPS`, Secure cookies
- [ ] Expo leads Channel / Profile columns and the .xlsx; GSTIN check, card upload and duplicate-GSTIN message in "Complete profile"
- [ ] The idle lock is per tab: closing the browser or app and reopening it later starts a fresh 30 minutes

## Public staff ID card (Migration 014)
- [x] Card token, portrait bucket, phone opt-in, `get_public_staff_card`
- [x] Stealth `/id/<token>` page and vCard; QR holds the card link; `/login` reads it
- [x] Photo upload and phone switch in Staff and Team; portrait on printed card
- [x] Dev demo portraits
- [ ] Not verified: phone camera / Google Lens scan, printed card layout, photo upload in a browser, migration 014 on cloud Supabase

## Manager-first staff console and password hygiene
- [x] By Team / All Staff views, role / department / status filters, search by phone
- [x] Add Manager and Add Staff; shorter team form
- [x] Account password form with inline checks; forgot-password note on /login
- [x] 2026-12-04: checked in a browser at 375px, 768px and 1280px (Playwright visual audit)

## Own photo, QR address and card link security (Migration 015)
- [x] Photo and mobile on /account; portraits in the top bar, sidebar, account and Home
- [x] One QR base URL; dev:local keeps a custom address
- [x] 192-bit links, 30/min limit, Regenerate QR
- [ ] Not verified: photo upload in a browser, phone camera scan over the tunnel, migration 015 on cloud Supabase

## Staff photos & ID cards studio (Migration 016)
- [x] 2026-12-03: migration 016 (two RPCs, media storage policies), mirrored into 001/002
- [x] `/admin/staff-media`: coverage count, search, photo and department filters, edit sheet, card preview and PDF
- [x] Nav, admin tabs, Home shortcuts; smoke checks
- [ ] Not verified: real photo upload from a phone camera roll, printed card, migration 016 on cloud Supabase

## Visual polish and Playwright audit (2026-12-04)
- [x] 135 screens across owner, VN1004, Digital Marketing, IN1026 and signed-out, at 375 (light, dark), 768 and 1280 (light, dark)
- [x] Fixes: /account overflow and profile header, hero pill contrast, 44px targets (top-bar mark, hero dots, switches, row checkboxes, product links), catalogue title, orders rows at 768px, sidebar Lock now wrap, duplicate claims CTA, page-title spacing, sentence case
- [x] `/id/<token>` rebuilt as a credential (header seal, ringed portrait, hairline details, checked date); still no app links
- [x] `Expand` (motion) for manager cards and staff rows on /admin/employees and /team
- [ ] Not verified: real phones (Safari / Chrome), video hero slides over the new pill

## UI and motion upgrade, Phase 1: light-only foundation (2026-12-04)
- [x] Dark mode removed (owner's decision): theme button, startup script, three dark palettes, dark status bar, `dark` button variant; offline page light-only (`indfurn-offline-v3`)
- [x] Palette-matched depth: `--shadow-tint` + `--highlight` per palette; `shadow-contact`, `shadow-sm`, `shadow-lift`, `shadow-float`, `shadow-sheen`; radius tokens
- [x] `glass` top bar (gradient stripe removed) and floating glass dock with a gliding capsule; `main` bottom clearance 104px, toast moved above the dock
- [x] Hero controls on `glass-scrim`; tablet / desktop progress in a capsule (light fill 4.8:1, 3.2:1 on its track over a white banner)
- [x] Owner app launch screen alabaster (icon stays obsidian); DESIGN.md and CLAUDE.md updated
- [ ] Not verified: live look at 375 / 768 / 1024 / 1280 on `npm run dev`, real phones (blur on older Android tablets)

## UI and motion upgrade, Phase 2: chooser, switcher and motion (2026-12-04)
- [x] Catalogue chooser: VESLA and Wonderwud portal cards in their own palettes (inset mat, brand lettering, diagonal arrow), All brands / General only as compact tiles, CSS stagger
- [x] Brand switcher as one segmented rail with a gliding pill; filter pills glide (per-row `layoutId`)
- [x] Sheets enter / exit (phones slide 24px, `lg` scale 0.97, backdrop blur fade, 180ms close); toast exit
- [x] Finish change: gliding selection ring on swatches and thumbnails, 300ms photo crossfade with 1.015 settle, finish name fade
- [x] Quote card: qty settles on +/- taps only; "Add to draft" morphs to Check + "Added" / "Updated"
- [x] Copy link: "Copied" only on a real clipboard success, otherwise a press-and-hold hint; Copy to Check morph
- [x] Order summary and advance figures settle when they change (`SettleValue`, not on first paint)
- [x] QR scanner: custom corners, lock-on (tighten, `scan-ok`, 30ms vibration) before the result
- [x] Sign-in doors: one-time wordmark / card entrance; brass double mat on the owner door
- [x] Press scales 0.97 / 0.98 (down in 90ms); reduced-motion pass (fades only)
- [ ] Not verified: live look on `npm run dev` at 375 / 768 / 1280, the scanner lock-on on a real phone camera, sheet exit in Safari (needs `@starting-style`: Safari 17.5+; older ones just skip the animation)

## UI and motion upgrade, Phase 3: cards, ledgers, consoles, credential (2026-12-04)
- [x] Product cards: square photo cropped low, neutral 10% photo outline, `glass` brand badge on the photo in the All brands view; loading skeletons square
- [x] Ledgers for `/orders`, `/customers`, `/claims` (`LedgerPanel`): month captions, document number as anchor, right-aligned tabular amounts, status dots; only PI locked and Paid in full stay filled
- [x] Staff consoles: one panel per team, rows edit in place under a hairline (no nested boxes); switches and card preview on a borderless tint well
- [x] Radii consolidated to the six tokens across `src/` (84 files; concentric corners as `calc()` from a token)
- [x] `/admin/staff-media` as a 4:5 portrait contact sheet (opens the animated sheet)
- [x] Shared `Credential`: `/id/<token>` as a frosted light credential with brass hairline, CSS backdrop and one 900ms light sweep (off under reduced motion); `/account` previews the same card (photo button only for people allowed to change it; reads its own `organisation`)
- [x] unslop-ui, web-design-guidelines and Impeccable detector passes on the changed files; typecheck, lint, build
- [ ] Not verified: live look at 375 / 768 / 1280 on `npm run dev`; warehouse sign-in on the real catalogue (code path unchanged: `card.price` absent, no new price fields)

## UI showroom overhaul: no sidebar, cursor, photographic chooser, serif (2026-12-04)
- [x] Sidebar removed: `max-w-[1440px]` canvas, floating glass dock on every size (centred pill with hover lift from `lg`), top-bar Manage / More menu (`ShellMenu`), Account and Sign out always in the top bar, admin tab strip at all sizes
- [x] Custom cursor (`CustomCursor`): mouse only, off under reduced motion and on `/id/*`; dot + spring ring in the hovered palette; lens on links / buttons; View / Explore / Zoom pills; system cursor in text fields and dialogs
- [x] Native cursors (2026-12-05): the JS cursor is gone; `public/cursors/arrow.svg` and `hand.svg` set from CSS on mouse devices only (drawn by the OS, no lag); `/cursors/` skips middleware so the sign-in doors get them
- [ ] Not verified: how sharp the two cursors look on the real display (Windows scaling), and in Safari / Firefox
- [x] Photographic catalogue chooser: tall VESLA / Wonderwud portals (banner or first product photo, palette fallback), scrim, serif name, piece count, Explore pill, accent glow and slow zoom; All brands / General collection cards with thumbnails (photo URLs and counts only)
- [x] Add to quote: orb flies to the draft counter (`flyToCart` + `CartCount`), counter glows and springs, button pops to `ok` "Added to quote"
- [x] Product cards lift, zoom 106% and bloom; `card-rise` 24px entrance (scroll-driven below the fold); gallery spring slide on colour change and mouse loupe zoom; hero headline `mask-reveal` per slide
- [x] Cormorant Garamond display serif; new default / VESLA / Wonderwud palettes, AA re-checked (VESLA primary `#B03F1F` instead of `#B84221`); manifests, offline page (`indfurn-offline-v4`) and theme colour `#F4F1EB`
- [x] typecheck, lint, build; `/id/[token]` build output has no app routes or cursor; no new price fields
- [ ] PWA icons and `public/icon.svg` still use the old ground colour (`npm run icons` after a decision)
- [ ] Not verified: live look on `npm run dev` at 375 / 768 / 1024 / 1280, the cursor and orb in a real browser, scroll-driven `card-rise` in Safari / Firefox (they get the load stagger only), warehouse sign-in on the real catalogue

## Pending verification and staff photo lock (Migration 018, 2026-12-05)
- [x] Staff ID photos: only Graphics and the owner write them (storage policies, trigger, RPCs); upload removed from My account and My team
- [x] Product status flow: send for photos, Graphics draft, manager Verify & Publish / Send Back, catalogue shows published rows only; Digital Marketing never holds MRP
- [x] Staff requests: Graphics submits with photo, manager or owner approves (login created then) or rejects
- [x] `/pending` with role-shaped tabs, live badge, Graphics dock (Home, Pending, Products, Banners, Staff IDs), top-bar Pending button, Home banner and Graphics cards
- [ ] Paste `018_pending_verification_and_photo_lock.sql` in the Cloud SQL Editor before running or deploying this code
- [ ] Not verified: SQL against a database, signed-in screens at 375 / 1280 (see the 018 checks in LAUNCH_RUNBOOK.md); `local:smoke` upload checks for 014-017 still describe the old photo rules

## Product search and filters (2026-12-05)
- [x] `/admin/products`: instant search (name, product and colour SKU, colour name, category), brand and status pills, category select, 40 rows at a time, filters kept in the address; media-only rows come from price-free reads
- [x] `/admin/qr-studio`: search (adds category and colour name) and brand pills with counts; colour list read in pages past 1000 rows
- [x] `/pending`: search box on lists of 4 or more
- [ ] Not verified: signed-in use on `npm run dev` with the real 198 products at 375 / 1280, as the owner and as Graphics

## Pending queue fix after Cloud testing (2026-12-05)
- [x] Cause: the sent product saved correctly (PENDING_MEDIA), but no Cloud account counted as Graphics and the sender had no list or count for it
- [x] Needs Photos also for catalogue editors below manager; Waiting on Graphics tab for managers and the owner; counts include followed items; no SQL change
- [x] Count badge on the dock, top bar, Home and Pending tabs; Confirm & Publish on both photo screens
- [ ] Owner decides who is Digital Marketing (VN1011 is Sales with prices and product rights today); until then staff photos and new-staff requests reach only the owner
- [ ] Not verified: signed-in screens and the four flows by hand

## Published-but-hidden fix and new stock on Home (Migration 019, 2026-12-05)
- [x] Cause: the full product form kept a waiting product's "off" switch after publishing, so a later save hid it (Cloud: WL-OC-220 published, switched off). Form fixed; trigger turns a product on when it is published; one-time repair
- [x] Pending product page: price-free editor for anyone below manager doing photos; "Save & Publish to Catalogue", then "Live in Catalogue!" with a link
- [x] Staff photo queue: organisation shown, "Upload ID Photo" button
- [x] Home "Recently Added & Updated" strip; catalogue "Recently Updated" (default) and "A to Z"; search suggestions newest first; searches no longer limited to the remembered brand
- [ ] Paste `019_fix_pending_and_recent_products.sql` in the Cloud SQL Editor
- [ ] Owner sets VN1011's role to Digital Marketing (no Cloud account has it)
- [ ] Not verified: signed-in screens, and the 019 SQL against a database

## Security staff in forms (Migration 024, 2026-12-05)
- [x] Security department, owner add / edit forms set role and department together, gate switch locked on, others locked off
- [x] Graphics can send a Security request (owner approves); import makes IN1039 / IN1040 Security and keeps their active setting
- [ ] Paste `024_security_staff_requests.sql` in the Cloud SQL Editor
- [ ] Owner switches IN1039 (and IN1040) to Security and tests `/gate`
- [ ] Not verified: signed-in screens, and the 024 SQL against a database

## Discount approvals and price update (Migration 025, 2026-12-05)
- [x] Owner-set discount limits; database refuses a PI above the limit without approval; request, Pending → Discounts, approve / reject
- [x] Old drafts and quotations: price-change notice, "Update to Latest Prices", "Outdated prices" pill; locked PIs untouched
- [ ] Paste `025_discount_approval_and_reprice.sql` in the Cloud SQL Editor
- [ ] Not verified: signed-in screens, and the 025 SQL against a database

## Ask Warehouse, expo scoreboard and price audit (Migration 026, 2026-12-05)
- [x] "Ask Warehouse" on product pages with a live answer; price-free Stock Pings tab on Despatch, alert on Scan, live counts
- [x] Append-only B2B price audit log (switch to B2B, dealer-price product views)
- [x] Owner-only `/admin/scoreboard`: day's visits, quotations, locked PIs and value, leaderboard, top models, audit log
- [ ] Paste `026_stock_pings_audit_scoreboard.sql` in the Cloud SQL Editor (after 025)
- [ ] Not verified: signed-in screens, and the 026 SQL against a database

## Finding the new screens, Showroom Kiosk (2026-12-05)
- [x] "Scoreboard & Audit" first in the admin tabs, the Manage menu and the owner's Home console (now above New stock)
- [x] Discounts tab always shown to reviewers; "No discount approvals waiting"; a failed read says so
- [x] Price-free `/kiosk` with Home, menu and top-bar launch, and the optional 10-minute auto-start per device
- [ ] Not verified: signed-in screens, the kiosk on a real tablet or TV

## 56% discount request not reaching the Owner (2026-12-05)
- [x] Diagnosed on Cloud (read-only): the order had no request stored (status NONE); counts, scoping and RPCs correct, no migration needed
- [x] Wording says a discount is not sent until "Request Discount Approval" is tapped; Home banner "Review now"; pending banner on /admin pages; admin refresh after request / review
- [ ] Retest on Cloud: open the draft, send the request, check the Owner sees it

## Standalone reset, Batch 1: lean core (Migration 028, 2026-12-08)
- [x] Four internal roles and eight permission keys; retired Despatch, Gate, stock pings, payments, claims and PI locking
- [x] Slim quotation flow (Draft → Quotation → Revise / Cancel), earlier PIs read-only, discount limit checked by the server
- [x] typecheck, lint, build, `cloud:sql`
- [ ] Run the 028 preview query, then paste `028_lean_core_roles.sql` in the Cloud SQL Editor
- [ ] Not verified: signed-in screens, and the 028 SQL against a database

## Standalone reset, Batch 2: single-device lock (Migration 029, 2026-12-08)
- [x] Migration 029 (five tables, `app.session_ok()` in the RLS roots, owner functions with self-lockout guards), mirrors, `cloud:sql`
- [x] Device check on password and passkey sign-in and on every request; `/auth/device-check`; `/dealer/*` answers 404
- [x] `/admin/devices`, device controls on Staff, Home count, shared tablet pairing, `npm run reset-device`
- [x] typecheck, lint, build
- [ ] Paste `029_single_device_lock.sql` in the Cloud SQL Editor (after 028)
- [ ] Rollout: Off → Audit (2-3 days) → Enforce, after the production domain is final
- [ ] Not verified: signed-in screens, the 029 SQL against a database, and the blocked / paired / direct-API checks in the plan

## Standalone reset, Batch 3A: pricing, product page, specs, customers (2026-12-08)
- [x] MRP quotations GST-inclusive, dealer price + GST; sent quotations and PIs keep their stored figures
- [x] Product page: Add to shortlist (up to 12) and Add to quote; discount edited on the draft line
- [x] Availability, MOQ, packing, manufacturer specs; price-free "Needs details" tab in /pending
- [x] Home and customer wording, one customer search, search-first Customers, reordered Add customer form
- [x] Fixed: customer page showed "$1" instead of the draft / quotation status
- [x] typecheck, lint, build
- [ ] Not verified: signed-in screens at 375 / 768 / 1024 px, quotation totals and PDFs, Graphics account on Needs details

## Standalone reset, Batch 3B: hero, lightbox, shortlist, present mode (2026-12-08, no SQL)
- [x] Hero: one Explore pill, no arrows or counter, brand-only banners; chooser with VESLA | Wonderwud and General; one brand switcher
- [x] Full-screen photo viewer (swipe, double tap, pinch, keys)
- [x] Shortlist with Compare, Lookbook PDF and Make quotation; Save to customer; Close session saves interest, +2 days, WhatsApp lookbook
- [x] Present mode (MRP or no prices), enforced on the server
- [x] typecheck, lint, build
- [ ] Not verified: signed-in screens at 375 / 768 / 1024 px, pinch / swipe on a phone, quotation from the shortlist, Close session, Present-mode payload

## Phase 2 Batch 1: dealer onboarding (Migration 030, 2026-12-08)
- [x] 030: dealer columns, invites, always-on dealer device lock, dealer RPCs; placeholder dealer view, policies and photo access removed; mirrored into 001 / 002, mirror check in `cloud:sql`
- [x] `/dealer` login, invite link and typed code, activation with terms, dealer home / account / terms, own manifest
- [x] `/admin/dealers` and "Invite dealer" on B2B customers
- [x] typecheck, lint, build, cloud:sql
- [ ] 030 pasted on Supabase Cloud and its check row read back (SQL not yet run against any database)
- [ ] Not verified: any dealer or `/admin/dealers` screen in a browser; two-phone device lock; installed app on iPhone / Android

## Phase 2 Batch 2: dealer pricing, catalogue, team (Migration 031, 2026-12-08)
- [x] 031: closed `dealer_pricing`, `dealer_products` / `dealer_variants` views, team and pricing RPCs; mirrored into 001 / 002
- [x] Dealer Home, catalogue, product, sticker link, scanner, search API; Hide prices; watermark on priced screens and full-screen photos
- [x] `/dealer/team`; pricing, seat requests and team controls on `/admin/dealers`
- [x] `npm run dealer:probe` written
- [x] typecheck, lint, build, cloud:sql
- [ ] 031 pasted on Supabase Cloud and its check row read back (SQL not yet run against any database)
- [ ] Not verified: any screen in a browser; payloads for each price policy; the probe against Cloud; deactivation signing a person out

## Phase 2 Batch 3: dealer enquiry list, lookbook share log (Migration 032, 2026-12-09)
- [x] 032: `dealer_enquiries`, `lookbook_shares`, `log_dealer_enquiry`, `log_lookbook_share`; mirrored into 001 / 002
- [x] **Security task resolved**: write privileges revoked on `products_public`, `product_variants_public`, `products_mrp` (select only; the 032 check row reads it back)
- [x] `src/lib/dealer/{enquiry-storage,enquiry-text}.ts`, `components/dealer/{enquiry-actions,enquiry-list}.tsx`, `/dealer/enquiry`; Send enquiry (WhatsApp), Call salesperson, Add to enquiry list on the dealer product page; Home link
- [x] Lookbook PDF: cover, footer "Prepared for X by Y · date · Ref LB-…", diagonal watermark for dealers; staff route logs first; new `/api/dealer/lookbook-pdf` (price-free, watermarked)
- [x] Recent enquiries on each firm's card in `/admin/dealers`
- [x] typecheck, lint, build, cloud:sql
- [ ] 032 pasted on Supabase Cloud and its check row read back (SQL not yet run against any database)
- [ ] Not verified: WhatsApp text on Android / iPhone; sub-staff reaching the owner's number; a dealer PDF's watermark and ref against the `lookbook_shares` row; the PDF layout by eye

## Phase 2 Batch 4: dealer complaints, inspection, decision, pickup QR (Migration 033, 2026-12-09)
- [x] 033: bucket `complaint-media`, `dealer_complaints`, `complaint_inspections` (internal-only RLS), `app.can_work_complaint`, `app.can_read_complaint_media`, storage policies, RPCs `dealer_submit_complaint`, `sales_acknowledge_complaint`, `sales_submit_inspection`, `office_decide_complaint`, `office_close_complaint`, `lookup_complaint_pickup`, `confirm_complaint_pickup`, `list_complaints_internal`, `get_complaint_internal`, `get_complaint_counts`; mirrored into 001 / 002; `BUCKETS` + check row expect 8
- [x] `Permissions-Policy microphone=(self)`; `src/lib/audio/mime.ts`, `components/voice-recorder.tsx` (mp4 / webm, 32 kbit/s, 90 s, 1 MB, download fallback)
- [x] Dealer: `/dealer/complaints`, `/new`, `/[id]` (timeline, pickup QR, 30 s refresh); "Register a complaint" on Home and the product page
- [x] Staff: `/complaints`, `/complaints/[id]` (inspection, decision, close), Pending "Complaints" tab for approvers, Home cards; `/pickup`, `/pickup/[token]`; `parsePickupQr` + scan dispatch; pickup-only (driver) accounts land on `/pickup`
- [x] web-design-guidelines + unslop-ui pass over `/dealer/enquiry`, `/dealer/complaints/*`, `/complaints/*`, `/pickup/*` (enquiry "Clear list" now confirms; image sizes; copy trims)
- [ ] 033 pasted on Supabase Cloud and its check row read back
- [ ] Not verified: voice notes across iPhone Safari / Android Chrome both ways, the driver account end to end, a dealer never receiving inspection fields (payload check)

## Security audit fixes (Migration 034, 2026-12-09)
- [x] SEC-01: `app.session_ok()` needs a registered session in every lock mode; `app.role()` / `app.has_permission()` refuse `must_change_password`; `admitSession` refuses an unregistered session in every mode
- [x] SEC-02: `profiles` column grants (no phone, DOJ, blood group, emergency number, card token, flags, must_change_password); `my_profile()`, `staff_profiles()`, `list_sales_executives()`; readers moved (session, middleware, `/account`, lookbook PDF, `/admin/employees`, `/team`, `listSalesExecutives`)
- [x] SEC-03: complaint-media delete refused for files a complaint or inspection references (`app.complaint_media_referenced`)
- [x] SEC-04: limiter per account + address (10) and per account (50), own registered device exempt (`isOwnDevice`); `auth_fail_count_ip`
- [x] SEC-05: typed-ID employee lookup no longer returns the designation; SEC-07: localhost Server Action origins only outside production; SEC-09: `pair:all-failures` counts wrong codes only
- [x] Mirrored into 001 / 002; Cloud check row updated; Batch B renumbered to 035, then to 036 (035 is the strict customer brand lock)
- [ ] 034 pasted on Supabase Cloud and its check row read back; everyone signs in once afterwards (older sessions were never registered)
- [ ] Not verified (no browser pass): a flagged account through `/change-password`, `/team` and `/admin/employees` lists, customer salesperson picker, a direct Supabase sign-in reading nothing in `off` mode
- [ ] `scripts/import-real-products.ts` and `scripts/replace-product-photos.ts` sign in straight against Supabase, so after 034 they read and write nothing in any mode (they need a service-role path if still wanted)

## Strict customer brand lock + non-B2B MRP lock (Migration 035, 2026-12-09)
- [x] 035: `brand_view` gains `GENERAL`; `create_customer_with_visit` / `start_customer_visit` save the chosen brand for EVERY segment (no Retail / Architect → BOTH override); mirrored into 001 / 002; Cloud check row unchanged (035 prints its own)
- [x] `brandsForView`: one brand shows ONLY that brand (no General riding along); `lockedBrandView` / `lockedBrands` / `brandSwitchAllowed` in `catalogue.ts`; `getBrandView` ignores `?brand=` and the brand cookie while a visit or Present mode is open; the visit's brand is `customer_visits.brand_presented` (`ActiveCustomer.brand`)
- [x] Guards: `listCatalogue`, `getCategoryChips`, `getCompareProducts`, `getProductDetail` (→ `/products/[id]`, `/p/[sku]` redirect to `/catalogue`), `/api/search`, `/kiosk` (`getKioskSlides(view)`), idle showcase; middleware leaves the brand cookie alone while the visit cookie exists; `/catalogue?brand=` is dropped by a redirect while locked
- [x] UI: BrandSwitcher / CatalogueChooser / Home pills replaced by `BrandLockBadge` ("<Brand> · Locked to <Customer>") during a visit; `GENERAL` selectable in Add customer and Start a new visit (4 catalogues, every customer type); `switchCustomerBrand` refuses while a visit is open
- [x] Non-B2B DP lock: `getViewer` forces MRP for any customer that is not B2B (owner included); `activateVisit(…, segment)` writes the price cookie `mrp` for them; `setPriceMode('dealer')` refused; toggle replaced by the "Retail · MRP only" chip; Add customer shows "MRP only · DP locked" vs "B2B · MRP & DP" on the type cards
- [x] Present mode: the pool is the visit's brand when a customer is open (client value ignored), else the catalogue on screen; confirm names "VESLA only" etc.
- [ ] 035 pasted on Supabase Cloud and its check row read back (`general_in_brand_view_expect_1`, `visit_functions_without_override_expect_2`, `visit_functions_signed_in_only_expect_2`)
- [ ] Not verified (no browser pass): Wonderwud / VESLA / General / All brands visits for a dealer, a retail buyer and an architect; typed `/products/<other brand id>` and a scanned other-brand sticker during a visit; `/kiosk` and the idle showcase during a visit; Present mode start from a visit and password exit; owner on a retail visit never sees DP in cards, product page, shortlist, quote or PDF

## Phase 3 "Wow Wave" (plan: docs/PHASE3_WOW_PLAN.md)
- [x] Batch A: expo print kit (tent cards, visitor scan-to-WhatsApp QR), Dec 10–11, no SQL. 2026-12-09: `src/lib/qr/tent-cards.ts` (A5 fold tent + A6 flat, embedded Cormorant Garamond SemiBold, zero prices), `loadTentFacts` in `label-info.ts`, QR studio "Expo tent cards" with target picker, number, event and message preview, `parseExpoWhatsappQr` wired only into staff `/scan`. `typecheck`, `lint`, `build` exit 0; parser checked with tsx.
- [ ] Not verified (Batch A): the PDFs were not opened or printed (no browser pass yet): check A5 fold orientation, A6 layout, long names and many colours; scan with iPhone / Android cameras and staff `/scan`; text-search the PDF for ₹ / price / MRP / DP.
- [x] Batch Wow-1 "The stand" (no SQL), 2026-12-10: visitor WhatsApp QR on kiosk product slides (`src/app/kiosk/visitor-qr.tsx`, number and event per device), kiosk pictures held in memory so the loop plays offline, owner scoreboard split by customer type and catalogue + follow-ups due + "Copy today's summary". `typecheck`, `lint` exit 0; the QR link parses back to its SKU (tsx). `build` not run (a dev server was using `.next`).
- [ ] Not verified (Wow-1, no signed-in browser pass): QR card at 768 / 1024 / 1280 and phone widths; scan with iPhone, Android and staff `/scan`; VESLA-locked visit; DevTools offline 5+ minutes then resync; scoreboard split against a hand count; copied text; `npm run build`
- [x] Batch Wow-2 "The goodbye" (no SQL), 2026-12-10: `getMyCardLink()` (customers/actions.ts; `sharesOwnCard` in permissions.ts refuses the owner, Digital Marketing and the driver, and Present mode; token only through `my_profile()`, `src/lib/my-card.ts`); close-session lookbook share sends the message with "Save my contact: <card>" as the share caption and in the `wa.me` fallback, plus "Send my card" after a share (`end-visit-sheet.tsx`, `lookbookMessage` in lookbook-shared.ts); staff lookbook PDF closes with a portrait + QR to `/id/<token>` (opt-in `contactCardUrl` / `contactPhoto`, staff route only; dealer PDF unchanged); "Show my card" full-screen QR sheet in the account menu (`src/components/my-card-sheet.tsx`). `typecheck`, `lint` exit 0. `build` not passed yet: twice out of system memory (another `next dev` on :3000, ~1.2 GB free of 6 GB), in an isolated copy so `.next` was untouched.
- [ ] Not verified (Wow-2, no signed-in browser pass): close a session with 2 shortlisted pieces on Android (caption with the card link) and iPhone ("Send my card" opens the chat); PDF last page portrait + QR opens `/id/<token>`; owner gets no QR or card line; "Show my card" hidden for the owner, EMP-007, the driver and in Present mode; sheet at 375 / 768 / 1024; a dealer lookbook PDF unchanged; `npm run build` with the other dev server stopped
- [ ] Batch B: dealer radar (owner only) + invite QR, January, migration 038 (`038_dealer_engagement.sql`; 034 is the security audit fixes, 035 the strict customer brand lock, 036 the Digital Marketing lockdown)
- [ ] Batch C: share cards, co-branded dealer lookbook, New / Similar, January, no SQL

## Digital Marketing lockdown + owner "Show MRP" (Migration 036, 2026-12-10)
- [x] 036: marketing may hold `view_mrp` (owner only switches it); `products_mrp` returns no GST rate to it; complaints and pickup refused in the database; `update_product_details` takes tags; new `update_variant_details` / `add_product_colour`; mirrored into 001 / 002
- [x] Routes and UI: orders, customers, complaints, pickup, kiosk, lookbook, shortlist and Present mode closed to Digital Marketing (the driver account, every switch off, keeps pickup)
- [x] Media editor: tags, colour names and swatches, add a colour, product QR label; QR studio open to media rights
- [ ] 036 pasted on Supabase Cloud and its check row read back (`marketing_mrp_expect_true`, `marketing_dp_expect_false`)
- [ ] Owner switches VN1011 from Sales staff to Digital Marketing in `/admin/employees` (live check 2026-12-10: still priced)
- [ ] Not verified (no browser pass): a Digital Marketing login with Show MRP off and on; add a colour, rename one, save tags; QR label and QR studio; blocked URLs

## Fast-entry product forms (UI only, 2026-12-10)
- [x] No form-wide re-render while typing (product, media, draft); draft autosave debounced without watching the form
- [x] Three-section layout, brand and availability pills, auto SKU on new products, colour presets, tag picker, compact photo strip, "Save & add another"
- [x] "Limited stock" added to the availability choices (`src/lib/specs.ts`; no SQL change)
- [ ] Not verified signed in: a real save, "Save & add another", photo upload to Cloud, the pending-page editor

## No owner door on a shared showroom tablet (2026-12-10, no SQL)
- [x] Middleware + page send `/owner/login` to `/login` on a paired shared tablet; owner manifest 404 there; owner password / passkey sign-in refused; sign-out, lock and device-check go to `/login`; pairing line on `/admin/devices`
- [x] Checked on a production build against a fake Supabase endpoint (tablet, personal phone, no cookie, failed lookup) and the sign-in refusal in a script; `typecheck`, `lint`, `build` exit 0
- [ ] On the real tablet: delete the "INDFURN Owner" app, open `/login`, install the Staff app, check it opens the staff door (pair again inside the installed app on an iPad); on the owner's phone and PC check the Owner app still installs and locks to the owner door

## In-page back links replace the top-bar Back button (UI only, 2026-12-10)
- [x] Top-bar / Present bar / dealer header Back button removed; `PageBackLink` on every child page and on the Add staff forms; replaces the section below
- [x] Checked in a browser against a canned stand-in endpoint (375, 768, 1280px): clean top bar, Employees and Team forms close in place, catalogue returns to the same scroll spot after Show more, cold-opened product goes to `/catalogue`; `typecheck`, `lint`, `build` exit 0
- [ ] On the real tablets and phones: back links on customer, order, pending and complaint pages, in Present mode and in a dealer login

## Corner Back button for the installed app (UI only, 2026-12-10, replaced the same day)
- [x] Back in the staff top bar, Present bar (products only) and dealer header; duplicate page back links removed
- [x] Checked with a temporary public page: no clipping at 360 to 1280px, step back, reload, forward and cold-load fallback; `typecheck`, `lint`, `build` exit 0
- [x] Dropped with the button: tap Back through catalogue, product, customer, order and pending screens, in Present mode and in a dealer login

## "Show more products" appends in place (2026-12-10, no SQL)
- [x] Staff `/catalogue` and `/dealer/catalogue`: the button reads only the next batch through a server action and appends it; no navigation, skeleton or scroll jump; Back returns to the same depth and spot
- [x] Checked in a browser on a production build against a fake Supabase endpoint: Digital Marketing (Show MRP off / on), retail and B2B visits, Present mode, dealer (prices shown / hidden), filter resets; `typecheck`, `lint`, `build` exit 0
- [ ] On a real phone and tablet against Cloud: tap Show more twice, open a product, tap Back

## Password open on step 2 of staff sign-in (UI only, 2026-12-10)
- [x] `/login` keeps two steps (ID only, then password); step 2 shows the focused password box even with a passkey, Face ID / fingerprint above it; "Use password instead" removed. `/owner/login` is one screen and unchanged
- [ ] On a real tablet and phone: Face ID unlock, a scanned ID card, password autofill

## Pre-demo QA fixes (11 Dec 2026, no SQL)
- [x] Dealer registration and pickup confirmation screens survive the page re-render
- [x] Salesperson lists only people who handle customers; Edit details on the customer page
- [x] Quotation PDF: validity date and salesperson name and phone
- [x] Discount shown only once accepted; one-step confirm on complaint decisions; Show my card loaded ahead of the tap
- [x] Scoreboard locked-PI figures removed; kiosk General filter, shared banner label, smaller phone QR; one-row phone shortlist bar; wording
- [ ] Click through the changed screens on the deployed site (not browser-tested yet)
- [x] Kiosk visitor QR removed; a resting mouse no longer pauses the show
- [x] Scoreboard "Copy today's summary" removed
- [x] Live demo records deleted (Kallayi, Veko, DL1001, 2 invites, product koko, 2 lookbooks); PI / DL / LB numbering restarts at 1

## Exclusive customer visit: one handler, one device (2026-12-11, migration 037)
- [x] 037: `ended_at` + `active_session_id`, one open visit per customer, lock-aware visit functions, order and order-line triggers; mirrored in 001 / 002
- [x] App: stale or foreign visit cookies resolve to no customer; Close session, sign-out and lock end the visit; locked pill and disabled start on Customers, customer page, returning visitor, Who's calling / Home search and the quote picker; emergency "End active visit" for owner / team manager
- [ ] Paste 037 into Cloud, then deploy (in that order)
- [ ] Two devices against Cloud: second Start is refused, handover and Continue move the lock, Close and sign-out free it, manager release works

## Dealer portal fixes and manager approvals (2026-12-11, no SQL)
- [x] Dealer Home phone overflow fixed (a non-wrapping button row widened the page and pushed the dock off screen)
- [x] "Show prices" asks for the account password (5 wrong in 15 minutes signs out); Hide stays one tap
- [x] Two-tone watermark, no photo saving or printing shortcuts on dealer screens
- [x] Dealer registrations and team-login requests on `/pending` and the Home strip for owner and approving managers
- [x] Six-clause dealer agreement, terms version 2 (every dealer accepts again)
- [ ] Test on a real phone after deploy: password reveal, dock, lightbox watermark, activate and terms
- [x] Owner decision (2026-12-11): dealer price stays owner-only and the markup range is unchanged; no migration

## Faint dealer watermark and screenshot inspector (2026-12-11, no SQL)
- [x] Watermark at 2.4% (black and white rows, no outline), starts with the login’s Dealer ID
- [x] `/admin/dealers` "Inspect screenshot": local canvas, nothing uploaded
- [ ] After deploy: screenshot a priced page on a phone, send it through WhatsApp and check the inspector reads it

## Camera-photo tracing of dealer prices (2026-12-11, no SQL)
- [x] Per-login reference code beside every shown price (product, cards, lightbox) and in the dealer lookbook footer
- [x] "Prepared for <firm>" under the product price, with "Private trade rate" before it for trade prices only (not SRP)
- [x] `/admin/dealers` "Trace ref code": owner and approving managers
- [ ] After deploy: photograph a dealer phone with a tablet, read the code and trace it

## Dealer enquiry with photo, product links, clean lookbook (2026-12-11, no SQL)
- [x] WhatsApp enquiry text: each item line carries its `/p/<SKU>` link (sign-in required)
- [x] "Share photo" on the dealer product page and "Share with photos" on `/dealer/enquiry` (logged first; up to 5 photos, else a drawn summary card; price-free)
- [x] Dealer lookbook PDF: diagonal watermark and trace code removed; priced screens unchanged. Dealer terms sentence corrected to match (terms version not bumped)
- [ ] After deploy, on Android and iPhone: share one product and a list; the photo and text arrive in WhatsApp ("Send the text" if the caption is dropped); the link opens the product for a signed-in salesperson; a dealer lookbook PDF is clean

## Complaints redesign and dealer Cart (2026-12-11, no SQL)
- [x] Complaint screens rebuilt for dealer and staff: ticket cards, status filters, progress stepper, section cards, 3-step form
- [x] Inspection and office decision cards marked internal and kept out of every `/dealer` route
- [x] "Enquiry list" renamed to Cart: Add to cart with quantity stepper, header badge, floating pill, rebuilt cart page (still price-free)
- [x] typecheck, lint, build; layouts checked at 375 / 390 / 768 / 1280px on made-up data
- [ ] After deploy, signed in on a phone: register a complaint with voice and photos, inspect and decide it, send and share a cart

## Dealer Home redesign (2026-12-11, no SQL)
- [x] Quiet header, brand-locked hero (the Home banners, only the firm's brands), brand cards with design counts, category chips
- [x] New arrivals rail, Cart / Lookbook PDF / Complaints tiles, INDFURN contact card
- [x] Banner brand rule checked on made-up settings (one, two and three brands, wrongly named uploads); typecheck, lint, build; layouts checked at 375 / 390 / 768 / 1280px on made-up data
- [ ] After deploy, signed in on a phone: a one-brand dealer sees only that brand's banner (photo and video play), Hide prices removes every price, Lookbook PDF downloads

## Dealer dock: Cart tab, Team on Account (2026-12-11, no SQL)
- [x] Five tabs for both dealer roles: Home, Catalogue, Scan, Cart (count, bounce on add), Account; header cart button and floating pill removed
- [x] "My team" card on `/dealer/account` (firm owner only); Team page has Back to Account
- [x] typecheck, lint, build; dock checked at 375 / 390 / 768 / 1280px and Add to cart on made-up data
- [ ] After deploy, signed in on a phone as owner and as team login: dock order, Cart count, Add to cart, My team

## Dealer branding, header avatar and INDFURN team approvals (2026-12-11, migration 038)
- [x] 038: firm logo / city / address, team photos, media-only logo functions, team logins approved by INDFURN (mirrored into 001 / 002; `cloud:sql` regenerated)
- [x] Dealer header avatar opens Account; dock is Home, Catalogue, Scan, Cart, Team (owner) or Complaints (team login). This replaces the Account tab and "My team" card above
- [x] Account: locked firm card, own photo for team logins, change password (new for dealers). Team: photos, "Pending INDFURN approval", no approve / reject
- [x] `/admin/staff-media` Dealer logos tab; firms without a logo in Needs photos; team approvals on `/pending` and `/admin/dealers` with Call and WhatsApp
- [x] Layouts checked at 375 / 390 / 768 / 1280px for both dealer roles on made-up data
- [ ] Paste 038 into the Supabase SQL Editor BEFORE deploying, and read the check row (3, 0, false, 4, 1, 2, 6, 0)
- [ ] After deploy, signed in: media person uploads a logo (sees no price or approval); the dealer sees it and cannot change it; a team login adds a photo; a firm owner cannot approve; a manager calls, approves and the person activates

## Digital Marketing product entry with Manager approval (2026-12-14, migration 039)
- [x] 039: `PENDING_APPROVAL` / `REJECTED`, submit / approve / send back / reject functions, `product_update_requests`, database triggers that block media-only publishing and live price or detail changes (mirrored into 001 / 002; `cloud:sql` regenerated)
- [x] "Submit new product" form with prices for media-only people (replaces the price-free draft form); Edit & Resubmit
- [x] "Request price / detail update" on live products; My Submissions with statuses and the Manager's note
- [x] `/pending` Product Approvals tab, review screen with pricing card, Before → After screen for change requests, badge and Home banner
- [ ] Paste 039 into the Supabase SQL Editor BEFORE deploying, and read the check row (2)
- [ ] After deploy, signed in: Digital Marketing submits a product with prices (not in `/catalogue`), a manager approves it (now live); a price change request; a send back and resubmit; phone and desktop widths

## Supabase egress and duplicate queries (2026-12-14)
- [x] One shared signed link per file for staff and dealers (Data Cache); hero mounts only the on-screen video; no prefetch of heavy pages; lighter badge counts
- [ ] After deploy: in Supabase logs, the same photo keeps one `?token=` for hours and opening Home gives no burst; watch Cached Egress for a day

## Complaint alerts and salesperson workspace (2026-12-14, migration 040)
- [x] 040: `push_subscriptions`, `user_notifications`, `save_push_subscription`, `complaint_push_targets`, `list_complaint_queue` (mirrored into 001 / 002; `cloud:sql` regenerated)
- [x] Web Push (VAPID) with in-app rows: registered, inspected and decided alerts; service worker push and tap handlers; "Turn on instant alerts" card
- [x] Home complaint card with Call and Open, `/complaints` board with four counts and Call / WhatsApp, Complaints button with a count, dealer Home decision banner
- [ ] Paste 040 into the Supabase SQL Editor BEFORE deploying, and read the check row (2, false, false, 0)
- [ ] Add the three VAPID variables to `.env.local` and Vercel, then redeploy
- [ ] After deploy, signed in on real phones: register → salesperson alert, Home card and Call; inspect → manager alert; approve → dealer alert and Home banner
- [ ] Next: send `DEALER_APPROVED` and picked-up alerts through `notifyUsers`

## Customers list defaults to Today (2026-12-14)
- [x] `/customers` opens on Today with its count; Today / This week / All / Incomplete and the date range; date box with today's IST date and From / To filled from the view; compact rows with Call, WhatsApp and Start
- [ ] After deploy, signed in on a phone: Today lists today's customers, Start opens the catalogue, Start on a second customer asks first

## Partner onboarding redesign (2026-12-14, no SQL)
- [x] Dealer door without the install pill and footer notes; sign-in, invitation and registration rebuilt; "Partner ID" and "Verification code" wording
- [x] "Registration Received" screen (drawn seal, Partner ID with Copy, three-step journey), kept on reload on that phone
- [x] Two-step activation (agreement, password, "Account Activated") and the same document on `/dealer/terms`; agreement title and tick-box label renamed, clauses and `DEALER_TERMS_VERSION` unchanged
- [x] New invite and approval WhatsApp messages; Copy buttons on the issued invite; Partner ID with Copy on the approval banner
- [x] `DEALER_APPROVED` sent through `notifyUsers` after an approval; registering refreshes `/pending` and `/admin/dealers`
- [ ] After deploy, on a real phone: invite, register, approve, send the WhatsApp, activate; then an iPhone installed to the Home Screen
- [ ] Note: a login approved for the first time has no saved browser, so only the WhatsApp message reaches them

## Partner legal framework (2026-12-14, no SQL)
- [x] Three documents in `src/lib/dealer/legal-documents.ts` (Terms of Access, Non-Disclosure Schedule, Privacy & Audit Policy), terms version 3 (every dealer accepts again)
- [x] `/dealer/legal/{terms,nda,privacy}` reader pages (public, printable), consent screen with in-place reader on activation and `/dealer/terms`, agreement record on `/dealer/terms` and Account
- [ ] Counsel / management: confirm `LEGAL_ENTITY` (registered name, address, legal email, jurisdiction, effective date) and review the wording BEFORE deploying
- [ ] After deploy, on a real phone: activate, open each document, Android back closes the reader, Print / Save PDF; a signed-in dealer accepts version 3
- [ ] Later (needs a migration): an append-only acceptance log (version, time, document hash); today only the latest version and time are kept

## Record of partner agreement acceptances (2026-12-14, migration 041)
- [x] 041: `dealer_terms_documents` + `dealer_terms_acceptances` (append-only; owner and dealer approvers read), `dealer_accept_terms(version, hash)`; mirrored into 001 / 002; `cloud:sql` regenerated
- [x] App stores the accepted wording, sends its hash, and refuses a consent screen left open across a wording change
- [ ] Paste the cloud SQL (or 041 alone) into the Supabase SQL Editor and deploy the app at the same time; read the check row (2, false, false, 1, 2)
- [ ] After that: activate or re-accept with a test dealer and check one row appears
- [ ] Counsel: does the privacy policy's "version and time of your acceptance" cover a kept history and fingerprint?

## One Partner Agreement, layered consent (2026-12-14, no SQL)
- [x] Three documents merged into one agreement in three parts (`/dealer/legal/agreement`, about 4 A4 pages); `/terms`, `/nda`, `/privacy` redirect to `#part-1` to `#part-3`
- [x] Consent screen: four plain points, one link, no section numbers; Account and `/dealer/terms` show one "Partner Agreement" link
- [x] 041 hashing unchanged in mechanism; the stored text is now the agreement, summary, tick sentence and record note. Terms version stays 3 (checked 2026-12-14: no dealer had accepted 3)
- [ ] Deploy before any dealer accepts version 3. If one accepts the old three documents first, bump `DEALER_TERMS_VERSION` to 4
- [x] Consent points shortened for phones; point 4 says "may lead to legal action", matching the agreement
- [ ] Counsel / management: review the merged wording and confirm `LEGAL_ENTITY`
- [ ] After deploy, on a real dealer phone: activate, open the agreement, Android back closes it with the tick kept, Print / Save PDF

## Dealer cart empties on send, with recovery and "Recently sent" (2026-12-14, no SQL)
- [x] Cart clears once WhatsApp has the enquiry; confirmation card (Open WhatsApp again, Restore to cart); price-free history of 10 (5 shown) with Send again / Add to cart; cleared on sign-in and sign-out
- [x] Fixed: opening WhatsApp also sent the app page to wa.me (`window.open` with `noopener` always returns null)
- [ ] After deploy, on a real dealer phone (Android and iPhone): send the cart, come back, restore; share with photos and close the sheet (cart stays)

## Pre-Expo audit fixes (2026-12-14, migration 042)
- [x] H1: a media-only account reads no price of a live product; MRP and DP are proposed together; blank price boxes mean no change
- [x] M1: dealer phones fetch share photos only when Share is tapped
- [x] L1: push subscriptions are written only through `save_push_subscription`; L2: a media-only person resubmits only their own or an ownerless product
- [x] L4: "Show more customers" stops at 400 with a note to search or narrow the dates
- [ ] Paste 042 into the Supabase SQL Editor and deploy the app at the same time; read the check row (3, false, true)
- [ ] After deploy, as Digital Marketing: "Request price / detail update" shows empty price boxes; on a dealer phone, Share photo still opens the share sheet
- [ ] M2: fill `LEGAL_ENTITY` (registered name, office address, legal email) before the first dealer accepts
- [ ] M3: production domain and VAPID keys before anything is printed
- [ ] After the Expo: L3 (terms acceptance enforced by the app only), L5 (behavioural tests for 035 to 042)

## MRP dealer price option and salesperson instant approval (2026-12-14, migration 043)
- [x] 043: `MRP` price option (views, constraint, team cap); owner switch `salesperson_dealer_approval`; salesperson approves only their own pending dealers, MRP only; mirrored into 001 / 002; `cloud:sql` regenerated
- [x] Settings switch, salesperson Dealers tab under Pending with Partner ID and WhatsApp handover, five price options for managers, dealer screens label MRP
- [ ] Paste 043 into the Supabase SQL Editor (after 042) and deploy the app at the same time; read the check row (1, true, 0, false, false, false, true)
- [ ] Live test: salesperson approves their own invited dealer; switch off and check the controls vanish
- [ ] Counsel / management: the Partner Agreement names "suggested retail price" and "Dealer Price", not MRP. A wording change bumps `DEALER_TERMS_VERSION`

## Invite to Dealer Portal from the customer profile (2026-12-16, no migration)
- [x] B2B `/customers/[id]`: Dealer Portal card under the title (invite, invite sent with expiry, or Partner ID and status), sheet filled from the profile with brand ticks, duplicate invite refused for a linked firm
- [ ] After deploy, as a salesperson on a phone: invite a B2B customer, register on the dealer's phone, check it appears under Pending and approves with MRP

## Batch A1: complaints gate, Home, out of stock, lookbook (2026-12-16, migration 044)
- [x] 044: owner switch + pilot firms on `/admin/settings`; dealer complaint pages, dock tab, Home tile and product-page link gated; new complaints refused in the database; mirrored into 001 / 002; `cloud:sql` regenerated
- [x] Sales Home: complaint alert card removed; the top-bar Complaints button and count show for everyone with complaint work, beside Pending
- [x] Out of stock: availability option (form, import), label and softened photo on staff and dealer cards and product pages, left out of the kiosk, "(out of stock)" in dealer enquiry text, one-tap switch on `/admin/products/[id]`
- [x] Lookbook: optional location under "Prepared for" (staff builder, dealer cart), colour and shade disclaimer on the last page and a short footer note
- [ ] Paste 044 into the Supabase SQL Editor and deploy the app at the same time; read the check row. Until 044 is in, complaints are hidden from every dealer
- [ ] After that: switch off = no Complaints tab for a dealer and `/dealer/complaints` goes to Home; tick a pilot firm = it appears for that firm only; `npm run dealer:probe`
- [ ] After deploy, at 375 / 768 / 1024px: top bar with Pending + Complaints; an out-of-stock product on both catalogues, both product pages and absent from the kiosk; a lookbook with a location

## Batch A2: reference code, ID card QR, Vinmore, app names (2026-12-16, no migration)
- [x] Dealer reference `<login 6>-<product 4>` on the product photo, the full-screen photos and as small text on cards, with or without prices; `/admin/dealers` "Trace ref code" reads old 6-character and new codes and shows the product
- [x] Staff card QR at error correction H with the INDFURN mark (printed cards, card previews, "Show my card"); new public card wording, active and inactive
- [x] INDFURN / Vinmore picker on staff add and edit forms, staff studio and new-staff requests; chip and filter on `/admin/employees`; entity name on the card masthead
- [x] Dealer app installs as "INDFURN" with ivory Partner icons, staff app as "INDFURN Sales"; manifest ids unchanged
- [ ] Management: give the INDFURN and Vinmore office addresses for `src/lib/entities.ts` (the card prints no address line until then)
- [ ] After deploy: print one INDFURN and one Vinmore card, scan both with an Android and an iPhone camera; switch a test person off and reload their card page
- [ ] After deploy, on a dealer phone: product page with prices hidden and shown, photograph it, trace the code on `/admin/dealers`
- [ ] After deploy, at 375 / 768 / 1024px: Organisation picker on `/admin/employees` and `/team`, the Organisation filter
- [ ] After deploy: install both apps on one Android phone and one iPhone, and note whether an already-installed icon changes its name or picture

## Batch B3: INDFURN Team foundation (2026-12-16)
- [x] Migration 045: `ops_staff` role, five `ops_*` duty keys (13 permission keys), ceilings, `app.has_ops_duty`, owner-only Team accounts, driver accounts moved, check row
- [x] TypeScript parity: permissions, price block, capabilities, staff door, `cost` keys in `assertPriceFree`
- [x] `/ops` home and `/ops/jobs` with empty duty queues, Team dock, middleware gate
- [x] `/ops/login` door, `/ops/manifest.webmanifest`, deep slate icons
- [x] `/admin/employees`: Team role, Operations switches
- [x] Service worker: `/ops`, `/complaints`, `/pickup`, `/pending` never cached; three-way notification click
- [ ] Owner: run the 045 preview query, paste 045 in the Cloud SQL Editor (before deploying this code) and read the check row
- [ ] Owner / tester: sign in as a test Team account on Cloud; catalogue, product page, scan and search carry no price key; `/customers`, `/orders`, `/admin/*` refuse
- [ ] Tester: install Sales, Team and dealer apps side by side on one Android phone and one iPhone

## Batch C4: complaint stages 1 to 3, routing and dispatch (2026-12-16)
- [x] Migration 046: staff registration, assessment fields, six office decisions, `complaint_decisions`, `complaint_tasks`, `ops_*` functions, alert kinds and targets, check row
- [x] `/complaints/new` (register for a dealer), inspection form with priority / service location / estimated cost, office decision panel with sub-options and internal overrides
- [x] Pickup QR shared as a PNG with a download fallback; driver and vehicle number on the dealer's complaint
- [x] `/ops` open counts, `/ops/jobs` task lists, `/ops/jobs/[id]` with dispatch assignment and "Mark as done"
- [ ] Owner: paste 046 in the Cloud SQL Editor (before deploying this code) and read the check row
- [ ] Tester, on Cloud: one complaint through each of the six decisions; check which Team account sees which job; a repair shows dispatch no "Mark as done" and no driver form
- [ ] Tester, on a dealer phone: status reads "Inspection done"; no priority, cost or office note on any dealer screen or alert; Share QR into WhatsApp and scan the picture
- [ ] Tester, at 375 / 768 / 1024px: `/complaints/new`, the decision panel, `/ops/jobs/[id]`

## Custom 3-App PWA Icons & Branding (2026-12-16, no migration)
- [x] Replaced generated monogram icons with 3 full-bleed custom app icon sets processed from `assets/app-icons/` via `scripts/generate-pwa-icons.ts`: emerald `team-*` (all internal staff + `icon-*` / `apple-touch-icon` aliases), coral-terracotta `partner-*` (dealers), and matte-black `admin-*` (owner portal)
- [x] Safeguarded the text-free `IF.` Staff ID QR center mark in `public/icons/qr-mark.png` (`src/lib/qr/card-qr.ts`) and preserved monochrome `public/icons/badge-96.png` + neutral `public/icon.svg` for `/id/*`
- [x] Updated all 4 manifests (`/manifest.webmanifest`, `/ops/manifest.webmanifest`, `/dealer/manifest.webmanifest`, `/owner/manifest.webmanifest`, keeping every `id` unchanged), layout metadata (`src/app/layout.tsx`, `src/lib/ops/metadata.ts`, `src/lib/dealer/metadata.ts`, `src/app/owner/login/layout.tsx`), and bumped `public/sw.js` caches (`STATIC_CACHE` `v3`, `OFFLINE_CACHE` `v5`) while keeping Owner Stealth intact

## Batch C5: complaint stages 4 and 5 (2026-12-17)
- [x] Migration 047: receiving task with SLA on pickup, four-bucket triage, once-only escalation claim, credit note closure, price-free voucher data, alert kinds, check row
- [x] SLA sweep in `after()` on staff requests (10 min per instance), `/api/cron/sla` with `CRON_SECRET`, daily cron in `vercel.json`
- [x] Handover voucher PDF and guarded download; "Print handover voucher" on `/ops/jobs/[id]` and `/complaints/[id]`
- [x] Five duty boards on `/ops` and `/ops/jobs`, triage screen `/ops/returns/[id]`, credit note form, Return SLA card on `/admin/settings`
- [x] Dealer complaint: "Received" step, "Received at warehouse", "Credit note issued · Closed"
- [x] Checked: voucher rendered in Node at A5 and A4 with no rupee sign or amount; new components at 375 and 768px (no horizontal overflow, targets 44px or more)
- [ ] Owner: paste 047 in the Cloud SQL Editor (before deploying this code) and read the check row
- [ ] Owner: add `CRON_SECRET` in Vercel and redeploy; see the cron under Settings → Cron Jobs
- [ ] Tester, on Cloud: one RETURN ticket from dealer registration to "Credit note issued · Closed"; each alert arrives once; no bucket or SLA wording on the dealer's phone
- [ ] Tester, on Cloud: set Return SLA to 1 hour, leave a picked-up return past it, confirm the warehouse gets exactly one "Return overdue"
- [ ] Tester: print the voucher as dispatch, service and a manager; a salesperson and a receiving-only account get no button and a 403 from the address

## Complaint wording and three UI upgrades (2026-12-17, no migration)
- [x] Five-stage stepper on dealer and staff tickets: Registration, Assessment, Approval, Resolution, Closure; rejected reads "Not approved" with no Resolution step
- [x] One set of decision, location, charge and priority labels across sales, office, Team, voucher, alerts and dealer screens; `Ticket #` everywhere
- [x] `/complaints` overview strip with counts per stage; priority and location pills on staff complaint cards and `/ops/jobs` task rows
- [x] Recently viewed strip on the staff and dealer catalogue (price-free, per user, cleared on sign-out)
- [x] Closest-match fallback for staff and dealer search, inside the brand lock and the dealer's allowed brands
- [x] On-blur checks for mobile, GSTIN, complaint description and photo count; top bar titles and labels from 768px
- [x] typecheck, lint and build pass; changed components checked at 375, 768 and 1280px with sample data
- [ ] Tester, on Cloud (signed in): one ticket through Return and one rejected, on a staff and a dealer phone
- [ ] Tester, on Cloud: search "veslla", "chare", "dinnig" as staff, inside a Wonderwud-locked visit, and as a one-brand dealer
- [ ] Tester: open three products, check Recently viewed on both catalogues, sign out and in as someone else

## Home after sign-in, brand wordmarks, icon-only search (2026-12-17, no migration)
- [x] Sign-in (password, passkey, or a signed-in person opening a door) lands on the person's Home; `next` is kept only for a specific record or form (`getPostSignInRoute`)
- [x] VESLA and Wonderwud catalogue chooser cards show the official wordmarks (`public/brands/*-white.png`, transparent white); General unchanged. Dealer Home brand cards are not photographic and were not changed
- [x] Top-bar Search is the icon alone at every size (44px, `aria-label` / `title` "Search")
- [x] Smoke assertions updated for the new landing rule (smoke itself not run: cloud-first)
- [ ] Try one real sign-in per door on the deployed app (not done here: no credentials entered)

## Salesperson own-only orders and customers (048)
- [x] Migration 048 with mirrors in 001 / 002 and the Cloud bundle regenerated
- [x] Orders list, order page, quotation PDF and order actions scoped to `created_by` for sales; owner and managers unchanged
- [x] Customer lists, search, customer page, visits and follow-ups scoped; exact mobile / GSTIN finds a colleague's customer as identity only
- [x] New UI pieces checked at 375 and 768px with the app's styles and sample data (signed-in pages not opened: no credentials entered)
- [ ] Owner: paste 048 in the Cloud SQL Editor (before deploying this code) and read the check row
- [ ] Tester, on Cloud: as salesperson A and B: B cannot see A's orders, quotation PDF address, visits or follow-ups; B finds A's customer by mobile and starts a visit
- [ ] Tester, on Cloud: hand a visit from A to B; B sees that visit; owner and a manager still see all orders and customers
- [ ] Tester, on Cloud: an INDFURN Team and a Digital Marketing login still open no orders, customers or prices

## 2-step sign-in with password manager support (2026-12-17, UI only, no migration)
- [x] `/login`, `/ops/login`, `/dealer/login`: step 1 is the ID only; an autofilled ID goes on to the password step in place (`src/lib/auth/autofill.ts`), typing and pasting wait for Continue
- [x] Step 2: ID pill with Change; off-screen `autocomplete="username"` field before the `current-password` input, so the password manager fills and saves ID + password
- [x] `/owner/login` unchanged; no `/owner` reference in the HTML of the other three doors
- [x] Checked at 375 / 768 / 1280px (no horizontal overflow, 44px targets); autofill checked with simulated Chrome and Safari input events; typecheck, lint, build pass
- [ ] Tester, on the deployed app: save and 1-tap fill with Google Password Manager (Android Chrome) and iOS Keychain (Safari and the installed app), on the staff and Partner doors
- [ ] Tester: an approved, not yet activated dealer on their registered phone still lands on `/dealer/activate`

## Location cleanup, Sales-only dealer salesperson, Team activation, test data reset (049)
- [x] Location choice, note and pills removed from assessment, approval, complaint lists and Team jobs; Priority stays, staff only
- [x] Dealer salesperson is Sales Staff only: invite sheet, approval form, reassign on `/admin/dealers`, enforced in 049
- [x] `/admin/employees` Retired tab with Activate as Team; six Team functions with hints; drivers land on `/pickup` and lead the dispatch picker
- [x] `scripts/reset-cloud-test-data.ts` (dry run by default) with `scripts/reset-cloud-test-data.sql` for the rows the service role may not delete
- [x] cloud:sql, typecheck, lint and build pass; reset dry run read against Cloud (signed-in screens not opened: no credentials entered)
- [ ] Owner: paste 049 in the Cloud SQL Editor (before deploying this code) and read the check row
- [ ] Owner: assign a salesperson to any firm that shows "No salesperson assigned" on `/admin/dealers`
- [ ] Owner, when ready to clear test data: run the reset SQL once, then the script with `--yes`
- [ ] Tester, on Cloud: invite a dealer as a manager (must pick a salesperson) and as a salesperson (no picker)
- [ ] Tester, on Cloud: activate one retired account as Delivery / Driver, sign in as them (lands on `/pickup`), assign them a pickup as dispatch
- [ ] Tester, on Cloud: save one assessment and one approval; no location field appears

## Staff ID QR: rounded-dot style with company emblem (2026-12-17, no migration)
- [x] `src/lib/qr/card-qr.ts`: round dots, rounded finder eyes and alignment patterns, emblem in a white circle; used by printed cards, card previews, verification labels, "Show my card" and the staff lookbook contact QR
- [x] INDFURN emblem in `public/icons/qr-emblem-indfurn.png`. Vinmore: drop a square transparent PNG (black ink, 512 px) at `public/icons/qr-emblem-vinmore.png`, no code change; INDFURN emblem until then
- [x] Decoded to the exact link with jsQR and ZXing at 1024, 300, 200 and 150px + blur 0.5; the jsPDF card output decoded at 300 and 600 dpi
- [ ] Owner: print one card on PVC and scan it with an iPhone, an Android phone and the `/login` scanner before printing the batch
- [ ] Owner: add the Vinmore emblem when the artwork is ready

## Staff ID QR: bolder dots and logo, `/I/<TOKEN>` (2026-12-17, no migration)
- [x] Card QRs encode `HTTPS://<HOST>/I/<TOKEN>` in alphanumeric mode: 53×53 → 45×45 on the Vercel address, 49×49 → 41×41 on `app.indfurn.com`; dots 0.91
- [x] 36% badge, INDFURN emblem centred on its enclosing circle at 92% (38% failed the blur test); 300/300 tokens with jsQR and ZXing at 1024, 300, 200, 150px + blur and the jsPDF output at 300 dpi, on both addresses
- [x] `/I/<TOKEN>` serves the same stealth card as `/id/<token>`; sign-in scanner and `employee-lookup` accept both. Checked against a production build with a stub backend
- [x] Printed card: QR code at 30 mm; card preview enlarged
- [ ] Owner: deploy before printing or showing a new QR (`/I/` does not exist until then), then print one PVC card and scan it with an iPhone, an Android phone and `/login`
- [x] Printed card: long names no longer drop details; the name shrinks to two lines and the detail lines shrink or tighten to fit above the barcode (checked on rendered PDFs, with and without an address)

## Staff categories and scoped return pickup (2026-12-17, no migration)
- [x] `/admin/employees`: Team split into Dispatch, Receiving, Warehouse, Drivers, Service, Accounts, Production, Support pills; duty badge on each Team row; the roster's departments in the filter and picker
- [x] Return pickup only for the owner, Dispatch, Receiving, Warehouse manager and Warehouse & Logistics drivers (`canHandleReturnPickup`): Home, `/scan`, `/pickup`, `confirmPickup`, dock and `/ops`
- [x] typecheck, lint and build pass; rule checked against the roster's roles; filter pills measured at 375, 768 and 1280px (signed-in screens not opened: no credentials entered)
- [ ] Tester, on Cloud: sign in as a salesperson, a manager, a driver and an accounts person and check Home for the pickup scanner
- [ ] Later, needs a migration: `confirm_complaint_pickup` and `lookup_complaint_pickup` still allow any internal login except Digital Marketing (sales and managers included) in Postgres

## Showroom tablet pairing UX (2026-12-17, UI only, no migration)
- [x] Pairing ends on an animated check and opens `/login` by itself (1.8s; 0.9s and no animation with reduced motion)
- [x] A paired tablet shows its name instead of "Set up as showroom tablet" and `/login?pair=1` redirects to `/login`; a removed tablet gets the link back
- [x] Clicked through at 375, 768 and 1280px on `next dev` against a fake device table (nothing written to Cloud); reduced motion simulated in the page
- [ ] On the real tablet: pair once with a code from `/admin/devices` and watch it land on sign in

## QA audit fixes and polish (2026-12-17, migration 050)
- [x] 050: pickup functions follow `canHandleReturnPickup`, pickup code closed to staff sessions, driver picker and assignment limited to people who can collect, `ops_my_assigned_pickups`, tighter credit-note number guard
- [x] My assigned pickups on `/pickup` and Team Home; dealer screens read the QR code through `my_dealer_pickup_tokens`
- [x] Dropped connections show an inline message (`runSafeAction`); error pages return to the right app
- [x] Motion: sheet scrim fades with a static blur, gliding indicator dots, 420ms door, sign-in step slide, pickup seal, timeline, complaint form ticks
- [x] Voucher scrub, Jobs tab for Production / Support, install hint, app names, sentence case, ID page copy
- [x] cloud:sql, typecheck, lint, build; offline message checked in the browser on `/login` and `/dealer/login`
- [ ] Owner: paste 050 in the Cloud SQL Editor, check its last row, deploy straight afterwards
- [ ] Tester, after 050 + deploy: one return end to end (assign a driver, driver sees it, dealer shows QR, driver confirms; a salesperson's scan is refused)

## Staff anti-leak protection (2026-12-18, no migration)
- [x] `staffTraceCode` / `staffProductRefCode` / `staffProductRef` in `src/lib/dealer/trace-code.ts` (HMAC messages `staff-trace:` and `staff-ref:`, same alphabet and secret); the `dealer-trace:` and `dealer-ref:` messages untouched (the diff removes no line; the 12 dealer codes captured before the change are identical after it)
- [x] `ref` on `CatalogueCard` and `ProductDetail` for every internal login except the owner (`listCatalogue`, so Home's new arrivals and "Show more" too, and `getProductDetail`); `assertPriceFree` and `guardPricePayload` still pass for price-free logins
- [x] Forensic watermark `<Staff ID> · <Name> · <Department or role> · <date>` for every non-owner login, in the normal shell and in Present mode (`StaffWatermark place="page"`), in the full-screen photo overlay (`lightbox`) and inside photo frames (`PhotoMark`: product tiles and the product gallery, one CSS variable on `<main>`)
- [x] `Ref · XXXXXX-YYYY` under the name (price-free) or on the price line (priced) of every tile, bottom right of tiles 16rem and wider, on the gallery photo, the full-screen photos and beside the MRP / DP figure; the staff lookbook PDF footer ends "Ref · XXXXXX"
- [x] `StaffShield` + `.staff-guard`: no photo menu or drag, no Ctrl/Cmd+P and Ctrl/Cmd+S; photo reordering in the product form, text selection outside photo frames and every in-app PDF download keep working; no staff page uses `window.print()`
- [x] Owner: `traceRefCode` finds staff (active, switched off and retired roles) and dealers, searches all products (hidden ones too) with the owner's own session; a manager traces dealers only. "Trace ref code" and "Inspect screenshot" are on `/admin/employees` as well as `/admin/dealers`
- [x] Node check (scratch script, removed): 218 IDs (IN, VN and EMP ranges, a superset of the 43 real ones) give 218 unique login codes, all trace back to the right person and product, staff and dealer codes never match, each role is marked or not as listed above, the lookbook footer carries the code only for staff
- [x] typecheck, lint and build pass
- [ ] After deploy, signed in as a salesperson, a manager, a Digital Marketing login and a Warehouse / Dispatch / Driver login: photograph a catalogue tile and a product page with a tablet, then on `/admin/employees` open "Trace ref code" with the code and "Inspect screenshot" with the picture
- [ ] After deploy, as the owner: no ref, mark or tag anywhere
- [ ] Not covered: `/kiosk`, native-dialog sheets, the image file itself (see CLAUDE.md)

## Staff portrait crop studio (2026-12-18, no migration, no new dependency)
- [x] `src/lib/images/portrait-crop.ts` (pure maths + canvas export) and `src/components/staff/portrait-cropper.tsx` (`PortraitCropper`, `usePortraitCrop`): native canvas + pointer events, no package
- [x] Picking a staff ID photo opens "Adjust photo" first: 4:5 stage with rule-of-thirds guides and a dashed ring for the round avatar, drag, pinch and wheel zoom, zoom slider 100 to 300 % with 44px − / + and a % readout, nudge buttons + arrow keys, centre / reset, rotate 90°, EXIF-safe load with an inline error for a file that cannot be read
- [x] Export is always a 600 × 750 JPEG with the picture covering the whole frame; `encodePortrait` then makes the WebP (`maxDimension` 750, still under 150 KB, same `staff-avatars` paths)
- [x] Wired into `staff-media-sheet.tsx` (`/admin/staff-media` and the `/pending` staff photo queue; "Adjust crop" re-opens the exact framing, the card preview shows the live crop), `new-request-sheet.tsx` (`uploadRequestPhoto` takes `File | Blob`), `card-settings.tsx` (owner: nothing uploads until "Use this photo") and `/team` Add staff (`team-view.tsx`)
- [x] `Sheet` got `closeOnBackdrop` (the cropper sets it false so a drag that ends on the backdrop cannot throw a crop away); `portraitDataUrl` (`id-card.ts`) only gained a comment and `imageSmoothingQuality`
- [x] Node check with a real canvas: 1600×900, 900×2000, 1000×1000, 600×750 and 2400×3000 sources × 4 rotations × zoom 1 / 2.5 / 3 × corner and centre pans (600 renders, 79,227 checks): always 600 × 750, every pixel opaque, content equals an independent inverse model; quarter-turn drawing uses exact matrices so no edge blends
- [x] Chromium: 280 transparent-canvas renders with no gap pixel; EXIF orientation 6 photo exports upright; preview vs exported JPEG differ by 0.2 / 255 on average after a real drag, zoom and rotate
- [x] Clicked through at 375, 768 and 1280px (nested over the staff sheet, no overflow, every control 44px or more, the cropper above its parent, Escape closes only the cropper); uploads recorded against a stubbed client (nothing written to Cloud): `staff-avatars/<id>/<stamp>.webp`, 600 × 750, 5 to 117 KB
- [x] typecheck, lint and build pass
- [ ] On a real phone and tablet, signed in as Graphics and as the owner: pick a portrait from the camera roll (an iPhone photo with EXIF rotation too), crop, save, and check the card and the round avatar
- [ ] Not changed on purpose: dealer team photos and dealer logos (`dealer-avatar`, `photo-field`, `dealer-logos`) keep the plain picker; they share `encodePortrait`, so they now keep up to 750 px (still ≤ 0.14 MB)

## One-tap In stock / Out of stock on the product list (2026-12-18, UI only, no migration)
- [x] `/admin/products`: every live row (`PUBLISHED`) has an In stock / Out of stock switch at its end for `manage_products` (owner and Managers), ON = In stock like Active on the staff list; the row's link and the switch are siblings, so a tap on the switch never opens the product. Reuses `setProductAvailability` through `runSafeAction` (no new action, no SQL, `supabase/` untouched)
- [x] `ProductListRow.availability` read from `specs` in `pricedRows()` (`specRows`, so an older key counts); `mediaRows()` sets `null` and adds no query. A media-only list has no switch, no stock text, no filter pill and no price
- [x] Row changes at once and rows can be switched one after another: one save per product at a time, a refusal or a dropped connection restores the row and shows the reason on it; success flashes "<name> marked out of stock" / "<name> back in stock (<choice>)"
- [x] Marking out remembers Ready stock / Made to order / Limited stock for the session and puts it back; with nothing remembered (or an old free-text value) it goes back to Ready stock
- [x] "Out of stock" pill beside the name of an out-of-stock row; "Out of stock" status filter pill (always shown for `manage_products`) counts the live values, so a tap on a switch moves the number at once
- [x] Checked at 375, 768 and 1280px on `next dev` with the real list code over fake rows and a stubbed action (a throwaway public route, deleted; nothing written to Cloud, no sign-in): no horizontal overflow, switch tap area 58 × 50px (the shared `Switch` is 46 × 43), price column aligned on every row, taps on the switch never navigate and a tap on the photo does, a refused save and an offline save both revert with a message, rapid taps on three rows plus a double tap on one saved once each, the filter and a re-read of the rows kept the counts right, media-only mode showed 0 switches, 0 stock words and 0 prices
- [x] typecheck, lint and build pass
- [ ] Tester, on Cloud, as a Manager: switch one test product out and back in from the list, then open it and check the Availability field and the card (the page's own rows are re-read after each save)
- [ ] Tester, on Cloud, as Digital Marketing: the list shows no switch, no "Out of stock" pill and no prices
- [ ] Known limit: the remembered in-stock choice lives in the open page only; after a reload, switching an out-of-stock product back on sets Ready stock (pick another choice on the product's own page)

## Out of stock: sharp photo, centred badge (2026-12-18, UI only, no migration)
- [x] `src/components/out-of-stock-mark.tsx`: `OutOfStockCardOverlay` (tiles), `OutOfStockPill` (product page, full-screen photos) and `OutOfStockNotice` (under the title); all built from `glass-scrim`, `on-scrim`, `bg-danger`, `bg-scrim`, `border-line`, `bg-tint`, `ink` tokens (no raw colour, no new dependency, `supabase/` untouched)
- [x] **`blur-[2px]` is gone everywhere**: staff `ProductCard`, `DealerProductCard` and the `ProductShowcase` gallery keep the photo 100% sharp. Tiles: `opacity-80 grayscale-[55%]` + a `bg-scrim/15` veil + the centred pill; gallery: `saturate-[0.7]` (full colour under a mouse loupe)
- [x] The old bottom-left light `glass` chip is gone (it blended into bright photos and met the corner marks); the staff recency pill is hidden on an out-of-stock tile
- [x] `ProductLightbox` takes `outOfStock` and shows the pill in its top bar; the no-photo frame shows it top left
- [x] Notice wording: "Currently out of stock · You can still quote or enquire for upcoming stock" for staff; the dealer portal passes `outOfStockNote` ("You can still enquire about upcoming stock", dealers have no quotation) and Present mode shows only "Currently out of stock" (no quote button to point at)
- [x] Staff `PhotoMark` is `z-10` and mounted after the veil on out-of-stock tiles, so the forensic mark is not dimmed; `BrandBadge` (dealer one gets `z-10` too), `ShortlistToggle` (z-20), `RefTag` and the gallery dots are untouched and clear of the centre
- [x] Checked on `npm run dev` (no sign-in; the page read and wrote nothing on Cloud, only the dev script's own roster printout ran) with a throwaway public page over fake data and generated stand-in photos (deleted): 375, 768 and 1280px on Gallery Alabaster, VESLA and Wonderwud; 0 `blur` filters on any image, pill centred to the pixel, 0 overlaps with badge / shortlist / ref tag on 8 tiles, pill text contrast 5.7:1 over a pure white photo (7.1:1 with the veil), pill 106 × 30px, notice wraps cleanly at 375px, hover loupe returns `saturate(1)`, in-stock product has no pill, no notice and `filter: none`
- [x] typecheck, lint and build pass
- [ ] Tester, on Cloud, with a real out-of-stock product: both catalogues (2-up phone grid), both product pages, the full-screen photos; and an in-stock product looks unchanged
- [ ] Not changed on purpose: the `/admin/products` list pill (`Badge` with `border-danger/40`), the kiosk (skips these products), the lookbook / quotation PDFs

## "Product specifications are being updated" + placeholder cleanup (2026-12-18, no migration)
- [x] `hasDetailedSpecs(specs, description, manufacturerInfo)` and `shownSpecRows(...)` in `src/lib/specs.ts`: detailed = a description, manufacturer text or ANY spec except `availability` (structured field, older `material` key or custom detail); `SPEC_DEFAULTS` never count; until detailed, only the stored availability is listed, with no made-up Warranty / Manufacturer lines
- [x] `src/components/specs-updating-card.tsx` (`SpecsUpdatingCard`, `audience` staff / dealer / present; semantic tokens only: `rounded-panel border-line bg-tint/55`, `Clock3` in `text-muted`) and `src/components/product-specs-section.tsx` (`ProductSpecsSection`, the Specifications + About blocks shared by the staff / Present page and the dealer page; the two copies of that markup are gone)
- [x] `product-page.tsx` (staff, Present mode: no product code, card says "Detailed specifications for this piece are currently being updated.") and `dealer/product-view.tsx` use it: real facts always shown (Product code, Pieces per set above 1, Availability, category chips on the staff page), the card while nothing else is recorded, the full table and About blocks as before the moment a real spec or description is saved (no flag, no SQL)
- [x] `lookbook-pdf.ts` reads `shownSpecRows`: a product with no details prints no spec grid (or only Availability) instead of the made-up Warranty / Manufacturer lines. Checked on real PDFs (4 fixtures: empty, availability only, detailed, Out of stock): no "undefined", no blank or doubled " · ", no blank text run, detailed products unchanged. QR stickers (`label-info.ts` / `product-labels.ts`: SKU, brand, name, colour, set only; blank lines filtered) and tent cards (frame / dimensions / MOQ / availability, missing ones skipped) needed no change
- [x] Checked at 375, 768 and 1280px on `next dev` with the real `ProductSpecsSection` over fixtures on a throwaway public route (deleted; nothing read or written on Cloud, no sign-in): staff pending (with and without availability / sets), Present mode pending (card alone), dealer pending, and the same three with real specs: card gone, full table + About back, no horizontal overflow
- [x] `scripts/clear-dummy-product-specs.ts` (`npm run clear:dummy-specs`): dry run by default, `--yes` backs up then clears `description`, `manufacturer_info` and every spec but `availability`, `--exclude-skus`, read-back of prices, availability, every other column and `product_variants`
- [x] Dry run on Cloud (2026-12-18): 199 products (198 PUBLISHED, 1 REJECTED already clean); all 198 live products carry a description (195 distinct), `manufacturer_info` = "INDFURN" and `finish`, `frame_material`, `leg_base`, `moq`, `packing`, `warranty`; availability Ready stock 159, Made to order 39, no Out of stock yet; the `updated_at` guard of `--yes` matched all sampled rows
- [x] typecheck, lint and build pass
- [ ] Owner: read `.local-supabase/clear-specs-dry-run.txt`, then run `npx tsx scripts/clear-dummy-product-specs.ts --yes` (add `--exclude-skus` for any product that already has real specs)
- [ ] After the clear, on Cloud as staff, a dealer and in Present mode: open a product, check the card and the real code / sets / availability; then type a spec on `/admin/products/[id]` and check the card is gone and the table is back
- [ ] Not changed on purpose: the compare screen still lists Warranty / Manufacturer defaults for a product with no details; the `/pending` review facts and the kiosk (already hides defaults) keep reading `specRows`

## Bulk sheet for Managers and Digital Marketing + bulk approval (2026-12-18, Migration 051)
- [x] `051_bulk_product_drafts_for_media.sql`: `bulk_submit_product_drafts` (up to 100 hidden `PENDING_MEDIA` drafts, per-product sub-transactions, optional proposed prices), `products_prices_vs_status` widened for hidden media drafts, `confirm_product_media` sends an unpriced draft to `PENDING_PRICING` and never publishes for a caller who needs approval; mirrored verbatim into `001` / `002`, `npm run cloud:sql` exit 0 (92 mirror blocks), final check row included
- [x] `/admin/products/import` opens to media rights (middleware, `ROUTE_PERMISSION`, page, nav labels "Bulk import / update"); Managers / owner = `full`, Digital Marketing / Graphics = `media` ("Bulk submit for approval"); `/admin/products` shows the link to everyone with media rights
- [x] `src/lib/bulk-products.ts` (parse with true row numbers, blank cell = keep, plan New / Update / Change request / Unchanged / Error, `summariseChanges`, export rows) + `src/lib/bulk-products-server.ts` (live-row loaders per access, chunked writers with per-SKU failures)
- [x] Actions: `exportProductsForBulkEdit`, `previewBulkProductSheet`, `bulkUpdateProducts`, `bulkSubmitForApproval`, `bulkApproveProducts`; `importProducts` removed (it published new SKUs without a photo); `confirmProductMedia` returns the status; the photo screen says "A Manager will set the price" for `PENDING_PRICING`
- [x] Import screen: "Download current products (.xlsx)", template, preview with `X new · Y updated · Z unchanged · W errors`, filter pills, per-row action badge and concise change list, optional note for the approver, progress and per-SKU failures, every server call through `runSafeAction`
- [x] `/pending?tab=approvals`: select-all, filter pills, 44px checkboxes, negative-margin badge, sticky bar with two-step confirmation, inline partial failures, `Approved X of Y items`
- [x] Price-free proof (no database): planner run against stub rows for both roles: a live DP / MRP handed to the media planner by mistake never appears in its output; media export rows have no price key; `assertPriceFree` passes on the media export and preview payload and does refuse a Manager export
- [x] typecheck, lint, build and `cloud:sql` pass
- [ ] Owner: paste `supabase/migrations/051_bulk_product_drafts_for_media.sql` in the Cloud SQL Editor as ONE query (before deploying), read the check row, then deploy
- [ ] After deploy, on Cloud: a Manager downloads the catalogue, changes one MOQ and one DP, previews and applies; Digital Marketing downloads (price columns blank), proposes a price on one live SKU and adds one new SKU, then a Manager approves both from `/pending?tab=approvals` with the checkboxes

## Out of stock = reference only + crimson badge (2026-12-18, no migration, no dependency)
- [x] No shortlist, quote, cart, enquiry or photo share on an out-of-stock product (`isOutOfStock(specs.availability)`): staff `ProductCard` has no `ShortlistToggle`; `ProductPage` skips `quoteTargetFor`; `ProductShowcase` drops `ShortlistToggle` and `AddToQuote` and keeps `Edit product` for `mode === 'admin'`; the dealer `DealerProductView` passes `actions={null}` (no `EnquiryActions`: no cart, quantity, WhatsApp, share photo or call salesperson)
- [x] Dealer cart (`enquiry-list.tsx`): `dealerCartDetails` rows carry `outOfStock` (read with the dealer view's `availability:specs->>availability`, no price); a flagged line shows an "Out of stock" tag and Remove instead of the stepper, a banner offers "Remove out-of-stock items", Send / Share are disabled until none is left; a refused send or share reads the rows again
- [x] Server guards: `addItemToDraft` (`OUT_OF_STOCK_QUOTE`, 409; covers `/api/orders/items`, Repeat and the shortlist quote), `startQuoteFromShortlist` (nothing in stock = refused before a visit starts, mixed list = out-of-stock pieces skipped and said in the toast via `outOfStock`, failed stock read = fails closed), `sendDealerEnquiry` (`dealerOutOfStockIds` before `log_dealer_enquiry`: "Some items in your cart are now out of stock. Remove them to send your enquiry."; failed read = nothing logged). The post-log stock read and the "(out of stock)" mark in new enquiry texts are gone (such an enquiry cannot be sent any more)
- [x] `availability-card.tsx` help text: "Shortlist, quotations and dealer enquiries are switched off while it is out of stock."
- [x] `out-of-stock-mark.tsx`: one crimson glass badge (`danger` deepened with `scrim`, 92% opaque, `backdrop-blur-md`, `border-on-scrim/25`, `text-on-scrim`, `shadow-float`, `Ban` icon) for the tile, the gallery and the full-screen photos; `OutOfStockNotice` is a `border-danger/30 bg-danger/[0.07]` callout with `text-ink`; staff / dealer / Present wording as specified (`OUT_OF_STOCK_NOTE`, `OUT_OF_STOCK_NOTE_DEALER`). Photo stays sharp (`opacity-80 grayscale-[55%]`), badge dead centre on tiles, top left on the gallery. `DESIGN.md` and `CLAUDE.md` updated
- [x] Contrast measured from the rendered colours (canvas composite): `on-scrim` on the badge 6.29:1 over pure white (worst case), 7.27:1 over mid grey, 8.39:1 over black, in Gallery Alabaster, VESLA and Wonderwud (`danger` is `#9b3a33` in all three)
- [x] Browser check on `npm run dev` with a throwaway public page over stub data (deleted; no sign-in, nothing read or written on Cloud): tiles at 375 / 768 / 1280 across the three palettes (badge centred to 0 px, no overlap with `BrandBadge`, `RefTag` or the shortlist heart, which an out-of-stock tile does not have; `PhotoMark` above the veil; no horizontal overflow), staff product page as owner / manager (`Edit product` only), as sales (no action row) and in Present mode (status only), the full-screen photos, the dealer page (no action row; the in-stock control keeps Add to cart / WhatsApp / Call), the dealer cart (flagged row, banner, Send disabled, Remove clears it and enables Send). Server-action replies on that page were stubbed
- [x] Server guards driven with the REAL `addItemToDraft`, `startQuoteFromShortlist`, `sendDealerEnquiry` and `dealerLineDetails` over an in-memory fake Supabase (24 checks, all pass; script deleted): 409 and the exact message for both price tiers (MRP read never selects `dp_price`), no write, three spellings of "Out of stock", an in-stock control, fail-closed on a failed read, `log_dealer_enquiry` never called for a cart with an out-of-stock line
- [x] typecheck, lint and build pass
- [ ] Tester, on Cloud, with a real out-of-stock product: catalogue tile (no heart), product page as sales with a customer in session (no Add to quote), as owner (Edit product only), as a dealer (no cart / enquire), a dealer cart saved before the product went out of stock (flagged, Send disabled), a shortlist made before it went out (Make quotation says it was left out)
- [ ] Not changed on purpose: the shortlist bar (it lives in the browser, so a piece shortlisted before it went out of stock stays listed until removed; the quote refuses it), the lookbook / quotation PDFs, a line already on a draft or quotation, the compare screen

## Public staff credential redesign: full-bleed hero + 1-tap contact (2026-12-18, no migration, no dependency; replaced by the hanging pass below)
- [x] `Credential` rebuilt as one card: edge-to-edge 4:5 portrait hero, `glass-scrim` company pill (INDFURN / VINMORE) and Verified pill on top, designation pill + name with a white `BadgeCheck` seal over a `scrim` gradient, then Staff ID / Department / Organisation in a hairline panel and a quiet status line. No photo = `credential-stage` (dark scrim, brass glow, initials). New `actions` slot; brass mat and `glass` card dropped
- [x] `src/app/id/[token]/card-view.tsx` (`PublicCardView`): shared by `/id/<token>` and `/I/<TOKEN>`; Call now (with `+91 98470 12345`), WhatsApp and Save contact sit inside the card and exist only when the card returned a phone (`show_phone_on_card`); inactive screen restyled, text unchanged. `formatDialNumber` added to `src/lib/staff-card.ts`; `CardShell` is `max-w-[23.5rem]`, `py-6 sm:py-10`
- [x] `/account` `ProfileCard` shows the same card with no buttons; its status line gets a dot and "Your mobile number is shown / hidden" (same test as the public card)
- [x] Checked on `next dev` (Turbopack, port 3000, started directly, not `npm run dev`, so no staff list read) with a throwaway route over stand-in cards, deleted afterwards (nothing read or written on Cloud, no sign-in): 375 / 768 / 1280px for a white-photo card with a number, a long name + long designation (3-line name too), no photo + no number, no photo + no designation, a Vinmore ID, the inactive card, and the `/account` preview (number shown and hidden). No horizontal overflow; at 375 the card (343 x 752) fits an 812px viewport; Call 302 x 52, WhatsApp and Save contact 146 x 48
- [x] Contrast from the rendered geometry (worst case = the lightest point under each block, over pure white): name 9.6:1, designation pill 11.5:1, top pills 7.8:1 (4.9:1 for a pill over bare white with no fade); over mid grey 13 to 14:1, over black 17:1. Footer `muted` 11px about 6.3:1
- [x] Fetched HTML of the active, no-photo and inactive cards: no `/login`, `/owner`, `/ops`, `/dealer` or any other app path, no manifest link, no apple-title meta; only `/icon.svg`, `tel:`, `wa.me` and `/id/<token>/vcard`; `noindex, nofollow` and `no-store` still set. Source grep of `credential.tsx`, `src/app/id`, `src/app/I`: no app route
- [x] DESIGN.md, CLAUDE.md updated; typecheck, lint and build pass
- [ ] On Cloud, with a real card: scan a printed QR (`/I/<TOKEN>`) on a phone, tap Call now (dialer opens with the number), WhatsApp, Save contact (the .vcf imports); a card with the number switched off shows no buttons; a deactivated person shows the inactive card
- [ ] Not changed on purpose: the `/id/<token>/vcard` route, the printed ID card PDF, the QR design, middleware rules, the `INACTIVE` wording

## Staff pass: hanging PVC badge, barcode, crimson revoked page (2026-12-18, Migration 052, no dependency)
- [x] `052_public_staff_card_doj_and_desk.sql`: `get_public_staff_card` returns `doj` (ACTIVE only) and `desk_phone` (`company_profile.phone`, both kinds); an INACTIVE card answers `employee_code`, `organisation` and `desk_phone` only (no name, photo, number, designation, department or date); grants unchanged; mirrored verbatim into `002` (`052:access`), `npm run cloud:sql` run, final check row included
- [x] `PublicStaffCard` / `getPublicStaffCard` read the new fields as null until 052 has run; `dialDigits` now also drops a trunk "0" (landline) or "00" prefix, so the desk number dials as `+91…`
- [x] `Credential` rebuilt as the pass: clear PVC holder (`pass-sleeve`, `shadow-pass`, eyelets, slot, glare), inline-SVG lanyard strap / ring / lobster clasp (`PassLanyard`, strap runs off the top of the page), warm card stock with a brass edge bar, `IF` / `VM` monogram + wordmark, "Official pass" / `ID:` row, 4:5 portrait on a recessed mat with "Since <year>", name in bold caps, italic designation, 2x2 grid, barcode and stamped `IN-1027`; no "Verified" badge. `/account` uses `hardware="slot"` and passes `doj`
- [x] `src/lib/qr/code128.ts`: Code 128 set B as bar widths, no dependency; compared with jsbarcode's `CODE128B` for 7 strings (IN1027, EMP-001, VN1004, DL1001-S1, a space and tilde): all identical
- [x] Withdrawn card: crimson page (`credential-backdrop-revoked`), "Not an active employee" alert, dulled pass with silhouette, crossed-out frame, rubber REVOKED stamp, voided barcode strip, struck Staff ID, and a "Verify with <company> Desk" bar that is a `tel:` link when the office number is set
- [x] Checked on `next dev` (started with preview_start on the `indfurn-cloud` config; the fixture route read nothing from Cloud and was deleted afterwards): 375 / 768 / 1280px for a live pass with photo, number and joining year; a long name and designation; no photo, no number, no joining year, no department; a Vinmore pass (`VM`, `VN-1001`); a white-backdrop photo; a revoked card with and without a desk number, INDFURN and Vinmore; the `/account` preview at 1280px. No horizontal overflow in any
- [x] Contrast from the rendered colours: stock text 6.25:1 at the lowest (`muted` micro labels), `ink` 16.7:1, `ink-2` 10.8:1; Call now 16.5:1; withdrawn alert text 6.3:1, `danger` on the dulled stock about 5.2:1, `muted` micro labels 5.05:1, the desk bar over 10:1
- [x] Fetched HTML of the live and the withdrawn card: no `/login`, `/owner`, `/ops`, `/dealer` path, no manifest link, no service worker, `noindex, nofollow`, `no-store`; hrefs only `tel:`, `wa.me` and `/id/<token>/vcard` (the withdrawn card only `tel:`); the withdrawn HTML holds no name, number, photo or `<img>`
- [x] DESIGN.md, CLAUDE.md, docs/DB_SCHEMA.md updated; `scripts/local-supabase/smoke.ts` check 014 updated to the 052 column list and the INACTIVE rule (not run: Cloud-first)
- [ ] Owner: paste `supabase/migrations/052_public_staff_card_doj_and_desk.sql` in the Cloud SQL Editor as ONE query (before deploying), read the check row (`inactive_cards_leaking_expect_0` must be 0), then deploy
- [ ] Owner: fill in the company phone on `/admin/settings` (Company), or the withdrawn page shows "Verify with INDFURN Desk" without the call
- [ ] On Cloud, with a real card: scan the printed QR (`/I/<TOKEN>`) on a phone and tap Call now, WhatsApp, Save contact; scan a deactivated person's card and check the crimson page shows only the company and the Staff ID
- [ ] Not changed on purpose: the `/id/<token>/vcard` route, the printed ID card PDF, the QR design, middleware rules, the card's "not recognised" page. The company's one office number is shown on a Vinmore withdrawn card too (`company_profile` has a single phone)

## Tactile 3D staff pass, card back emergency toggle & ID scan tracking (2026-12-18, Migration 053, no new dependencies)
- [x] `supabase/migrations/053_staff_card_scans_and_emergency_toggle.sql` (+ verbatim `053:schema` in `001` & `053:access` in `002`, and fixed `046` schema marker typo): added `profiles.show_emergency_on_card`, updated `get_public_staff_card` (adds server-only `profile_id` and `l.live and p.show_emergency_on_card`-gated `blood_group` & `emergency_phone`), updated `update_own_card` & `app.guard_profile_write` & refreshed `my_profile`/`staff_profiles`, created `staff_card_scans` (service-role writes only; RLS with zero client policies; partial revoked index), and added `list_staff_card_scans()` + `staff_card_scan_summary()` (`authenticated` only, Owner all / Manager own + direct reports). Final verification check row included; `npm run cloud:sql` exited `0`
- [x] Tactile 3D pass (`src/components/staff/interactive-pass.tsx`, `pass-parts.tsx`, `credential.tsx`, `card-entrance.tsx`, `globals.css`, `src/lib/staff-pass.ts`): damped pendulum sway from `top center`, subtle `±6°` pointer + passive `DeviceOrientationEvent` tilt with live `--gx`/`--gy` PVC glare reflection, 3D `rotateY(180deg)` flip (`View back · Info` / `Flip to front` + tap-to-flip), active back side (embossed logo watermark, `Service & info`, `formatJoiningDate` + `calculateTenure`, Official role & department, opt-in crimson `Emergency & medical` card with blood group + 1-tap `Emergency Call`, institutional property footer + optional `Office Desk`), and `.revoked-stamp` slam animation (0.25s delay). Honors `prefers-reduced-motion: reduce` throughout and keeps existing `public/id-card/*` assets, barcode, crimson revoked page, and Contact/WhatsApp/vCard buttons intact
- [x] Stealth server recording & action clicks (`src/lib/staff-card.ts`, `src/lib/staff-card-scans.ts`, `src/lib/staff-card-scans-shared.ts`, `src/app/api/id-card/event/route.ts`, `src/app/id/[token]/tracked-card.tsx`, `src/middleware.ts`): non-blocking `after()` `VIEW` scan recording + `sendBeacon` event endpoint (`/api/id-card/event`, 45/min rate limit, in `PUBLIC_PATHS`), daily salted SHA-256 `visitor_hash` (zero raw IPs), 2-min `VIEW` dedupe, bot/prefetch filter, compact UA parser, URL-decoded Vercel geo headers, and optional signed-in scanner detection
- [x] Emergency toggle & Owner/Manager Scan UI (`CardScansHeader`, `RevokedScanAlert`, `CardScansSheet` in `src/components/staff/card-scans-sheet.tsx` + `card-scan-actions.ts`; wired into `/admin/employees`, `/team`, `CardSettings`, `/account` `ProfileCard`, and `staff-card-write.ts`)
- [x] Verified programmatically (UA parser, bot/prefetch filter, daily IP hash rotation, date/tenure helpers, `show_emergency_on_card` & `INACTIVE` non-leak checks) and in headless Chrome across `375×812`, `768×1024`, and `1280×800` on temporary local stub preview routes (deleted afterwards, zero Cloud reads/writes): pendulum settle, tilt + glare, 3D flip + emergency box, `show_emergency_on_card = false` redaction, crimson revoked page, `RevokedScanAlert` + `CardScansSheet` filter pills & zero horizontal overflow, and zero `/login`, `/owner`, `/ops`, or `/dealer` strings in public card HTML
- [x] `DESIGN.md`, `CLAUDE.md`, `docs/DB_SCHEMA.md` updated; `npm run cloud:sql`, `npm run typecheck`, `npm run lint`, and `npm run build` all pass
- [x] Applied on Cloud (confirmed 2026-12-24). Owner: paste `supabase/migrations/053_staff_card_scans_and_emergency_toggle.sql` in the Cloud SQL Editor as ONE query (before deploying), confirm every check column (`inactive_cards_leaking_expect_0 = 0`, `active_hidden_emergency_leaking_expect_0 = 0`), then deploy

## My account hub and Present-mode watermark (2026-12-19, no migration, no new dependency)
- [x] `/account` rebuilt as a quiet self-service hub (`src/app/(internal)/account/page.tsx`): header with role, department and Staff ID (`tabular-nums`) and, only for `sharesOwnCard(profile)`, **Show my card QR** (`components/account/show-card-button.tsx`: the account menu's `MyCardSheet` + `getMyCardLink`, which still refuses everyone else and Present mode on the server); the ID pass and contact switches (`ProfileCard`, now one "Contact and privacy" block with `aria-labelledby` switches); **Notifications**; **Security and sign-in** (collapsed password row + Face ID / fingerprint + devices in one card); **This device and app** (`components/account/device-app-card.tsx`: Installed app / Browser, install button only where `canInstall`, the same roles as before: not the owner, not Team); **Sign out** (the top bar's `signOut` action)
- [x] Notifications card (`components/account/notifications-card.tsx`): states Enabled / Off / Blocked in browser / Not supported (iPhone Safari gets "Install the app to your Home Screen to enable alerts on iPhone."), one switch, inline success / error, re-checks when the tab comes back. It reuses the existing `/api/push/subscribe` route (no new endpoint) through `lib/push-client.ts`, which `PushOptIn` now shares. Turning it off removes the subscription and remembers the choice per person on that browser (`PUSH_OFF_PREFIX`), so `PushOptIn`'s quiet re-save does not switch it back on. The "You get an alert when" list is `alertScope` (`lib/notifications/scope.ts`): sales, approvers, owner and Team duties only; a role with nothing to be told sees "Nothing needs an alert for your role right now."
- [x] `OwnPasswordForm` gained `collapsible` (default off, so `/dealer/account` is unchanged): a Password row with **Change password**; the three boxes open in place (`Expand`), the first is focused; **Cancel** or a saved password closes them, empties the boxes and drops an old refusal; a saved password leaves "Password updated" on the row. A refused attempt keeps what was typed. `PasskeyManager` got `embedded` (no outer border; Remove is 44px)
- [x] Present mode hides ONLY the diagonal watermark: `markPolicy(role, { presenting })` (`src/lib/staff-marks.ts`, pure) gives `{ watermark, ref, shield }`; the staff layout mounts `StaffWatermark` from it in both shells and `ProductPage` leaves the lightbox watermark out. `Ref · XXXXXX-YYYY`, the per-photo `PhotoMark`, the price-side ref and `StaffShield` stay in Present mode (with and without MRP). Owner: nothing, always. Dealer logins: untouched (`/dealer/*` has no Present mode)
- [x] Checked with `tsx` over every role x presenting (owner none; staff watermark = not presenting, ref and shield always; dealers all three) and in `next dev` on temporary fixture routes (no Cloud read or write, deleted, `middleware.ts` restored): `/account` pieces at 375 / 768 / 1280px have no horizontal overflow and every control is 44px or more (the switches reach 44 through their hit area); password starts with 0 inputs, opens with focus on Current password, a refusal keeps the text, Cancel clears and collapses, a save collapses with "Password updated"; all notification states drawn; the real `ProductPage` in normal mode has page + photo + lightbox watermarks and the ref, in Present mode only the photo mark, the ref (page and lightbox) and `.staff-guard`
- [ ] On Cloud, with a real login: turn alerts on and off on a phone and a PC (and on an iPhone in Safari, then the Home Screen app); start Present mode with and without MRP and confirm the diagonal mark is gone and the `Ref` code is still on every photo; change a password for real and sign in again with it
- [ ] Not changed on purpose: `/dealer/account` (still the open password card), the dealer watermark and shield, the owner's tracer, the account menu's own "Show my card"

## Squircle app icons, top-bar account link + Lock, floating password dialog (2026-12-19, no migration, no new dependency)
- [x] Icons (`npm run icons`): `any` icons of all three artworks (`team-`, `partner-`, `admin-` and `icon-` 192 / 512) are curved squircles (corner radius 21.9%, transparent corners, faint inset hairline, artwork 68%); `apple-180` / `apple-touch-icon` (66%) and `*-maskable-*` (58%) stay full-bleed squares with no transparent pixel. Checked from the PNGs (corner alpha 0 and 11,206 non-opaque pixels on every `any` 512; 0 on every maskable and apple icon) and on a contact sheet. `public/icon.svg` was already a 22% squircle. Staff and Team share `team-*` (only three artworks exist).
- [x] Top bar: the avatar is a link to `/account` (`components/account-link.tsx`; the dropdown `account-menu.tsx` is deleted), a separate Lock icon button (`LockNowButton`, same event) sits beside it, Sign out stays. Nothing lost: Account = the avatar, Lock now = the Lock button (and a Lock screen button beside Sign out on `/account`), Show my card QR and Sign out were already on `/account`; Present mode, Kiosk and the rest are in the Manage / More menu and never lived in the avatar menu.
- [x] Fit: below 560px all top-bar controls are 40px wide (44px tall) with the mark one size smaller; Manage / More label waits for `md` (`xl` when Pending or Complaints is in the bar); with both queues Pending stacks its label under the icon from 768 to 1023px. Measured on a copy of the bar for 12 role x brand combinations at 375, 390, 414, 440, 520, 560, 600, 640, 700, 768, 900, 1024, 1180 and 1280px: no clipped mark, no overflow, every control at least 44px tall.
- [x] `OwnPasswordForm modal` + `FloatingDialog` (`components/floating-dialog.tsx`, `.modal-dialog` in globals.css) replace the in-place expansion on `/account`; `/dealer/account` keeps the open card. Checked in `next dev` on a temporary fixture route (deleted; no Cloud, no Supabase call): wrong current password shows its error under the box and keeps all typed values, another refusal shows an alert, Escape / backdrop click / Cancel close and empty the boxes with focus back on the button, a saved password closes it and shows "Password updated", the page does not scroll while open, at 375 and 1280px (768px for the bars).
- [x] Fixed on the way: the form no longer shows the previous refusal again while the next attempt is being saved.
- [ ] On Cloud, with a real login: tap the portrait (opens `/account`), tap Lock (signs this device out, owner returns to the owner door), change the password through the dialog, on a phone and a tablet.


## Product photo studio (2026-12-19, no migration, no dependency)
- [x] One uploader serves every product photo surface: `variant-images.tsx` (via `colour-card.tsx`) is used by the full form (`/admin/products/new`, `/admin/products/[id]`, `product-form.tsx`, including the media people's approval submission) and by the price-free editor (`media-form.tsx`, `/pending/products/[id]`). Nothing else uploads product photos (banners, staff, complaints, visiting cards and dealer logos have their own pickers and are unchanged).
- [x] `src/lib/images/photo-edit.ts` (pure maths + one canvas drawer) and `src/components/products/product-photo-editor.tsx` (`ProductPhotoEditor`, loaded lazily). Frame 1:1 (1200 x 1200, default, "Recommended") or 4:5 (1080 x 1350); **Fill** covers edge to edge, **Fit** keeps the whole piece with 0 to 12% padding over Pure white / Studio stone / Auto edge (mean colour of the picture's outer ring); zoom 1x to 3x; drag, pinch, wheel, arrow keys; rule-of-thirds lines while dragging; quarter turns, flip H / V (flips what is seen, after the turn), straighten -15 to +15; brightness 75-130, contrast 75-135, saturation 60-140, Auto enhance, Reset adjustments; Hold to compare, Reset all, Cancel; a quiet "Original 16:9 -> Framed to 1:1 for catalogue" pill when the picture is outside 0.85 to 1.18.
- [x] Queue: several files open as "Photo 1 of N": Apply & Next, Apply & Upload on the last, Use original (the photo still goes through the standard WebP resize / compression), Skip photo. Cancel drops the whole queue; nothing is compressed or uploaded before the last step.
- [x] Export: the edited picture is a WebP at 0.88 (`image/jpeg` only where a browser cannot write WebP), never above about 1.25x the original's own detail and never under half the frame (a small original is not blown up), and then goes through the EXISTING `compressToWebp` (watermark, ~140 KB, 1 MB bucket cap), the existing path `products/<SKU>/<VARIANT_SKU>/<uuid>.webp`, `onUploaded` (cancel clean-up), the 10 per colour cap and the progress / error tiles.
- [x] Edit on a saved photo: a 44px crop chip top-left of every thumbnail (the delete X stays top-right). It opens the picture in the studio as a single file ("Apply & replace"), uploads the result as a NEW path and swaps it into the SAME index (the main photo stays main); the old path is simply no longer referenced, so `saveProduct`'s existing orphan clean-up deletes it. A photo uploaded in this session is edited from the blob kept in memory (the page's CSP has no `blob:` in `connect-src`); a saved one is fetched from its signed link. A re-edit is NOT stamped again (the brand stamp is already in the saved picture).
- [x] `ProductCard` / `DealerProductCard` (`object-cover object-[50%_82%]`) and every existing photo and storage path are untouched; the 1:1 export fills `aspect-square` edge to edge.
- [x] `npx tsx scripts/check-photo-edit.ts` (no database, no browser): 4,856 checks. Fill never exposes a frame corner (4,608 random cases: 4 quarter turns x straighten -15..+15 x zoom / pan, including wild out-of-range values x flips x both frames; the corner test inverts the real draw matrix, so it does not share the clamp's formula); Fit keeps the whole turned picture inside the inset (all quarters, straighten 0 / 8 / -15, 8 picture sizes); flips and turns agree with hand-worked corners; zoom keeps the pointer's picture point fixed; export size 1200 x 1200 / 1080 x 1350 / floors; mismatch note wording; adjustments agree with the CSS definitions; Auto Edge sampler ignores the middle and treats transparent as white.
- [x] Checked in Chrome on a temporary public route (deleted, `middleware.ts` and `.claude/launch.json` restored; every request to the Supabase host was answered by the page itself, so nothing was read or written on Cloud): real exports are `image/webp` 1200 x 1200 (Fill, Fit) and 1080 x 1350 (4:5); the red / blue / green / yellow marker picture lands correctly after turn right / 180 / left, flip H after a turn, flip V; the native `ctx.filter` result equals the pixel fallback used for Safari (200,31,33 vs 199,31,33); Fill from a 16:9 and a 9:16 picture has no gap at any corner, Fit + Pure white pads, Fit + Auto edge samples the mat; queue Photo 1 of 2 -> Apply & Next -> Apply & Upload, Use original, Skip photo, Cancel (0 uploads), Escape; a file the browser cannot decode shows an inline alert and keeps Use original; Edit on photo 2 replaced slot 2 only (slot 1 and the order unchanged, a new path uploaded). Drag, pinch (to 3.0x) and wheel zoom move the picture; the thirds show while a finger is down.
- [x] 375 x 812, 768 x 1024 and 1280 x 800: no horizontal overflow (document and dialog), every button, tab, radio and slider at least 44px tall and wide (the crop and X chips are 44px hit areas), the canvas stays the same size when switching tabs (the tool area has a fixed height on phones).
- [x] typecheck, lint and build pass
- [ ] On Cloud, with a real login: add photos on `/admin/products/new` and on a media-only login's submission, edit a saved photo and save, and confirm the browser can download a signed `product-images` link as a blob (Storage CORS; not testable here because nothing may touch Cloud). If it cannot, Edit shows "This photo could not be opened for editing" and the photo stays as it was.
- [ ] Known limits, on purpose: a photo that is replaced after being uploaded in the same editing session leaves its first file in Storage if the form is then saved (the same as removing such a photo with the X today; Cancel clears both). HEIC opens in the studio only where the browser can decode it (Safari); elsewhere the studio offers Use original, which behaves exactly as before.

## Phone status bar and navigation bar colours (2026-12-19, no migration, no dependency)
- [x] All four manifests (Staff, Team, Partner, Admin) now set `theme_color` and `background_color` to `#F4F1EB`; `id`, `scope`, `start_url`, names and icons are unchanged.
- [x] `src/lib/theme-color.ts` (`THEME_COLOR`, `applyBrandTheme`, `resetBrandTheme`): `BrandThemeScope` and `BrandThemeSync` keep `<meta name="theme-color">` in step with `data-brand-theme` (default `#F4F1EB`, VESLA `#F6EFEA`, Wonderwud `#F0F2EC`); the default is restored on unmount.
- [x] `html { background-color: var(--paper) }`; root `viewport.themeColor` `#F4F1EB`; `viewportFit: 'cover'` deliberately left out (top bars have no `safe-area-inset-top` padding).
- [ ] On a real Android phone: reinstall or wait for the installed apps to refresh their manifests (Android re-reads them over a day or so), then check the status bar and navigation bar on Staff, Team, Partner and Admin.

## QA audit fixes + official brand wordmarks (2026-12-19, Migration 054, no new dependency)
- [x] `supabase/migrations/054_qa_audit_security_and_integrity_fixes.sql` (+ verbatim `054:schema` in `001`, `054:access` in `002`; `npm run cloud:sql` exit 0, 97 mirror blocks): discount cap + out-of-stock trigger on `order_items` (`order_items.discount_set_by`; a Manager's discount survives a salesperson issuing the quote; revisions copy lines unchanged), `finalize_quotation` re-checks lines, limits and stored totals (`app.quote_blockers`); `products.prices_set_by` + `get_product_submission` shows prices to a media-only caller only where they typed them (`prices_visible`); `confirm_product_media` / `resubmit_product_draft` never hand a priced product to the photo person; unpriced bulk drafts refuse negative colour changes; deferred publish-floor triggers; `app.looks_like_amount` for credit note numbers; `ops_list_tasks` returns `received_at` and (accounts jobs) `credit_note_ref`; `get_public_staff_card` without `profile_id`; `update_own_card` refuses switching on an empty phone / emergency info; scan RPCs show a manager only direct reports still in a team role. One check row.
- [x] P0-3 `/change-password` action only while `must_change_password` (`lib/auth/temporary-password.ts`), and the flag update is filtered on it.
- [x] Scan logging looks the card's profile up with the service role inside `after()` (`profileIdForCardToken`); no internal id in the public RPC.
- [x] `/pending/products/[id]`: a product whose prices someone else set shows a note instead of a form that would resubmit blanks; the change-request GST select starts on "No change" for media-only people.
- [x] `/admin/dealers` and `/pending` Dealers: every successful action refreshes the page and the Pending badge; approved / rejected firms, decided team logins and seat requests leave the list at once, the Partner ID banner stays.
- [x] `/pickup` fallback copy; `/ops/jobs/[id]` Accounts job: "Credit note recorded" title, `Credit note no.` in Details and the done banner, "Received at warehouse"; the credit form checks the number with the SQL rule's mirror (`lib/ops/credit-note.ts`).
- [x] Pricing review labels `MRP ₹ (incl. GST)` / `Dealer price ₹ (+ GST)`; margin flag (DP + GST above MRP) on the pricing review, `PriceWarning` and the approval decision panel.
- [x] Orders: out-of-stock re-checked on `update_item` (qty up), `quote`, `revise` (message) and `repriceDraftOrder`; draft lines show an out-of-stock alert and Create quotation waits until they are removed; a discount value needs its type (Zod + `discountError`); Create quotation waits for pending line saves and an unsaved note (`lib/pending-saves.ts`); the share PDF is fetched again when notes change; repeat order and shortlist quote check what can be ordered before switching visits, and repeat keeps lines already on the draft.
- [x] Compare: closed to Digital Marketing / Team (`refuseShowroom`), spec rows through `shownSpecRows`; idle showcase action refuses the same logins.
- [x] Shortlist scoped to the open visit (`indfurn_shortlist_owner`, `ShortlistProvider visitId`).
- [x] `/account` and the console's card switches cannot be switched on while the number / emergency info is empty (switching off always works).
- [x] GST adapter: a failed financial-year read is an error (nothing rated or cached), an unreadable filing date is `UNKNOWN`, the provider token is dropped on 401 / 403.
- [x] Bulk update: colliding auto colour SKUs refused; the download button can no longer stay locked.
- [x] `priceAndPublishProduct` refuses a colour that would take a price to zero or below.
- [x] Signed images feeding the photo studio and ID card PDF: `crossOrigin="anonymous"` + CORS fetch with one cache-bypassing retry (`lib/images/cors-fetch.ts`).
- [x] `/ops` and `/owner` manifests: `private, max-age=300` + `Vary: Cookie`.
- [x] `BrandWordmark` (CSS mask of `public/brands/*-white.png`) in the top bar / Present bar, Home hero (no-banner panel and bar), brand switcher, dealer brand pills (now `?brand=vesla` / `wonderwud`, old `?brand=WESTLA` still read), `BrandBadge`, kiosk, idle showcase and the catalogue chooser. `/brands/*` skips middleware like `/icons/*`.
- [x] `npx tsx scripts/check-qa-fixes.ts` (45 checks), typecheck, lint and build pass.
- [x] Applied on Cloud (confirmed 2026-12-24). Owner: paste `supabase/migrations/054_qa_audit_security_and_integrity_fixes.sql` in the Cloud SQL Editor as ONE query, confirm the check row (`guard_triggers_expect_2`, `floor_triggers_expect_2`, `card_rpc_profile_id_expect_0`, `valid_refs_refused_expect_false`, `amounts_refused_expect_true`, `live_products_below_floor_expect_0`), then deploy. Safe in either order: older code ignores the new keys and newer code treats a missing `prices_visible` as visible.
- [ ] After 054 on Cloud, with Sevak QA logins: a 90% discount PATCHed straight at PostgREST is refused; a Manager's 10% line survives a salesperson creating the quotation; Digital Marketing adding a photo to a Manager's draft sees no prices afterwards.

## Top bar and catalogue titles follow-up (2026-12-19)
- [x] Removed the manual Lock button: top bar keeps the portrait link and Sign out; `/account` bottom card is now "Sign out" only; `LockNowButton` deleted (no callers). `IdleLock` (30 min) and `LockedNote` unchanged.
- [x] Single-brand `/catalogue` and `/dealer/catalogue` titles use `BrandWordmark` (accessible text kept, no overflow at 375 / 1280px).

## /admin/products A to Z sort, quick-jump rail and rejected products (2026-12-19, no SQL)
- [x] Sort control in the toolbar: A–Z (default) or Recent (the page's newest-first order). Written to the address only when Recent (`?sort=recent`) and carried by `returnTo` (`return-href.ts`), so Back keeps it with category, brand, status and search.
- [x] Rejected products no longer lead `All`: non-rejected first, rejected after them under "Rejected · N". The Rejected pill still shows them alone at the top.
- [x] A–Z mode with more than 8 products: sticky letter headings (`#` for digits and symbols) and a right-edge A–Z rail (tap or drag; a bubble shows the letter). A letter beyond the first page raises the page size before scrolling, so one tap always lands.
- [x] Digital Marketing opening a rejected (or someone else's) unpublished product now sees the price-free `ProductFacts` (photos, colours, categories, description, specs) with the rejection note.
- [x] Checked on a local fixture (133 rows, no Cloud) at 375 / 768 / 1280px: no overflow, rail clear of switches and prices, S and W land under the top bar. typecheck, lint and build pass.

## Complaints, dealer and Team workflow upgrade (2026-12-19, no SQL, plan `docs/DEC19_COMPLAINTS_OPS_PLAN.md`)
- [x] 1 New customer form defaults the salesperson to the signed-in sales person (still editable, re-checked by the actions).
- [x] 2 Staff complaint page: "I'm on it" gate, then the Assessment form opens in a floating dialog (`?assess=1`, stripped with `replaceState`); cards fold on phones (`CollapsibleCard`); "Now with" line; waiting-on strip before closing; handover voucher only when goods change hands.
- [x] 3 Complaint photos: `compressComplaintPhoto` (1080px WebP 0.74, parallel), parallel uploads, `SubmitTicker` with real steps, Submit held while photos compress.
- [x] 4 Decision panel: Paid asks for the charge (required), FOC clears it; the Approved cost field shows only for Return / Replacement / Guidance.
- [x] 5 Dealer app: top-bar Complaints icon with open count and attention ring for both roles, Home chip only for a waiting pickup QR (banner removed), stage card + single-track stepper, Submitted details folds on phones.
- [x] 6 Team Home: urgent strip, red high-priority / overdue pills on queues, hero + Recently added below the queues (price-free for everyone, no shortlist heart).
- [x] 7 Team Jobs: Open (default range All) / Completed (default range Today), Today / Last 7 days / All pills, Open today / Open in all / Done today strip, red edge on high priority rows, `listDoneOpsTasks` (ids only, batches of 8, cap 25).
- [x] 8 Passkey prompt removed from the staff shell (passkeys stay on `/account`).
- [ ] Browser pass at 375 / 768 / 1280px with a Dispatch and a Receiving + Warehouse Team login, a dealer owner and a dealer team login (not run by the build session).

- [x] App names pass (2026-12-21): staff **Indfurn Team** and Team **Indfurn Team** in both manifests, layout / ops metadata and install copy (`/account` card, `/admin/devices` tablet note); `STATIC_CACHE` bumped to `indfurn-static-v6`; no manifest `id` / `start_url` / `scope` changed, Owner and Dealer untouched.

## Dec 21 · Batch 2: one floating overlay system + remaining P2 polish (2026-12-21, no SQL, no new dependency, plan `docs/DEC21_OVERLAY_P2_PLAN.md`)
- [x] Phase 1 Overlay foundation: `shadow-modal`, one backdrop (scrim 50% + 6px blur) and scroll lock for `.modal-dialog` and `.sheet-dialog`; `FloatingDialog` gets `size` (`sm` / `md` / `lg` / `studio`), pinned `footer`, `DialogActions`, `closeOnBackdrop`, `focusSelector`, `bodyClassName`, `useFooterSlot()`; `Sheet` gets the same three parts, `footer` and `busy`; global search panel no longer offset by `lg:left-64`; `Switch` off vs disabled look; credential copy "checked live".
- [x] Phase 2 Media studios: product photo studio floats on phones too and refuses Escape while exporting; `PortraitCropper` is a `studio` `FloatingDialog` with a pinned "Use this photo"; Staff media, Dealer logos and New staff request are dialogs with Save pinned.
- [x] Phase 3 Product edit page: `UpdateRequest`, Delete product, Add colour, availability put-back and the Send Back / Reject notes are dialogs; no `window.confirm` left in `src/`; one sticky bar on the page.
- [x] Phase 4 Ten confirmations and password prompts moved from `Sheet` to `FloatingDialog` (quick start, complaint approve, Reset device on `/admin/employees` and `/team`, end active visit, Present confirm and exit, dealer Show prices, Close session, Handover).
- [x] Phase 5 Thirteen forms and one-time reveals moved (dealers, dealer queues, Activate as Team, staff request, Edit customer, invite sheets, QR print, dealer team); `/admin/dealers` row polish, optimistic updates and confirm dialogs for Suspend / Revoke / Reject / Reset device; label "New phone / Re-install"; the six kept drawers use the upgraded `Sheet`.
- [x] Phase 6 `CreateEmployee` and `AddMember` (team with people) are dialogs; "Add staff to X's team" no longer scrolls to the top; `/dealer/account` uses the password dialog and an outline Sign out pill; `/dealer/team` empty state and "Saved" after changing a login's prices.
- [x] Phase 7 `/ops` push prompt only with a queue; `99+` badge and top-bar Pending hidden on phones when the dock has it (phone-order rule follows `data-pending-dock`); scanner copy by mode, `type="tel"` and a segment-aware firm hint on new customers, register-complaint dock clearance, `TicketNo` (no split "Ticket #"), non-breaking IST and partner ID, `/complaints` date beside the ticket number, `Ref ·` on dealer cards, dealer-portal link on `/login`, IGST hint wording, `/customers` view names, wider QR studio settings column, `/admin/dealers` phone header, `scroll-fade-x` on pill rails (fade gone at the end), Team `AssignForm` keeps "Saved.", WhatsApp beside Call on assigned pickups, settings status messages and the pilot list dimmed while every dealer has complaints.
- [x] Phase 8 `CLAUDE.md` and `DESIGN.md` updated, including two intentional rule changes (the dealer account now uses the password dialog; the top-bar Pending is hidden on phones when the dock has it) and the Auto-Kiosk idle time (5 min).
- [ ] Not verified in a browser (Runs 1 to 3): visual pass at 375 / 768 / 1280px with the Sevak QA logins (every converted dialog floats, pins its action, refuses Escape while busy, returns focus to its opener; no horizontal scroll; reduced motion shows fades only; top-bar fit for every queue combination at 375 / 520 / 560 / 768 / 1280px; the iOS keyboard on Edit customer and Invite dealer).


## Settings hub: owner Account + Settings merged, dealer account streamlined (2026-12-21, no SQL, no new dependency)
- [x] `SettingsGroup` / `SettingsRow` / `SettingsInfoRow` (`ui/settings-list.tsx`) and `SettingsDialogRow` / `DialogFooterActions` / `useSettingsDialog` (`ui/settings-dialog.tsx`): a row opens a `FloatingDialog` with a pinned footer; the footer's submit uses `form={formId}`, `busy` locks the dialog while saving, one `role="status"` line.
- [x] `/account` rebuilt as grouped rows: Account & security (Profile & ID card, Password, Face ID & passkeys, Notifications, Install) and, for `super_admin` only, Company & rules (company, bank & UPI, quotation & PI terms, discount limits, dealer complaints, salesperson approvals, return SLA, Home banners link); Sign out row. `app_settings` and `admin_list_dealers` are read only inside `CompanyRules`, which runs `requireRole(['super_admin'])` first and is rendered only for the owner.
- [x] `SettingsForm` split into three sections that each submit the full `SettingsInput`; every settings card now draws as dialog content (no outer card, no nested form, `router.refresh()` + flash on save). Settings server actions untouched.
- [x] `/admin/settings` redirects to `/account#company` (owner check kept); Settings dropped from the owner's Manage menu and the admin tab strip; Home card and the order page's "Add them in Settings" link point to the hub; the owner's avatar link reads "Account & settings". Local smoke script updated for the move (not run).
- [x] `OwnPasswordForm inDialog`, `PasskeyManager embedded`, `NotificationsRow`, `InstallRow` (`useInstallState` extracted from `InstallAppButton`) are dialog content; `DeviceAppCard`, `NotificationsCard` and the staff `OwnPasswordForm modal` are gone.
- [x] `/dealer/account`: firm header + info rows, Password / Notifications (while complaints are open) / Agreement & terms / Install rows, Sign out row.
- [ ] Not verified in a browser: visual pass at 375 / 768 / 1280px as the owner, a manager, a salesperson, a Team login and a dealer (rows 56px, dialogs pin their footer, no horizontal overflow, `/account#company` lands on the group, a manager's page source holds no company or bank text).

## /admin/dealers directory + Manage dialog (2026-12-21, UI only: no SQL, no new dependency, no server-action change)
- [x] Header "Dealer accounts" with a count line, `Invite dealer` as the one primary button, `Security tools` menu (Trace ref code, Inspect screenshot; same sheets, now controlled through `open` / `onClose`).
- [x] Toolbar: status pills with counts, search (firm, Partner ID, contact, mobile), `Unassigned N` chip while a live firm has no salesperson; "Needs your attention" card for waiting team logins and seat requests only when there are some; blocked sign-ins in a closed disclosure only when there are some.
- [x] Rows: one grouped card, no six-button footer, no raw device text; Pending rows keep a one-tap Approve.
- [x] `DealerManageDialog` (`size="lg"`): header with Call / WhatsApp, Access & assignment, Device & security, team and enquiries disclosures, Account status. Sub-dialogs stack over it; optimistic patches show in both.
- [x] `SettingsRow`: `tone="primary"`, `disabled`, external href.
- [x] `npm run typecheck` and `npm run lint` exit 0 (see the build line below).
- [ ] Not verified in a browser: sign in as the owner on Cloud and check every status (Pending, Active, Suspended, Revoked), Approve / Reject / Prices / Salesperson / New phone / Reset device / Suspend / Resume / Revoke, seat requests, team approvals, Trace ref code, Inspect screenshot and Invite dealer at 375 / 768 / 1280px (no horizontal overflow, 44px targets, no device hash on a row).

## Per-dealer catalogue access (migration 055) + luxury Out-of-Stock UI (2026-12-21, plan `docs/DEC21_DEALER_CATALOGUE_ACCESS_PLAN.md`)
- [x] Run 1 — Migration `055_dealer_catalogue_access_rules.sql` (mirrored into `001`/`002`, `npm run cloud:sql` bundle regenerated, `docs/DB_SCHEMA.md` & SQL order updated, `scripts/dealer-api-probe.ts` extended).
- [x] Run 2 — Pure TS twin `src/lib/dealer/catalogue-access.ts` + `scripts/check-catalogue-access.ts`, server index loader `src/lib/dealer/access-index.ts`, approver server actions (`loadCatalogueIndex`, `setDealerCatalogueAccess`, optional `access` on `decideDealer`), dealer-side hardening (`viewer.visibleBrands` & `catalogueStamp`, cart `unavailable` + send pre-check, `RecentlyViewed` verification, zero-count Home portals hidden).
- [x] Run 3 — `FloatingDialog` gains `size="xl"` (`max-w-4xl`) and `mobileFullScreen` (edge-to-edge full screen below 640px, safe-area padding, 24px sheet rise in `globals.css`); `src/components/dealer/catalogue-access-picker.tsx` (`BrandPills`, `DealerCatalogueAccessPicker`, `AccessImpactBar`, `useCatalogueIndex`, `>= 44px` tap targets, `aria-live="polite"`, 0-visible guard, price-limit basis gated by `can.mrp`/`can.dp`, collapsible `Colours (N)`).
- [x] Run 3 — `ApproveDealerDialog` upgraded to two sticky tabs (`Setup` | `Catalogue`, default fast 1-tap approval skips sending `access`); stacked `CatalogueAccessDialog` (`admin/dealers/catalogue-access-dialog.tsx`); Manage replaces "Brands & seats" with editable **Catalogue access** + read-only **Team logins**; `/admin/dealers` rows show subtle `accessTag` badge when customised.
- [x] Luxury Out-of-Stock UI redesign — replaced crimson `Ban` badge and red product/cart alert boxes across `out-of-stock-mark.tsx`, `product-card.tsx`, `dealer-card.tsx`, `product-showcase.tsx`, `product-lightbox.tsx`, `enquiry-list.tsx`, `products-manager-view.tsx` and `catalogue-access-picker.tsx` with sharp desaturated photos (`opacity-90 saturate-[0.35]`, never blurred), matte obsidian micro-pill (`bg-ink/85 text-paper backdrop-blur-md ring-1 ring-on-scrim/15 shadow-contact`, quiet gold dot, tracked uppercase `OUT OF STOCK`), and calm hairline product notice (`"Currently out of stock · Available for reference only."`). All server guards and disabled actions intact.
- [x] `CLAUDE.md`, `DESIGN.md`, and `docs/TASKS.md` updated.
- [x] `055_dealer_catalogue_access_rules.sql` applied on Cloud (confirmed 2026-12-24).
- [ ] Still to check after 055: run `npm run dealer:probe` with a test dealer, then browser-verify `/admin/dealers`, `/pending?tab=dealers`, and out-of-stock visuals at 375 / 768 / 1280px (including a manager without `view_dp` if present).

## Per-colour out-of-stock overlay, colour filter & compact mobile `/admin/products` (2026-12-21, zero SQL, zero new deps)
- [x] Zero-SQL data model in `src/lib/specs.ts`: `OUT_OF_STOCK_VARIANTS_KEY` / `INTERNAL_SPEC_KEYS`, `outOfStockVariantIds`, `isVariantOutOfStock`, `stockSummary`; internal key skipped in `specRows()`, `hasDetailedSpecs()`, `specsFromJson()`, `lookbook.sanitizeSpecs()` and detail/compare spec maps so it never leaks into spec tables, PDFs, QR labels or custom details.
- [x] Preserved active `out_of_stock_variants` IDs on `saveProduct`, `saveProductMedia` and bulk `planUpdate` (dropping deleted/deactivated IDs, clearing stale IDs when `availability` leaves `'Out of stock'`).
- [x] Added `setProductStockState` server action (`manage_products`, validates active variant IDs, handles all-out / partial / all-in transitions cleanly) and reusable `StockVariantDialog` (`FloatingDialog size="md"`, 1-tap all-out/all-in toggle, 40×40 swatch/thumbnail list, in-stock status selector when restoring from full OOS) wired into both `/admin/products` and `AvailabilityCard` on `/admin/products/[id]`.
- [x] Enforced per-colour OOS in `ProductShowcase` (auto-selects first in-stock colour when no `?color=` / `initialSku`, slashed clickable swatches, `COLOUR OUT OF STOCK` pill, calm partial notice, hides shortlist / quote / `EnquiryActions` when selected colour is OOS) and in server guards (`addItemToDraft`, `loadOrder`, `repriceDraftOrder`, `runOrderOp`, `repeatOrderToDraft`, `startQuoteFromShortlist`, `dealerLineDetails`, `sendDealerEnquiry` via `dealerOutOfStockLines`). Synced `EnquiryActions` default colour with first in-stock variant.
- [x] Redesigned `/admin/products` mobile & desktop layout: compact single-row header with count chip + `+ Add` / `Bulk` on one line, 2-tier toolbar with `Filters` `FloatingDialog` on `< lg` and inline Brand/Category/Colour/Sort on `lg:`, single `scroll-fade-x` quick-status rail (`Out of stock` counts full + partial OOS, 0-count secondary tabs hidden unless active), dedicated OOS colour swatch filter strip (`return-href.ts` preserves `color`), compact 3-line tinted cards (3–4 rows visible at `375×812`, no redundant `Published` pill, slashed swatches, sibling stock pill / switch), slim A–Z rail hidden when `< 15` items. Media-only isolation untouched (`availability: null`, `variants: null`, `outOfStockVariantIds: []`, zero prices or stock switches).
- [x] Luxury Out-of-Stock polish: created shared `src/components/ui/out-of-stock-tag.tsx` (`OutOfStockTag` re-exported from `out-of-stock-mark.tsx`), moved `OutOfStockCardOverlay` quietly to bottom-left (`p-2.5`), refined photo desaturation to `opacity-90 saturate-[0.3]` (full OOS only; partial OOS stays vibrant and picks an in-stock hero where available with slashed swatch dots).
- [x] Updated `CLAUDE.md`, `DESIGN.md`, and `docs/TASKS.md`.
- [ ] Not verified in a browser: visual & interactive pass at 375 / 768 / 1280px (3–4 rows visible at `375×812`, zero horizontal overflow, `StockVariantDialog` multi-colour toggle, single-colour switch, partial OOS colour filter, quote/enquiry rejection of OOS colour while allowing in-stock colour of the same product).

## Luxury-safe A–Z catalogue sort + unified "Settings" & Digital ID / Partner pass cards (2026-12-21, zero SQL, zero new deps)
- [x] Shared letter helpers in `src/lib/catalogue-shared.ts` (`CATALOGUE_ALPHA`, `CATALOGUE_LETTERS`, `parseCatalogueLetter`, `startingLetter`, `collectStartingLetters`, and `sort`-aware `categoryHref`) plus `src/components/letter-jump-strip.tsx` (`LetterJumpStrip`, `scroll-fade-x`, `hit-44`, gliding `layoutId` active pill, disabled 0-count letters, `prefetch={false}`).
- [x] Staff `/catalogue` and Dealer `/dealer/catalogue`: clean `Recent` | `A–Z` toggle (`Recent` default shows zero letter strip), `?sort=name` + `?letter=A..Z|#` server-side filtering (`ilike` / `not('name', 'imatch', '^[a-z]')`), lightweight active-scope starting-letter queries (`getCatalogueLetters` reading `products_public.name` only; `dealerLetters` reading `dealer_products.name` only — zero prices, Migration `055` rules automatic), `Show more` actions and `scope` hashes updated, `BrandSwitcher` / `CategoryChipRow` / `Present mode` / brand lock / `?q=` search preserved.
- [x] Unified `"Settings"` naming (URL routes `/account` & `/dealer/account` unchanged): `<title>`, `<h1>`, `loading.tsx` labels, `AccountLink`, dealer top-bar avatar `aria-label`/`title`, and Team dock tab (`ACCOUNT` in `src/lib/nav.ts`).
- [x] Default-visible medium-size horizontal `DigitalIdCard` (`src/components/account/digital-id-card.tsx`) on `/account` (entity accent for INDFURN / Vinmore, rounded `Avatar`, mono Staff ID, department, `ok` Active dot; `Show QR` pill + tap-to-open `MyCardSheet` strictly gated to `sharesOwnCard`, zero QR/fetch for Owner and non-sharing staff) and matching `PartnerPassCard` (`src/components/dealer/partner-pass-card.tsx`) on `/dealer/account` (staff photo or firm logo, `INDFURN PARTNER` eyebrow, firm name, mono Dealer ID, `ok` Active dot, allowed brand pills).
- [x] Updated `CLAUDE.md`, `DESIGN.md`, and `docs/TASKS.md`.
- [ ] Not yet visually browser-checked at 375 / 768 / 1280px against Cloud logins (Owner, Manager, Sales, Marketing, Ops, Dealer Owner, Dealer Staff).

## Centered luxury OOS overlay + advance orders + Palette swatches + `/admin/products` inline stock accordion (2026-12-21, zero SQL, zero new deps)
- [x] Redesigned `OutOfStockTag` and added `OutOfStockCenterBadge` (`src/components/ui/out-of-stock-tag.tsx`) + full-image scrim `OutOfStockCardOverlay` (`src/components/out-of-stock-mark.tsx`): photos stay 100% sharp and in full natural colour (removed `saturate-[0.3]` / `opacity-90` wash-out on cards, showcase, dealer cart, catalogue access picker, and admin rows); even translucent scrim (`bg-[color-mix(in_srgb,var(--scrim)_38%,transparent)]`, `z-10`, `pointer-events-none`) with dead-center high-contrast plaque (`>= 11:1` across Default, VESLA, Wonderwud; `compact` sizing for 2-up 375px tiles); `BrandBadge`, `ShortlistToggle`, `RefTag`, `PhotoMark`, and gallery dots elevated to `z-20`.
- [x] Centered overlay wired on full-OOS catalogue tiles (`ProductCard`, `DealerProductCard`; partial-OOS tiles stay clean and vibrant), `ProductShowcase` main gallery & no-photo frame, and maximized `ProductLightbox` photo stage (top bar cleared; pinch-zoom/pan/swipe unobstructed).
- [x] `ProductShowcase` colour selector upgraded with `<Palette />` header, available count, `rounded-full` circular swatches with concentric gliding gold ring, crisp diagonal strike-through slash + `Out of stock` caption on OOS colours (clickable to preview).
- [x] Re-enabled advance orders / enquiries (2–6 day restock): `ShortlistToggle` on `ProductCard` & `ProductShowcase`, `AddToQuote` (`product-page.tsx`), dealer `EnquiryActions` (`dealer/product-view.tsx`), dealer cart `QtyStepper` + Send/Share (`enquiry-list.tsx` shows calm `"Includes out-of-stock items for upcoming stock"` banner; only `unavailable` lines block), WhatsApp line suffix ` (Out of stock)` (`enquiry-text.ts` fed by server-validated `outOfStock` flags from `sendDealerEnquiry`), `OutOfStockNotice` wording for staff/dealer/present, and `availability-card.tsx` helper copy.
- [x] Removed app-layer OOS refusals in `src/lib/orders.ts` (`lineAvailabilityStates` keeps missing/inactive/unpublished blocked), `src/app/(internal)/orders/actions.ts` (`repeatOrderToDraft`, `startQuoteFromShortlist`), `src/app/(internal)/orders/[id]/*` (`OrderLine.unavailable` blocks; `OrderLine.outOfStock` stays informational with enabled `+`), `shortlist-quote.tsx` flash wording, and `src/app/(dealer-app)/dealer/enquiry/actions.ts` (`sendDealerEnquiry`).
- [x] Upgraded `/admin/products` (`product-list-rows.ts` adds `round2` variant `prices` ONLY on `full` priced rows with `mrp > 0`; `products-manager-view.tsx` replaces popup trigger with non-overlapping 1-tap whole-product `Switch` + `ChevronDown` arrow opening an inline `Expand` accordion with colour count, optional `Mark all in stock`, in-stock status selector, swatch + thumb + name + mono SKU + DP/MRP + aligned per-colour switches via `setProductStockState`). Media-only isolation untouched.
- [ ] Follow-up note on Migration `054` (no SQL edited here): if `054_qa_audit_security_and_integrity_fixes.sql` is applied in Cloud Postgres, `app.product_unorderable` still blocks `specs.availability = 'Out of stock'` in `order_items_zz_discount_cap` and `finalize_quotation`. Partial-colour OOS quotes and all dealer advance enquiries pass Postgres immediately; whole-product OOS staff quotes need a future SQL migration to drop that availability clause from `app.product_unorderable` if `054` is live.
- [ ] Not verified in a live browser: visual & responsive check at 375 / 768 / 1280px across Default, VESLA, and Wonderwud themes (full-OOS card badge fit, partial-OOS product page & lightbox, advance quote/enquiry flow, inline stock accordion on `/admin/products`, media-only role isolation).

## Temporary Digital Marketing Media Tracker (2026-12-21, easily removable — zero new deps)
- [x] Isolated feature in `src/lib/temp-marketing-media/`, `src/components/temp-marketing-media/`, and `src/app/(internal)/marketing-media/`, gated by `TEMP_MARKETING_MEDIA_ENABLED` (`NEXT_PUBLIC_TEMP_MARKETING_MEDIA !== 'false'`) and strictly Digital Marketing (`marketing_staff` with `manage_media`).
- [x] Minimal `// TEMP_MARKETING_MEDIA` hooks in `src/lib/nav.ts`, `src/components/product-page.tsx`, and `src/components/product-showcase.tsx` (replaced earlier uncommitted `src/marketing-media/` + `/marketing-photos` draft).
- [x] Standalone additive migration `supabase/migrations/056_temp_marketing_media_tracker.sql` (leaves `001`–`055` untouched). Gracefully shows an inline setup notice if `056` is not applied yet while keeping photo uploads working.
- [x] Applied on Cloud (confirmed 2026-12-24): `supabase/migrations/056_temp_marketing_media_tracker.sql`, which enables shared team status toggles (`photo_done`, `details_pending`). See `src/lib/temp-marketing-media/README.md` for the 4-step removal checklist.

## Out-of-stock dark-blur overlay + clear colour availability (2026-12-21, UI only, zero SQL, zero new deps)
- [x] Intentionally reversed the "zero blur on OOS photos" rule: `.oos-veil` / `.oos-plaque` / `.oos-dot` / `.oos-settle` in `globals.css` (backdrop blur 9px + radial `--scrim` vignette, hairline obsidian plaque, crimson dot, settle + slow dot ring under `prefers-reduced-motion: no-preference` only); `OutOfStockCardOverlay` / `OutOfStockCenterBadge` rebuilt (display-face label, `cqw`-scaled compact size, static on catalogue tiles, animated on detail + lightbox). `ProductCard`, `DealerProductCard`, `ProductShowcase` and `ProductLightbox` keep their scope rules (tiles: whole product only; detail + lightbox: product or selected colour) and the z-20 corner chrome stays above the blur.
- [x] `ProductShowcase` colour block: `Colours available` + `N in stock` / `X of N in stock` / `All out of stock` pill, `Selected: <name> · In stock|Out of stock`, 44px colour pills with visible names, check + gliding gold ring, slashed swatch + `Out of stock` tag for OOS colours (still tappable); first in-stock colour is still the default.
- [x] New `src/components/colour-availability.tsx` used by `ProductCard` and `DealerProductCard`: finish dots + `3 colours` / `2/3 colours` for products with more than one colour. No price in either.
- [x] `DESIGN.md` and `CLAUDE.md` updated to the new rule. `npm run typecheck`, `lint` and `build` run at the end of this batch (see its summary).
- [ ] Not verified in a live browser by this batch: look at 375 / 768 / 1280px in Default, VESLA and Wonderwud (tile plaque fit, blur edge at the rounded corners, lightbox with a pinch, reduced-motion on).


## Single-colour 1-tap + Overlay | Inline stock A/B + clean colour display (2026-12-21, UI only, zero SQL, zero new deps)
- [x] `/admin/products`: one-colour products show only the Stock switch; multi-colour products follow a TEMP `Overlay | Inline` switcher (full managers only, default Overlay, saved in `localStorage`). New `stock-overlay.tsx`.
- [x] No slash / strike / dimming on any colour swatch (`colour-availability.tsx`, `product-showcase.tsx`, `products-manager-view.tsx`, `availability-card.tsx`, `stock-variant-dialog.tsx`). Tiles show dots + `N colours` only; the product page picker shows photo/swatch + full name + In stock / Out of stock per colour.
- [x] **Decided 2026-12-21: Overlay kept**, Inline and the switcher removed (see Admin declutter below). Was: **Awaiting decision:** keep Overlay or Inline. To drop Overlay: delete `stock-overlay.tsx`, the `stockMode` / `overlayId` / `overlayOpen` state, the switcher group and the `<StockOverlay>` mount in `products-manager-view.tsx`, and make `control` `'inline'` for multi-colour rows. To drop Inline: delete the `Expand` panel, `expandedIds`, `toggleExpanded`, the chevron in `RowStockControl`, and make `control` `'overlay'`. Search `TEMP_STOCK_UX_AB`.
- [x] 2026-12-21 High-contrast ivory OOS placard (`.oos-placard`, crimson rules, crimson-ink Cormorant) and the Hide / Retrieve to In stock / Delete lifecycle in `/admin/products` and `/admin/products/[id]` (no SQL, no deps): hide = `is_active=false`, retrieve clears stock marks, delete is permanent behind a name + SKU confirmation; no delete on in-stock rows.
- [ ] Not checked in a live browser (375 / 768 / 1280px, three themes).


- [x] 2026-12-21 Minimalist OOS pass: sharp detail/lightbox photos, hairline mark, all roles blocked from shortlist/quote/cart/enquiry for OOS, pure circular swatches, quiet settings icons, mobile Filter sheet (no SQL).
- [x] 2026-12-21 Dot-free, brand-tinted BrandBadge on product tiles; brand switcher dot removed (no SQL).
- [x] 2026-12-21 Glowing OOS swatches + logo-only tile brand mark + centred OOS mark on the detail gallery (no SQL, no deps): out-of-stock colour circles wear a crisp `--danger` ring with a breathing halo (`.oos-swatch-ring`, static under reduced motion), selected keeps its ink frame outside it; tiles draw `public/brands/vesla-white.png` / `wonderwud-white.png` directly (`BrandMark`, no fill, border or dot; General = plain text); `ProductShowcase` gallery shows `OutOfStockGalleryOverlay` (light blur-free scrim + band) while the lightbox stays 100% sharp.
- [ ] Not checked in a live browser (375 / 768 / 1280px, Default / VESLA / Wonderwud).
- [x] 2026-12-21 Steady OOS swatch ring + ink brand mark (no SQL, no deps): `.oos-swatch-ring` is a tight deep-crimson ring with a glow that never drops below 0.78 opacity, a selected one adds a `--paper` gap + `--ink` frame (`data-selected`); `BrandMark` is `text-ink` with a faint light halo, `onScrim` on whole-product out-of-stock tiles (`ProductCard`, `DealerProductCard`).

- [x] 2026-12-21 Brand and Home display typography (no SQL, no new dependency, `next/font/google` only): Home greetings (staff, Team) now use the Cormorant "Catalogue" face; VESLA = Jost and Wonderwud = Fraunces set as `--font-display` inside their themes; General = Bodoni Moda through `.face-general` (catalogue title staff + dealer, switcher label, chooser portal, Home hero panel, tile mark); `.face-editorial` pins Cormorant on the OOS placard. 500 + 700 only, `display: 'swap'`, `preload: false`.
- [x] 2026-12-21 `BrandMark` shading: four-layer halo plus a seamless radial corner feather (`.brand-mark-feather`, `-scrim` variant for whole-product out-of-stock tiles). Still fill-free.
- [x] 2026-12-21 `.oos-placard`: thick full-perimeter deep-crimson shadow (`--danger` deepened with `--ink`), balanced on all four sides.
- [ ] Not checked in a live browser (375 / 768 / 1280px, Default / VESLA / Wonderwud): fonts, feather strength and placard shadow need an eye.

## Admin declutter, Phase 1 of the UX plan (2026-12-21, UI only, zero SQL, zero new deps)
- [x] Owner `/admin` hub (`admin/page.tsx` + `loading.tsx`): grouped rows from `ADMIN_HUB` in `nav.ts`, filtered through `canOpen`, live figures from head counts (no price); the dock's Admin tab and Home's Admin console "Open" link go there.
- [x] `admin/layout.tsx`: the `AdminNav` tab strip (`admin-nav.tsx`, deleted) and the duplicate Pending banner are gone; the layout is the gate only.
- [x] Owner `manageNav` is empty (the hub lists every owner page); other roles' Manage menus unchanged; `TEMP_MARKETING_MEDIA` nav for Digital Marketing untouched.
- [x] `‹ Admin` back links (owner only where others can open the page): Products, Staff, Staff photos & IDs, Dealers, Devices, QR stickers, Scoreboard, Expo leads.
- [x] New `ActionMenu` (`components/ui/action-menu.tsx`). Products header: one row = title + count, Add, `⋯` (Bulk, Home banners, QR stickers; inline from 1280px). Staff header: Add staff + `⋯` (Add manager, Trace ref code, Inspect screenshot, Card scans) via new `CardScansHeader` props.
- [x] `TEMP_STOCK_UX_AB` ended: Overlay kept; the inline accordion, `expandedIds`, the chevron and the Overlay | Inline switcher are removed.
- [x] `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] Not verified: a signed-in look at `/admin`, `/admin/products` and `/admin/employees` at 375 / 768 / 1280px (the preview pane had no session, and the Cloud owner password is not one to type in from here); the `⋯` menu with a keyboard and a screen reader; a non-owner editor (no back link, Manage menu still lists their pages).

## Catalogue browsing, Phase 2 of the UX plan (2026-12-21, UI + queries, zero SQL, zero new deps)
- [x] Top-bar VESLA / Wonderwud dots: already removed in the working copy before this phase (`top-bar-mark.tsx`); `BrandNote` ("● Vividly Modern" pill) removed from `/catalogue`.
- [x] New arrivals (`created_at`) is the default order on both catalogues, so a stock switch no longer reshuffles the list; Recently updated (staff), A–Z with the letter strip, Price low / high only while a price is on screen (server re-checks; `NO_PRICE`, Hide prices, price-free roles never).
- [x] Colour filter (swatch dialog, counts) and In stock toggle on both catalogues; in the scope hashes, the load-more schemas and the letter strips. New `src/lib/catalogue-filters.ts` (price-free views only).
- [x] Shared `CatalogueToolbar` (ledger line), single-row `CategoryChipRow`, dealer `CatalogueSearch` (instant), `ActionMenu` portal + radio items. Deleted `catalogue-filter-sheet.tsx`, the removable-pill rows and the sort `PillLinks`.
- [x] `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] Not verified: a signed-in look at both catalogues at 375 / 768 / 1280px (no session in the preview pane); the colour and in-stock filters and the price orders against Cloud data (PostgREST `cs` / `ilike` / ordering by `dp_price`, `mrp_price`, `price`); a dealer with Hide prices on and a `NO_PRICE` firm (no Price entries in Order).

## Home banner studio, Phase 3 of the UX plan (2026-12-21, zero SQL, zero new deps)
- [x] `photo-edit.ts`: `banner` (2400 x 1350) and `cinema` (2400 x 1061) frames, `BANNER_ASPECTS` / `PRODUCT_ASPECTS`; the banner note compares with the frame's own shape (products keep their rule). `scripts/check-photo-edit.ts`: 9,474 checks pass (corner test over all four frames, banner sizes, notes, export size, reframing).
- [x] `ProductPhotoEditor` generic (`aspects`, `title`, `replaceNote`, `guides`); Guides overlay (thirds + desktop band), never exported. Product photo flows unchanged.
- [x] Banner manager: photos open the studio before upload (videos go straight up); Edit re-frames a saved photo slide in place through the new `replaceHeroBannerSlide`; filmstrip with an Add tile; one action row; Slide speed row + dialog; one helper line.
- [x] Banner preview: phone + desktop side by side from 768px, Tablet switch, "Shown whole" label, one shared focal point, Guides outlines.
- [x] `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] Not verified: a signed-in run on `/admin/products/banners` at 375 / 768 / 1280px (no session in the preview pane); Edit on a slide saved before this visit (needs Storage CORS on the signed link); a real phone photo (EXIF turn) through the banner studio; pinch on a real touch screen.

## Colour size-match Compare mode in `ProductPhotoEditor` (2026-12-21, zero SQL, zero new deps)
- [x] Added optional `compareVariants?: CompareVariant[]` prop on `ProductPhotoEditor` (`src/components/products/product-photo-editor.tsx`) so single-colour products and Banner Studio (`banner-manager.tsx`) keep the original hold-to-compare behavior untouched.
- [x] Upgraded the existing header `Compare` button into a toggle (`aria-pressed`, `>= 44px`) when sibling colour photos exist, opening a compact single-row `CompareBar` (`Swipe | Ghost` + `scroll-fade-x` sibling colour swatch rail when 2+ siblings exist) right above the stage.
- [x] Preview-only CSS/DOM reference overlay (`clip-path: inset(...)` in `Swipe`, `opacity: 0.45` `pointer-events-none` in `Ghost`, `glass-scrim` micro-labels `<Ref Colour Name>` / `Editing`, never drawn onto the export canvas) with a pointer-isolated `>= 44px` `role="slider"` vertical divider (`stopPropagation` + dedicated `pointerId` capture, `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard support) so live canvas pan, pinch-zoom, wheel, Zoom, Straighten, Fill/Fit, and Rotate adjust the active photo in real time behind the curtain.
- [x] Wired sibling hero previews (both unsaved session blob URLs + in-flight first uploads via refs, and already saved signed URLs; hero colour sorted first; self excluded; zero prices read) through `VariantImages`, `ColourCard`, `product-form.tsx` (Add + Edit + approval), `media-form.tsx`, and `components/temp-marketing-media/photo-editor-sheet.tsx`.
- [x] `DESIGN.md` and `CLAUDE.md` updated.
- [ ] Not verified in a live browser: visual & touch pass at 375 / 768 / 1280px across Default, VESLA, and Wonderwud (Add 2–3 colour product matching Colour 2/3 to Colour 1 before saving, Swipe handle vs canvas pan/pinch-zoom separation on touch, Ghost toggle, Digital Marketing `TempPhotoEditorSheet` isolation, single-colour & Banner Studio hold-to-compare).

## Lighter OOS tile blur + Home-page OOS exclusion (2026-12-21, zero SQL, zero new deps)
- [x] Softened `.oos-veil` in `src/app/globals.css` from `blur(4.5px) saturate(0.94)` with `36%`/`52%` `--scrim` vignette to `blur(1.75px) saturate(0.96)` with `24%` centre / `38%` edge `--scrim`; `.oos-placard` and `.oos-veil-light` left completely unchanged; updated comment in `src/components/out-of-stock-mark.tsx`.
- [x] Added `listCatalogueInStock` (`src/lib/catalogue.ts`) and `listDealerCatalogueInStock` (`src/lib/dealer/catalogue.ts`): reuse existing `inStock: true` (`OUT_OF_STOCK_SPECS`) SQL filter and additionally exclude all-variants-OOS rows (`stockState === 'out_of_stock'`), over-fetching in batches so Home shelves fill completely without empty slots while keeping partial-OOS products (hero already picks an in-stock colour) and `guardPricePayload`.
- [x] Wired into Staff Home (`src/app/(internal)/(home)/page.tsx` — both price-free/marketing and priced lobbies), Team Home (`src/app/(internal)/ops/ops-showcase.tsx`, keeping `assertPriceFree`), and Dealer Home (`src/app/(dealer-app)/dealer/page.tsx` `New arrivals` rail + `arrivalIds`). `/catalogue`, `/dealer/catalogue`, and `/admin/products` remain unchanged.
- [x] Updated `DESIGN.md`.
- [ ] Not verified in a live browser: confirm furniture recognizability and `BrandMark`/`RefTag`/`PhotoMark` contrast over the `1.75px` (`24%/38%`) veil across Default, VESLA, and Wonderwud at 375 / 768 / 1280px, and confirm Home shelves show 8/10 in-stock items with zero whole-product OOS cards while catalogue pages still display them by default.

## Dealer cards, price assignment audit, Catalogue Access redesign, Back-button fix, device consolidation & detection (2026-12-21, zero SQL, zero new deps)
- [x] **Dealer cards & detail view (`/admin/dealers`):** Added `DealerLogoBadge` (logo via `listDealerBranding` gated by `MEDIA_ACCESS` matching SQL `app.can_brand_dealers()`, with clean monogram fallback and image-error fallback), formatted phone numbers (+ 1-tap `tel:` link in Manage), optional city, and calm `priceTierBadge` readout on cards and detail header. Replaced `PriceFields` native `<Select>` with tactile `>= 44px` radio cards; `PricingDialog` displays the currently saved tier.
- [x] **Price assignment audit fixes:** `decideDealer` now commits `p_pricing_policy` and `p_markup` atomically inside `admin_decide_dealer`; `dealerListing` includes server-only `priceLabel` (empty when `!showPrices`) in its SHA-256 `scope` hash so tier changes cannot mix "Show more" pages.
- [x] **Catalogue Access redesign:** Rebuilt `DealerCatalogueAccessPicker` and `CatalogueAccessDialog` with a calm scope summary strip, full-width brand pills, collapsible Categories & Price limit rows inside one hairline panel, clear Model/Colour overrides (no `line-through`), and simplified `AccessImpactBar`.
- [x] **Back-button fix:** Switched `CatalogueToolbar` (`In stock` `router.replace` + link `replace`/`scroll={false}`), `BrandSwitcher`, `CategoryChipRow`, `LetterJumpStrip`, and `/admin/scoreboard` `DateControls` from history pushes to replace; fixed `legal-toolbar.tsx` (`entryBehind() !== backHref`) so `#part-*` jumps never trap Back.
- [x] **Consolidated device actions & fixed Suspend dialog copy:** Replaced overlapping `Reset device` / `New phone / Re-install` labels with **`Reset device lock`** (immediate revoke/sign-out via `ResetDeviceDialog`, optional checkbox to generate a setup link right away) and distinct **`Send setup link`**; harmonized `/admin/employees` and `/team` to `Reset device lock`; added explicit `body` on `Ask` so Suspend no longer displays reinstall-code copy.
- [x] **Upgraded device/OS/browser/PWA detection:** Added `src/lib/device-info.ts` (zero-dep capture + parser for enriched hints and legacy UAs), `DeviceInfoLabel`, `DeviceHintField`, and `scripts/check-device-info.ts` (`11/11` checks passed). Wired across password, passkey, tablet pairing, dealer registration/login/activation flows and rendered in `/admin/devices`, `/admin/dealers`, `/admin/employees`, `/team`.
- [x] Updated `CLAUDE.md` and `DESIGN.md`.
- [ ] Not verified in a live browser (375 / 768 / 1280px across Default, VESLA, Wonderwud): requires a signed-in Cloud session to visually inspect cards, Catalogue Access, Back-button navigation, radio cards, and device labels.

## Card brand label moved from photo overlay to card-footer brand typography (2026-12-21, UI only, zero SQL, zero new deps)
- [x] Removed top-left `BrandMark` photo overlay from `ProductCard` (`src/components/product-card.tsx`) and `DealerProductCard` (`src/components/dealer/dealer-card.tsx`), leaving furniture photography unobstructed (`ShortlistToggle`, `RefTag`, `PhotoMark`, `.oos-veil`, `.oos-placard` untouched); removed the now-unnecessary `showBrand` narrow-tile label hide rule on `ShortlistToggle`.
- [x] Added global `--font-brand-vesla` (`Jost`), `--font-brand-wonderwud` (`Fraunces`), and `--font-brand-general` (`Bodoni Moda`) tokens on `:root` and `.face-vesla` / `.face-wonderwud` beside `.face-general` in `src/app/globals.css`; removed dead `.brand-mark-feather`, `.brand-mark-feather-scrim`, `.brand-mark-photo`, `.brand-mark-ink`, `.brand-mark-ink-text`, and `.brand-mark-photo-text` photo-halo CSS rules.
- [x] Repurposed `BrandMark` in `src/components/ui/badge.tsx` into a pure typographic single-line (`truncate leading-4`) card-footer label above the product title (zero PNG/image, pill box, border or dot; 65% `--brand-*` / 35% `--ink`, 6.38:1 to 14.31:1 across all three themes on `paper`/`surface`/`tint`); left `BrandBadge` untouched for compare, pending, QR and lookbook surfaces.
- [x] Updated `DESIGN.md`.
- [ ] Not verified in a live browser (375 / 768 / 1280px across Default, VESLA, Wonderwud): requires a signed-in Cloud session to visually check 2-up mobile cards, font rendering, and title baseline alignment.


## Product page on phones: photo and colour picker on the first screen, colour tap returns to the photo (2026-12-21, UI only, zero SQL, zero new deps)
- [x] Staff and dealer product pages share `ProductShowcase` (`src/components/product-showcase.tsx`), so both portals changed together: below `md` the photo frame is square at full width and capped at `max-h-[max(44svh,15rem)]` (`w-full` stops the cap shrinking its width), thumbnails 48px (hidden on phones under 40rem tall), tighter gaps and a smaller name / price, and the colour picker is drawn right under the photo (name, price and actions follow). Desktop (`md` and up) keeps the markup order and the two-column layout. The back row in `product-page.tsx` and `dealer/product-view.tsx` and the price figure in `dealer/dealer-price.tsx` got the matching phone-only spacing and size.
- [x] Seven or more colours: one sideways swatch row on phones (`scroll-fade-x`, selected circle kept centred, padded so the lift and the out-of-stock glow are not clipped); six or fewer wrap as before.
- [x] `pick()` keeps `?color=` in sync with `history.replaceState` only (one Back still leaves the page) and calls the new `revealGallery` (`src/lib/reveal-gallery.ts`): on a phone it scrolls the photo frame back under the sticky top bar (8px air, smooth, instant under reduced motion) only when part of it is above the bar or below the bottom of the screen, and does nothing when it is whole in view or within 2px of its resting place. Tapping the colour already on show scrolls its photos back to the first one; a different colour mounts a fresh gallery that starts there.
- [x] Checked in the browser pane on a throwaway harness that rendered the real `ProductShowcase` with the compiled app CSS (removed afterwards): 375 x 667 (page 300px down, tap Charcoal: scrolled to rest 8px under the bar; page at 0 or 20px down: no movement; same colour again: back to photo 1; `history` unchanged), a nine-colour row deep-linked to the eighth, 390 x 844 dealer price, 360 x 560 and 640, 768 and 1280.
- [x] Updated `DESIGN.md`.
- [ ] Not verified on a real signed-in Cloud session (Staff, Dealer; Default, VESLA, Wonderwud) or a real phone: the dev server answered 500 on a Google font under Turbopack and no staff or dealer session was available, so real photos, real Cormorant Garamond title wraps, the dealer's "Prepared for" lines and the iOS dynamic toolbar were not seen. The harness used fallback fonts.

## Explore button removed (2026-12-21, no SQL, no new deps)
- [x] No visible Explore button anywhere: `CatalogueChooser` cards (staff) lose the pill and arrow, the card stays one `Link` to `/catalogue?brand=<VIEW>` with an `aria-label` ("Open the <brand> catalogue, N pieces") and a `focus-visible` ring; the footer row that held only the pill is gone ("Includes General" now sits under the tagline from `sm`).
- [x] `HomeHero` (staff Home and `/dealer`): `ExplorePill` replaced by `HeroLink`, an empty link over the carousel stage and over the typographic fallback panel (same `ctaHref`, else `/catalogue?brand=<view>`; `ctaLabel` is now only its accessible name). Slide dots stay above it (own pointer events), now centred at the foot on phones; the bar under the stage from 768px keeps its brand name, previous / next and progress line, and its old height (`min-h` 60 / 76px) so `heroFrameVars` and the banner preview bar heights stay true. Fallback panel text now sits at the foot.
- [x] Home banner studio preview (`banner-preview.tsx`): the mock Explore pill and the "Explore collection" bar pill are gone; phone dots centred.
- [x] Left on purpose: the idle showcase hint "Tap anywhere to explore" (a wake-up instruction, not a button), `data-cursor="explore"` on the idle showcase (a hand-cursor hook, no label).
- [ ] Not looked at on a signed-in Cloud session at 375 / 768 / 1280px in Default, VESLA and Wonderwud; `scripts/local-supabase/smoke.ts` text checks updated but not run (local stack is off by rule).

## Minimalist plan, Batch 1: top bar, Bell, Settings workspace (2026-12-22, zero SQL, zero new deps)
- [x] Top bar: brand mark, then connection badge, search (hidden on `/`, `/customers`, `/orders`, `/pending`, `/admin/products`), shortlist count when not empty, Bell, portrait. Phone, Complaints, Pending, More / Manage, slideshow and Sign out controls and the sub-560px shrink rules are gone.
- [x] Bell (`components/alerts-bell.tsx`, `lib/notifications/inbox.ts`): loads on open; queue rows, last 30 alerts, Mark all read, alerts opt-in (removed from Home, Complaints, Team Home and dealer screens). Badge = unread plus queues the dock does not show. Dealer header uses it in place of the Complaints icon.
- [x] Settings: Sign out under the ID card; Workspace group from `sideExtraNav` + `manageNav`.
- [x] `components/present-dialog.tsx` on `/catalogue`; `shell-menu.tsx`, `dealer/complaints-button.tsx` and `PhoneOrderSheet` deleted.
- [x] Checked: the Bell's rows and badge computed by the real `inbox.ts` (database reads stubbed) for sales, manager, owner, Digital Marketing and Team; top bar, Bell panel, Present dialog, Workspace and dock on a temporary signed-out fixture with made-up users at 375, 768 and 1280px (removed afterwards).
- [ ] Not verified on a signed-in Cloud session (any role, staff or dealer): real counts and alerts, the `/account` layout with the Sign out button, the `/catalogue` header with the Present button, starting Present mode from it, and the VESLA / Wonderwud marks in the slimmer bar.

## Minimalist plan, Batch 2: one search, new Home (2026-12-22, zero SQL, zero new deps)
- [x] `unified-search.tsx` + `caller-card.tsx` replace `global-search.tsx` and `phone-order-sheet.tsx`; `POST /api/search` (same checks as GET), so what is typed stays out of addresses.
- [x] Staff Home: greeting, search, Today strip, actions, brand panel, New arrivals. Customer bar (`home-customer-bar.tsx`), Admin grid, quick and manage links, pending and blocked sign-in banners removed (the last two are in the Bell). Daily pulse lost "Old drafts".
- [x] `/customers` has a Follow-ups pill (first) with the list moved from Home.
- [x] Checked on a temporary signed-out fixture with made-up data and stubbed search answers (removed afterwards) at 375, 768 and 1280px: layout, brand panel, Present dialog, POST bodies only for a name and a mobile, products only in Present mode.
- [ ] Not verified on a signed-in Cloud session: real counts and results, Start session / Repeat from the new search, `/customers?date=followups`, the Digital Marketing, Graphics and Team Homes, real banners.

## Minimalist plan, Batch 3: product page, staff and dealer (2026-12-22, zero SQL, zero new deps)
- [x] `components/ui/colour-swatch.tsx` (rounded square, slash when unavailable) on the product page picker, catalogue tile squares and the colour filter.
- [x] Product page: one line, "Currently unavailable", under the colour name; photo and lightbox clear; "N of M available", `OutOfStockNotice`, `OutOfStockGalleryOverlay`, the lightbox label and their CSS removed; illustrative-images line added. Sold-out catalogue tiles keep the placard; ordering stays blocked.
- [x] Similar products strip on staff and dealer product pages (`lib/similar.ts`, `similar-strip.tsx`, `similar-products.tsx`, `dealer/similar-products.tsx`); the two `…InStock` readers take `brand`, `category`, `excludeId`.
- [x] Dealer actions: Add to cart, Enquire on WhatsApp, `⋯` (Share photo, Call salesperson, New complaint); `ActionMenu` opens upwards near the bottom of the screen.
- [x] Checked on a temporary signed-out fixture with made-up data (removed afterwards): showcase, dealer actions and menu, add-to-cart stepper, lightbox, tiles and strip at 375 / 768 / 1280px across Default, VESLA and Wonderwud; no sideways scroll.
- [ ] Not verified on a signed-in Cloud session (any role, staff or dealer): Similar products with real data (brand lock, Present without prices, a dealer with a 055 rule, price-free logins' page data), watermarks and refs over real photos, Share photo from the menu on a phone.

## Minimalist plan, Batch 4: words, specs, logo (2026-12-22, zero SQL, zero new deps)
- [x] "SKU" reads "Code" in visible text and PDF captions; identifiers, sheet headings, URLs and QR contents unchanged. The price switch reads B2C / B2B.
- [x] New specs `seat_height`, `box_dimensions`, `assembly`, `care`; "Product dimensions" and "Product weight". Form, bulk sheet, product pages, compare, kiosk and lookbook; empty ones never show.
- [x] Lookbook PDF draws the VESLA / Wonderwud wordmarks. Its card now prints up to eight specs, and a long product name wraps instead of running off the page.
- [x] Permanent rule: never add "Expected dispatch" or any delivery-time promise.
- [x] Checked: spec, import and bulk round trips by a temporary script; sample lookbook PDFs; product specs, price switch, form fields and compare on a temporary signed-out fixture at 375, 768 and 1280px (all removed afterwards).
- [ ] Wonderwud tree-in-W artwork still needed: replace `public/brands/wonderwud-white.png` (white on transparent, at least 1000 px wide), then set `WORDMARK_RATIO.WONDERWOOD` in `components/brand-wordmark.tsx` and Wonderwud's `--wm-ratio` in `globals.css` to its size. The lookbook reads the ratio from the file.
- [ ] Not verified on a signed-in Cloud session: saving the new specs, a real bulk upload, the lookbook from both routes on the deployed site (wordmark files traced into the functions), printed tent cards.

## Minimalist plan, Batch 5: remaining clean-up (2026-12-22, zero SQL, zero new deps)
- [x] `/catalogue` opens on All brands; `CatalogueChooser`, the header Add customer link and the Lookbook button are gone.
- [x] `/customers`: one pill row with a Dates dialog, a one-line session strip, next follow-up and Open draft on each row (one batched read each, own-scoped).
- [x] `/customers/[id]`: Start session / Call / WhatsApp at the top, then Follow-ups, Quotations, Visits, reference details. "Their orders" link removed (the list is on the page).
- [x] "Orders" reads "Quotations" in visible text; `/orders` unchanged. No Active customer card or Add products button there.
- [x] `/complaints`: Register in the title row; the tiles alone filter.
- [x] Dealer Home: no Cart tile, official wordmarks on the portals, Complaints tile for the firm owner only, no "Pickup QR ready" chip (the Bell carries it).
- [x] `/admin/products`: the Switch alone handles stock; Hide / Delete under `⋯`, in the switch's column.
- [x] Checked on `next dev` against a temporary stand-in server with made-up rows (no Cloud, no database; removed afterwards) at 375 / 768 / 1280px: the changed screens, no sideways scroll, All brands / VESLA / Wonderwud on the catalogue; MRP and DP figures absent from catalogue and Present (without prices) for the owner, and from catalogue / Products / Team pages for Digital Marketing and Team.
- [ ] Not verified on a signed-in Cloud session (RLS, real data, any role): the two row chips against real follow-ups and drafts, starting a session from the dialog, the Dates range, Hide / Delete / Retrieve saves, a dealer with a 055 rule or a locked brand.

## Minimalist plan, Batch 6: multi-angle rollout (2026-12-22, zero SQL, zero new deps)
- [x] `/admin/products` "Needs angles" pill: live products whose main colour has fewer than 3 photos, most quoted first, "N of 3 angles" per row; survives opening a product and coming back.
- [x] Main colour uploader suggests Front, Side, Back, Detail, In a room (product form, media form, temporary marketing photo sheet). Suggestions only; no Pending or Bell change.
- [x] Quote ranking is a new service-role read (`lib/quote-hits.ts`): product ids of non-cancelled lines in, a rank out.
- [x] Checked on `next dev` (webpack) against a temporary stand-in with made-up rows (no Cloud, no database; removed afterwards) at 375 / 768 / 1280px: filter, order, round trip, no sideways scroll, saves with 1 and 2 photos, no price key or figure in the media-only page data.
- [ ] Not verified on a signed-in Cloud session: the ranking against real quotation lines (if the read fails the list falls back to fewest photos first, with a "Quote ranking unavailable" warning in the server log), and real RLS for media-only logins.

## Minimalist plan, Batch 7: migration 057 (2026-12-22, one SQL file, zero new deps)
- [x] 056 mirrored into 001 / 002, so `npm run cloud:sql` runs again.
- [x] 057: `product_extras`, made-to-order shades, staff and dealer views without prices, private `product-files` bucket.
- [x] `/admin/products/shades`; MOQ, pieces per carton, made-to-order shades, video and guide on the product form; video and guide only on the media form.
- [x] Staff and dealer product pages: numeric MOQ and carton, made-to-order palette, tap-to-load video, guide link.
- [x] `cloud:sql`, typecheck, lint and build pass. Screens checked against a temporary stand-in with made-up data (no Cloud, no database; removed afterwards).
- [ ] 057 is not run anywhere: paste it in the Cloud SQL Editor, read its check row, then run `npm run dealer:probe`.
- [ ] Not verified on Cloud: the SQL itself, real RLS and storage policies, real video and PDF uploads, a new product saved with extras.

## Minimalist plan, Batch 8: migration 058 (2026-12-22, one SQL file, zero new deps)
- [x] 058: loose-piece columns, trigger, owner-only setting, `quote_blockers` counts the charge; mirrored into 001 / 002.
- [x] Quotation lines, totals and PDF show the charge; owner control under Company & rules; dealer cart and WhatsApp text show the carton split only.
- [x] `scripts/check-loose-pieces.ts`, `cloud:sql`, typecheck, lint and build pass. Screens checked against a temporary stand-in with made-up data (no Cloud, no database; removed afterwards).
- [ ] 058 is not run anywhere: paste it in the Cloud SQL Editor and read its check row. Run it again after any re-run of 054.
- [ ] Not verified on Cloud: the SQL itself (trigger, policies, issuing a quotation with loose pieces, older documents unchanged).

## Minimalist plan, Batch 9: migration 059 (2026-12-22, one SQL file, zero new deps)
- [x] 059: wishlist table and RPC, demand RPC, anonymous view counts; mirrored into 001 / 002.
- [x] Dealer hearts (cards, product page), `/dealer/wishlist`, Home tile; agreement version 4.
- [x] `/demand` for the owner, managers and salespeople with customer access; no prices.
- [x] Back walks product to product; opening a product starts at the top (staff and dealer).
- [x] `cloud:sql`, typecheck, lint and build pass. Screens checked against a temporary stand-in with made-up data (no Cloud, no database; removed afterwards).
- [ ] 059 is not run anywhere: paste it in the Cloud SQL Editor, read its check row, then run `npm run dealer:probe`.
- [ ] Not verified on Cloud: the SQL itself (RLS, RPC refusals, sales scoping) and real view counting.
- [ ] Owner: the agreement still shows its effective date as 14 December 2026; confirm whether version 4 needs a new one.

## Camera and onboarding upgrades (2026-12-22, zero SQL, zero new deps)
- [x] Scanner rebuilt for iOS Safari / installed apps (video attributes, safe constraints, no mid-start teardown); torch and 1x / 2x only where the camera reports them.
- [x] Scan from photo / screenshot on every scanner, decoded on the device (`scripts/check-qr-decode.ts`, 28 pictures).
- [x] Paste details on Add customer (`scripts/check-customer-paste.ts`, 9 messages).
- [x] Checked on `next dev` at 375 / 768 / 1280px with a temporary preview page (removed) and a simulated camera stream.
- [ ] Not verified on a real iPhone / iPad (the reported camera closing), with a real torch or zoom camera, or on a signed-in Cloud session (returning-customer lookup and GST fetch after a paste).

## Copy upgrade, Batch A (2026-12-22, `docs/COPY_UPGRADE_PLAN.md`; no SQL, no new deps)
- [x] Showroom, navigation, catalogue, product, sign-in and public staff ID card wording; glossary in `DESIGN.md`.
- [x] Code step C1: `SIGNED_OUT_ERROR` / `authErrorStatus()` decide 401 or 403; code step A1: the made-to-order note mentions pricing only where prices are on screen.
- [x] One offline sentence (`OFFLINE_ERROR`); offline page rewritten, offline cache `indfurn-offline-v6`.
- [x] Batch B: customers, quotations, PDFs, WhatsApp and partner portal wording (`lib/carton.ts` says carton; no SQL, no new deps).
- [ ] Batch B not checked signed in on Cloud.
- [x] Batch C: complaints, Operations, admin, notifications, system states, installed app names (`Indfurn Team`, `Indfurn Admin`, `Indfurn Partner`; no Operations app); handover voucher reads Partner; `lib/db-messages.ts` (step C2) is the one mapper for database errors. No SQL, no new deps.

## UX elevation, Batch 0: migration 060 (2026-12-22, `docs/DEC22_UX_ELEVATION_PLAN.md`; one SQL file, no app change)
- [x] 060: `quote_blockers` runnable by `authenticated` again, unavailable colours refused in Postgres, two `customer_followups` indexes; mirrored into 001 / 002.
- [x] Revoke lines in 054, 058 and their mirrors narrowed, so a re-run cannot bring the fault back.
- [x] `cloud:sql`, typecheck, lint and build pass.
- [ ] 060 is not run anywhere: paste it in the Cloud SQL Editor and read its check row.
- [ ] Not verified on Cloud: a salesperson turning a test draft into a quotation, and a draft with an unavailable colour being refused.

## UX elevation, Batch 1: product video (2026-12-22, zero SQL, zero new deps)
- [x] Type from the file extension when the browser gives none; `.mov` test-played and codec-checked (H.264 stored as MP4, HEVC refused with the iPhone setting); oversize states the file's size against 25 MB (guide 10 MB).
- [x] Upload progress, playable preview, "Uploaded. Save the product to keep it.", leave warning until saved.
- [x] Connection, permission, size and format refusals each have their own message; errors logged as `[product-video]`.
- [x] `saveProductExtras` also revalidates `/p/[sku]` and both dealer product routes.
- [x] Checked on `next dev` against a temporary fake Supabase with made-up data (no Cloud, no database; removed afterwards) at 375 / 768 / 1024 / 1280px, owner form and media-only form.
- [ ] Not verified on real devices or Cloud: a real iPhone H.264 and HEVC `.mov` (tested with browser-made clips, HEVC by renaming the codec entry), an Android phone, real Storage policies and refusals, and playback on the staff and dealer product pages after saving.
- [ ] Known limit: leaving by an in-app link or the dock does not warn (only reload, close and address changes do).

## UX elevation, Batch 2: automatic photo framing (2026-12-22, zero SQL, zero new deps)
- [x] Pure rules in `src/lib/images/framing.ts` (`ODD_SHAPE_TOLERANCE` 3%, `bannerShowsWhole` / `bannerFraming` 75% visibility rule, `isSmallThumbnail`, and large-view `computeSubjectLevelling` / `inspectCanvasLevelling` capped at `1.2×` with strict plain-edge checks) + `scripts/check-framing.ts` (65 checks pass).
- [x] Shared `ProductPhoto` (`src/components/product-photo.tsx`): plain crisp `object-contain` with zero blur node when within 3% of frame; softly blurred enlarged copy with 3% feathered edge join along the exposed axis when > 3% off. Wired into `ProductCard`, `DealerProductCard` (removed `object-[50%_82%]`, `after:z-[15]` keeps the `1px` `black/10` ring crisp, `OutOfStockCardOverlay` at `z-10`, `PhotoMark`/`RefTag`/`ShortlistToggle` at `z-20`), and `ProductShowcase` (measures live stage ratio so wider-than-tall phone stages fill side bars seamlessly; small thumbnails < 80px stay plain `object-cover`).
- [x] Banners: replaced `heroShowsWhole` across `HomeHero` (staff, dealer, marketing, ops), `BannerPreview`, and `catalogue-shared.ts` with the shared 75% rule across every viewport width. Added `bg-tint` on `.hero-slide` so incoming translucent blur backdrops never reveal the outgoing slide during the 900ms desktop dissolve.
- [x] Photo studio (`photo-edit.ts`, `product-photo-editor.tsx`): `initialEditForPhoto` keeps Fill for square product photos (and banner frames) and defaults non-square product photos to Fit + Auto edge; added on-screen-only **Floor** alignment guide at 85% down product frames (DOM overlay, never exported). Updated `scripts/check-photo-edit.ts` (9,481 checks pass).
- [x] Verified via headless Chrome against a temporary local stand-in with generated 1:1, 4:5, and 16:9 samples (no Cloud, deleted afterwards) at `375px`, `768px`, `1024px`, and `1280px`: zero console errors/warnings/exceptions, zero horizontal overflow, square tiles have 0 blur nodes, 4:5/16:9 tiles and wider-than-tall phone stage have 1 blur node, overlays stay cleanly on top, desktop hero crossfade has zero bleed, photo editor opens on Fill (square) / Fit + Auto edge (4:5, 16:9) with Floor guide and exports WebP cleanly.
- [x] `npm run lint` (0 errors, 0 warnings), `npm run typecheck`, and `npm run build` pass.
- [ ] Not verified on real Cloud photos or physical phones/tablets: real product photography joins, dealer/marketing live banners, and real room-background edge cases with `computeSubjectLevelling` (wired in Batch 3).

## UX elevation, Batch 3: slideshow filters and stage (2026-12-22, zero SQL, zero new deps)
- [x] Shared Zod schema `slideshowFilterSchema` (`src/lib/kiosk-shared.ts`), pure resolver `resolveSlideshowPool` (`src/lib/kiosk-resolve.ts`), and server wrapper `resolveSlideshow` (`src/lib/kiosk.ts`) used by options, live count, Start validation, and `/kiosk` playback so preview count always matches slides played.
- [x] Coverage fix: removed old 2-detail gate (requires only name, real photo, and stock), filtered before capping, and raised the slide limit from 48 to 200.
- [x] All filters implemented: Brand (locked to `lockedBrandView`), multi-select Category, single-select Colour (skips `"Standard"`, out-of-stock, inactive, and photo-less colours; plays that colour's own photo), Availability (`Ready stock`, `Limited stock`, `Made to order`; Out of stock never plays), conditional Recently added (`0 < recentCount < poolTotal`), conditional public Tags (`>= 2` products, internal/price tags dropped), and MRP range under all 4 zero-price guards (no query / no `mrp` key / no UI when unpriced; `products_mrp` + variant `price_delta` only; IDs only leave MRP step; slides pass `assertPriceFree`).
- [x] Signed HttpOnly filter cookie `indfurn_slideshow_filter` (`src/lib/kiosk-cookie.ts`, `src/lib/kiosk-cookie-codec.ts`, 12 h TTL, HMAC-bound to user ID, never in URL), cleared on sign-in, sign-out, lock, Present lock/unlock, and visit open/close. Rights re-verified on every load and 30-min refresh (0-match refresh keeps playing current deck; direct 0-match offers **Change filters** + **Exit slideshow**). Operations and Digital Marketing refused on `/kiosk` and all slideshow actions.
- [x] `SlideshowSetupDialog` (`src/components/slideshow-setup-dialog.tsx`, `FloatingDialog` `size="lg"` `mobileFullScreen`) wired from `PresentDialog` and Home lobby (`SlideshowSetupButton`): 300ms-debounced `aria-live="polite"` count, Reset, Start slideshow, zero-match notice with 1-tap **Clear last filter** (grouped keystroke snapshots for MRP inputs).
- [x] Elevated frameless stage in `src/app/kiosk/kiosk-player.tsx`, `src/components/idle-showcase.tsx`, `src/app/kiosk/loading.tsx`, and `src/app/globals.css`: zero nested boxes, 62%/38% full-height landscape & 50/50 portrait layout, zero-spec vertical centring, `ProductPhoto` + `useSlideLevelling` (`<= 1.2×` plain edges only, zero extra downloads), slow `100% → 103%` push-in + crossfade disabled under reduced motion, brand switcher shown only when > 1 brand in result, removed `"01 / 12"`, `"Studio"`, repeated brand pill, and bottom story strip; every button `>= 44×44px` (`min-w-11` on `"All"`).
- [x] Fixed two real bugs caught during browser testing: `"All"` pill width (`42px` → `44px` via `min-w-11`) and `useSlideLevelling` relative/absolute `src` key mismatch.
- [x] Verified via `scripts/check-slideshow-filters.ts` (63), `scripts/check-framing.ts` (65), `typecheck`, `lint` (0 errors, 0 warnings), `build`, and headless Chrome against a temporary local stand-in (deleted afterwards) at `375px`, `768px`, `1024px`, `1280px`, and `1920×1080` (16/16 checks, screenshots inspected, clean console, zero overflow).
- [ ] Not verified on Cloud or physical devices: real Cloud catalogue photos/tags/MRP distribution, physical iPad portrait/landscape and showroom TV playback, and 30-minute live refresh / wake-lock behaviour.

## UX elevation, Batch 4: Workspace button and icons (2026-12-22, zero SQL, zero new deps)
- [x] Added shared `workspaceGroups(profile)` (`src/lib/nav.ts`) and top-bar **`WorkspaceButton`** (`src/components/workspace-button.tsx`, `LayoutGrid`, `44×44px`, `aria-haspopup="dialog"`, `aria-label="Workspace"`) in `src/components/top-bar.tsx` between the Bell and profile portrait; hidden completely when a user has 0 permitted items, absent in Present mode and `/kiosk`.
- [x] Workspace dialog (`FloatingDialog`, `size="lg"`, `focusSelector={null}`): 3 columns on phones (`< 640px`), 4 columns from `640px` up (`sm:grid-cols-4`), plain sentence-case group headings (`Catalogue`, `People`, `Sales` for owner with remaining `sideExtraNav` items folded into `Sales`; single flat grid for non-owners), `24px` line icons + labels only (zero descriptions, zero coloured icon boxes, zero box-inside-box borders), and real pending count badges streamed via `PendingCountSeed` → `useWorkspaceCounts()` (zero extra DB queries, zero price data). Every tile passes `canOpen`; closes on Escape, backdrop tap, or tile selection.
- [x] Removed Workspace group from `/account` (`src/app/(internal)/account/page.tsx`) and deleted unused `src/components/account/workspace-group.tsx`.
- [x] Changed dock Catalogue icon from `LayoutGrid` to **`Armchair`** (`src/components/nav-links.tsx`, `src/components/dealer/dock.tsx`, `src/app/(internal)/customers/page.tsx`).
- [x] Unified Lucide stroke system in `src/app/globals.css`: `svg.lucide` default `1.5`, `.lucide-check` / `.lucide-loader-circle` and `@utility icon-strong` `2`; `Button` text sizes (`sm`/`default`/`lg`) carry `icon-strong` while `size="icon"` stays `1.5`. Removed all stray per-use `strokeWidth` props on Lucide icons and `[&_svg]:stroke-[...]` utilities across `src/` (raw SVG illustrations and cropper guides untouched). Standardised optical sizes (`16px` inline, `20px` rows/buttons/top-bar, `24px` dock & Workspace tiles).
- [x] Replaced nav icons (`leads` → `UserPlus`, `scoreboard` → `ChartNoAxesColumn`, `products` → `Package`; matching updates in `(home)/pending-home.tsx`, `(home)/page.tsx`, `admin/scoreboard/page.tsx`) and deduplicated all `AlertTriangle` → `TriangleAlert` and `CheckCircle2` → `CircleCheck` across `src/`.
- [x] Updated `CLAUDE.md`, `DESIGN.md`, and `docs/DEC22_UX_ELEVATION_PLAN.md` (`[x] Batch 4`).
- [x] Verified via `npm run typecheck`, `npm run lint` (0 errors, 0 warnings), `npm run build`, repo-wide icon grep, and headless Chrome (temporary stand-in deleted afterwards) at `375px`, `768px`, `1024px`, and `1280px` (19/19 checks passed, screenshots inspected, clean console, zero overflow; Owner 15 items, Manager 5, Sales 2, Digital Marketing 3, Operations button hidden, Present absent, `/account` clean, Dealer dock `Armchair` at `24px`/`2px`).
- [ ] Not verified on Cloud or physical devices: real signed-in Cloud sessions across all roles, live pending badge counts in Workspace, and physical phone/tablet top-bar feel.

## UX elevation, Batch 5: Home, single-focus Brand Showcase, no-blur banners, and luxury OOS (2026-12-22, zero SQL, zero new deps)
- [x] Unified Home top `surface` panel (`(home)/page.tsx`, `today-strip.tsx`, `home-actions.tsx`, `(home)/loading.tsx`): greeting `<h1>`, `UnifiedSearchField` (unclipped dropdown), and compact `TodayStrip` hairline row (`tabular-nums`, quiet `0`/`–`, `"Drafts"` on `< sm` to avoid truncation at 375px), actions cleanly beneath, two balanced columns from `1280px` up (`xl:grid-cols-2 xl:divide-x`).
- [x] Removed blurry side-fill banners across `HomeHero`, `BannerPreview`, and `catalogue-shared.ts` (`phone: 1:1`, `tablet: 3:2`, `desktop: 16:9` capped above dock): crisp full-bleed `object-cover` respecting saved `focalPosition`; dealer/marketing wide-screen footer bar kept untouched.
- [x] Re-imagined `BrandPanel` (`(home)/brand-panel.tsx`): single-focus editorial showcase showing ONE active brand/collection identity at a time (`All brands` / `VESLA` / `Wonderwud` with locally scoped `data-brand-theme`, `aspect-square` phone / `aspect-[5/4]` desktop), swipe / arrow keys / prev-next / 3-dash indicator, `Pause`/`Play` toggle, lazy per-collection slides, at most one `<video>` at a time, `prefers-reduced-motion`/data-saver compliance, and locked customer visit holding its single brand with `BrandLockBadge`. Fixed duplicate `id="hero-h"`, baseline-hugging `Explore collection` underline, and balanced locked-visit mobile footer bar.
- [x] Quiet luxury out-of-stock UX (`globals.css`, `out-of-stock-tag.tsx`, `out-of-stock-mark.tsx`, `product-card.tsx`, `dealer-card.tsx`, `product-showcase.tsx`, `colour-swatch.tsx`, `colour-availability.tsx`): alabaster desaturated veil + monochrome hairline `Out of stock` pill (zero red shadow/glow, zero dark wash/blur, corner chrome crisp at `z-20`); crystal-clear unobstructed PDP photo with ONE top-left `OutOfStockPill` on unavailable product/colour (zero `"N of M colours available"` count text, zero duplicate labels, `sr-only` polite announcement), sharpened corner-to-corner slashed swatches keeping true unblurred colour, Staff quote/shortlist hidden and Dealer cart disabled on OOS, Dealer Wishlist heart enabled on OOS.
- [x] Updated `CLAUDE.md`, `DESIGN.md`, and `docs/DEC22_UX_ELEVATION_PLAN.md` (`[x] Batch 5`).
- [x] Verified via `npx tsx scripts/check-framing.ts` (65), `npm run typecheck`, `npm run lint` (0 errors, 0 warnings), `npm run build`, and headless Chrome (temporary stand-in deleted afterwards) at `375px` / `768px` / `1024px` / `1280px` (44/44 checks, screenshots visually inspected, clean console, zero overflow).
- [ ] Not verified on Cloud or physical devices: real Cloud banner photography/videos, real signed-in staff/dealer sessions, touch swipe feel on iOS/Android, and physical tablet layouts.

## UX elevation, Batch 6: `/admin/products` gestures (2026-12-22, zero SQL, zero new deps)
- [x] Product row moved to a memoised `product-row.tsx` (with `row-stock.ts`); the row `⋯` is gone, the page header's stays.
- [x] Swipe left (`use-row-gestures.ts`, touch and pen): Hide or Restore, and Delete; axis lock, transform-only tracking, 40% or flick to settle, one row open, stock column ignored. A swipe never changes anything by itself.
- [x] Selection by long press (450ms) or the toolbar **Select**; hover / focus / right-click actions for mouse and keyboard; Escape; shared `ActionBar` and `bulk-lifecycle-dialog.tsx`.
- [x] `bulkProductLifecycle` (`manage_products`, up to 100, four at a time, per-row errors, one revalidation) sharing the single actions' code.
- [x] Media-only logins: no gesture, control or price key; a direct call to the bulk action is refused ("Your account is not allowed to do this.").
- [x] Behaviour change: Hide and Delete are now available on every published row, in stock or not (before, only out-of-stock and hidden rows had them), each still confirmed.
- [x] Verified via `npm run typecheck`, `npm run lint`, `npm run build`, and the in-app browser on a temporary stand-in (deleted afterwards) at 375 / 768 / 1024 / 1280px, including mixed bulk results for hide and delete.
- [ ] Not verified on Cloud or physical devices: real touch feel on iPhone and Android (swipe against vertical scroll, long press and the browser's own menu), real Storage clean-up on bulk delete, and a 100-product run.

## UX elevation, Batch 7: fonts (2026-12-22, zero SQL, zero new deps)
- [x] Cormorant Garamond replaced by **Marcellus** (400) and Plus Jakarta Sans by **Figtree** (400 to 700), both through `next/font/google`; `--font-display` / `--font-sans` rewired; the unused `.face-editorial` rule removed.
- [x] Display discipline: Marcellus only from 24px, always 400, no synthesised bold; smaller headings, price tiers, counters, monograms and card names moved to Figtree; ticket and quotation number titles use `page-title figures-title`.
- [x] Page titles 28px phone, 40px from 768px, line height 1.1, near-zero tracking, balanced. VESLA / Wonderwud themes keep Jost / Fraunces at their own weights and tracking.
- [x] Knock-on changes: section headings under 24px now read in Figtree on branded screens too; the two italics (staff pass designation, slideshow tagline) are gone.
- [x] Cinzel, the VESLA / Wonderwud artwork, Bodoni Moda (General) and the PDF fonts are unchanged.
- [x] Verified via `npm run typecheck`, `npm run lint`, `npm run build`, and the in-app browser on a temporary stand-in with made-up data (deleted afterwards) at 375 / 768 / 1024 / 1280px: computed face and weight on titles, Figtree's own ₹ glyph, tabular prices on product, quotation and dealer pages, no horizontal overflow. The dealer cart holds no price by design.
- [ ] Known, not caused by this batch's fonts alone: Google Fonts sometimes returns a font address Next cannot read, and `next build` / `next dev` then fails or falls back. Seen with Fraunces, Jost, Cinzel and once Figtree; one build attempt failed and the retry passed.
- [ ] Not verified on Cloud or physical devices: real signed-in sessions, iPhone and Android rendering, and every converted heading screen by screen (complaints, operations and onboarding screens were checked in code only).

## UX elevation, Batch 8: small audit fixes (2026-12-23, zero SQL, zero new deps)
- [x] A signed product photo that fails to load refreshes the page's links once (`components/photo-link-recovery.tsx`, both signed-in shells): one refresh per page per hour, none offline, none without `sessionStorage`. `useLoadMore` now takes the re-signed links, for the later "Show more" batches too.
- [x] A shared showroom tablet's push refusal (409) is remembered on that browser for a week; the quiet re-save stops asking. A tap on Enable or the Settings switch still asks, and a success clears it.
- [x] `scripts/clean-orphan-photos.ts`: lists unused files under `product-images/products/`; deletes only with `--yes`; files under 48 hours old are kept.
- [x] Verified via `npm run typecheck`, `npm run lint`, `npm run build`, a throwaway browser stand-in (recovers once, a missing file does not loop, offline does nothing, no re-save on later tabs) and the script against a fake storage service.
- [ ] Not verified on Cloud: an actually expired link, a real paired tablet, and the script's dry run on the real bucket.
- [ ] Owner: run `npx tsx scripts/clean-orphan-photos.ts` (dry run), check the list, then `--yes` if wanted; add photos for GN-CAF-CARNIVAL and GN-CAF-NIA; switch on leaked-password protection.

## Mobile-first screen elevation and outside QA pass (2026-12-23, zero SQL, zero new deps)
- [x] **Customers**: Customers / Follow-ups tabs, four-figure strip, Added chips, Filters dialog (type, GST registration, profile, town, date range), sort, new customer cards. Follow-ups: Overdue / Due today / Upcoming, the next one in full, Reschedule, Recently contacted with details in place.
- [x] **Quotations**: New quotation, search on its own row, four-figure strip, status pills, Filters (Cancelled documents, Expiring soon, date range), month groups, cards with their actions, on-screen Preview for a draft.
- [x] **Home**: New customer / New quotation / Start visit, brand tabs, a 16:9 phone banner so New arrivals shows on the first screen, Pause / Play on every auto-moving banner.
- [x] **Flows**: Add customer type cards + GST registration, shortlist drawer (colour, quantity, live subtotal) and Customer / Review steps, draft page with a pinned Preview quotation, Close visit with outcome and planned follow-up, product page with one pinned action bar.
- [x] **Reading size**: form fields 16px on phones, body and controls 14 to 16px, captions 12px or more except `micro` and photo marks; 44px targets.
- [x] Screens checked by eye at 375 x 812, 390 x 844, 768 x 1024 and 1280 x 800 against a throwaway stand-in with made-up data (deleted afterwards; Cloud never touched).
- [x] `npm run typecheck`, `npm run lint`, `npm run build`, `check-qa-fixes`, `check-loose-pieces`, `check-customer-paste`, `check-catalogue-access`.
- [ ] **Left out, needs a decision or SQL**: Institution customer type; Convert to PI (retired in 028); an approval status (Expiring soon stands in its place); a call / WhatsApp log; town, follow-up method and time as real columns.
- [ ] Known, older than this change: under heavy load some pages log a React hydration mismatch (#418) and redraw. Seen on the committed code too (10 of 36 loads, 6 of 36 with this change).
- [ ] Not verified on Cloud or physical devices: real sessions, sharing a PDF into WhatsApp, date and time pickers and the keyboard on iPhone and Android.

## Banner, "Attend customer" wording, connections and fonts (2026-12-23, zero SQL, zero new deps)
- [x] **Home banner**: brand tabs removed from the picture; swipe and drag stay within the deck; tap opens the linked product or the brand's catalogue; dots and Pause only; 16:9 on phones.
- [x] **Link to product (optional)** per slide in `/admin/products/banners` (price-free search), honoured on staff Home (brand lock) and dealer Home (allowed brands and 055 rules), with the catalogue as the fallback.
- [x] **Wording**: Start visit / Close visit / session replaced by Attend customer / Attending / Finish & follow-up on every screen.
- [x] **Quick Attend** dialog on Home; New quotation (Home and Quotations) offers the open draft, the catalogue, or a customer to choose; strip draft badge opens the draft.
- [x] **Fault fixed**: filters on Quotations, Customers and Complaints sometimes loaded without appearing (`Nudge` in `nav-progress.tsx`): 0 stuck in 68 changes after the fix.
- [x] **Fonts**: every drawn face checked at 375, 390 and 768px, no fallback font; General title drawn in its real bold, drawer titles in Marcellus, small tags raised to 12px, a cut-off touch area on Follow-ups.
- [x] Clicked through at 390 x 844 and 768 x 1024, screens checked at 375, 390, 768 and 1280px on a throwaway stand-in with made-up data (deleted afterwards; Cloud never touched).
- [x] `npm run typecheck`, `npm run lint`, `npm run build`, `check-qa-fixes`, `check-loose-pieces`, `check-customer-paste`, `check-catalogue-access`, `check-framing`, `check-photo-edit`.
- [ ] Not verified on Cloud or physical devices: real sessions, swiping on iPhone and Android, a product link on a real banner.

## Outside-audit upgrade across all 13 roles (2026-12-23, zero SQL, zero new deps)
Driven by six outside review reports. Details per track are in `CLAUDE.md` (Outside-audit upgrade) and `DESIGN.md`.
- [x] **Track 1, foundations**: one bottom bar on focused screens (dock steps aside), titles without entrance effects, one select, date field and scroll rail, quiet pills and trays, waiting buttons with readable contrast, stable colour order (in stock first), no edge stripes on ID and partner cards.
- [x] **Track 2, sign-in doors**: one frame for all four, help behind a toggle, cross-links between staff, Operations and partner doors, nothing that names the owner door.
- [x] **Track 3, showroom**: Home, search, Bell (red only for what needs an answer), More, catalogue header, Price: Retail / Dealer, product page with a two-column tablet layout.
- [x] **Track 4, selling**: Customers and Follow-ups, Add customer, Quotations, the blocked draft fixed with Change colour and Add product, complaint stages in everyday words, Scan.
- [x] **Track 5, consoles**: owner's morning summary, Pending in two groups, Your team, Staff, Products, Edit product, bulk sheet in three steps, Home banners, made-to-order colours, Staff photos, Dealers, Devices, QR stickers, Sales performance, Expo leads, Admin hub with live facts, Settings groups.
- [x] **Track 6, marketing and Operations**: media work card, masked staff mobiles, one count for Home, Tasks and Bell (`loadOpsWork`), work first on Operations Home, driver screens with the camera closed until asked.
- [x] **Final checks** (together with 061 and 062 in the working tree): typecheck, lint and a production build pass, the six rule scripts pass, 231 page and data responses for Digital Marketing and the 8 Operations roles carry no price, and nothing but the owner's own door names it. Checked on sample data only.
- [ ] **Needs a decision**: a dispatcher cannot be told that a repair has moved on to Accounts. Their login may not read other teams' tasks, so the row says "Repair handled by Service" until the ticket closes. It needs one more field from `ops_list_tasks` (SQL).
- [ ] Not verified on Cloud or physical devices: real sessions, camera and push on iPhone and Android.

## Permanent 5–6+ Year Staff ID Card QR Architecture & Digital Marketing Print Pack (2026-12-23, migration 061)
- [x] **Migration `061_permanent_staff_cards.sql`** (mirrored verbatim into `001` / `002`, `cloud:sql` regenerated): `staff_cards` registry, `staff_card_print_exports` audit log, `allow_media_print_card_details` setting (default `false`), Owner lifecycle RPCs, Owner-only `rotate_id_card_token`, `get_public_staff_card` registry check (still zero `profile_id`), `get_staff_card_redirect`, and scoped `list_staff_for_card_print()`.
- [x] **QR & Origin Safety**: `getPermanentCardOrigin()` fails closed on non-HTTPS / localhost / LAN / tunnel / preview domains; `id-card.ts` refuses missing tokens (no `employee_code` fallback); `card-qr.ts` matches `(?:id|I)`, adds `cardQrSvg()`, and never stamps the INDFURN emblem onto Vinmore cards when `qr-emblem-vinmore.png` is missing.
- [x] **Owner Controls (`/admin/cards`, `/admin/employees`, `/team`)**: dedicated `/admin/cards` console (Pause/Resume, Restore, Reassign, Lost/Stolen Replace with Staff ID typing confirmation, Advanced batch/redirect/JSON drawer, Export Audit Log); removed `Regenerate QR` from `/team`; added atomic `changeEmployeeCode` updating both Auth email and profile without changing the printed QR.
- [x] **Digital Marketing Print Export Studio (`/admin/staff-media`)**: Company/Dept/Photo/Active-only filters, Bulk PVC PDF (CR80 Horizontal Front, Horizontal Front & Back, Vertical Front & Back, 3 mm bleed + crop marks, `600×750` portrait), browser-side Designer `.zip` Pack (`fflate`, `manifest.csv` UTF-8 BOM + formula-safe, `qr_svg/`, `qr_png_2048/`, `photos/`, optional `barcodes_svg/` and `manifest.xlsx`), hidden phone protection, Owner toggle in `/account#company`, and emergency print policy selector (`opted_in` / `all` / `hide`).
- [x] **Dual QR Style (`With company logo` | `No logo · Cleaner & larger dots`), 2048px Exports & QR Login Hardening (2026-12-23, zero new SQL, zero new deps)**:
  - `card-qr.ts` supports `style: 'logo'` (V6, ECC `H`, `41×41`, `0.91` dots, brand emblem with zero Vinmore→INDFURN fallback) and `style: 'plain'` (V4, ECC `M`, `33×33`, `0.9` dots, no center cutout — ~24.2% larger printed modules for 5–6+ year durability) with the identical `HTTPS://CATALOGUE.INDFURN.IN/I/<48-HEX>` payload.
  - Shared `QrStylePicker` wired into `/admin/staff-media` (`PrintExportDialog` for both Bulk PVC PDF & Designer Pack `.zip`, plus `StaffMediaSheet`), `/admin/employees` (bulk print for ID cards & permanent QR labels + per-row `CardPreview` & PDF), and `/team` (bulk Team PDF dialog + per-member `CardPreview` & PDF). Upgraded Designer Pack PNGs to exact `2048 × 2048 px` (`qr_png_2048/`), added `qr_style` column to `manifest.csv`/`.xlsx`, updated `README_PRINT_SPECS.txt`, and recorded `qr_<style>` in export audit `layout`.
  - Extracted pure `resolveEmployeeLookup` (`src/lib/auth/employee-lookup.ts`): `/api/auth/employee-lookup` now strictly enforces `public.staff_cards.status = 'ACTIVE'` (rejecting `PAUSED`/`REVOKED`/missing rows with identical `{ found: false }`) and resolves dynamically by `profile_id` across renamed Staff IDs, restores, and reassignments. Wired `portal="ops"` on `/ops/login`. Stealth preserved on `/owner/login` and `/I/<TOKEN>`.
  - Verified 24 random tokens × both styles (INDFURN + Vinmore) with ZXing across SVG, exact `2048×2048` PNG, downscaled 180px+blur, and CR80 300 dpi vector PDF (100% pass), plus `parseStaffScan`, `resolveEmployeeLookup` (`staff` + `ops`), and stealth assertions.
- [ ] **Pending Owner inputs before mass print**: supply INDFURN & Vinmore office addresses in `src/lib/entities.ts` (currently `null`); add `public/icons/qr-emblem-vinmore.png` (`512×512` black transparent PNG); verify 1 physical PVC sample card each (INDFURN & Vinmore). Migration `061` is applied on Cloud.

## Performance & Mobile Speed Optimization (2026-12-23, migration 062, zero new deps)
- [x] **Hero video mobile guard & egress wins**: `home-hero.tsx` defaults to poster-only on mobile/touch viewports and when `navigator.connection` is unavailable (e.g. iOS Safari), with a subtle `Play video` tap control (`glass-scrim`, `data-hero-control`). Staff Home loads only the active hero pool initially and fetches other collections on demand via `loadHeroSlides` (`BrandPanel`). Signed URL cache tuned (`product-images`/`hero-videos`/`product-files` `12h/9h`, `staff-avatars`/`complaint-media` `4h/3h`). Added `cacheControl: '31536000'` to `staff-photo.ts`, `complaints/upload.ts`, and `pending/actions.ts`.
- [x] **Request caching & polling**: wrapped `createClient()` (`src/lib/supabase/server.ts`) and `ownIdsInWindow` (`src/lib/customers.ts`) in `React.cache()`; added `src/lib/global-cache.ts` (`sharedOutsideRender` via `workUnitAsyncStorage.exit`) for `pending.ts` `sharedNumber()`, `hero_banners` (`revalidateTag('hero-banners')`), and `loose_piece_rule` (`revalidateTag('loose-piece-rule')`); raised `PendingCountProvider` poll interval from `60s` → `180s`.
- [x] **14 missing `loading.tsx` skeletons + prefetch guard**: added `ProductDetailSkeleton` and skeletons for all 14 dynamic `[id]`/`[sku]`/`[token]` routes, and defaulted `prefetch = false` on `ProductCard` and `DealerProductCard` in the same change to prevent catalogue prefetch storms.
- [x] **Streaming, image hints & query trims**: streamed `MediaWork` on Home, `OverviewSection` on `/pending`, and `DealerBellSeed` on `/dealer`; added `fetchPriority="high"` on LCP product images and `loading="lazy" decoding="async"` on small thumbnails; stopped upfront signing of hidden variant thumbs on `/admin/products` (lazy `loadVariantThumbs` on `StockOverlay`) and cover thumbs beyond the first 40 on `/admin/qr-studio` (lazy `getQrStudioThumbs`); skipped `listDealerBranding()` on `/admin/staff-media` Staff tab via cached `logoCount`; trimmed `listAdminProducts()` and `order_items` `select('*')`; parallelized `listOrders` chunk reads and `orders/page.tsx` `openDraftSummary`.
- [x] **Migration `062_performance_indexes_and_rpcs.sql`** (mirrored verbatim into `001` / `002`, `cloud:sql` regenerated): 8 composite/partial indexes + 9 `SECURITY INVOKER` RPCs wired with graceful pre-`062` fallbacks (`catalogue_colours`, `dealer_catalogue_colours`, `dealer_catalogue_categories`, `dealer_brand_counts`, `catalogue_letters`, `dealer_catalogue_letters`, `order_status_counts`, `customer_pill_counts`, `count_products_missing_details`).
- [x] `062_performance_indexes_and_rpcs.sql` applied on Cloud with an all-green check row (2026-12-24).
- [ ] Verify Supabase Auth Signing Keys use ES256 and DB region is `ap-south-1`. (Small photos: built and switched off, see Batch 0.)

### Pre-launch Batch 0: corrections to the work above (2026-12-24, 062 amended before its first paste)
- [x] **062**: `customer_pill_counts` repeats the 048 own-customer rule; the missing-details count reads a field under any capitalisation, as its list does; the check row gains `own_scope_expect_true`. Mirrors in `001` / `002` and the Cloud bundle regenerated.
- [x] **Shared settings**: a missing or unreadable row is never cached (one person without the right used to blank the Home banner, or reset the loose-piece percentage to 5 on screen, for everybody for 5 minutes). A failed banner read no longer takes Home down.
- [x] **Filters**: Colour, A to Z and the missing-details badge fall back to the older read on any failure instead of vanishing or raising an error.
- [x] **Home banner**: changing collection keeps the current picture until the new one is ready and says so when it cannot be loaded; Pause stays on a video slide that waits for a tap; attending a customer from Home shows that customer's deck.
- [x] **Search suggestions**: exact code, then name starts with it, then in stock, then newest (staff and dealer), picked from up to 100 matches.
- [x] **Lists**: an older spelling of the stock field is read again on `/admin/products`; `/admin/qr-studio` loads every cover shown and retries a failed lot; a colour photo that failed to load is asked for again.
- [x] **Small list photos**: `SUPABASE_IMAGE_TRANSFORMS` (was `SMALL_PRODUCT_PHOTOS`), off. Batch 4 (after the Pro plan): switch on, compare 400 and 480 px on a phone.

### Pre-launch Batch 1: trust, complaints, Bell, ID cards and privacy (2026-12-24, migration 063)
- [x] **063**: a watch-only task closes when the real work ends (the CMP-2026-0003 Dispatch row is repaired; its credit note row is left as it is); tickets return registered date, approver, teams still working and Service phone numbers; a repeat alert replaces the earlier unread one and a work alert is read once the work is done; dealer approval lists return GSTIN, town and address. Mirrored into `001` / `002`, Cloud bundle regenerated.
- [x] **Complaints and Operations**: a warning on a chargeable decision with a credit note; confirmations before Record credit note, Mark complete and triage Confirm; registered, approved and task dates named; "All open" instead of a second open count; "No tasks for you today" for Production and Support; address, map and Call Service on a dispatch ticket.
- [x] **Bell**: date and time on every alert, identical alerts shown once, new notification badge (INDFURN emblem).
- [x] **ID cards and print**: plain words on the card page and print dialog, errors shown inside the open dialog, cancelled and switched-off cards listed as Cancelled, the cancelled-card scan warning on Admin, "65 active staff, 2 owners" on owner screens only, print button in a bottom bar, My QR says when the phone number is hidden.
- [x] Owner: 063 applied on Supabase Cloud; all 7 check columns matched (`0 / 0 / 4 / true / 0 / false / true`), 2026-12-24.
- [x] **Close complaint** asks for confirmation first.
- [ ] After 063, live: take one chargeable repair and one return through every role; check the Bell for Dispatch, Accounts and Warehouse.
- [ ] Not done here: photos and voice note on the dispatch ticket (Operations has no access to complaint media); the dealer approval screens showed no GSTIN or address (done in Batch 3).

### Pre-launch Batch 2: product, search, catalogue, editing, banners, QR (2026-12-24, no SQL)
- [x] Video starts on the first tap, with the poster showing until it plays.
- [x] Product page skeleton matches the real spacing; codes break at hyphens, not mid-word.
- [x] "Measurements coming soon" has a call button (staff: office; dealers: WhatsApp and salesperson).
- [x] Colour dots never show a blank or an unchosen default brown.
- [x] Search results ranked and names shown on two lines; Wonderwud header no longer collides.
- [x] Phone product list has more room for names beside the A to Z rail; Restore wording.
- [x] Edit product: labelled colour boxes, clearer extra price button, "Unsaved changes" note.
- [x] Banners: the Add tile is first on a phone. QR Studio: simpler button, copies box can be cleared.
- [ ] Check on a phone: video first tap, Wonderwud header at 375px, product list, edit product colour boxes.

### Pre-launch Batch 3: selling flow, Pending, doors, wording, owner screens (2026-12-24, no SQL)
- [x] A follow-up needs a reason (one-tap suggestions); Reschedule on the customer page.
- [x] "Finalise draft" on existing drafts; "Prepared by" / "Quoted by"; "Prices have changed", "Needs attention" and a missing GST number link to the fix.
- [x] One rule for missing customer details (the count and the badge agree); phone filter pills no longer slide under the sort button.
- [x] Register complaint button in a bottom bar. `/customers/new` mobile was already `type="tel"`.
- [x] Pending: missing details split into Photo, Minimum order, Packing and Availability; dealer approval cards show town, GSTIN, address and brands; staff photo rows and logo subtitle fixed.
- [x] Retry camera while the scanner is slow to start; softer dealer door; neutral help on the owner door.
- [x] Dealer: cart actions in one bottom bar on phones, mobile number formatted on Account, scroll hint on Home categories.
- [x] Expo leads lists only customers with an Expo visit (counts, dates and event tags too); Scoreboard has This week (Monday to today, against the same days last week); Demand has Call and WhatsApp for the owner and dealer approvers.
- [ ] Check on a phone: dealer cart bar, scanner Retry, Demand buttons, Scoreboard pills, follow-up reason.
- [ ] Not done: a salesperson without dealer approval rights has no Call button on Demand (they cannot read a firm's phone without new SQL).
- [ ] Expo leads counts only visits saved as Expo: a walk-up entered on the full customer form saves as Showroom unless the channel is Expo.

### Catalogue brand strip and US test data (2026-12-24, no SQL)
- [x] `/catalogue` with no brand picked: VESLA / Wonderwud / General picture strip (hidden under a filter, visit or Present mode).
- [x] `scripts/seed-us-test-data.ts`: old QA-* rows removed from Cloud, US-style test set added.
- [ ] Check on a phone and tablet: brand strip crop and first product row.
- [ ] Before go-live: `npx tsx scripts/seed-us-test-data.ts --remove --yes`.

### 3D viewer and "View in your room" (2026-12-24, migration 064; simplified native AR 2026-12-25, zero SQL)
- [x] Migration 064: model columns, two read views, storage folder and file types, mirrored in 001 / 002.
- [x] View in 3D on staff and dealer product pages; viewer with reset, auto-spin, size, room view and a QR code on computers.
- [x] 3D model upload for managers and Digital Marketing, with a preview, real size, Floor / Wall and an optional iPhone file.
- [x] `064_product_3d_ar_models.sql` applied on Cloud, every value in its check row as expected (confirmed by the owner, 2026-12-24).
- [x] `npm run dealer:probe` with test dealer DL9001: every check passes (2026-12-24).
- [x] **Simplified 360° Studio + Native Real AR (2026-12-25, zero SQL, zero new deps)**:
  - Removed the fake Three.js-over-`<video>` Room Camera Studio (`components/ar/*`, `lib/ar/*`, `types/three-studio.d.ts`, `scripts/check-ar-studio.ts`, `.studio-range` CSS) and all watermarks / `Ref ·` overlays from the 3D/AR modal.
  - Fixed native real AR in `product-3d-viewer.tsx`: `ar-modes="scene-viewer quick-look webxr"` (Google Scene Viewer first on Android for ARCore Depth + Instant Placement + native Photo/Video capture; Apple AR Quick Look on iPhone; WebXR fallback), `ar-scale="auto"` (smooth auto-fit + pinch-resize/move/rotate in small rooms; `ios-src` never appends `#allowsContentScaling=0`), `poster`, `touch-action="pan-y"`, `interaction-prompt="auto"`, and `auto-rotate-delay="1200"`.
  - Restored ultra-minimal `product-3d-modal.tsx`: clean top bar (Product Name + optional dimensions + single 44×44px Close button), clean 3D stage, and calm bottom bar (`Reset view` + `Auto-spin` icon controls on left, single **`View in your room`** pill CTA on right, or quiet **`View in your room on phone`** QR fallback when `canActivateAR` is false).
- [x] **"View in your room" did nothing on Android phones (2026-12-25, zero SQL, zero new deps)**: the button handed over to Google Scene Viewer first, and that app has closed itself at once since late October 2026 without telling the page. Android now opens the camera inside the page (WebXR), iPhone keeps Apple Quick Look, and a phone that cannot open it gets a card that says why, with Copy link or Reload page.
  - New `lib/ar-launch.ts` and `scripts/check-ar-config.ts` (53 checks). The modal has one button at every size, a dimensions pill, a thin progress line and `Opening AR camera…`.
- [x] **Photo button inside the Android room view (2026-12-25, zero SQL, zero new deps)**: once the piece stands, one shutter saves the real room with the furniture in it (preview, Save to gallery, Share, Take another). Asked for as an optional extra, on Chrome 150 and later only, and read on one frame per tap, so opening and moving are as before; other phones get the screenshot help. `check-ar-config.ts` now has 94 checks. Tried on a pretend Android phone (390 x 844): the photo equals the screen, and refused, black, failing, lost and crashed cases all keep the room view open.
- [ ] Real Android phone: open the room, place, tap the shutter, check the photo shows room and furniture, Save to gallery, find it in the Gallery, Share to WhatsApp (does the room view stay open?), take a second one, close and open again. On a Samsung with Chrome 150 or later too.
- [ ] Real-phone pass once pushed: Android Chrome, the installed Android app and iPhone Safari (first tap opens the camera, move, turn, pinch, close, open again; decline the camera once to see the card).

### V3 Polish — Batches A, B (Migration 065), and C (2026-12-24)
- [x] **Batch A (`3d18430`, zero SQL):** selling flow, quotations (GST state confirmation, missing bank notice, PDF bank details, Valid until), customers (grouped follow-ups, Add follow-up modal, GSTIN for unregistered dealers, Clear all, unified `"Incomplete profile"`), catalogue (`"Available to order"`, available-first search), and sign-in doors (inline password prompt preserving typed ID).
- [x] **Batch B (`5bbdf96`, Migration `065`):** complaints, Operations tasks/returns/pickups, Pending counts, Bell alert resolution (`user_notifications.resolved_at`), `RelativeTime` (`components/relative-time.tsx`), `lib/ops/maps.ts`, mirrored in `001`/`002` and `supabase/cloud_setup/*`.
- [x] **Migration `065_alert_resolution_and_ops_facts.sql` applied on Supabase Cloud:** all 8 check-row columns matched (`1 / 0 / 0 / false / 4 / 0 / false / true`, 2026-12-24).
- [x] **Batch C (Owner, Marketing, ID Cards — zero SQL):**
  - `/admin/cards`: compact combined Vinmore emblem + print-permission strip, crisp 1-line Vinmore warning naming affected cards + `"Print without logo"` way out, horizontal `ScrollRail` status filters, mobile `⋯` on name line clearing the dock on `375×812`, `768×1024` right-rail lock for `Pause` + `⋯`, and `RelativeScanTime` fixing React hydration `#418`.
  - Inactive-scan alert wording clarified to `"A card that was not active when scanned"` / `"Inactive when scanned"` on `/admin` and `CardScansSheet`.
  - `/account`: full-screen phone `Profile & ID card` modal (`"Your details"` for Owner), compact scaled `Credential` fitting barcode + flip button above the fold on `375×812`, `ORGANISATION` cell spacing fixed, `Save number` shown only after edit, and `pb-32` Owner Settings `Sign out` dock clearance.
  - `/admin/products`: viewport-bounded A–Z jump rail clearing the floating dock from scroll `0`, Brand-first row line 2 (never clipped by long codes on `375px`), `"Save without photos"`, disabled `"Send for approval"` until a photo is added, and explicit total/live/hidden photo count scope.
  - `/admin/scoreboard` & `lib/scoreboard.ts`: `"This month"` (batched daily calls, skipping prior-period comparison), `"N pieces quoted"`, and standardized `"quotations"`.
  - `/admin/leads`: Call (`telHref`) and WhatsApp (`whatsappHref`) buttons, IST dates (`lib/ist-date.ts`), formatted phones (`formatMobile`), and unified `"Incomplete profile"`.
  - `/admin/employees`: separate `Owners` section above `"Reports to you"` (Owner screen only; 100% owner stealth preserved everywhere else).
  - `/admin/staff-media`: Owner `"Add staff"` (`/admin/employees?add=1`, reserving `"New staff request"` for non-owners), full-width mobile selects avoiding `"All departmen..."` truncation, `"All"` photo filter label, and unified `<Printer />` icon.
  - `/admin/products/banners`: linked product thumbnail + name on slide card (price-free views) and highlighted active `Photo position` (`Top | Centre | Bottom`) preset.
  - `/admin`, `lib/nav.ts`, `/demand`: distinct icons for `Permanent ID cards` (`idcard`) vs `Staff photos & IDs` (`account`/`UserRound`), Demand subtitle `"N saves of M products from K dealers"`, and unified `telHref`/phone formatting.

### AI assistant access: read-only MCP server (2026-12-24, migration 066)
- [x] `/api/mcp`: hashed access keys, two scopes, 4 catalogue tools, 4 owner briefings, the supplier PDF prompt. Read-only, price-free.
- [x] Migration 066: key table, owner-only policies, nine service-only functions, `visual_tags`, mirrored in 001 / 002.
- [x] `/admin/ai-access`: create, copy once, setup steps, revoke.
- [x] `scripts/check-mcp.ts` and docs.
- [x] `066_mcp_read_only_tokens.sql` applied on Supabase Cloud: all 10 check-row columns matched (confirmed by the owner, 2026-12-24).
- [ ] After deploy: create a key, connect Claude, run one real supplier PDF, then revoke a test key and see it stop.

### AI assistant access V2: managers, ChatGPT, activity log (2026-12-24, migration 067)
- [x] Managers ask for access in Settings, the owner approves, the manager opens their own key once. Warehouse is held to the catalogue and stock check in the app and in Postgres.
- [x] Owner page in three tabs: Keys, Requests, Activity; the waiting count on the Admin page.
- [x] 9 read-only tools (new: catalogue health), browsing by category in plain or Chinese words, two photo angles, one-hour photo links, two ready prompts.
- [x] ChatGPT sign-in instead of the planned REST bridge (Custom GPTs with actions are retired).
- [x] Setup steps for Claude, ChatGPT and others in plain words; `scripts/check-mcp.ts` extended; docs.
- [x] Migration `067` applied on Cloud (2026-12-24); every column of the check row matched.
- [ ] After deploy: request → approve → activate with a manager login, connect Claude and ChatGPT, read both in Activity, then revoke.

### Page speed (2026-12-24, no SQL)
- [x] Upload tools and the slideshow's form checker are out of every first load; `scripts/check-bundle.ts` holds it.
- [x] Early connection to the photo server; brand tiles at low priority; the other Home banner slides wait for the first.
- [x] Side-by-side reads on dealer pages, quotation, customer, Pending, staff photos and Operations task pages.
- [x] Smaller photo copies for lists, order lines, brand tiles and Home banners behind `SUPABASE_IMAGE_TRANSFORMS`, off; `scripts/check-image-presets.ts`.
- [ ] Supabase Pro: change compute from Nano to Micro, decide on the Spend Cap, switch on leaked password protection.
- [ ] Then Storage > Settings > Enable Image Transformations, set `SUPABASE_IMAGE_TRANSFORMS=true` on a Vercel preview, compare 400 and 480 px on a phone, then production.

### Tap speed, Batch A (2026-12-25, no SQL)
- [x] Customers, Quotations and Pending show their skeleton, with the real title, as soon as the dock tab is tapped.
- [x] Product tiles fetch the empty product skeleton as the finger goes down; a scroll sends nothing and the page never runs early.
- [x] Pending overview no longer holds its list back behind a second skeleton. The planned streaming of the other lists was dropped after timing it: lists would arrive up to 200 ms later.
- [ ] After deploy: on a phone, tap through the dock and a product as owner, sales and dealer; check Back, Show more and a refused page.
- [ ] A day after deploy: compare the log timings with the audit, then Batch B (wake-up call, middleware permission read, photo link signing).

### Tap speed, Batch B (2026-12-25, no SQL)
- [x] Wake-up call: returning to the app after 25 s or more sends one silent, empty, read-only request that wakes Supabase Auth and the database API before the first tap. Works in Present mode too.
- [x] Middleware reads a person's role once per 30 s on Admin, Team, Demand, Operations and AI access; refusals are never kept, and every page still checks live.
- [x] Small photo links are signed 24 at a time, and the next window's links are signed in the background before the changeover.
- [x] `scripts/check-speed-b.ts`.
- [ ] A day after deploy: repeat the idle log query (`getUser` / `my_profile` by seconds of quiet before the call) and compare with 18 / 34 ms warm and 224 / 304 ms after 25 to 60 s.

### Promotions (Clearance / Promo Area) Catalogue & Atomic Live Stock (2026-12-25, migration 068)
- [x] `068_promotions_catalogue_and_stock.sql` (+ verbatim `001`/`002` mirrors & regenerated `supabase/cloud_setup/`): non-destructive `is_promo` / `promo_display_floor` / `promo_stock` / `order_items.promo_reserved_qty`, partial `orders_quotes_open_draft_idx`, append-only `promo_stock_ledger`, strict Owner + Manager(`manage_products`) gate (`app.can_manage_promotions()`), staff-only price-free `promo_in_draft_counts()`, row-locked `FOR UPDATE` reservation/admin RPCs, draft/cancel/cascade-delete triggers, strict pool isolation on all views & RPCs, dealer privacy (`promo_in_stock` only by default), and dealer auto-hide sold-out in `dealer_promo_*` & `my_dealer_catalogue_shape()`.
- [x] Order lifecycle integration (`orders.ts`, `orders/actions.ts`, `order-lines.tsx`): immediate atomic reservation on add/qty change, automatic release on qty drop/remove/colour swap/cancel, self-reservation-safe quote validation, and clamped promo quantity steppers.
- [x] Completely separate Promotions catalogue pages (`/promotions` & `/dealer/promotions` + `loading.tsx`), pure 3-brand regular `/catalogue` & `/dealer/catalogue` (zero Promotions inside `BrandSwitcher` / `CatalogueBrandStrip`; legacy `?brand=promotions` redirects), 3 separated discovery points (`More` menu + Dealer top-bar `DealerPromoNavLink`, standalone `PromoEntryBanner`, Home banners routing to `/promotions` & `/dealer/promotions`), staff-only `· N in drafts` on product pages, dealer auto-hide sold-out + clean sold-out cart block, active customer visit access, Present mode locking to `/promotions`, and focus/visibility `PromoStockRefresher`.
- [x] Dedicated Manager & Owner stock workspace **`/admin/promotions`** ("Promotions & stock", strictly gated to `super_admin` + `manager` with `manage_products` in `middleware.ts`, `nav.ts`, page guard, actions, and SQL): 4-cell hairline KPI filter strip (`Models`, `Pieces left`, `In drafts`, `Sold out`), 1-tap `+ Add from catalogue` single/multi-select modal with per-colour stock inputs, inline per-colour `− [ qty ] +` steppers with instant `Save stock`, Event Day (`draft`) vs Post-Event (`issued`) campaign Settings dialog, and reverse-chronological Stock Activity ledger sheet. Decluttered `/admin/products` to a single quiet link + quick `Move to Promotions` row action.
- [x] Bulk clearance sheet CLI importer (`scripts/import-promo-stock.ts`, `npm run import:promo`, `--dry-run` default + `--apply`) and expanded offline verification suite (`scripts/check-promo-stock.ts`).
- [ ] Paste `supabase/migrations/068_promotions_catalogue_and_stock.sql` in Supabase Cloud SQL Editor and verify the check row.
- [ ] Run `npx tsx scripts/import-promo-stock.ts --file <54-item-sheet.xlsx> --dry-run` to review matches, then `--apply`.

### Live Password Strength, Common-Password Guard & Inline Reset Feedback (2026-12-25, zero SQL, zero new deps)
- [x] Shared pure client+server module `src/lib/auth/password-strength.ts` (`evaluatePasswordStrength`, `isCommonPassword`, `formatAuthPasswordError`, `suggestTemporaryPassword`) with `src/lib/auth/password-reset.ts` delegating Auth error mapping and suggestion generation to the single source of truth.
- [x] Luxury-minimal `PasswordStrengthMeter` (`src/components/ui/password-strength-meter.tsx`) wired onto every password-setting screen: `/change-password`, staff `/account` & dealer `/dealer/account` (`OwnPasswordForm`), `/dealer/activate`, Manager `/team` & Owner `/admin/employees` (Add & Reset), retired-staff activation, and `/pending` staff approvals. All four sign-in doors (`/login`, `/ops/login`, `/owner/login`, `/dealer/login`) kept strictly untouched.
- [x] Inline `<form>` `ResetPasswordBox` (`src/components/staff/reset-password-box.tsx`) upgraded with `Suggest`, live `PasswordStrengthMeter`, inline `<Field error>` directly under the control, `Reset` / `Set password` spinner, and inline confirmation bar with 1-tap `Copy` + dismiss.
- [x] Surfaced formal Supabase Auth password errors (`weak_password` / leaked, `same_password`, `user_not_found`, safe fallback + server-side logging) and outer-whitespace trimming across all 6 (+1) server actions (`team/actions.ts`, `admin/employees/actions.ts`, `change-password/actions.ts`, `account/actions.ts`, `dealer-app/dealer/actions.ts`, `dealer-public/dealer/actions.ts`, `pending/actions.ts`), keeping `gate()`, `loadMember()`, `must_change_password`, `clearFailures()`, and all role/RLS guards intact.
- [x] Hardened `scripts/reset-staff-passwords.ts`: removed the `'pass@123'` default, required `--password <value>` or `--random` (`suggestTemporaryPassword()`), rejected common passwords before touching Cloud, and added clear hints on Supabase Auth weak-password rejections.
- [x] Verified offline: `scripts/check-password-strength.ts` (5/5), `scripts/check-password-reset.ts` (4/4), `npm run typecheck`, `npm run lint`, `npm run build`, CLI guard checks, and responsive visual renders (`375px`, `768px`, `1280px`).
- [ ] Live phone spot-check after deploy: type `pass@123` on `/team` and `/change-password`, test `Suggest` → `Reset` → `Copy`, and confirm Supabase Cloud accepts suggested passwords.

### Fonts kept in the project (2026-12-25, zero SQL, zero new deps)
- [x] Figtree, Marcellus, Cinzel, Fraunces and Bodoni Moda load from `src/app/fonts` through `next/font/local`, like Jost: `npm run build` no longer asks Google Fonts, whose answer sometimes held addresses Next cannot read. Same files, weights and look; the `-ext` fonts carry accents and ₹.

### Wave 1: selling screens on phone and tablet (2026-12-26, zero SQL, zero new deps)
- [x] Shell: one floating bar at a time, shortlist count in the top bar, dock shape and current tab, lighter watermark that stays off buttons and totals, "Install INDFURN app" for Sales.
- [x] Home and search: shorter banner, no helper line, tablet two-column top, New arrivals follow the brand, search pictures appear, greeting steps aside while searching on a phone.
- [x] Catalogue and Promotions: one Filter row, 60 / 96px brand strip, Promotions tile and pill per brand, colour names and families, no Ref text on staff tiles (the photo mark stays).
- [x] Product page: tighter spacing, sizes from the 3D model, light full-screen photos. AR code path unchanged.
- [x] Customers, quotations, complaints: compact cards, two columns on tablet, summary straight after the lines, two-decimal rupees, dialogs with pinned footers.
- [x] Checked with made-up data on a production build at both sizes: no sideways scroll, one bottom bar, no control under 44px on the screens opened. All pure checks, typecheck, lint and build exit 0.
- [ ] Real phone: open "View in your room" and take a photo (no desktop browser can prove this).
- [ ] React #418 (hydration): looked for again in Wave 2, not reproduced (see below).
- [ ] Owner: say what the colour codes RDB and WB mean.

### Wave 2: Manager and Operations screens on phone and tablet (2026-12-26, zero SQL, zero new deps)
- [x] Promotions & stock: `Add` + `⋯`, one 4-figure strip, search and filter rail, `BrandMark`, codes on every colour, two columns on tablet.
- [x] Products: one toolbar row (Filters beside Search), scrolling status rail, amber partial-stock switch, full codes, A–Z rail from 1024px only.
- [x] Dealers: two-badge cards with `⋯`, `90000 80010` phones, two columns on tablet, flatter seat requests.
- [x] Team and Pending: cards in two columns on tablet, empty queues fold into links, calmer approval cards.
- [x] Operations: no buttons that repeat the dock, two columns on tablet (home, tasks, driver pickups), aligned pickup card, typed pickup code above the dock.
- [x] Checked on a production build against a stand-in with made-up data (deleted afterwards; Cloud never touched) at 390 x 844 and 768 x 1024: no sideways scroll, no control under 44px on the screens measured, no price on any Operations screen. AR, promotions, password, catalogue-access and bundle checks, typecheck and build exit 0; lint has no errors (one warning inside `ui-audit-captures/`).
- [ ] React #418: not reproduced in more than 250 loads on the production build (manager and warehouse screens, slowed processor, slow network without cache, slow and uneven database answers), so nothing was changed for it. Unproven candidates for Wave 3, each a date formatted without `timeZone` (server and browser can disagree): `src/components/returning-visitor-card.tsx:11`, `src/components/passkey-manager.tsx:13`, `src/components/gst-health-card.tsx:112`; and `src/lib/promo-shared.ts` (`promoCampaignStatus` defaults to `Date.now()`). Next step if it returns: note the page and whether the message says `text` or `HTML`.
- [ ] Not verified on a real phone or tablet, or with real Cloud data.

### Catalogue for every Operations login (2026-12-26, zero SQL, zero new deps)
- [x] Drivers had no link to the catalogue: their dock is now Pickups, Catalogue, Scan, Settings, with the price-free search and Promotions under More. The other Operations teams already had the tab.
- [x] "Browse catalogue" is locked on for every internal login, on screen and on save. No SQL: no Cloud account had it off.
- [x] `scripts/check-staff-catalogue.ts` covers all eight Operations sub-roles. AR, promotions, password, MCP, speed, QA and bundle checks, typecheck and build exit 0; lint has no errors (one warning inside `ui-audit-captures/`).
- [ ] Sign in as a warehouse and a driver login after deploy (not tried signed in).
