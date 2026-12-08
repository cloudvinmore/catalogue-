# Standalone reset plan: Phase 1 lean showroom app

Status: approved 2026-12-08. Planning only; nothing below has been built yet.
Execution: one batch per fresh Sonnet session, in this order: **1 → 2 → 3A → 3B**. The batches share files (home page, admin/employees, middleware, product page), so do not run them in parallel.

## How to run a batch (every session)
1. Read `CLAUDE.md`, `DESIGN.md`, this file, and `docs/DB_SCHEMA.md` (for any batch with SQL).
2. **Cloud-first rule:** never start `dev:local`, `local:supabase`, `local:reset`, `local:smoke` or PGlite. Use `npm run dev`, `npm run typecheck`, `npm run lint` and `npm run build`.
3. Before any SQL or RLS change, load the `supabase-postgres-best-practices` skill. SQL must be idempotent; compare enum values as text; never require ownership of `storage.*` or `auth.*`.
4. **Migration convention** (same as 027):
   - Header: run order, plus which re-runs require this file again.
   - Put a verbatim copy of the schema/functions part into `001_initial_schema.sql` under `-- >>> NNN:schema`, and of the policies/grants part into `002_rls_policies.sql` under `-- >>> NNN:access`.
   - Add the file to the `mirrors` list in `scripts/local-supabase/smoke.ts`. This is a file edit only; never run smoke.
5. After SQL: run `npm run cloud:sql`, and **check the assertions in `scripts/build-cloud-sql.ts`**:
   - `BUCKETS` stays 7;
   - `key_functions_expect_6`;
   - `guard_triggers_expect_3`;
   - `tables_without_rls_expect_0`;
   - every `create table` in a later migration must also appear in 001 (rule at lines 62-66);
   - `add value` needs `if not exists`, and no `drop type` / `rename value`.

   The command must finish green. The user pastes the new migration file **on its own** in the Cloud SQL Editor (it is idempotent). The regenerated bundle is for fresh installs.
6. Update `docs/TASKS.md`, `docs/DB_SCHEMA.md` and the matching `CLAUDE.md` sections as each batch lands. Mark the batch done at the bottom of this file.

## Decisions (from the owner and management review)
- **Standalone app.** No ERP/accounting or live-stock link. Phase 1 = showroom + sales + digital marketing + single-device security. Phase 2 = external dealer app (design compatibly, do not build).
- **Four internal roles:**

  | Role | Who | Scope |
  |---|---|---|
  | `super_admin` | Owner, `/owner/login` | Everything |
  | `manager` | Sales manager | `/team`, products and pricing, `/pending` |
  | `sales_staff` | Sales team | Catalogue, customers, shortlist / lookbook / quotation, follow-ups |
  | `marketing_staff` | Digital marketing / Graphics | `manage_media`, **zero prices ever** |

- **Retired:**
  - Roles and departments: Warehouse, Production, Accounts, Security.
  - Modules: `/despatch`, `/gate`, stock pings / Ask Warehouse, stock verification, Razorpay payment links, payment verification, verified-PI export, PI lock / advance / delivery, sales-side claims (claims move to the Phase 2 dealer app).
- **Orders = slim quotation.** Shortlist → price-free Lookbook PDF, plus a priced Quotation PDF (Draft → Quotation sent, Revise = new draft, Cancel).
- **GST:** MRP **includes** GST; DP is **+ GST**.
- **Devices:** one personal device per person, plus owner-approved shared showroom tablets.
- **Wording:** sentence case and British "Colour" (DESIGN.md rule stays). Fix only the inconsistencies.

## Audit facts the batches rely on
- The latest migration is **027**. New ones: **028** (lean core), **029** (device lock). Batches 3A and 3B have no SQL.
- `public.user_role` is an enum; its values cannot be dropped. `profiles.department` is free text.
- RLS roots:
  - `app.role()` (001:121) and `app.has_permission()` (008:115), both reading `profiles where id = auth.uid()`;
  - `app.is_internal()` → `app.is_internal_role(app.role())`;
  - `app.can_work_orders()` (008:140) = create_orders or verify_stock.
- Newest definitions:
  - `app.permission_keys / is_internal_role / is_price_blocked / default_permissions / effective_permissions`: 021:26-113;
  - `app.is_team_role`: 013:34;
  - `app.guard_profile_write`: 016:12 (no role names; calls `permission_keys` and `is_team_role`).
  - 022-027 do not redefine these.
