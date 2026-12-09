# Phase 2: Dealer portal, anti-leak pricing, sub-teams, enquiries, complaints + return pickup QR

Status: **approved 2026-12-08** (planning session, no code changed). Expo: **2026-12-22**.
Run each batch in its own fresh session, in order (1 → 2 → 3 → 4). Each batch starts by reading `CLAUDE.md`, `DESIGN.md` and this file, and ends by ticking its boxes in the checklist below and in `docs/TASKS.md`.

## Progress checklist
- [x] **Batch 1** (code written 2026-12-08; not yet run on Cloud or a phone): dealer identity, invite + activation, always-on dealer device lock, empty dealer shell (`030_dealer_onboarding.sql`), target Dec 9–10
- [x] **Batch 2** (code written 2026-12-08; not yet run on Cloud or a phone): pricing policies, dealer catalogue, sub-team, watermark, hide prices (`031_dealer_pricing_catalogue_team.sql`), target Dec 11–12
- [x] **Batch 3** (code written 2026-12-09; not yet run on Cloud or a phone): enquiry list + lookbook share log (`032_dealer_enquiries_lookbook.sql`), target Dec 13–14
- [x] **Batch 4** (code written 2026-12-09; not yet run on Cloud or a phone): complaints, inspection, office decision, return pickup QR (`033_dealer_complaints_pickup.sql`), target Dec 14–16
- [ ] Real-phone pass Dec 17–20 (375 / 768 / 1024; installed dealer app on iPhone + Android; device lock; voice notes), freeze Dec 21
- [ ] 030 … 033 pasted on Supabase Cloud and their check rows read back

If Batch 1 slips past Dec 10, Batch 4 (complaints) moves after the expo; Batches 1–3 stay.

## Context
Phase 1 (lean core 028, single-device lock 029, Showroom UX Batches 3A/3B) is done. Phase 2 opens an **external dealer portal** on the same
codebase and Supabase Cloud project, without ERP live stock, ERP order processing, or any retired warehouse / accounts / security role.
INDFURN onboards B2B dealers with an anti-forwarding invite, locks every dealer login to one device, shows each dealer only their brands at a
server-decided price (or none), lets dealers send enquiries and lodge complaints, and closes physical returns with a pickup QR.

## Decisions (owner, 2026-12-08)
- All 4 batches before the expo; complaints is the first to slip if needed.
- Brands are assigned freely per dealer: any mix of VESLA / Wonderwud / General (General pre-ticked in the form). Staff rule 7 does not apply to dealers.
- Approvers (`/admin/dealers`, dealer pricing, complaint decisions) = owner + managers holding `manage_customers`. **Only the owner grants the DP policy.**
- Pickup is confirmed by any active internal login. A pickup driver is an ordinary internal account (see guardrail 2).

## Owner guardrails (built into the batches below)
1. **Immediate session kill.** Suspending or revoking a dealer org deletes every `auth_device_sessions` row of the org's profiles (dealer owner AND all
   sub-staff); rejecting a registration, a dealer owner deactivating a sub-staff member, and an INDFURN deactivation do the same for that person.
   With an unregistered session `app.session_ok()` is false for a dealer, so access ends on the very next request.
2. **Driver account = zero price by construction.** Role `marketing_staff` (the SQL ceiling never allows any price), `designation 'Driver'`, every permission switch
   off (so not Graphics: no `manage_media`; no catalogue; no customers; no `028` department conflict). Created from `/admin/employees` as usual. Lands on `/pickup`
   (its own scanner; `/scan` needs `view_catalogue`).
3. **Full build gate.** Every batch's Verify runs `npm run typecheck`, `npm run lint`, `npm run build` (exit 0) and `npm run cloud:sql`.

## What already exists (verified in the code, 2026-12-08)
- `public.user_role` already has `dealer_owner`, `dealer_staff` (001:17). **Phase 2 adds no enum value**: all new states are `text + CHECK`.
- `app.is_internal_role()` (028) = super_admin, manager, sales_staff, marketing_staff. Dealers fall outside; `app.effective_permissions` gives them all-false;
  `products_public` / `product_variants_public` need `app.is_internal()`, `products_mrp` / `product_variants` need `view_mrp`, `products` needs `view_dp`.
  `src/lib/auth/permissions.ts` `effectivePermissions` mirrors this (non-internal → no permissions).
