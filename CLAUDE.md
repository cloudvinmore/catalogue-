# INDFURN Smart Catalogue

Internal showroom/expo catalogue, customer profiling and Quotation/PI app for INDFURN (B2B furniture, Kerala).
Phase 1 (internal staff only) must ship before **2026-12-10**. Full spec: `docs/PRD.md`. Progress: `docs/TASKS.md`.
Schema reference: `docs/DB_SCHEMA.md`. Update TASKS.md (`- [x]`) as work lands.

## Dev workflow: Supabase Cloud first (since 2026-12-04)
- We moved from the local stand-in (`dev:local`: PGlite + Auth/REST/Storage shim + Next.js) to the **Supabase Cloud** project, because running all three locally exhausted the PC's RAM and froze it.
- **Never start `npm run dev:local`, `local:supabase`, `local:reset`, `local:smoke` or any PGlite process unless the user asks for it in that session.** That includes "just to test SQL".
  `dev:local` also rewrites `.env.local` with local values (the cloud one is kept as `.env.local.backup*`), which would point the app away from Cloud.
- Use `npm run dev` (`scripts/dev-cloud.ts`: Next.js with Turbopack, then prints the addresses and active staff IDs; `dev:webpack` is the plain fallback) against the Cloud credentials in `.env.local`. Check code with `npm run typecheck` and `npm run lint`; both start no database.
- SQL changes: add the migration as before, run `npm run cloud:sql` (plain file work, no DB) to regenerate `supabase/cloud_setup/`, and have the user paste it in the Cloud SQL Editor. Without PGlite there is no automatic SQL test: read the SQL carefully (enum values compared as text, everything idempotent, nothing that needs ownership of `storage.*` / `auth.*`).
- Data comes in through the real tools, never raw SQL inserts: `npm run create-admin` (owner), `npm run import:staff` (roster Excel), `/admin/products/import` (products + prices Excel), optionally `npm run import:products` (photos from `products/`, needs `IMPORT_EMPLOYEE_CODE` / `IMPORT_PASSWORD` in the shell).

## Stack
- Next.js 15 App Router + TypeScript (strict), React 19, `output: 'standalone'`
- Tailwind v4 (CSS-first tokens in `src/app/globals.css`) + shadcn-style components in `src/components/ui`, lucide-react
- Supabase: Postgres + Auth + Storage via `@supabase/ssr`. No ORM, no generated types (domain types in `src/lib/types.ts`)
- Zod 4 (shared client/server schemas in `src/lib/validation`) + React Hook Form
- `jspdf` + `qrcode` (sticker/ID/order PDFs), `html5-qrcode` (scanner), `xlsx` (SheetJS CDN build), `browser-image-compression`; Sandbox.co.in GSP + Razorpay Payment Links behind `GST_MOCK_MODE` / `PAYMENT_MOCK_MODE`

## Folder map
```
supabase/migrations/   001 schema+functions, 002 RLS+views+storage, 003 search+claims, 004 staff card fields, 005 passkeys, 006 customer visits (M4 RPCs), 007 orders, 008 manager hierarchy + permissions, 009 catalogue editors + claim video + fuzzy search, 010 delivered-order claims, 011 launch hardening + expo flows, 012 hero banner videos, 013 Digital Marketing role + media rights, 014 public staff ID card, 015 own card details + 192-bit links, 016 staff photos & IDs studio, 017 who may change profile photos; seed.sql
supabase/cloud_setup/  GENERATED Cloud SQL Editor bundle (`npm run cloud:sql` = scripts/build-cloud-sql.ts): 01 extensions+enums+grants, 02 schema (= 001), 03 = 002…last + seed + a check row. Paste in order, each as its own query
scripts/local-supabase/ zero-Docker local Supabase (PGlite + Auth/REST/Storage shim), dev seeds, `dev:local` runner. Dev tooling only: the only src/ code aware of it is `src/lib/supabase/local-proxy.ts` (no-op with a real Supabase URL)
scripts/create-admin.ts, scripts/import-staff-excel.ts (`npm run import:staff`), src/middleware.ts  bootstrap first super_admin; session refresh + redirect unauthenticated → /login (covers /p/[sku])
src/lib/supabase/       server.ts (RSC/actions), client.ts (browser), admin.ts (service role, server-only)
src/lib/auth/           permissions.ts (flags, ceilings, canAccess, getHomeRouteForUser; mirrors SQL), roles.ts (capabilities from flags), session.ts (getSessionProfile, requireRole/requirePermission, authorize/authorizePermission), portal.ts (which door a role may use)
src/lib/catalogue.ts    ROLE-AWARE reads (getViewer, listCatalogue, getProductDetail, resolveSku, searchProducts). getViewer is the ONE place that decides price mode
src/lib/catalogue-shared.ts, price-guard.ts  brand display names/views/themes/price mode/payload types (client-safe); guardPricePayload(): no price key for a price-free viewer, no DP key for an MRP-only one
src/lib/customer-session.ts  active visit: signed httpOnly cookie `indfurn_visit` (names the visit only; customer/segment re-read through RLS every request)
src/lib/customers.ts, leads.ts  sales/admin reads: returning lookup, directory, detail, expo leads (server-only, RLS applies)
src/lib/gst/            types + rateGstHealth, deterministic mock, adapter (Sandbox.co.in + 30-day gst_cache via service role)
src/lib/specs.ts        structured product specs (fields, labels, order, no-price rule), shared by the form, import and product page
src/lib/validation/, images/, qr/  zod schemas shared by forms/actions/import; WebP compression + watermark (client); QR payloads + sticker PDFs
src/lib/orders.ts, money.ts, payments/adapter.ts, pdf/order-pdf.ts  M5: server order logic, paise maths (shared with the browser preview), Razorpay + mock, A4 PDFs
src/lib/webauthn/       passkeys: rp.ts (rpID/origin from the host, allowlisted), store.ts (service role), client.ts (browser)
src/app/login/          STAFF portal (managers + all operational roles): scan ID card barcode or QR / typed ID, then Face ID / fingerprint or password
src/app/owner/login/    OWNER portal (super_admin only, unlisted, noindex): ID + password or 1-tap Face ID / fingerprint, no scanner; layout.tsx links the owner manifest + icons
src/app/manifest.webmanifest/route.ts, src/app/owner/manifest.webmanifest/route.ts, public/sw.js, public/offline.html, public/icons/  the two installable apps (see PWA below); `npm run icons` redraws the icons
src/app/(internal)/     authenticated shell: catalogue, products/[id], p/[sku], scan, claims, customers (new, [id]); orders (list, [id]); team (owner + managers with manage_team: add staff, switches, reset password, ID cards); admin/products/* (incl. import, banners) + admin/qr-studio = owner or manage_products; admin/staff-media = owner or media rights; every other admin/* = super_admin only (admin/leads = expo leads + .xlsx)
src/app/api/            auth/employee-lookup, webauthn/*, customers/{lookup,search} (POST only, PII never in URLs), gst/verify (sales/admin, rate limited), search, orders/{items,[id]}, docs/[id]/pdf, payments/{create-link,mock-pay}, webhooks/razorpay (public, HMAC)
```