- Totals are computed in TypeScript (`src/lib/money.ts`, `recalcOrder` in `src/lib/orders.ts`); SQL only stores them (007:237). So the GST change needs no SQL.
- The Lookbook (`/catalogue/lookbook`, `POST /api/docs/lookbook-pdf`, `src/lib/pdf/lookbook-pdf.ts`) is already price-free and needs no customer (max 12 products).
- The Compare tray (`src/components/compare-tray.tsx`) uses sessionStorage `indfurn_compare_tray`, max 3. `addItemToDraft` (orders.ts:164) requires an active visit.
- Specs are flat `products.specs` jsonb (`src/lib/specs.ts`). No key whitelist in SQL, but `app.valid_product_specs` (018:374) caps specs at **26 keys**.
- Hero pools are keyed `WESTLA | WONDERWOOD | BOTH | GENERAL` in `app_settings.hero_banners`. The D2C/B2B switch is `src/components/price-mode-toggle.tsx`. `indfurn_present` is in middleware `RETIRED_COOKIES`.

---

## Batch 1: lean core (removal + slim quotation), migration 028

### SQL: `supabase/migrations/028_lean_core_roles.sql`
- Header: idempotent; run after 027; re-run after re-running 008, 013, 016, 018 or 021 to 027 (they bring back older `effective_permissions` / role lists).
- **Commented preview block first.** The user runs it and reviews the result before pasting the rest. It should list:
  - every profile that will be deactivated: role in the retired four, or `role = manager` with department `~* '(warehouse|production|account|security)'`;
  - every active profile whose `manager_id` points at one of them;
  - the counts of orders in `PENDING_STOCK_CHECK / STOCK_VERIFIED / PI_LOCKED / ADVANCE_PAID`;
  - the count of pending `staff_requests` for retired roles.
- Steps:
  1. **Deactivate** those profiles (`is_active = false`). Never delete profile rows. First confirm that `guard_profile_write` (016) allows a SQL Editor update where `auth.uid()` is null.
  2. **Strip retired flags** from stored permissions: `permissions - array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']` where present.
  3. Set **pending** `staff_requests` whose target is a retired role to rejected, with a note (read 018/024 for column names). Re-add the `target_role` check (and the 024 reviewer check) for the remaining roles **NOT VALID**, so historic rows stay valid. Redefine `submit_staff_request` so it accepts only the remaining roles.
  4. Redefine:
     - `app.permission_keys()`: 8 keys: view_catalogue, view_mrp, view_dp, manage_customers, create_orders, manage_products, manage_team, manage_media;
     - `app.is_internal_role()`: super_admin, manager, sales_staff, marketing_staff. Dealer roles stay out;
     - `app.is_team_role()`: sales_staff, marketing_staff;
     - `app.default_permissions()` and `app.effective_permissions()`: the 021 bodies without the security / despatch / stock / payment / claims branches. Keep the marketing ceilings (no view_mrp, view_dp, manage_products, customers, orders or team);
     - `app.can_work_orders()` = `has_permission('create_orders')`;
     - keep `app.is_price_blocked` true for the retired roles (defence in depth).
  5. Add `profiles_retired_roles_inactive check (not is_active or role::text not in ('warehouse_staff','production_staff','accounts_staff','security_staff'))`: drop if exists, add NOT VALID, then VALIDATE (after step 1).
  6. **Freeze the ERP RPCs.** A `DO` block loops over `pg_proc` in `public` by name and runs `revoke execute ... from public, anon, authenticated` on every overload of: `request_stock_check`, `confirm_stock_verified`, the PI-lock function (confirm its name in 007), `apply_advance`, `verify_order_payment`, `send_order_to_warehouse`, `get_order_despatch_status`, `list_warehouse_despatches`, `update_warehouse_despatch`, `lookup_gate_pass_by_token`, `confirm_gate_despatch_exit`, `list_stock_checks`, `get_stock_check`, `respond_stock_check`, `mark_order_delivered`, `search_claimable_orders`.
     - Do **not** drop tables, enums, statuses or the `gate-photos` bucket (data retention; the bundle checks 7 buckets and 6 key functions).
  7. Redefine `app.valid_product_specs` with the cap raised from **26 to 40** keys (copy the 018 body; only the number changes). Batch 3A needs this.
- Check that `supabase/seed.sql` inserts no retired roles. Then do the mirrors and `npm run cloud:sql` (see "How to run a batch").
- **Cloud bundle check for 028** (`scripts/build-cloud-sql.ts`):
  - `BUCKETS` stays 7 (`gate-photos` is kept);
  - `key_functions_expect_6` still holds (`search_claimable_orders` is revoked, not dropped);
  - `guard_triggers_expect_3` is unchanged (`profiles_guard_write`, both tier guards);
  - 028 creates no tables;
  - no `drop type` / `rename value`.

  The command must finish green.