- Phase-2 placeholders from 001/002: `dealer_orgs` (`shop_name`, `gstin`, `assigned_brand brand_view`, `default_markup_type/value`), `dealer_catalogue_rules`
  (`is_visible`, `custom_markup_override`), `profiles.dealer_org_id / assigned_salesman_id / can_share`, `share_logs`, `app.dealer_org_id()` (with `session_ok`, 029), view `products_dealer`.
  Nothing in `src/` uses them. `src/lib/types.ts` has `DEALER_ROLES` and labels only.
- **Three latent leaks in those placeholders, fixed in 030:**
  1. `products_dealer` (002 / 018 / 029) returns raw `dp_price` to every `dealer_owner` and a `marked_up_price` derived from DP → drop the view.
  2. Policy `dealer_orgs_owner_update` (002) lets a dealer owner UPDATE their own org row (brand pool, markup) → drop it; all dealer writes go through RPCs.
  3. Storage policy "product images: internal read" (002) admits `app.dealer_org_id() is not null` → a dealer could list / sign every brand's photos through the
     Storage API → internal only; dealer photos are signed on the server from paths the dealer views returned.
- 029: `staff_devices.kind in ('personal','shared')` ("Phase 2 adds 'dealer'"); `app.session_ok()` = mode ≠ enforce OR the session is registered in
  `auth_device_sessions`; `my_device_status(p_key_hash)` does the cookie-hash device check; sign-in = `checkAndBindDevice` → `admitSession` → `setSession`
  (`src/lib/device/lock.ts`, `src/app/login/actions.ts`, `src/app/api/webauthn/login/verify/route.ts`).
- The claims table is `public.damage_claims` (frozen by 028, order-coupled: `guard_claim_order` demands a delivered locked PI, `claim_type` required, 4 photos,
  staff-only `logged_by`). **Not reused**; Phase 2 adds focused complaint tables.
- `get_public_staff_card` already excludes dealer roles (role allowlist in 002/014). `doc_sequences` + `next_doc_number` give `PREFIX-YYYY-0001`
  (prefix check currently `QT`, `PI`, `GP`; `next_doc_number` is gated on `is_sales_or_admin()`, so dealer RPCs need their own internal numbering helper).
- `next.config.ts` sends `Permissions-Policy: camera=(self), microphone=(), geolocation=()` → **voice notes are blocked today**.
- CSP (`src/lib/csp.ts`): `media-src 'self' blob: data: <supabase>` and `img-src … data:` already allow signed audio, local previews and an SVG watermark.
- `scripts/build-cloud-sql.ts`: every `create table` in a later migration must also be declared in 001; every bucket must be in `BUCKETS` and the check row
  (`private_buckets_expect_7`); `ALTER TYPE … ADD VALUE` must be one-line `IF NOT EXISTS`. 001/002 carry verbatim `-- >>> NNN:schema|access` mirrors of every
  later migration, today compared only by `scripts/local-supabase/smoke.ts` (which we may not run).
- Reusable pieces: `whatsappLink(phone, text)` (`src/lib/money.ts`), `dialDigits` (`src/lib/staff-card.ts`), `compressToWebp` (`src/lib/images/compress.ts`),
  `signPrivatePaths` (`src/lib/products.ts`), `signMediaPaths` (`src/lib/storage-urls.ts`, user session + shared cache), `rateLimit` / `clientIp`
  (`src/lib/rate-limit.ts`), `accountLocked` / `recordFailure` (`src/lib/auth/attempts.ts`), present-mode cookie pattern (`src/lib/present.ts`,
  `present-shared.ts`, `cookie-sign.ts`), `ProductLightbox`, `specRows` (`src/lib/specs.ts`), `QrScanner`, `parseProductQr` (`src/lib/qr/payload.ts`),
  `/admin/devices` + `/admin/employees` (`DeviceControls`) patterns, `/pending` tabs pattern, `team/actions.ts` create-user-with-rollback pattern.

## Architecture

### Identity, portals, routing
- **Dealer ID** = `profiles.employee_code` (unique, uppercase), pattern `DL1001` (dealer owner) / `DL1001-S1` (sub-staff); the number comes from `doc_sequences`
  prefix `DL`. Synthetic email `<code lower>@dealer.indfurn.local` (`dealerEmail()` beside `employeeEmail()`), so staff and dealer namespaces never collide.