## Non-negotiable rules
1. **Warehouse sees zero prices.** `warehouse_staff`, `production_staff` and anyone in a Warehouse/Production department never hold
   `view_mrp`/`view_dp` (SQL ceiling) and must never receive `dp_price`, `mrp_price`, `price_delta` or any computed price in any payload
   (RSC props, JSON, action results). Without `view_mrp`, code reads ONLY `products_public` / `product_variants_public` (all reads go through
   `src/lib/catalogue.ts`, which runs `guardPricePayload`). RLS: `products` (has dp_price) needs `view_dp`; `products_mrp` (view, no dp_price)
   and `product_variants` need `view_mrp`. Never pass `key: undefined` for a price to a client component: the key is still serialized.
2. **DP is B2B-only.** Never ship `dp_price` to the client "hidden". `getViewer()` decides: active RETAIL/ARCHITECT_DESIGNER visit => server selects
   MRP-only columns and the DP toggle is locked (the `indfurn_price_mode` cookie is ignored, `setPriceMode` refuses 'dealer'); active B2B visit => DP + MRP
   (cookie may drop to MRP for presenting); no active customer => cookie-driven, default MRP only. No `view_dp` => always MRP (`products_mrp`), no toggle,
   B2B orders refused. Warehouse never resolves a customer.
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
8. **No public data** (one exception: the staff ID card, see Migration 014). anon has no other grants; all buckets private (signed URLs). The service worker caches static files only (never pages, RSC or API, see PWA below); never dealer roles.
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

## Roles and permissions (Phase A, migration 008)
Owner → Managers → feature-controlled staff. Roles: `super_admin` (owner, everything) · `manager` (own team via `manager_id`) · `sales_staff` · `warehouse_staff` ·
`accounts_staff` · `production_staff` · `marketing_staff` (Digital Marketing, 013) · Phase 2: `dealer_owner`, `dealer_staff`. A role counts only when `profiles.is_active` and `approval_status = 'APPROVED'`.
- `profiles.permissions` jsonb flags: view_catalogue, view_mrp, view_dp, manage_customers, create_orders, verify_stock, log_claims, manage_products, manage_team, manage_media.
  Empty on insert (or a role change that leaves flags alone) = role defaults. The trigger `app.guard_profile_write` validates keys, applies ceilings and stores the result.
- Ceilings (SQL `app.effective_permissions`, TS `effectivePermissions` must match; smoke checks 168 cases): view_dp needs view_mrp; create_orders/verify_stock need view_mrp;
  manage_products needs view_dp; warehouse/production roles and Warehouse/Production departments get no prices, customers or orders; manage_team only for managers.
- Gate with flags, not role lists: `requirePermission` / `authorizePermission` / `canAccess`; RLS uses `app.has_permission(text)`, `app.can_manage_customers()`,
  `app.can_work_orders()`. `app.is_sales_or_admin()` is kept for the M4/M5 RPCs (= owner or customer/order handler). Owner-only pages stay `requireRole(['super_admin'])`.
- Managers write `profiles` with THEIR session (never the service role), so RLS + trigger apply: only `manager_id = auth.uid()`, only TEAM_ROLES, never a flag they lack.
  Product writes follow `manage_products` since Update 3 (see below).