### Delete
- Pages:
  - `src/app/(internal)/despatch/**`, `src/app/(internal)/gate/**`, `src/app/(internal)/claims/**`, `src/app/(internal)/admin/claims/**`, `src/app/(internal)/stock-actions.ts`
  - `orders/payments-verify-panel.tsx`, `orders/[id]/payments-panel.tsx`, `orders/[id]/despatch-card.tsx`, `orders/[id]/discount-approval.tsx`, `pending/discount-queue.tsx` (and the discounts tab)
- APIs: `src/app/api/stock-checks/**`, `api/payments/**`, `api/claims/**`, `api/webhooks/razorpay/**`, `api/orders/export-verified/**`
- Libraries: `src/lib/payments/**`, `src/lib/stock-checks.ts`, `stock-checks-shared.ts`, `despatch.ts`, `despatch-shared.ts`, `claims.ts`, `src/lib/pdf/gate-pass.ts`
- Components: `src/components/ask-warehouse.tsx`, `stock-pings.tsx`, the stock-ping alert on `/scan`, claim-only components

### Edit
- **`src/lib/auth/permissions.ts`:**
  - `PERMISSIONS` 8 + labels;
  - `TEAM_ROLES = ['sales_staff','marketing_staff']`, `REQUEST_ROLES` same; drop `SECURITY_DEPARTMENT`;
  - `DEPARTMENTS = ['Sales & Marketing', 'Management']`; `suggestedRole` → sales_staff;
  - `effectivePermissions` mirrors the new SQL; update `isPriceBlocked`, `canWorkOrders` (= create_orders), `getHomeRouteForUser` (no `/gate`), `getStartScreenForUser`, `permissionStates`, `pendingTabs`;
  - remove `canRequestStockCheck`, `canAnswerStockChecks`, `canReviewDiscounts`.
- **Other auth and types:**
  - `src/lib/auth/roles.ts`: drop the verifyPayments / despatch / gate / claims / resolveClaims capabilities;
  - `src/lib/auth/portal.ts`: staff door = manager, sales_staff, marketing_staff;
  - `src/lib/types.ts`: `INTERNAL_ROLES` = 4; `ROLE_LABEL` keeps the retired labels suffixed "(retired)" for history screens;
  - `src/lib/validation/employee.ts`.
- **`src/lib/nav.ts`:** remove the DESPATCH / GATE / CLAIMS constants, dock entries, sideExtraNav, manageNav `/admin/claims`, and the `ROUTE_PERMISSION` rows; `/orders` needs `create_orders`.
- **`src/middleware.ts`:** remove `/despatch` and `/gate` from `ROLE_GATES`; drop `/api/webhooks/` from `PUBLIC_PATHS`.
- **Home** (`src/app/(internal)/(home)/page.tsx`, `pending-home.tsx`):
  - remove Log a claim, My claims, Review claims, Despatch & Gate Pass, Security Gate;
  - remove the price-free "Daily jobs" grid and the `security_staff` redirect;
  - remove `PaymentsBannerSection` / `countPendingPaymentVerifications` and the stock-ping part of `PendingBanner`.
- **Pulse and layout:** `src/lib/pulse.ts` drops payment figures; `src/app/(internal)/layout.tsx:65`.
- **Orders:**
  - `orders/page.tsx`: groups Drafts, Quotations, Earlier PIs (read-only), Cancelled; drop the accounts desk.
  - `orders/[id]/page.tsx` + `order-actions.tsx`: keep GstToggle, NotesField, Create quotation, Revise, Cancel, PDF and share; remove the StockCheck / StockVerified / Delivery / Payments panels, despatch, discount approval and claims. A locked PI renders read-only with its PDF.
  - `src/lib/orders.ts`: remove the stock, payment, despatch, send-to-warehouse, claims and verified-export code; `loadOrder` stops reading payments, links and passes; `runOrderOp` keeps the line ops, GST type, notes, finalize quotation, revise and cancel.
  - **Server-side discount cap** on line writes: the caller's limit from `discount_caps` via `effectiveDiscountPct`; the owner has no cap. Refuse above the cap with a plain error.
  - `src/lib/orders-shared.ts`: `nextSteps`.
  - `orders/actions.ts`: keep `repeatOrderToDraft`; remove discount approval, reprice-only-for-PI paths if unused, `verifyOrderPayment`, `sendOrderToWarehouse`.
- **Product, scan, customer, kiosk:**
  - `src/components/product-showcase.tsx`: remove `AskWarehouse` and "Log a return claim";
  - the `/scan` page: remove the stock-ping alert;
  - `customers/[id]/page.tsx`: remove "Claims linked to this customer";
  - `src/components/auto-kiosk.tsx:44`.
- **Admin, team, pending:**
  - `admin/scoreboard`: drop pending stock pings;
  - `admin/employees/employees-view.tsx`: role and department pickers, security pairing;
  - `team/*`;
  - `admin/staff-media/new-request-sheet.tsx`;
  - `pending/actions.ts`, `pending/staff-requests.tsx`;
  - `src/components/staff/permission-switches.tsx`.