- `src/lib/auth/portal.ts`: `Portal = 'staff' | 'owner' | 'dealer'`. The dealer door admits only dealer roles; the staff and owner doors keep refusing them with the
  same generic answer as an unknown ID (and vice versa).
- Route groups: `src/app/(dealer-public)/dealer/{login,join/[code],activate}` (no session) and `src/app/(dealer-app)/dealer/*` (dealer shell, `requireDealer()`).
  Separate manifest `src/app/dealer/manifest.webmanifest/route.ts` or inside the public group (`/dealer/manifest.webmanifest`: "INDFURN Dealer", id `/dealer`,
  start_url `/dealer/login`, linked only by dealer layouts; reuse the staff icons first). `public/sw.js` adds `/dealer` to the never-cache list.
  The dealer shell never imports internal nav, TopBar, CallerPanel, Pending, the customer strip or `getViewer`.
- Middleware: remove the `/dealer` 404; `/dealer/login`, `/dealer/join/`, `/dealer/activate`, `/dealer/manifest.webmanifest` are public; signed-out `/dealer/*` →
  `/dealer/login` (everything else still → `/login`); `ROLE_GATES` gets `/admin/dealers` = owner or manager (the page re-checks `manage_customers` via `app.can_approve_dealers()`).
- Internal side: `requireSession` / the internal layout send a dealer session to `/dealer` (today: `/login`); internal `/p/[sku]` redirects a dealer to `/dealer/p/[sku]`
  (a dealer's phone camera scanning a sticker).

### Pillar 1: invite → register → approve → activate, with device lock
1. **Invite** (B2B customer page "Invite dealer" for `manage_customers`, or `/admin/dealers`): the server makes a **10-char invite code** (base32 without look-alikes;
   in the link `/dealer/join/<code>`, also typeable) and a **6-char registration token** shown only to the salesperson (never in the URL or the WhatsApp text).
   Both are stored as HMAC-SHA256 hashes in `dealer_invites` with `expires_at` (default 4 h, 1–48 h), `failed_attempts` (5 wrong tokens burn the invite), kind
   `OWNER | STAFF | REINSTALL`, prefilled firm / name / mobile / suggested brands, `customer_id`, `created_by`. WhatsApp share = 1 tap with the link only.
2. **Register** (4 fields: Firm, Name, Mobile, Token): a server action (service role; IP rate limit + the per-invite DB counter) checks code, expiry, token
   (timing-safe) and that the mobile equals the invited mobile. The auth user is created first with a random unknown password (deleted again on any failure, as in
   `team/actions.ts`); then one SQL function `app.register_dealer_from_invite` (service_role only) burns the invite and creates `dealer_orgs` (status `PENDING`) and the
   profile (`approval_status 'PENDING'`). **The registering browser is bound now**: device cookie issued, `staff_devices` row `kind = 'dealer'`.
   Screen: "Registration received. Access will be activated after INDFURN office approval." plus the Dealer ID.
3. **Approve** (`/admin/dealers`, Pending tab): allowed brands, INDFURN salesperson, price policy (Batch 2), seat limit (default 2) → Approve → 1-tap WhatsApp
   "Access granted · Dealer ID DL1001". Also Reject, Suspend / Revoke (guardrail 1), Reset device, Issue re-install code (a `REINSTALL` invite for the same profile),
   and the dealer block log (`device_block_events` where `portal = 'dealer'`).
4. **Activate** (first login): `/dealer/login` with the Dealer ID on the **same bound device** → `/dealer/activate`: the 3-point T&C (store `terms_version`,
   `terms_accepted_at`) → set password (service role `updateUserById`) → normal password sign-in → `checkAndBindDevice` → `admitSession`. A forwarded approval
   message is useless on another phone. A later T&C version forces `/dealer/terms` again.
   T&C text: (1) all catalogue content and pricing are INDFURN proprietary property; (2) sharing with competitors or third parties is strictly prohibited;
   (3) INDFURN may revoke access immediately on misuse.
   **iPhone**: Safari and the Home Screen app keep separate cookies, so `/dealer/login` also offers "I have an invite code" (type code + token); it works inside the
   installed app. The re-install code uses the same path.
5. **Lock always on for dealers, whatever the staff mode**: `app.session_ok()` becomes "session registered OR (mode ≠ enforce AND the caller is not a dealer)";
   `my_device_status` treats a dealer as enforce, ignores the per-person unlock switch, and never accepts a shared tablet; `app.session_bound` requires a live
   `kind = 'dealer'` device of that profile; `checkAndBindDevice` gets a dealer branch (bind `kind = 'dealer'`, never shared). A dealer who signs in straight against
   Supabase Auth gets an unregistered session and reads nothing, even while staff stay in audit mode.

### Pillar 2: pricing policies, sub-team, anti-leak UX
- **SRP = `mrp_price`** (GST-inclusive, already maintained for ~300 products), labelled "SRP" in the dealer portal. No new column.
- Policies: `NO_PRICE` (default) · `SRP` (mrp + colour delta, GST included) · `DP` (dp + delta, + GST; owner-granted only) · `MARKUP` ((dp + delta) × (1 + pct/100), + GST).
- Pricing lives in a **closed table `dealer_pricing`** (one org row + per-staff rows; RLS on, no dealer policy), never on `dealer_orgs` / `profiles`: a dealer who can
  read their own markup % can compute DP (price ÷ 1.25).
- **A sub-staff price is never more revealing than the dealer owner's**: owner NO_PRICE → NO_PRICE; owner SRP → NO_PRICE / SRP; owner DP → NO_PRICE / SRP /
  DP (explicit) / MARKUP over DP; owner MARKUP → NO_PRICE / SRP / MARKUP over the owner's price. Enforced in the RPC and again in the views.
- Views (`security_invoker = false`; `session_ok`; active + approved dealer; org `ACTIVE`; product `PUBLISHED` + active; brand ∈ `allowed_brands`;
  `dealer_catalogue_rules.is_visible`): `dealer_products` (price-free product columns + `price numeric | null`, `price_label` SRP / DP / Price, `gst_included`) and
  `dealer_variants` (variant columns + per-colour `price`). Neither has a dp / mrp / markup / delta column.
- `src/lib/dealer/*` is the only dealer read path (mirrors `catalogue.ts`): `getDealerViewer()` decides price visibility once; `guardPricePayload` gains a
  `'display'` access that allows only `price` and strips every mrp / dp / markup / delta key.
- **Hide prices**: signed HttpOnly cookie `indfurn_dealer_hide` (present-mode pattern). Hidden = the server selects no price columns (zero keys, not CSS).
  1-tap reveal; the 4-digit PIN is optional and may follow after the expo.
- **Watermark**: `DealerWatermark`, fixed, `pointer-events-none`, about 5% opacity, repeating diagonal SVG (data: URI) `<Firm> · <Mobile> · <Date>` on every
  priced dealer screen AND inside the lightbox (the `<dialog>` top layer needs its own copy); diagonal text in dealer lookbook PDFs.
- **Sub-team** `/dealer/team` (dealer owner): invite (same code + token + T&C + device flow; the dealer owner approves), per-person price option, deactivate
  (guardrail 1), reset device, "Request more seats" → `/admin/dealers`. INDFURN approvers can deactivate or reset any dealer person too.

### Pillar 3: catalogue, enquiry, lookbook
- Dealer Home: allowed brand portals only + "Recently added" from `dealer_products` (an unassigned brand can never appear). Catalogue, search API, product page and
  scanner are dealer routes over the dealer views only.
- Product page reuses `ProductShowcase` (new `actions?: ReactNode` + a generic display price), `ProductLightbox` (new `overlay?` slot for the watermark), `specRows`.
  Actions: **Send enquiry (WhatsApp)** to the assigned salesperson (firm, product, colour, SKU, qty), **Call salesperson** (`tel:`), Add to enquiry list (colour + qty).
- Enquiry list: `localStorage` `indfurn_dealer_enquiry` (≤ 20 lines, price-free, cleared at sign-in and sign-out). "Send to salesperson" (or "Send to my owner" for
  sub-staff) logs `dealer_enquiries` through an RPC, then opens `whatsappLink()` with the formatted text.
- Lookbook: `lookbook_shares` with ref `LB-2026-0001`; footer "Prepared for X by Y · date · Ref LB-…"; cover polish; every lookbook stays price-free; dealer lookbooks
  carry the diagonal watermark.

### Pillar 4: complaints, inspection, decision, pickup QR
- `dealer_complaints` (dealer-safe columns only): `token_no` `CMP-2026-0001`, org, `raised_by`, optional `product_id` / `variant_id` / `product_text` (free text or a
  scanned SKU outside their pool), description, `voice_path`, `photos` ≤ 3 WebP (no video), status
  `REGISTERED → AWAITING_INSPECTION → INSPECTED → APPROVED | REJECTED → PICKED_UP → CLOSED`, decision `RETURN | REPLACEMENT | SERVICE | CREDIT_NOTE`,
  dealer-visible message, pickup token / time / collector / photo. No invoice, no 7-day limit, no fault category. Dealer owner sees the org's complaints; sub-staff their own.
  Dealer wording for `INSPECTED`: "Inspected · Awaiting office decision".
- **`complaint_inspections` is a separate table with internal-only policies** (recommendation, internal notes, inspection photos): the dealer has no route to it.
- All writes are RPCs (no insert / update policies): submit (dealer), acknowledge + inspect (the org's salesperson or an approver), decide + close (approver),
  confirm pickup (any active internal session).
- Bucket `complaint-media` (private, 1 MB, `image/webp`, `audio/mp4`, `audio/webm`): dealer uploads `complaints/<uid>/<uuid>.*` with their own session,
  inspectors `inspections/<uid>/…`; reads through `app.can_read_complaint_media(name)` (uploader, their dealer owner, the org's salesperson, approvers).
- Pickup: a RETURN / REPLACEMENT / SERVICE approval mints a 48-hex single-use token; the dealer's complaint card shows a QR of `<base>/pickup/<token>` (no prices).
  The collector scans with the internal scanner or `/pickup` (any internal session, even with every switch off) → confirm + optional photo → `PICKED_UP` with
  collector and time; a second scan is refused. The dealer card polls every 30 s while visible (no Realtime).

## Answers to the planning questions
1. **Enums and the cloud bundle**: dealer roles already exist and no enum is added, so `01_extensions_enums_grants.sql` does not change. Each of 030–033 is
   idempotent, mirrors its tables into 001 (`-- >>> 03x:schema`) and its policies into 002 (`-- >>> 03x:access`); Batch 4 adds `complaint-media` to `BUCKETS` and the
   check row (expect 8). Batch 1 moves the 001/002 mirror comparison into `cloud:sql` (plain file work), so a drifted mirror fails without PGlite.
   On Cloud, paste only the new 03x file per batch, as its own query. **Re-run rule:** re-running 029 or any earlier file brings back `products_dealer`,
   `dealer_orgs_owner_update` and the old `session_ok` → always re-run 030 … 033 last (record this in `docs/DB_SCHEMA.md` and `CLAUDE.md`).
2. **SRP**: reuse `mrp_price` with the "SRP" label (GST included). No column, no extra Excel field. Add one later only if SRP must differ from MRP.
3. **Voice notes**: record with the first supported of `audio/mp4` (iOS Safari, newer Chrome), then `audio/webm;codecs=opus` (Android Chrome);
   `audioBitsPerSecond: 32000`, stop at 90 s (about 0.35 MB), refuse > 1 MB. Upload with the bare MIME (`audio/mp4` / `audio/webm`, codecs stripped), extension
   `.m4a` / `.webm`. Play with `<audio controls preload="metadata">` on a signed URL (Supabase Storage answers Range requests with 206; CSP `media-src` already allows
   it). Needs `Permissions-Policy microphone=(self)`, HTTPS, and a tap to start (iOS). A WebM note from Android may not play on an older iPhone: always show a
   "Download voice note" fallback and test both directions on real phones. No server transcoding.
4. **Pickup scanner**: QR = `<base>/pickup/<token>`; any active internal account confirms (owner, managers, sales, or the driver account from guardrail 2). No retired
   role, no public endpoint; the device lock applies to the driver too.
5. **Batches**: below. They run one after another (each builds on the previous; all touch the 001/002 mirrors and dealer navigation), each shippable on its own.

## Rules for every batch
- Follow `CLAUDE.md`: Supabase Cloud only; **never** start `dev:local`, `local:supabase`, `local:reset`, `local:smoke` or PGlite. Run the app with `npm run dev`.
- Load `supabase-postgres-best-practices` before writing SQL. Read the SQL carefully: idempotent, enum values compared as text, nothing that needs ownership of
  `storage.*` / `auth.*`, `security definer` + `set search_path = ''`, every new policy / definer function that trusts `auth.uid()` also checks `app.session_ok()`
  (directly or through `app.role()` / `app.dealer_org_id()`), every new table RLS on with explicit grants.
- New screens: `frontend-design` while building, then `web-design-guidelines` and `unslop-ui`; follow `DESIGN.md` (light only, semantic tokens, radius tokens,
  44px targets, dock ≤ 5 tabs, sentence case, VESLA / Wonderwud / General as written).
- Every server action / route handler authorizes first (`requireDealer` / `authorizeDealer` or the internal `authorize*`) and validates with Zod. Never trust a client
  price, policy, brand or org id.
- Update `docs/DB_SCHEMA.md`, `docs/TASKS.md`, `CLAUDE.md` (a "Dealer portal (Phase 2)" section; rule 5 list of service-role uses; rule 1 dealer views) and the
  checklist at the top of this file.
- **Verify gate (every batch):** `npm run typecheck`, `npm run lint`, `npm run build` (exit 0), `npm run cloud:sql`, then the user pastes the new migration on Cloud
  and the batch's manual checks run on `npm run dev`.

## Batch 1: dealer identity, invite + activation, device lock, empty shell (Dec 9–10) · `030_dealer_onboarding.sql`
**SQL (030, mirrored into 001 / 002)**
- `dealer_orgs` + `dealer_code` (unique), `status` (`PENDING | ACTIVE | SUSPENDED | REVOKED`), `contact_name`, `mobile` (`^[6-9][0-9]{9}$`), `allowed_brands brand_pool[]`,
  `salesperson_id`, `customer_id`, `max_sub_users` (default 2, 0–20), `seats_requested`, `seats_requested_at`, `approved_by`, `approved_at`, `status_changed_at`, `created_by`.
  `shop_name` = Firm name; `assigned_brand` / `default_markup_*` stay, unused.
- `profiles` + `terms_version`, `terms_accepted_at`, `activated_at`.
- `dealer_invites` (RLS on, no policies; service role + definer RPCs).
- `doc_sequences` prefix check + `DL`, `CMP`, `LB`; an internal numbering helper usable from definer RPCs.
- `staff_devices`: kind check + `'dealer'`, owner check (`kind <> 'dealer' or profile_id is not null`), unique index one live dealer device per profile.
- `app.is_dealer_uid()`; new `app.session_ok()`, `public.my_device_status()`, `app.session_bound()` (dealer = always enforce, no unlock switch, no shared tablet).
- Drop view `products_dealer`, policies `dealer_orgs_owner_update` and `dealer_orgs_member_select` (replaced by RPC `my_dealer_context()`), and the dealer branch of
  "product images: internal read".
- `app.can_approve_dealers()` (owner, or manager with `manage_customers`).
- RPCs: `create_dealer_invite` (OWNER kind: `manage_customers`; REINSTALL: approvers), `app.register_dealer_from_invite` (service_role only; built as `public.register_dealer_from_invite`, because the Data API cannot call the `app` schema, with service-only `dealer_invite_check` and `dealer_reserve_code`), `admin_list_dealers`,
  `admin_decide_dealer` (approve / reject; reject deletes that profile's sessions), `admin_set_dealer_status` (**suspend / revoke deletes every
  `auth_device_sessions` row of all the org's profiles**), `admin_reset_dealer_device`, `dealer_accept_terms`, `my_dealer_context` (safe org fields, me, salesperson
  name + phone).
- Check row at the end: device kind constraint includes dealer, `products_dealer` absent, `dealer_orgs_owner_update` absent, guarded roots still call `session_ok`.

**TS**
- `src/lib/auth/portal.ts` (+ `dealer`), `src/lib/auth/employee.ts` (`dealerEmail`, `DEALER_CODE_RE`), new `src/lib/auth/password-sign-in.ts` (core of the staff
  sign-in; `src/app/login/actions.ts` moved onto it with the same behaviour), `src/lib/auth/session.ts` (`requireDealer`, `authorizeDealer`, dealer → `/dealer`),
  `src/lib/device/lock.ts` (dealer branch), `src/lib/dealer/invites.ts` (code / token generation, HMAC with a server secret), `src/middleware.ts`, `public/sw.js`.
- Pages: `(dealer-public)/dealer/{login,join/[code],activate}`, `(dealer-app)/dealer/{layout,page,account,terms}` (Home stub: welcome, assigned brands, call
  salesperson; account: sign out), dealer manifest route.
- Internal: `(internal)/admin/dealers/{page,actions,dealers-view}` (copy the `/admin/devices` and `/admin/employees` patterns: Pending / Active / Suspended pills,
  approve sheet, invite sheet with the token shown once, reset device, re-install code, block log), `customers/[id]/invite-dealer.tsx` (B2B segments only),
  `src/lib/nav.ts` (`manageNav`, `ROUTE_PERMISSION`), `admin/admin-nav.tsx`, Home console link.
- `scripts/build-cloud-sql.ts`: compare the 001/002 mirrors of every `>>> NNN:` block (fail on drift).

**Verify**
- Gate: typecheck, lint, build (exit 0), cloud:sql; read 030 once more for idempotency and `session_ok`; paste on Cloud.
- On `npm run dev`: invite → register on phone A → approve → activate on phone A; the same Dealer ID on phone B is blocked and logged; staff `/login` refuses the
  Dealer ID with the generic message; a dealer cannot open `/`, `/catalogue`, `/customers`, `/admin/*`; staff cannot open `/dealer/*`; 5 wrong tokens burn the
  invite; an expired link is refused; suspending the org signs the dealer out on the next click; the typed invite-code path works inside an installed app.

## Batch 2: pricing, dealer catalogue, sub-team, watermark, hide prices (Dec 11–12) · `031_dealer_pricing_catalogue_team.sql`
**SQL (031)**
- `dealer_pricing` (closed table), `app.dealer_price_rule()`, views `dealer_products` and `dealer_variants` (grant select to authenticated only).
- RPCs: `admin_set_dealer_pricing` (DP owner-only), `admin_decide_seat_request`, `admin_set_dealer_person_active` (deactivate deletes that person's sessions),
  `dealer_invite_staff` (seat check: active + pending staff < `max_sub_users`), `dealer_decide_staff`, `dealer_set_staff_pricing` (ceilings),
  `dealer_set_staff_active` (**deactivate deletes that person's `auth_device_sessions` rows**), `dealer_reset_staff_device`, `dealer_request_seats`.

**TS**
- `src/lib/dealer/{viewer,catalogue,media,hide-prices,hide-prices-shared}.ts` (`media.ts`: server-only signer for product-image paths returned by the dealer views),
  `src/lib/price-guard.ts` (`'display'` access), `ProductShowcase` (`actions`, display price), `ProductLightbox` (`overlay`),
  `components/dealer/{watermark,price-toggle,dealer-price}.tsx`.
- Pages: `(dealer-app)/dealer/{page (Home: brand portals + Recently added),catalogue,products/[id],p/[sku],scan,team}`, `api/dealer/search/route.ts`; internal
  `p/[sku]` dealer redirect; `/admin/dealers` pricing picker, dealer people list (activate / deactivate / reset device), seat requests.
- New `scripts/dealer-api-probe.ts` (read-only, against Cloud, run by the user with a test dealer): signs in straight against Supabase Auth and expects zero rows from
  `products`, `product_variants`, `products_public`, `products_mrp`, `dealer_products`, `dealer_pricing`, `dealer_orgs`, `customers`, and a refused Storage list of `product-images`.

**Verify**
- Gate: typecheck, lint, build (exit 0), cloud:sql; paste 031.
- For each policy (owner NO_PRICE / SRP / DP / MARKUP; each staff option) inspect the RSC payload and `/api/dealer/search` JSON in DevTools: **no** `dp_price`,
  `mrp_price`, `price_delta` or `markup` keys anywhere, and no `price` key at all for NO_PRICE or hidden prices; an unassigned brand's SKU at `/dealer/p/<sku>` is
  "not found"; Recently added shows assigned brands only; the watermark shows on priced screens and inside the lightbox; a deactivated sub-staff member is signed
  out on the next click; the probe script returns zero everywhere.

## Batch 3: enquiry list + lookbook share log (Dec 13–14) · `032_dealer_enquiries_lookbook.sql`
**SQL (032)**
- `dealer_enquiries` (price-free items jsonb, target `SALESPERSON | DEALER_OWNER`) + RPC `log_dealer_enquiry` (validates items against `dealer_products`, returns
  the recipient's phone). Internal read: approvers + the org's salesperson.
- `lookbook_shares` + RPC `log_lookbook_share` (ref `LB-YYYY-NNNN`); owner reads all, preparer reads own.

**TS**
- `src/lib/dealer/{enquiry-storage,enquiry-text}.ts`, `components/dealer/{enquiry-actions,enquiry-list}.tsx`, `(dealer-app)/dealer/enquiry/page.tsx`, product page actions.
- `src/lib/pdf/lookbook-pdf.ts` (ref, prepared by / for, cover polish, optional diagonal watermark; `assertPriceFree` stays), `api/docs/lookbook-pdf/route.ts` (log
  first, print the ref), new `api/dealer/lookbook-pdf/route.ts` (dealer, price-free, watermark), recent enquiries on the `/admin/dealers` detail.

**Verify**
- Gate: typecheck, lint, build (exit 0), cloud:sql; paste 032.
- WhatsApp text on Android and iPhone (firm, product, colour, SKU, qty; no price); sub-staff "Send to my owner" reaches the dealer owner's number; the PDF footer
  ref matches the `lookbook_shares` row; a dealer PDF has the watermark and no price.

## Batch 4: complaints, inspection, decision, pickup QR (Dec 14–16) · `033_dealer_complaints_pickup.sql`
**SQL (033)**
- Bucket `complaint-media` (private, 1 MB, `image/webp`, `audio/mp4`, `audio/webm`), `dealer_complaints`, `complaint_inspections`, storage policies +
  `app.can_read_complaint_media(name)`.
- RPCs: `dealer_submit_complaint` (description or voice required, ≤ 3 photos in the caller's folder), `sales_acknowledge_complaint`, `sales_submit_inspection`,
  `office_decide_complaint` (mints the pickup token for RETURN / REPLACEMENT / SERVICE), `confirm_complaint_pickup` (any active internal session; single use),
  `office_close_complaint`, `get_complaint_counts`.

**TS**
- `next.config.ts` (`microphone=(self)`), `components/voice-recorder.tsx` + `src/lib/audio/mime.ts`.
- Dealer: `(dealer-app)/dealer/complaints/{page,new,[id]}` (Register a complaint on Home and the product page; timeline; pickup QR; 30 s poll while visible).
- Internal: `(internal)/complaints/{page,[id]}` (salesperson: their dealers' open complaints, listen / view, inspection report; approvers: decision panel),
  `(internal)/pickup/{page,[token]}` (scanner + confirm with optional photo; driver landing), `src/lib/qr/payload.ts` (`pickupQrUrl`, `parsePickupQr`),
  `scan-view.tsx` dispatch, Pending tab "Complaints" for approvers, Home card "Scan a return pickup" for internal accounts.
- `scripts/build-cloud-sql.ts`: `BUCKETS` + `complaint-media`, check row expects 8 private buckets.
- Driver account (guardrail 2): document in `CLAUDE.md` how to create one (`marketing_staff`, designation "Driver", every switch off); its home route goes to `/pickup`.

**Verify**
- Gate: typecheck, lint, build (exit 0), cloud:sql; paste 033.
- Record on iPhone Safari and Android Chrome and play each on the other phone (download fallback visible); 3-photo cap; video refused; the dealer never receives
  inspection fields (RPC result + payload check); decision → QR → scanned by the driver account → the dealer card shows "Picked up" within 30 s; a second scan is
  refused; the driver account sees no catalogue, no price and no customer anywhere.

## Honest risks
- **Batch 1 is the heaviest** (new door, device-lock change, public registration). If it slips past Dec 10, complaints move after the expo.
- **iPhone cookie jars**: the bound browser must be the one the dealer keeps using; the typed invite-code path and the re-install code cover the Home Screen app.
- **Watermarks deter, they do not prevent**: cropping or a second camera beats them; the web cannot block screenshots.
- **Voice playback** across WebM / MP4 is the least certain item; the download fallback is mandatory.
- **Service role grows** (dealer registration, activation password, dealer photo signing): each use is server-only, after its own checks, and listed in `CLAUDE.md` rule 5.
- **In-memory rate limits** are per instance, so invite-token attempts are counted in the database too.
- **Phase 1 dependency**: 030 assumes 028 and 029 are on Cloud. The dealer lock is independent of the staff mode, so staff can stay in audit.
- **Re-runs**: re-running 029 or earlier restores the placeholder leaks until 030 … 033 are run again.