## Control panels (Phase B)
- **Pages and APIs are gated by flags on the server**, not by hidden buttons: catalogue, `/products/[id]`, `/p/[sku]`, `/scan`, `/api/search` need `view_catalogue`; customers `manage_customers`; orders `create_orders`/`verify_stock`; claims `log_claims`; `/admin/products/*` + `/admin/qr-studio` `manage_products`, every other `/admin/*` owner; `/team` owner or a manager with `manage_team`. A refused page redirects to `/?denied=1` (pages with a `loading.tsx` send it as an in-stream redirect, no data), a refused API answers 403 (401 only when the session ended). Nav, Home cards and the top-bar search/scan come from the same flags (`src/lib/nav.ts`, `can()` in `roles.ts`).
- `/admin/employees` (owner): department + status pills, search, one-tap Active switch, per-person feature switches, role, department and `manager_id` pickers. `/team` (manager): only `manager_id = me` and team roles; the owner opens any manager's team with `?manager=<id>`. Both use `PermissionSwitches` (`permissionStates` / `togglePermission` in `permissions.ts`: locked when a ceiling or the manager's own flags forbid it; turning MRP off cascades). Postgres re-checks every write.
- `/team` actions (`team/actions.ts`) write profiles with the caller's session; the service role only creates / bans / resets the Auth login, after membership is proven. A manager's new hire starts from role defaults AND-ed with the manager's own flags.
- Roster import: `npm run import:staff [-- --file <path>] [-- --dry-run] [-- --password <temp>] [-- --yes]`; two-pass, idempotent, never touches an existing password; new people's one-time passwords go to `.local-supabase/staff-initial-passwords.csv`. Department -> manager/role rules live in `DEPT_RULES`. `staff-data/`, `*Staff*.xlsx` and `.local-supabase/` are git-ignored (real PII).
- Dev seed: IN1026 (warehouse manager, no prices), VN1004 (sales manager), IN1032, IN1027, IN1001 (inactive) mirror real roster IDs; EMP-004 / EMP-005 are the no-DP manager + accounts. Local dev passwords: owner EMP-001 `admin@123`, everyone else `pass@123` (`DEV_OWNER_PASSWORD` / `DEV_STAFF_PASSWORD` in `scripts/local-supabase/config.ts`; an old local DB still on a previous seed password is moved over on the next start). A local `import:staff` gives new people `pass@123` with no forced change; a non-local import keeps random one-time passwords + `must_change_password`. After pulling these changes run `npm run local:reset` (stop dev:local first), or the old VN1001/VN1002 seeds stay.
- Smoke checks that `/login` has no owner/admin door reference; the password sign-in server action itself is not driven over HTTP (the door rule `roleAllowedInPortal`, lookup and passkey routes are).

## Sign-in doors and passkeys
- `/login` = staff portal (managers + operational roles). `/owner/login` = owner portal (`super_admin`), unlisted: never linked, never a redirect target
  (signed-out users always go to `/login`; Sign out and Lock now send ONLY a `super_admin` back to `/owner/login`, by the server-read role). Rule in `src/lib/auth/portal.ts`, enforced on the server (sign-in action, lookup, passkey routes).
  A wrong-door attempt gets the SAME answer as an unknown/inactive ID (lookup `{found:false}`, generic sign-in error, passkey 401): staff cannot probe owner IDs.
- Middleware: `/owner/login` public by exact match; `/admin/*` needs super_admin and `/team/*` super_admin/manager (checked again in layouts).
  After sign-in, no `next` => `getHomeRouteForUser` = `/` (Home) for every role; a safe `next` (scanned `/p/<SKU>`) still wins. `getStartScreenForUser` keeps the per-role screen (owner /admin/employees, manager /team, sales /catalogue, accounts /orders, price-free /scan) for Home's "Go to my start screen".
- Passkeys (WebAuthn, `@simplewebauthn`): register after a normal sign-in (`/account`); `login/verify` checks challenge, origin, rpID, signature, counter and user verification, then
  mints a normal session (admin `generateLink` + `verifyOtp`). rpID/origin: localhost, `*.trycloudflare.com` (non-prod), the `NEXT_PUBLIC_APP_URL` host, `WEBAUTHN_ALLOWED_HOSTS`.