- **Scripts and env:**
  - `scripts/import-staff-excel.ts`: `DEPT_RULES` skip retired departments with a report line; remove `SECURITY_IDS`;
  - `scripts/dev-cloud.ts`, `scripts/seed-cloud-demo.ts`;
  - `.env.example`: remove `RAZORPAY_*` and `PAYMENT_MOCK_MODE`;
  - check that `PAYMENT_MOCK_MODE` was on in `.env.local`, so no live links remain.
- **Docs:**
  - `CLAUDE.md`: rewrite Roles; remove the M5 payment/webhook text, the 021 Accounts/Despatch/Gate, 026 stock pings, 027 and claims sections, the security/accounts rules in 018/024, and the `verify_stock` mentions; add a short "Lean core (028)" section.
  - `docs/DB_SCHEMA.md`: retired roles + frozen tables.
  - `docs/TASKS.md`.
  - `smoke.ts`: update the permission parity table + mirrors (file edit only).

### Verify
- `npm run typecheck`, `npm run lint`, `npm run build`; `npm run cloud:sql` green.
- `rg "warehouse_staff|security_staff|accounts_staff|production_staff|verify_stock|verify_payments|manage_despatch|gate_security|log_claims" src` should leave only the history labels.
- The user runs the 028 preview, reviews it, then pastes 028.
- `npm run dev`, then sign in as the owner, VN1004 (manager), a sales person and EMP-007 (marketing):
  - no removed items in the dock, Home or menus;
  - `/despatch`, `/gate` and `/claims` return 404;
  - draft → Create quotation → PDF works;
  - an old PI opens read-only;
  - a retired account gets the generic sign-in error.

---

## Batch 2: single-device lock, migration 029

**The idea:** "device" means one browser profile on one phone or tablet, identified by a server-minted secret cookie. It is checked at sign-in, on every request, and **in RLS**. RLS has to check too, because anyone with an ID and password can call Supabase Auth directly with the public anon key and query PostgREST from any device, skipping our sign-in action, door rule and limiter. The database must trust only sessions that our sign-in flow registered.

### SQL: `supabase/migrations/029_single_device_lock.sql`
All new tables have RLS on and **no policies**: service role or SECURITY DEFINER RPCs only. Each `create table` is also mirrored in 001.
- **`staff_devices`**
  - Columns: `id uuid pk, kind text check in ('personal','shared'), profile_id uuid null references profiles on delete cascade, key_hash text unique not null, label text, ua_summary text, bound_at timestamptz, last_seen_at timestamptz, created_by uuid, revoked_at timestamptz`.
  - Partial unique index `(profile_id) where kind = 'personal' and revoked_at is null`: one personal device, structurally.
  - The `kind` check is written so that a Phase 2 `'dealer'` kind can be added.
- **`staff_device_settings`**: `(profile_id pk references profiles on delete cascade, lock_enabled boolean not null default true)`. No row means the lock is on. Do not touch `guard_profile_write`.
- **`auth_device_sessions`**: `(session_id uuid pk, profile_id uuid not null, device_id uuid references staff_devices on delete cascade, created_at, last_seen_at)`.
- **`device_block_events`**: `(id bigserial, profile_id, employee_code, reason text check in ('other_device','no_key','unregistered_session','shared_not_allowed'), portal, ua_summary, ip_hint, created_at)`. Prune after 90 days inside the list RPC or a small cleanup function.
- **`device_pairing_codes`**: `(id, code_hash text unique, label, created_by, expires_at, used_at)`. Codes last 10 minutes and are single use.
- **`app_settings` key `device_lock`** = `{"mode":"off"}` by default (`off | audit | enforce`). Only the owner writes it, through the RPC below.
- **`app.session_ok()`** (STABLE, SECURITY DEFINER, `search_path = ''`):
  - `off` / `audit` → true;
  - `enforce` → `exists (select 1 from public.auth_device_sessions s where s.session_id = nullif(auth.jwt()->>'session_id','')::uuid and s.profile_id = auth.uid())`.
- **Gate the RLS roots:**
  - redefine `app.role()` and `app.has_permission()` (latest bodies: 001:121, 008:115) with `and app.session_ok()`;
  - grep 002 and later for policies that use `auth.uid()` without these helpers (own profile, follow-ups, passkeys, etc.) and add `app.session_ok()`;
  - the public staff card (`get_public_staff_card`, anon) stays untouched.
- **Owner RPCs** (SECURITY DEFINER; each starts with `app.is_admin()`, else `42501`):
  - `admin_list_staff_devices()`;
  - `admin_list_device_blocks(p_days int)`;
  - `admin_reset_staff_device(p_profile uuid)`: sets `revoked_at` on the personal device and deletes its sessions;
  - `admin_set_device_lock(p_profile uuid, p_enabled boolean)`;
  - `admin_create_pairing_code(p_label text, p_code_hash text)`;
  - `admin_revoke_shared_device(p_id uuid)`;
  - **`admin_set_device_lock_mode(p_mode text)`**: refuses `'enforce'` unless the caller's current `session_id` exists in `auth_device_sessions` for the caller (self-lockout guard);
  - **`admin_sign_out_everyone()`**: deletes every `auth_device_sessions` row **except the caller's own `session_id`**.
- **Self RPC:** `my_device_status(p_key_hash text) returns text` (`'ok' | 'blocked' | 'off'`). It checks that the session is registered and its device's `key_hash` equals `p_key_hash`, or that the person's lock is off. It updates `last_seen_at` at most every 5 minutes.
- Bundle checks: `tables_without_rls_expect_0` must stay 0. Optionally add check rows `device_tables_expect_5` and the `device_lock` setting present.

### App
- **`src/lib/device/device-key.ts`:**
  - cookie `indfurn_device_key`;
  - `mintDeviceKey()` (32 bytes `randomBytes`, base64url), `hashDeviceKey()` (SHA-256 hex);
  - cookie options `HttpOnly; Path=/; SameSite=Lax; Max-Age=400 days`, with `Secure` following `isHttpsRequest`;
  - re-issue on every sign-in; **never cleared on sign-out or lock**.
  - **Lax, not Strict:** with Strict the cookie is not sent when someone opens a QR sticker from the phone camera or a WhatsApp link, so every such scan would look like a new device.
- **`src/lib/device/lock.ts`** (server-only, service role; add device binding to CLAUDE.md rule 5):
  - `checkAndBindDevice({ profileId, employeeCode, portal, cookieValue, headers })`:
    - mode `off` or lock off for this person → allow (still bind the first device for information);
    - no personal device → bind this cookie (mint if absent; atomic `insert … on conflict do nothing`, then re-select);
    - the cookie hash matches this person's active device, or an active **shared** device → allow;
    - otherwise → block (in `audit` mode: log and allow).
  - Also: `registerSession(sessionId, profileId, deviceId)`, `logBlock(...)`, `deleteSession(sessionId)`.
  - `DEVICE_LOCK_DEV_BYPASS=true` skips only the binding comparison, and only when `NODE_ENV !== 'production'`: dev uses the same Cloud project, and localhost is a different "device" from the live domain.
- **`src/lib/device/ua.ts`:** a short label from the user-agent, for example "iPhone · Safari".
- **`src/lib/device/pairing.ts`:** code generation (8 characters, no look-alike letters) and hashing.
- **`src/app/login/actions.ts` `signIn`** (both doors):
  1. Existing zod, rate-limit and `accountLocked` steps.
  2. Verify the password on a **non-persisting** Supabase client (same pattern as `src/app/(internal)/account/actions.ts:79`). No cookie yet.
  3. Read the profile with the service role and run the existing door checks. On failure: sign out the throwaway client and return the generic error.
  4. `checkAndBindDevice`.
  5. **Block:** sign out the throwaway client (this revokes that session), log the event, and return "This account is locked to another registered device. Ask the owner to reset it." It only shows after a correct password and is not counted by the account limiter.
  6. **Allow:** `registerSession` with the `session_id` claim of the new access token, then `setSession()` on the cookie client, set the device cookie, and continue with the existing steps (`clearFailures`, `deactivateVisit`, redirect).
- **`signOut` / `lockSession`:** delete this session's `auth_device_sessions` row. Keep the device cookie.
- **`src/app/api/webauthn/login/verify/route.ts`:** run `checkAndBindDevice` after `verifyAuthenticationResponse` and **before** `generateLink` (a blocked device never gets a session). After `verifyOtp`, `registerSession`; on failure, `signOut`.
- **`src/lib/auth/session.ts` `getSessionProfile`:**
  - call `my_device_status(hash)` in parallel with the profile read;
  - on `'blocked'` return null with a `deviceBlocked` flag;
  - `requireSession` / `requireRole` / `requirePermission` redirect to `/auth/device-check`; `authorize*` return the session error (APIs answer 401).
- **`src/app/auth/device-check/route.ts`** (GET route handler, so it can set cookies):
  - read the role server-side first;
  - delete the session row and `signOut({ scope: 'local' })`;
  - redirect `super_admin` → `/owner/login?device=blocked`, everyone else → `/login?device=blocked`.
  - `/login` must still never name `/owner/*`.