- Dev tunnel (phone over Cloudflare, localhost keeps working): `allowedDevOrigins` lets `*.trycloudflare.com` load `/_next/*`; `serverActions.allowedOrigins` trusts localhost:3000, `*.trycloudflare.com`, the `NEXT_PUBLIC_APP_URL` host and `WEBAUTHN_ALLOWED_HOSTS`; a local Supabase URL is proxied via `/api/local-supabase/*` (browser calls and image URLs). The passkey rpID/origin come from `x-forwarded-host` / `x-forwarded-proto`, so `NEXT_PUBLIC_APP_URL=http://localhost:3000` can stay (it only affects the URL printed on QR stickers). Middleware redirects are built from the forwarded host/proto (never nextUrl's localhost). Cookie `Secure` follows `x-forwarded-proto` (`isHttpsRequest`), not NODE_ENV. Start: `npm run dev:local`, then in a second terminal `cloudflared tunnel --url http://localhost:3000` and open the printed https URL on the phone.

## Auth details
Staff sign in with a synthetic email `<employee_code lowercased>@staff.indfurn.local` + password (`src/lib/auth/employee.ts`); admin creates staff from `/admin/employees`.
The ID card QR is readable multi-line text; `parseEmployeeQr` extracts ONLY the `employee_code` (also bare codes, `?emp=` URLs). Role, active status and password always
come from Supabase. `buildStaffCardText` prints the card (admin can switch to a code-only QR). Card fields live on `profiles` (migration 004). Owner card is optional.

## Look and feel
Airy European furniture gallery, **light only: there is no dark mode and no theme setting** (removed 2026-12-04; the only dark surfaces are the fixed `scrim` ones: camera viewport, captions over photos, `glass-scrim` controls over media). White hairline cards on a tinted canvas, one palette per brand pool (below), product photos
as the loudest thing on every screen. One typeface (Plus Jakarta Sans), sentence case; the only uppercase is the `micro` caption utility, never a brand name (print VESLA / Wonderwud / General as written). **`DESIGN.md` is the design source of truth** (palettes, AA contrast, devices, one control per job, motion). `src/lib/nav.ts` is the single role-aware nav list (phones AND tablets: 5-tab
floating glass dock; from `lg` / 1024px: sidebar; the shell switches at `lg` not `md`, because the 256px sidebar left ~510px at 768px). Cards are image-first (1:1 crop biased low to hide baked-in titles).
Design for tablets and phones first (presentations); desktop is mainly back-end admin. Test at 375px, 768px and 1024px (admin at 1280px). Touch targets 44px (`hit-44` utility for short chips).
- **One control per job**: an in-page shortcut never repeats the nav (`navPlacement` / `shortcutClass` in `src/lib/nav.ts`: left out when the dock has it, `lg:hidden` when only the sidebar does). No top-bar Scan button; Lock now and Sign out live in the account menu (< lg) and the sidebar footer (lg+).
- **Surfaces**: every shadow is mixed from the palette's `--shadow-tint` (never `--ink`): `shadow-contact`, `shadow-sm`, `shadow-lift`, `shadow-float` (carries the `--highlight` specular top edge), `shadow-sheen`. `glass` (78% surface, blur + saturate, near-solid fallback) only on the top bar, the dock, small tags over photos (`BrandBadge`, "Switched off") and the public staff credential; `glass-scrim` (62% scrim) for controls over photos and video. Text on `glass` is `ink` / `ink-2` only. Radius tokens `rounded-tag/field/card/panel/gallery` (8/12/16/20/28) + `rounded-full`, nothing else (concentric inner corners as `rounded-[calc(var(--radius-…)-Npx)]`). Lists are `LedgerPanel` (`src/components/ledger.tsx`: month groups, `StatusDot`; only PI locked / Paid in full are filled badges). `Credential` (`src/components/staff/credential.tsx`) is shared by `/id/<token>` and the `/account` preview: keep it link-free. The dock floats 8px above the safe area (72px tall in all): `main` keeps `pb-[calc(6.5rem+env(safe-area-inset-bottom))]`, the toast sits at 6rem; never stack a second floating bar above the dock on phones (the quote card stays in the page flow). The customer strip steps aside on `/`, `/customers` and the active customer's page (they show the full card).
- **Motion**: `motion/react` loaded lazily (`src/components/motion/`: `MotionProvider` in the root layout = `MotionConfig reducedMotion="user"` + `LazyMotion strict`, so use `m.*` never `motion.*`; presets `GLIDE`, `SETTLE`, `EASE_ARCH`; `Expand` opens manager cards and staff rows in place). Gliding `layoutId` pills in the brand switcher, category chips, D2C / B2B, the dock capsule and sidebar; CSS utilities in globals.css: `reveal` (page titles), `stagger-in` (grids, `--i` index, capped), `press` (cards, 0.98) / `press-sm` (pills, swatches, 0.97; buttons 0.97 built in), `tick-in` (changed totals), `fade-in`, `door-in` (sign-in doors, `--d` delay), `.sheet-dialog` (native `<dialog>` enter / exit with `@starting-style`). Helpers: `IconSwap` (icon morph), `settle()` (WAAPI nudge for the qty stepper, taps only), `SettleValue` (tick-in on change, never first paint). The QR scanner hides html5-qrcode's corner bars and draws its own corners (lock-on: tighten + `scan-ok` + 30ms vibration, result after 160ms). Reduced motion keeps fades, drops movement (globals.css). Animate transform / opacity only.

## Brand names, themes and the Home hero (Update 1)
- **Display names.** Stored enum values stay `WESTLA`, `WONDERWOOD`, `GENERAL` (migrations, RLS, data, stickers never change); people read **VESLA** (*Vividly Modern*), **Wonderwud** (*Furniture with natural character*), **General**.
  Never print an enum value: use `formatBrandLabel` / `BRAND_DISPLAY` / `BRAND_VIEW_LABEL` from `src/lib/catalogue-shared.ts`. `parseBrand` / `parseBrandView` accept both spellings (Excel import, `?brand=vesla`).
- **Themes.** `globals.css` holds the tokens; `data-brand-theme="vesla" | "wonderwud" | "default"` switches them (colours are `@property`-registered so a switch fades). Components use the semantic tokens only: `paper`, `surface`, `tint`, `soft`, `line`, `line-strong`,
  `ink` / `ink-2` / `muted` (text), `primary` / `primary-hover` / `on-primary` (buttons, active nav, badges, links, focus rings). Never `bg-ink` for an action; brand identity dots are the fixed `brand-vesla` / `brand-wonderwud` / `brand-general`.
  `BrandThemeScope` (in the internal layout) picks the theme ONLY on `/catalogue`, `/products/*`, `/p/*` (`isBrandThemedPath` in `catalogue-shared.ts`, also used by the top-bar mark): `?brand=` on `/catalogue`, else the remembered pool, or the product's own brand. Home, customers, orders, claims, admin, team, account and both doors always render `data-brand-theme="default"` (Gallery Alabaster). Smoke checks it.
- **Home** (`/`): greeting, one `HomeHero` for the pool (owner photo from `app_settings.hero_banners` via `getHeroBannerUrl`, else a typographic panel), Quick actions. `/catalogue` with no visit and no `?brand=` shows `CatalogueChooser` (quick reference, no dummy customer).
- **Top bar**: `PresentationControls` hides the "Start a customer visit" prompt on Home and shows the D2C / B2B price switch (needs `view_dp`) only on catalogue and product screens.
- **Banners**: `/admin/products/banners` (owner or `manage_products`; `/admin/settings` links to it) → `banner-manager.tsx` uploads `banners/<view>-<stamp>.webp` to `product-images` from the browser, then `saveHeroBanner` / `removeHeroBanner` record or clear the path in `app_settings.hero_banners` (the one settings key an editor may write).

## Catalogue editors, claim video, structured specs (Update 3, migration 009)
- **`manage_products` is a real delegation** (digital marketing / catalogue editor; needs `view_dp`, so never warehouse/production by the 008 ceiling). Holders write `products` and
  `product_variants` (RLS `*_editor_*`), call `admin_upsert_products`, upload / replace / delete `product-images` under `products/` and `banners/` only, and write ONLY the `hero_banners`
  key of `app_settings` (every internal role may read that key). Nothing else opens: profiles, customers, orders, claim review, company / bank / terms settings keep the owner rules.
- **Gates**: middleware allowlist (`/admin/products`, `/admin/qr-studio` → owner or the flag; any other `/admin` path, future ones included, owner only). The `/admin` layout admits
  `manage_products`, so EVERY owner page (`employees`, `leads`, `claims`, `settings`) calls `requireRole(['super_admin'])` itself and owner actions keep `authorize(['super_admin'])`;
  product / QR / banner pages and actions use `requirePermission` / `authorizePermission('manage_products')`. `AdminNav` and `manageNav` show an editor only Products and QR stickers;
  a pure editor lands on `/admin/products` and gets a Products tab. Dev seed EMP-006 (`pass@123`) is a sales_staff catalogue editor with no customers or orders.
- **Claim video**: `damage_claims.video_path` (format CHECK) in the private bucket `claim-videos` (15 MB, mp4 / webm / quicktime), uploaded by the browser into `claims/<own uid>/`
  (needs `log_claims`; claim photo uploads need it too now). Trigger `app.guard_claim_evidence`: photos and clip must sit in the logger's folder. `createClaim` re-checks the path and the
  STORED size / type (`storage.list` metadata); `discardClaimVideo` removes abandoned clips (service role, unreferenced only). `ClaimVideo` plays it on `/claims` and `/admin/claims` (signed, 1 h). No re-encoding.
- **Claim product picker**: name search (`/api/search?colours=1` adds each hit's colours; falls back to `search_products_fuzzy`, pg_trgm word similarity ≥ 0.45, when nothing matches),
  then a colour swatch tap = the colour SKU the claim is saved with (required when a product has 2+ colours). Scan shortcut `/scan?then=claim` returns to `/claims/new?sku=`; typing a SKU still works.
- **Specs**: `products.specs` is flat jsonb: `frame_material`, `leg_base`, `dimensions`, `finish`, `weight`, `warranty` + custom details by name (`src/lib/specs.ts`). An old `material` key reads as
  Frame material. Shown to every role (warehouse too) as a table, so `specPriceProblem` refuses ₹ / Rs / price-like names. Excel columns frame_material, leg_base, finish (old `material` still accepted).
- **Local dev**: the local proxy needs `middlewareClientMaxBodySize` (set in next.config.ts only when Supabase is local; Next cuts proxied bodies at 10 MB) and the storage shim serves byte ranges (video playback).

## Conventions
- Server Components by default; `'use client'` only for interactive leaves. Async `params`/`searchParams`/`cookies()`. Mutations = Server Actions in `actions.ts`
  next to the route, returning `{ ok: true, ... } | { ok: false, error }`.
- Product writes: RPC `admin_upsert_products`. SKUs are uppercase (trigger); categories free-text, case-sensitive. Images are Storage paths, not URLs: product photos via
  `signImagePaths` (shared 5 h cache; cached media signing lives in `src/lib/storage-urls.ts`: delete media with `removeMedia`, never cache private documents), claim photos and visiting cards per-user via `signPrivatePaths`.
- UI copy: sentence case, plain verbs ("Save product", not "Submit"). Mobile-first; test at 375px.

## Commands
```
npm run dev          # http://localhost:3000, Turbopack, against the Supabase Cloud project in .env.local (the default way to run the app)
npm run dev:webpack  # same without Turbopack or the staff list
npm run typecheck | lint | build   # tsc --noEmit | eslint | next build
npm run create-admin # first super_admin (needs SUPABASE_SERVICE_ROLE_KEY in .env.local)
npm run cloud:sql    # regenerate supabase/cloud_setup/*.sql from the migrations + seed (no database)
# Local stand-in below: ONLY when the user asks for it (RAM, see "Dev workflow" above)
npm run dev:local    # local Supabase (PGlite, no Docker/cloud) + Next.js; writes .env.local, prints logins (EMP-001/002/003)
npm run local:reset  # wipe + re-seed .local-supabase (stop dev:local first); import:products = real catalogue from products/ (dev:local runs it)
npm run local:smoke  # self-test of the running local Supabase + app (~515 checks; the HTTP, passkey, M4, M5, Update 1/3 and PWA checks need ONE dev:local up)
npm run icons       # redraw public/icons/* + public/icon.svg (staff and owner app icons) with sharp
```
Local dev: `dev:local` re-applies 00_platform + migrations + seed.sql when they change. The shim runs each request as the caller's Postgres role (RLS is real); if the app needs a
PostgREST/Storage feature it lacks, extend `scripts/local-supabase/` and add a check to `smoke.ts`. Migrations: run `001_*.sql` … `017_*.sql` in order, then `supabase/seed.sql`
(idempotent, any order); on Cloud paste `supabase/cloud_setup/01…03` instead (regenerate with `npm run cloud:sql`). Test SQL in PGlite only when the user asks for a local run. After changing SQL, update `docs/DB_SCHEMA.md`.

## Project skills (.claude/skills)
next-best-practices, vercel-react-best-practices, supabase-postgres-best-practices, frontend-design, web-design-guidelines, unslop-ui. Load supabase-postgres-best-practices
before any SQL/RLS change. New screens: frontend-design while building, then web-design-guidelines (a11y/UX audit) and unslop-ui (cut AI-looking copy and chrome) as a final pass.

## Digital Marketing and media rights (Migration 013)
- `manage_media` ("Product images & banners") needs only `view_catalogue`; `manage_products` includes it (`MEDIA_ACCESS`, SQL `app.can_manage_media()`). `marketing_staff` can never hold `view_dp`, `manage_products`, customers, orders, stock or team.
- `/admin/products`, `/admin/products/[id]`, `/admin/products/banners` and the banner actions admit `MEDIA_ACCESS`; `new`, `import`, `qr-studio` and product writes stay `manage_products`.
- Media-only mode reads `listMediaProducts` (price-free views; prices only per flag, never to a client component) and saves with `saveProductMedia` -> `update_product_media` / `update_variant_media`. Never give media people a write policy on `products` / `product_variants`.
- `/team` offers Digital Marketing only in a Sales & Marketing team to someone holding media rights (`canAddMarketing`). The roster import keeps an existing `marketing_staff` person's role and flags.
- Defaults: VN1004 has `manage_products` + `manage_media`; dev seed EMP-007 (`pass@123`) is Digital Marketing on VN1004's team.

## Delivered-order claims (Migration 010)
- **Delivery gate**: Claims on `public.damage_claims` MUST link to a locked, delivered PI order (`order_id`, `order_item_id`, `quantity`, `customer_id`). Enforced in SQL (`app.guard_claim_order`, `orders_guard_delivery`, RLS `claims_internal_insert`) and `createClaim`.
- **Delivery confirmation**: `public.mark_order_delivered(p_order)` / `PATCH /api/orders/[id]` (`{ op: 'mark_delivered' }`) stamps `orders_quotes.delivered_at` + `delivered_by` for locked PIs (sales/admin/stock verifiers only; warehouse denied). Once delivered, PIs cannot be cancelled or altered.
- **Warehouse zero-price lookup**: `public.search_claimable_orders(...)` (011; `SECURITY DEFINER`, revoked from `anon`/`public`, Recent list scoped per role, keyset-paged) and `GET /api/claims/eligible-orders` expose ONLY price-free order/item snapshots (`order_id`, `doc_number`, `delivered_at`, `customer_id`, `customer_name`, `business_name`, `items`) for `log_claims` roles.

## Installable apps (PWA): staff and owner, two manifests
- An installed app has no address bar, so the owner could never type the unlisted `/owner/login` into the staff app. Two manifests fix it:
  **staff** `src/app/manifest.webmanifest/route.ts` -> `/manifest.webmanifest` (`id`/`start_url` `/`, "INDFURN", alabaster `#F4F4F2`, linked by the root layout on every page) and
  **owner** `src/app/owner/manifest.webmanifest/route.ts` (`id` `/owner`, `start_url` `/owner/login`, "INDFURN Owner", launch screen and status bar alabaster `#F4F4F2` so it never flashes black; the icons stay obsidian so the two apps look different, `X-Robots-Tag: noindex`,
  `Cache-Control: private, no-store`), linked ONLY by `src/app/owner/login/layout.tsx`, which also swaps in the owner icons and the iOS title. The staff manifest,
  `/login` and every staff screen never name `/owner/*` (smoke checks the HTML). A signed-in owner opening the owner app goes straight to Home (`/`), whose Admin console card opens `/admin/*`.
- Icons: `public/icons/` (staff `icon-192/512`, `maskable-512`, `apple-touch-icon`; owner `owner-*`), `public/icon.svg` favicon, `public/apple-touch-icon.png`. Declared
  in `metadata.icons` (no `app/icon.*` files: a file icon would stop the owner segment from replacing them). Regenerate with `npm run icons` (`scripts/generate-pwa-icons.ts`).
- `public/sw.js` (registered by `ServiceWorkerRegister` in the root layout, only in a secure context: HTTPS or localhost, silently skipped on `http://<LAN-IP>`):
  caches ONLY `/_next/static/*`, `/icons/*`, `/icon.svg` and the offline page. Navigations are network-only (offline -> `public/offline.html`); `/api/*`, RSC requests,
  `/catalogue`, `/products/*`, `/p/*`, `/orders/*`, `/customers/*`, `/admin/*`, `/team/*`, `/claims/*` are never served from or written to a cache (shared tablets,
  per-role prices). `?mode=dev` (next dev, unhashed chunk names) caches nothing. `/sw.js` is sent `no-cache` (next.config.ts). Bump `STATIC_CACHE` to purge.
- Middleware: the app files are public (`PUBLIC_APP_FILES` + matcher exclusions); `/owner/manifest.webmanifest` passes middleware and is let in by the allowlist.
- `InstallAppButton` (`src/components/install-app-button.tsx`): Chrome / Edge / Android -> "Install App" (native prompt; the root layout's inline script keeps a
  `beforeinstallprompt` that fires before hydration), iOS -> "Add to Home Screen" two-step guide; hidden when already standalone. Placed on `/login` (footer),
  `/account` (card, not for the owner: the staff app opens the staff door when signed out) and `/owner/login` ("Install Owner App").

## Launch hardening (Migration 011, database layer)
- Visits carry a `channel`; retail and architect visits are always stored as `BOTH`. Handover, customer-view, idle lock and the sign-in limiter have their DB side only until their phases in `docs/LAUNCH_EXECUTION_PLAN.md` land.
- The database refuses dealer price for retail and architects (`orders_guard_tier`, `order_items_guard_tier`). A revision may keep the earlier MRP of the same customer's MRP document.
- `auth_attempts`, `auth_fail*` and `profiles.must_change_password` are service-role only.
- `loadClaimLinkMeta` uses `claim_link_labels` with the user's session (no service-role reads in `src/lib/claims.ts`). Details: `docs/DB_SCHEMA.md`.

## Links and brand split (Launch plan Phase 2)
- **No dead ends**: show a cross-feature link only when `canOpen(profile, href)` (`src/lib/nav.ts`, `ROUTE_PERMISSION` mirrors the page guards and the middleware gates; change them together). `requirePermission` denies to `/?denied=<flag>`; Home names the missing switch. Visit actions return `{ data: { redirect } }` through `safeNextPath(next, '/catalogue')`.
- **Brand split is a dealer choice**: `brandSplitAllowed(viewer)`; a retail or architect visit always shows BOTH (`getBrandView` ignores `?brand=` and the cookie). `Viewer.lockReason` drives the "Retail · MRP locked" chip.
- **Customer view is retired** (Update 4: tablets are never handed to customers). No `viewer.presenting`, no PIN. Middleware just drops a leftover `indfurn_present` cookie (`RETIRED_COOKIES`). The visit cookie's HMAC helpers live in `src/lib/cookie-sign.ts`.

## Claim search and Home hero (Launch plan Phase 3)
- **Claim search contract**: `POST /api/claims/eligible-orders` only (never PII or search text in a URL), body `claimSearchSchema` (`orderId`, `customerId`, `q`, `sku`, `mobile`, `from`, `to`, `cursor`), answers `{ orders, nextCursor }`, 15 per page, `private, no-store`. The server reads through `searchClaimableOrders`; the form never displays a matched mobile.
- **Hero slides** are `{ path, w, h, fx, fy }` in `app_settings.hero_banners` (bare strings still read as 1600 x 900 centred). Accepted 1:1 to 3:1, 320 to 6000 px (`HERO_LIMITS`); recommended `HERO_RECOMMENDED`. `heroFrame()` shapes Home and the admin preview through CSS variables; `focalPosition()` sets `object-position`. Uploads compress to 2400 px / 0.6 MB (bucket limit 1 MB). A slide may be a video (012): `{ path, kind: 'video', posterPath, w, h, fx, fy }`, clip in the private `hero-videos` bucket (MP4 / WebM, 25 MB), WebP poster in `product-images`; `signHeroSlides` signs both. `HomeHero` plays only the slide on screen (IntersectionObserver, hidden tab, reduced motion = poster), advances a video on `ended`, and keeps phone media clear (one glass Explore pill + dots).

## Expo flows (Launch plan Phase 4)
- **Channels**: `VISIT_CHANNELS` / `CHANNEL_LABEL`; every visit action passes `channel` (default SHOWROOM; PHONE from "Who's calling?", EXPO from quick capture).
- **Phone order** (`phone-order-sheet.tsx`: `CallerPanel` + `PhoneOrderSheet`): top-bar phone icon on every screen except Home; on Home the customer bar has a Walk-in | Phone call pill that shows the same panel inline. Mobile / GSTIN / name by POST only; a new caller's number goes through `sessionStorage` (`PREFILL_MOBILE_KEY`), never a URL. `/api/customers/lookup` and `/search` (manage_customers) add `caller` = `callerSummaries()` in `customers.ts`: open draft with item count + last two non-draft, non-cancelled documents (`id, doc_number, status, item_count, created_at`), no money, empty without order RLS. Caller card: Continue draft, Start phone order (PHONE visit), View / Repeat per recent order, `tel:` and `wa.me/91…`.
- **Repeat** (`repeatOrderToDraft` in `src/app/(internal)/orders/actions.ts`, create_orders + manage_customers): starts a PHONE visit, then copies product, colour and qty (no discounts) through `addItemToDraft` into the open draft, else a fresh one, at today's price for the stored segment (retail / architect stay MRP; DB tier triggers re-check). Skips discontinued lines.
- **Quick capture** `/customers/new?quick=1[&channel=]` (`quickCustomerSchema`, `profile_complete: false`, note in `customers.notes`); `completeCustomerProfile` finishes it with the staff session.
- **Handover**: `listHandoverTargets` / `handOverVisit` (ends the giver's visit) / `resumeHandedVisit`; drafts follow the customer, `created_by` stays the giver.
- **Payment probe**: `GET /api/orders/[id]` returns `{ status, linkStatus, linkExpiresAt, version }`, never money; the panel polls every 5 s only while a link is open and the tab visible (30 min).

## Launch hardening (Phase 5)
- **Client IP**: `clientIp()` takes the `TRUSTED_PROXY_HOPS`-th X-Forwarded-For entry from the right (default 1; `x-vercel-forwarded-for` only on Vercel). With 0 hops, `x-forwarded-host/proto` are ignored too.
- **Account limiter** (`src/lib/auth/attempts.ts`): 10 failures in 15 min lock `signin:<CODE>` / `passkey:<id>`. An owner or manager password reset clears it.
- **Temporary passwords**: staff create / reset and the roster import set `must_change_password` (service role). `requireSession` and the internal layout redirect to `/change-password`; `authorize*` and passkey registration refuse. Dev seeds stay false.
- **CSP** (`src/lib/csp.ts`, set in middleware with a per-request nonce; `CSP_REPORT_ONLY`): any new inline `<script>` needs the nonce from `x-nonce`; no third-party scripts, workers from a CDN or `eval` (image compression runs on the main thread; Zod is `jitless` via `src/instrumentation-client.ts`).
- **Cookies**: `VISIT_COOKIE_SECRET` signs the visit cookie (old derived key accepted for one release).
- **Idle lock** (`src/lib/idle.ts`, `idle-lock.tsx`): 30 min, paused on `/admin/*`, per tab (`sessionStorage`); "Lock now" in the account menu and sidebar. `lockSession(path, reason)` signs out this device only and returns `?locked=manual` ("Session locked. Sign in to continue.") or `?locked=idle` (the 30-minute message; `?locked=1` still reads as idle). `parseLockReason` / `LOCK_MESSAGE` drive `LockedNote` on both doors.
- **Passwords**: every password field is `PasswordInput` (`src/components/ui/password-input.tsx`, eye toggle). `/account` has a change-password form (`changeOwnPassword`: current password checked on a session-less client, failures count in the account limiter, then `updateUser` with the person's session).
- **Network** (`src/lib/net.ts`): `fetchJson` retries once only for GET or `x-idempotent: 1`; never for writes.
- Launch steps: `docs/LAUNCH_RUNBOOK.md`.

## Public staff ID card (Migration 014)
- `/id/<token>` is the ONE public page (plus `/id/<token>/vcard`): a verification card for outside phone cameras. It must never link to or name the app: no sign-in, no app route, no manifest, install prompt or service worker (middleware sets `x-public-card`; root layout and root not-found honour it). Smoke scans its HTML and scripts.
- `public.get_public_staff_card(token)` (SECURITY DEFINER) is the only thing anon may call. Owner / unknown token = no row (404); inactive or unapproved = `INACTIVE` only; phone only with `show_phone_on_card`. Never add fields without checking they are public.
- `profiles.id_card_token` is set by the database only. `avatar_path` points into the private `staff-avatars` bucket (500 KB; who writes: Migration 017 below). The public page signs it with the service role (10 min).
- Every QR (cards and product stickers) is built on `getQrBaseUrl()` (`src/lib/qr/base-url.ts`): `NEXT_PUBLIC_APP_URL`, or the current address while that is the localhost:3000 default. `dev:local` keeps a custom value found in `.env.local`. The barcode stays the Staff ID.
- Migration 017: photos are written only by the owner, a manager (self; direct team with `manage_team`) or media rights holders (never the owner's): SQL `app.can_edit_avatar`, TS `canEditOwnAvatar`. Staff without it see their photo read-only.
- Migration 015: tokens are 48 hex; `/id/*` is limited to 30 a minute per IP (middleware); "Regenerate QR" = `rotate_id_card_token` (owner or direct manager). Own photo (if allowed) / phone / card choice on `/account` go ONLY through `update_own_card`; never add a self-update policy on `profiles`. `/login` reads both (`parseStaffScan`); `employee-lookup` takes `employee_code` or `cardToken`, and only a token lookup returns department and portrait.
- Demo portraits (`scripts/local-supabase/demo-avatars/`, Unsplash) are dev seed only; the roster import never sets a photo.

## Staff console and passwords
- `/admin/employees` opens "By team": manager cards with their direct team, then "Direct and independent staff"; a role filter or search switches to a flat list. Add manager / Add staff keep card details and switches in `Disclosure` sections; `suggestedRole` (permissions.ts) is shared with `/team`.
- `/account` password change: current password first ("Current password is incorrect"), then `newPasswordSchema`. `/login` tells people to ask their manager or admin for a reset.

## Staff photos & IDs studio (Migration 016)
- `/admin/staff-media` = `MEDIA_ACCESS` or owner (middleware gate, `ROUTE_PERMISSION`, page guard). It is the only place media people see colleagues' details; `/admin/employees` and every other owner page stay owner-only.
- Reads only `list_staff_for_media()`, writes only `update_staff_media_profile()` (six card columns, never the owner) with the person's session. Never add a profiles write policy for media people, and never add a field to either RPC without checking it is safe for them.
- Cards printed from the studio omit joining date, blood group and emergency number (the RPC does not return them); the owner prints full cards from Staff.