- **`src/app/api/devices/pair/route.ts`:** public `POST`, rate limited, code in the body. It validates the code hash, expiry and unused state, mints or reuses the device cookie, and inserts a `shared` device with the owner's label.
- **`src/middleware.ts`:**
  - stays database-free;
  - add `/auth/device-check` and `/api/devices/pair` to `PUBLIC_PATHS`;
  - **deny `/dealer/*`** (404) until Phase 2.
- **Login UI** (`login-form.tsx`, `owner-login-form.tsx`):
  - a `?device=blocked` note, in the style of `LockedNote`;
  - on `/login` a small "Set up as showroom tablet" link → `?pair=1` panel (code entry);
  - one iOS line on `/login`: "On iPhone/iPad, install to Home Screen first, then sign in inside the installed app."
- **`/admin/employees`** (`actions.ts`, `employees-view.tsx`; owner only via `authorize(['super_admin'])`):
  - device chip per person ("iPhone · Safari · bound 3 Dec · seen today");
  - **Reset device** (confirm sheet, optional "also remove passkeys" for a lost phone; calls `clearFailures`);
  - **Single-device lock** switch.
- **New owner page `/admin/devices`** (`page.tsx`, `devices-view.tsx`, `actions.ts`, `loading.tsx`; `requireRole(['super_admin'])`; link in `manageNav`):
  - mode Off / Audit / Enforce. The server action also confirms that this request's device cookie hash matches the owner's registered session before enforce;
  - shared tablets (Add tablet → shows the pairing code once; Revoke);
  - blocked sign-ins, last 30 days;
  - **Sign out everyone** (keeps the owner signed in);
  - the same iOS helper line.
- **Owner Home pending banner:** the number of blocked sign-ins today.
- **`scripts/reset-device.ts`** + package.json `reset-device` (`npm run reset-device -- --code EMP-001`, service role, same style as `create-admin`) for owner break-glass. Document the one-line SQL alternative too.
- **Docs:** a CLAUDE.md "Single-device lock (029)" section (rollout, iOS rule, break-glass); DB_SCHEMA.md; TASKS.md.

### Rollout (tell the user)
1. Paste 029 (mode `off`).
2. Deploy. Sessions are registered from now on.
3. Owner switches to **Audit** for 2 to 3 days. Bindings build up and the would-be blocks are visible.
4. Owner switches to **Enforce** at a quiet time. Everyone signs in once, because older sessions are not registered.
5. Switch the production domain **before** enforcing, because a new domain means new cookies for everyone.

### Verify
- typecheck, lint and build pass; `npm run cloud:sql` green; the user pastes 029.
- Chrome sign-in → the binding shows on `/admin/devices`.
- **Audit:** the same account in Edge (a separate cookie store) is allowed and logged.
- **Enforce** is refused while the owner's own session is unregistered. After the owner signs in again, enforce:
  - Edge is blocked with the message and **no `sb-` cookies are set** (devtools);
  - Chrome keeps working.
- **Reset device:** Chrome's next navigation → `/login?device=blocked`, and signing in again rebinds. For the owner it lands on `/owner/login?device=blocked`.
- **Direct API:** a GoTrue password grant with the anon key, then a `products_mrp` select → no rows in enforce mode.
- **Sign out everyone:** staff are signed out and the owner stays signed in.
- Pair Edge as a shared tablet → another staff member signs in there.
- The passkey sign-in path behaves the same as the password path.

### Known limits (document, do not try to solve)
- **iOS:** Safari and the installed Home Screen app keep separate cookie stores (recent iOS seems to copy them once at install time, but treat that as unverified). Rule for staff: install first, then sign in only inside the app.
- **New device by definition:** private mode, "Clear website data", or a second browser.
- **Safari ITP:** the 7-day cap targets script-written storage, not HttpOnly cookies that our own server sets on the same host. Keep the app and its cookie on one host.
- **Device compromise:** no web-only scheme can stop someone stealing a phone's whole cookie store. The lock stops password sharing, colleagues signing in for each other, and direct API sign-ins. Passkeys add biometric verification but sync between a person's devices; the device cookie closes that gap.
- `scripts/import-products.ts` signs in through GoTrue directly, so enforce mode blocks it (dev-only; never run against Cloud anyway).

---

## Batch 3A: pricing, product page, specs, customers (no SQL; 028 must be pasted)
1. **GST basis** (`src/lib/money.ts`, `recalcOrder` in `src/lib/orders.ts`, `src/lib/pdf/order-pdf.ts`, `PriceBlock` in `src/components/product-showcase.tsx`, compare and catalogue price labels):
   - **MRP lines are GST-inclusive:** taxable = `round2(gross / (1 + r/100))` and GST = gross − taxable. `line_total` stores the taxable value, so `grand = Σ line + GST` still holds and no column changes.
   - DP lines stay + GST.
   - Labels: MRP shows "GST included"; DP shows "+ GST 18%".
   - Quotations already sent and locked PIs are never recomputed.
   - Update the M5 money note in CLAUDE.md and the `indfurn-m5-money-assumptions` memory.
2. **Product page** (`product-showcase.tsx`, `product-page.tsx`):
   - remove `NegotiationStrip` (Discount box included) and the Compare button;
   - the primary action becomes **Add to shortlist**. Until 3B lands it toggles the existing tray: rename the tray "Shortlist" and raise its cap to 12, keeping compare limited to 3;
   - discount editing lives on the quote line editor (`orders/[id]/order-lines.tsx`), with the batch 1 cap.
3. **Specs** (`src/lib/specs.ts`, `src/lib/validation/product.ts`, `admin/products/product-form.tsx`, Graphics `details-fields.tsx`, `src/lib/validation/import.ts` + `import-view.tsx` help, `src/lib/kiosk.ts` list, `lookbook-pdf.ts` spec priority, `compare-view.tsx`):
   - new structured fields:
     - `availability`: a select, Ready stock / Made to order;
     - `moq`: for example "6 Nos";
     - `packing`: for example "Set of 6 · 2 Boxes";
     - `manufacturer`;
   - display defaults in `specRows` (not stored): Manufacturer **Vinmore**, Warranty **As per product manual / warranty label**;
   - the long `manufacturer_info` section heading becomes "About the manufacturer";
   - Excel columns: `availability`, `moq`, `packing`, `manufacturer`;
   - keep `specPriceProblem` on every field.
4. **"Needs details" tab for Graphics** in `/pending`: price-free, built from `list_products_for_media` (no new SQL). It lists products missing photos per colour, MOQ, packing or availability, and links each one to the media editor. It appears in `pendingTabs` for the owner and media-rights holders, and its count goes into `getPendingCounts`.
5. **Home and customer wording:**
   - greeting: `profile.designation ?? ROLE_LABEL[profile.role]` (`(home)/page.tsx`);
   - **"Add customer"** (was New customer visit), **"Handover customer"**, **"Close session"** (was End visit) in `home-customer-bar.tsx`, `handover-sheet.tsx`, `active-customer-pill.tsx`, `end-visit-sheet.tsx`, `attending-actions.tsx`, `customers/new/page.tsx`, `customers/[id]`;
   - **one customer search** replaces the Walk-in / Phone call pill: name / mobile / GSTIN by POST only. Results show the caller summary inline (reuse `CallerPanel` from `phone-order-sheet.tsx`), with **Start session** and a channel choice Showroom / Phone / Expo (default Showroom);
   - `(home)/today-followups.tsx`: keep the count + Call / WhatsApp / Done; drop the Customers button;
   - consistency: "Recently updated" (sort pill), "General" everywhere (`BRAND_VIEW_LABEL.GENERAL`, chooser), plus a 375px pass on Home and customers.
6. **Customers:**
   - `customers/page.tsx` + `src/lib/customers.ts`: **search first** plus a date filter (Today / This week / custom range on last visit). No default full list, no GST health chips or dots; GST health shows only on `/customers/[id]`.
   - `customers/new/onboarding-form.tsx` order: customer type → **GSTIN + Fetch and check** (B2B registered; architect opt-in) → business name → contact name → mobile → WhatsApp → billing → shipping → **Assigned salesperson** select (None + active sales staff and sales managers) → visiting card → brand.
   - Fetch pre-fills **empty** fields only: business name and billing address. If `src/lib/gst/types.ts` / the mock / the adapter lack trade name or address, add them.
   - `createCustomerAndStartVisit` and `completeCustomerProfile` accept managers too; `listSalesExecutives` returns both.

**Verify 3A:**
- typecheck, lint and build pass.
- `npm run dev` at 375 / 768 / 1024 px:
  - a retail quotation's MRP-inclusive totals add up; a B2B quotation shows DP + GST;
  - the product page has no discount, compare or Ask Warehouse;
  - a Graphics account edits MOQ / packing / availability, sees the Needs details tab, and never sees a price;
  - mock GSTIN `32AABCH1234A1Z5` pre-fills the business name and address;
  - Home shows the designation and the unified search.

## Batch 3B: hero, lightbox, shortlist, present mode (no SQL)
1. **Hero and brand portals:**
   - `src/components/home-hero.tsx`: remove the tablet arrow buttons and the "01 / 04" label; one glass-scrim **Explore** pill at every size; swipe, dots and the progress capsule stay; Explore → `/catalogue?brand=<view>`.
   - `getHeroBannerSlides` (`src/lib/catalogue.ts:461`): that pool's banners, then a typographic panel in that brand's palette. BOTH mixes the VESLA + Wonderwud banners. The generic Cadeira photos never stand in for a brand.
   - `src/components/catalogue-chooser.tsx`: **VESLA and Wonderwud side by side** (also at 375px), then a full-width **General** portal (GENERAL banner, else a product photo). Remove the All brands tile.
   - The brand switcher (`brand-switcher.tsx`) and the Home brand pills share one plain Plus Jakarta style and the same labels. Update the DESIGN.md portal section.
2. **Image lightbox** (new `src/components/product-lightbox.tsx`):
   - native `<dialog>`, full-screen scrim;
   - scroll-snap swipe through the active colour's angles;
   - double-tap zoom to 2.5×, pinch via pointer events, pan with clamping; swipe is off while zoomed;
   - ←/→/Esc, "3 / 7" counter, thumbnails, focus returned on close, reduced motion respected;
   - no new dependency (CSP).
   - Opened by tapping any gallery photo on `/products/[id]` and `/p/[sku]`; desktop hover zoom stays.
3. **Cart-first shortlist** (new `src/components/shortlist.tsx` replaces `compare-tray.tsx`):
   - sessionStorage `indfurn_shortlist` (read the old key once), up to 12 price-free items;
   - cleared on the sign-in pages and on lock (shared tablets);
   - the top-bar count is the `flyToCart` target;
   - the bar offers Compare (pick up to 3), Lookbook PDF, **Make quotation**;
   - Make quotation uses the active customer, or a picker (search / quick Add customer). New server action `startQuoteFromShortlist`: `requirePermission`, zod, starts a visit through `start_customer_visit` + `activateVisit`, runs `addItemToDraft` per item at qty 1 with no discount, then opens `/orders/[id]`. Same pattern as `repeatOrderToDraft`;
   - the lookbook builder can "Save to customer" (records interest during an active visit).
4. **Close session → follow-up:** on "Close session" with a non-empty shortlist:
   - save it as visit interest (`record_visit_interest`);
   - offer one-tap "Send lookbook on WhatsApp" (`whatsappLookbookHref`);
   - default the follow-up date to +2 days (`endCustomerSessionWithFollowup`, `end-visit-sheet.tsx`).
5. **Present mode** (server-enforced):
   - signed cookie `indfurn_present` (HMAC via `src/lib/cookie-sign.ts`); remove it from middleware `RETIRED_COOKIES`;
   - server action `setPresentMode(on, prices: 'mrp' | 'none')`;
   - `getViewer` forces `priceLocked` with `lockReason: 'present'`: MRP only (`products_mrp`), or `priced = false` (`products_public`). `setPriceMode` refuses dealer mode; `guardPricePayload` enforces it;
   - the shell hides the dock, customer strip, SKUs, shortlist / quote actions and the price toggle, and shows one "Stop presenting" pill;
   - cleared on sign-in and sign-out (with the visit cookie);
   - entry: the top-bar menu, for people with `view_mrp`; no PIN (a staff member holds the tablet);
   - update the "customer view retired" note in CLAUDE.md.
6. **Final passes:** run the `web-design-guidelines` and `unslop-ui` skills over the changed screens.

**Verify 3B:**
- typecheck, lint and build pass.
- `npm run dev` at 375 / 768 / 1024 px:
  - the hero shows the right pool per brand, with no arrows;
  - the chooser shows 3 portals;
  - lightbox pinch and swipe work on a phone over the tunnel;
  - the shortlist builds without a customer, and Make quotation creates a draft with those lines;
  - Close session saves interest and suggests the +2-day follow-up;
  - in Present mode no `dp_price` appears in the RSC payload, and the toggle is locked.

---

## Deferred to Phase 2 (design compatibly, do not build)
- Dealer app at `/dealer/login`: one-time expiring install link + one-time registration token (reuse the pairing-code flow and `staff_devices.kind = 'dealer'`), SRP/MOP and dealer sub-team pricing (`products_dealer`), dynamic anti-leak watermark, dealer complaint / return QR flow (claims tables are kept).
- Lookbook share log and per-recipient watermark (`lookbook_shares`, "Prepared for X by Y · ref LB-xxxx").
- Dropping the frozen ERP tables after a data export.
- New UI never says "DP" outside the price toggle.

## Progress
- [x] Batch 1: lean core (028): code done 2026-12-08; 028 still to be previewed and pasted in Cloud, signed-in check not run
- [x] Batch 2: single-device lock (029): code done 2026-12-08; 029 still to be pasted in Cloud, signed-in and enforce checks not run
- [x] Batch 3A: pricing, product page, specs, customers: code done 2026-12-08 (typecheck, lint, build); signed-in and 375 / 768 / 1024 px checks not run
- [x] Batch 3B: hero, lightbox, shortlist, present mode: code done 2026-12-08 (typecheck, lint, build); signed-in, 375 / 768 / 1024 px, phone pinch / swipe and Present-mode payload checks not run
