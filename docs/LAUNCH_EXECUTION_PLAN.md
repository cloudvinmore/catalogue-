# INDFURN launch execution plan (Dec 10, 2026)

> Status: approved 2026-12-02, including 3 owner refinements (owner idle-lock redirect, lockout rescue on password reset, item-tier trigger on update + handover draft check + production-build CSP pass).
> Written by the planning session (Opus) for the build sessions (Sonnet). Run **one phase per session, in order**. Each phase ends green and stops for review.
> Budget: **6 build days** (Phases 1–5). Then 2 days for Supabase Cloud migration, real-data import and iPhone / iPad / Android checks (see `docs/LAUNCH_RUNBOOK.md`, written in Phase 5).

---

## 0. Rules for every phase (read before writing code)

**Read first, every phase:** `CLAUDE.md` (non-negotiable rules 1–10), `DESIGN.md`, and this file's section for the phase.

**Price isolation is the top rule.**
- Warehouse and production never receive `dp_price`, `mrp_price`, `price_delta`, `gst_rate` or any computed price in RSC props, JSON or action results.
- Without `view_mrp`, read only `products_public` / `product_variants_public`.
- Every product payload passes through `guardPricePayload` / `assertPriceFree` (`src/lib/price-guard.ts`).
- Never pass `key: undefined` for a price; spread the key only when present.

**Server checks**
- Every server action and route handler calls `requirePermission` / `authorizePermission` / `requireRole` / `authorize` (`src/lib/auth/session.ts`) before any work.
- Validate input with Zod (`src/lib/validation/*`).
- PII (mobile, GSTIN, customer search text) travels in POST bodies, never in URLs.

**Service role** (`src/lib/supabase/admin.ts`) is allowed only for: auth admin, minting a session after a verified passkey, passkey and challenge storage, `gst_cache`, payment links + the webhook, and (new in this plan) `auth_attempts` and `must_change_password`.

**UI rules**
- Semantic Tailwind tokens only: `paper`, `surface`, `tint`, `soft`, `line`, `line-strong`, `ink`, `ink-2`, `muted`, `primary`, `primary-hover`, `on-primary`, `danger`, `ok`, `gold*`, `scrim`, `on-scrim`.
- **No hard-coded colours** (`#FFFFFF`, `#000000`, `bg-white`, `bg-black`, `text-black`, arbitrary hex).
- Sentence case. 44px touch targets (`hit-44`). Motion via `m.*` from `motion/react` (never `motion.*`); transform and opacity only.
- Shell switches at `lg`. Test at 375 / 768 / 1024 (admin 1280).
- One control per job (`navPlacement` / `shortcutClass` in `src/lib/nav.ts`).
- Brand names are printed only through `formatBrandLabel` / `BRAND_VIEW_LABEL`.

**SQL rules**
- Load the `supabase-postgres-best-practices` skill before any SQL.
- Functions are `set search_path = ''`, fully qualified (`public.`, `app.`, `extensions.`), and `revoke all ... from public, anon`, then `grant execute ... to authenticated, service_role` (or `service_role` only where stated).
- `pg_trgm` lives in schema `extensions` (`extensions.gin_trgm_ops`, see `003`).
- `auth.role()` exists in the local shim (`scripts/local-supabase/sql/00_platform.sql:51`).

**New screens:** build with the `frontend-design` skill, then a final pass with `web-design-guidelines` and `unslop-ui`.

**Gate before stopping (every phase):**
1. `npm run typecheck`
2. `npm run lint`
3. `npm run build`
4. Stop `dev:local`, then `npm run local:reset`, then `npm run dev:local` (keep it running), then in a second terminal `npm run local:smoke`.

Expected result: every check passes except the 3 known local-DB failures. If a different check fails, fix it before stopping. Then tick the items in `docs/TASKS.md` and add notes to `CLAUDE.md` where a rule changed.

**Smoke conventions** (`scripts/local-supabase/smoke.ts`)
- Use `check(name, ok, detail)`.
- DB checks go in the first part (Supabase clients; they need the local Supabase).
- HTTP checks go inside the `appUp` block, using `call`, `postJson`, `cookieFor(code, password)`, `visitCookie(...)` and `sessionCookies(res)`.
- Seed users are in `scripts/local-supabase/config.ts`. Use the existing helpers; do not hard-code passwords that are already exported there.

**Out of scope for every phase** (Phase 2 of the product; list them in `docs/TASKS.md` under "Phase 2 (after Dec 10)" in Phase 5):
- PDF thumbnails (decision: PDFs stay text and table only), compare tray (#3), follow-up reminders (#6), owner pulse (#8);
- shortlist lookbook (#10), ask warehouse (#11), dispatch board (#12), claim resolution loop (#13), architect projects (#14), scale and finish storytelling (#15), price-change flag (#16), dealer-price view audit (#17).

---

## Phase 1: migration `011` (all DB changes) + mirrors + seed + DB checks + docs

**Read first:**
- `supabase/migrations/010_delivered_order_claims.sql` (style, mirror markers);
- `001_initial_schema.sql` (the `>>> 010:claims` and `<<< 010:claims` markers, lines ~1380–1662) and `002_rls_policies.sql` (`>>> 010:access`);
- `006_customer_visits.sql` (visit RPCs), `008_manager_hierarchy_permissions.sql` (`app.effective_permissions`, `app.guard_profile_write`);
- `docs/DB_SCHEMA.md`, `scripts/local-supabase/seed-dev.ts` (where delivered orders are seeded), `scripts/local-supabase/config.ts`.

**Create:** `supabase/migrations/011_launch_hardening_and_expo_flows.sql`

- Idempotent. Header comment lists every item below.
- Wrap the blocks in markers `-- >>> 011:schema` / `-- <<< 011:schema` (enum, columns, tables, functions, triggers, indexes) and `-- >>> 011:access` / `-- <<< 011:access` (grants, revokes, policies).
- Mirror the `011:schema` block verbatim at the END of `001_initial_schema.sql` and the `011:access` block at the end of `002_rls_policies.sql`, exactly as 010 is mirrored.

### 1.1 Enum and columns
```sql
do $$ begin create type public.visit_channel as enum ('SHOWROOM','PHONE','EXPO','FIELD'); exception when duplicate_object then null; end $$;
alter table public.customer_visits add column if not exists channel public.visit_channel not null default 'SHOWROOM';
alter table public.customer_visits add column if not exists handed_over_from uuid references public.profiles(id) on delete set null;
alter table public.customer_visits add column if not exists handed_over_at timestamptz;
alter table public.customers       add column if not exists profile_complete boolean not null default true;
alter table public.profiles        add column if not exists must_change_password boolean not null default false;
create index if not exists customer_visits_handover_idx on public.customer_visits(handled_by, handed_over_at desc) where handed_over_at is not null;
create index if not exists customers_incomplete_idx on public.customers(created_at desc) where profile_complete = false;
```

### 1.2 Visit RPCs with channel and profile_complete
Drop the old signatures first, so there is never an ambiguous overload:
```sql
drop function if exists public.start_customer_visit(uuid, public.brand_view);
drop function if exists public.create_customer_with_visit(jsonb, public.brand_view);
```
Recreate both. The body is the same as in 006, with these changes:
- `public.start_customer_visit(p_customer uuid, p_brand public.brand_view default 'BOTH', p_channel public.visit_channel default 'SHOWROOM') returns uuid`
  - inserts `channel = p_channel`.
- `public.create_customer_with_visit(p_customer jsonb, p_brand public.brand_view default 'BOTH', p_channel public.visit_channel default 'SHOWROOM') returns jsonb`
  - adds `profile_complete = coalesce((p_customer->>'profile_complete')::boolean, true)`;
  - the visit gets `channel = p_channel`.
- **Brand rule (Issue 3, in the DB too):** in both functions, if the customer's segment is `RETAIL` or `ARCHITECT_DESIGNER`, force `p_brand := 'BOTH'` (read the segment from the jsonb or the row).
- Keep `security invoker`, the `app.is_sales_or_admin()` check and the error codes.
- Re-grant both to `authenticated, service_role`, revoke from `public, anon`.

### 1.3 Visit handover
```sql
public.handover_customer_visit(p_visit uuid, p_to uuid) returns void
language plpgsql security definer set search_path = ''
```
Rules, each raising `42501` "Not allowed" unless stated:
- `auth.uid()` is not null and `app.can_manage_customers()`.
- The visit exists (`P0002` otherwise), and the caller is its `handled_by` or `app.is_admin()`.
- `p_to <> auth.uid()`.
- The target profile is `is_active`, `approval_status = 'APPROVED'`, `app.is_internal_role(role::text)` and `app.effective_permissions(role::text, department, permissions) ->> 'manage_customers' = 'true'` (`P0001` "That colleague cannot attend customers" otherwise).
- The visit is from the last 12 hours (`visited_at > now() - interval '12 hours'`), otherwise `P0001` "This visit has ended".
- Update: `handled_by = p_to`, `handed_over_from = auth.uid()`, `handed_over_at = now()`.

Also add `public.handover_targets() returns table (id uuid, full_name text, designation text, can_quote boolean)`:
- security definer;
- needs `app.can_manage_customers()`;
- returns active, approved internal colleagues with effective `manage_customers`, excluding the caller;
- `can_quote` = effective `create_orders`;
- ordered by `can_quote desc, full_name`;
- returns no other columns.

### 1.4 Claims search (replaces `list_claimable_orders`)
```sql
drop function if exists public.list_claimable_orders(uuid, text, text);
public.search_claimable_orders(
  p_order_id    uuid default null,
  p_customer_id uuid default null,
  p_query       text default null,
  p_sku         text default null,
  p_mobile      text default null,
  p_from        date default null,
  p_to          date default null,
  p_before_at   timestamptz default null,
  p_before_id   uuid default null,
  p_limit       int  default 15
) returns table (order_id uuid, doc_number text, delivered_at timestamptz, customer_id uuid, customer_name text, business_name text, items jsonb)
language plpgsql stable security definer set search_path = ''
```

**Access:** `auth.uid()` not null and `app.has_permission('log_claims')`, else `42501`.

**Limit:** `v_limit := least(greatest(coalesce(p_limit, 15), 1), 31)`. The app asks for 16 to detect "has more" and shows 15.

**Normalise inputs:**
- `p_query` is trimmed and lower-cased. Escape `\ % _` as in 010. Fewer than 2 characters means null.
- `p_sku` follows the 010 rules: exact, colour prefix `-%`, or product `sku_code`.
- `p_mobile` is used only when it matches `'^[6-9][0-9]{9}$'`, otherwise ignored.

**Base filter:** `o.delivered_at is not null and app.is_locked_status(o.status)`. Items have `coalesce(verified_qty, requested_qty) > 0`, as in 010.

**Search mode:** active when any of `p_order_id`, `p_customer_id`, `p_query`, `p_sku`, `p_mobile` is given.
- `p_order_id`: `o.id = p_order_id`.
- `p_customer_id`: `o.customer_id = p_customer_id`.
- `p_query` matches any of:
  - `lower(o.doc_number) like v_term || '%'` (PI prefix);
  - `lower(c.full_name)` or `lower(coalesce(c.business_name,''))` like `'%'||v_term||'%'`;
  - any item `lower(name_snapshot)` / `lower(sku_snapshot)` like `'%'||v_term||'%'`.
- `p_mobile`: `c.mobile_number = p_mobile or c.whatsapp_number = p_mobile`.
- In search mode every caller with `log_claims` may match any delivered order (needed to file a claim). Only price-free columns are returned.

**Recent mode** (no search input). Scope by caller:

| Caller | Rule | Notes |
|---|---|---|
| `app.is_admin()` | all orders | |
| `app.is_manager()` | `exists (select 1 from public.profiles t where t.id in (o.created_by, o.delivered_by, o.verified_by) and (t.id = auth.uid() or t.manager_id = auth.uid()))` | |
| `app.can_manage_customers() or app.can_work_orders()` (sales, accounts) | `auth.uid() in (o.created_by, o.delivered_by, o.verified_by)` | |
| everyone else (warehouse, production) | `o.delivered_at >= now() - interval '14 days'` | |

**Date filters (both modes):**
- `p_from`: `o.delivered_at >= p_from::timestamptz`.
- `p_to`: `o.delivered_at < (p_to + 1)::timestamptz`. Interpret both dates as `Asia/Kolkata`: `(p_from::timestamp at time zone 'Asia/Kolkata')`.

**Keyset:** `and (p_before_at is null or (o.delivered_at, o.id) < (p_before_at, p_before_id))`.

**Order and limit:** `order by o.delivered_at desc, o.id desc limit v_limit`.

**Never returned:** mobile, WhatsApp, GSTIN, addresses, any price, discount or total. `items` jsonb keys are exactly: `order_item_id, product_id, variant_id, product_name, variant_sku, color_name, quantity, image_path`. When `p_sku` is given, items are filtered as in 010.

**Indexes:**
```sql
create index if not exists orders_delivered_recent_idx on public.orders_quotes (delivered_at desc, id desc) where delivered_at is not null;
create index if not exists orders_doc_number_lower_idx on public.orders_quotes (lower(doc_number) text_pattern_ops);
create index if not exists customers_full_name_trgm on public.customers using gin (lower(full_name) extensions.gin_trgm_ops);
create index if not exists customers_business_name_trgm on public.customers using gin (lower(coalesce(business_name,'')) extensions.gin_trgm_ops);
create index if not exists customers_whatsapp_idx on public.customers (whatsapp_number);
create index if not exists order_items_sku_upper_idx on public.order_items (upper(sku_snapshot));
```

### 1.5 Claim labels (replaces service-role reads in `loadClaimLinkMeta`)
```sql
public.claim_link_labels(p_claim_ids uuid[])
returns table (claim_id uuid, doc_number text, customer_label text, product_name text)
language sql stable security definer set search_path = ''
```
- Only claims the caller could see under `claims_select`:
  - `app.is_admin()`; or
  - `logged_by = auth.uid()`; or
  - `app.can_work_orders() and order_id is not null`; or
  - `app.can_manage_customers() and customer_id is not null`.
- Cap the array to its first 200 ids (`p_claim_ids[1:200]`).
- `customer_label = coalesce(nullif(c.business_name,''), c.full_name)`; `product_name` comes from `products.name`.
- Returns nothing for anon (the `auth.uid()` null check is implied by the predicates; add it explicitly).

### 1.6 DB-level dealer-price block for retail and architects
```sql
app.guard_order_tier() returns trigger   -- security definer, search_path ''
```
- `before insert or update of pricing_tier, customer_id on public.orders_quotes`.
- If `new.pricing_tier = 'DP'` and the customer's segment is in `('RETAIL','ARCHITECT_DESIGNER')`, raise `P0001` "Dealer price is never used for retail buyers or architects".
- Name the trigger `orders_guard_tier`.

```sql
app.guard_item_tier() returns trigger    -- security definer
```
- `before insert or update of base_unit_price, product_id, variant_id on public.order_items`. A quantity or discount-only update does not fire it.
- If the parent order's customer segment is MRP-only, require `new.base_unit_price = round(p.mrp_price + coalesce(v.price_delta, 0), 2)` (products `p`, variants `v` by `new.product_id` / `new.variant_id`); otherwise raise `P0001`.
- Skip the check when `new.product_id` is null.
- Name the trigger `order_items_guard_tier`.

Before shipping, check `seed-dev.ts` / `seed-customers.ts` for an existing DP order on an architect or retail customer and fix that seed. The trigger must not break `local:reset`.

### 1.7 Per-account sign-in limiter
```sql
create table if not exists public.auth_attempts (
  id bigserial primary key,
  key text not null check (char_length(key) between 3 and 120),   -- 'signin:<CODE>', 'passkey:<credential-id>', 'lookup:<ip>'
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists auth_attempts_key_time_idx on public.auth_attempts (key, created_at desc);
alter table public.auth_attempts enable row level security;   -- no policies: service role only
revoke all on public.auth_attempts from public, anon, authenticated;
```
Functions, each `security definer`, `search_path ''`, executable by `service_role` ONLY:
- `public.auth_fail(p_key text, p_ip text) returns int`
  - inserts a row;
  - deletes rows older than 1 day for that key (cheap pruning);
  - returns the count in the last 15 minutes.
- `public.auth_fail_count(p_key text, p_window_seconds int default 900) returns int`.
- `public.auth_fail_clear(p_key text) returns void` (called after a successful sign-in).

### 1.8 `must_change_password` is service-role only
In `app.guard_profile_write` (008), add: if `tg_op = 'UPDATE' and new.must_change_password is distinct from old.must_change_password and coalesce(auth.role(),'') <> 'service_role'`, raise `42501`. On INSERT by a non-service caller, force `new.must_change_password := false`.

Re-declare the whole function. Copy the 008 body and add the lines; do not lose the existing checks.

### 1.9 Customers update policy (for Phase 4 "Complete profile")
- Check `002`/`008` for an UPDATE policy on `public.customers` for `app.can_manage_customers()`.
- If there is none, add `customers_sales_update` (`for update to authenticated using (app.can_manage_customers()) with check (app.can_manage_customers())`).
- Record which case applied in DB_SCHEMA.md.

### 1.10 Grants (in `011:access`)
- Revoke `public, anon`, then grant `authenticated, service_role` on:
  - `start_customer_visit(uuid, brand_view, visit_channel)`, `create_customer_with_visit(jsonb, brand_view, visit_channel)`;
  - `handover_customer_visit(uuid, uuid)`, `handover_targets()`;
  - `search_claimable_orders(...)` (full arg list), `claim_link_labels(uuid[])`.
- `auth_fail*`: grant `service_role` only.
- `revoke all on all functions in schema app from public, anon; grant execute on all functions in schema app to authenticated, service_role;` (same tail as 010).

### 1.11 Seed (`scripts/local-supabase/seed-dev.ts`, wherever 010's delivered orders are created)
Add, idempotently with fixed UUIDs:
- **(a)** One delivered PI order created by EMP-002 (sales), delivered 3 days ago.
- **(b)** One delivered PI created by IN1027 (a sales member of VN1004's team; confirm `manager_id` in `config.ts`), delivered 5 days ago.
- **(c)** One delivered PI created by EMP-001 (owner), delivered **30 days ago**. Warehouse must not see it in Recent.
- **(d)** One customer with `profile_complete = false`.
- Dev users keep `must_change_password = false` (the default; do not set it).
- Retail and architect orders in the seed must have `pricing_tier = 'MRP'`.

### 1.12 DB checks to add in `smoke.ts` (section `// ---- 011 (DB)`)
Each item is one `check(...)`.

**Visits and handover**
1. `start_customer_visit` with `p_channel 'PHONE'` stores `channel = 'PHONE'`. The 2-argument call still works (defaults).
2. `create_customer_with_visit` with `profile_complete:false` stores false.
3. For a RETAIL segment with `p_brand 'WESTLA'`, the stored `brand_presented = 'BOTH'`.
4. Warehouse (EMP-003) calling `handover_customer_visit` gets an error.
5. Sales EMP-002 can hand its own fresh visit to VN1004:
   - after that, `handled_by = VN1004` and `handed_over_from = EMP-002`;
   - a second handover by EMP-002 now fails (no longer the handler);
   - handing to IN1026 (warehouse manager, no `manage_customers`) fails;
   - handing to self fails.
6. `handover_targets()` as EMP-002 excludes EMP-002 and every warehouse / production user. Warehouse calling it errors.

**Claims search**
7. As EMP-003 (warehouse), `search_claimable_orders()` with no arguments:
   - returns only orders delivered in the last 14 days (seed (c) absent);
   - `≤ 15` rows when `p_limit = 15`;
   - no key in the result rows or items matches `/price|total|discount|gst|mobile|whatsapp|gstin|address/i`.
8. As EMP-003, `p_mobile = <seed customer mobile>` finds that customer's delivered order. `p_mobile = '12345'` is ignored (behaves as no filter).
9. As EMP-002, Recent (no arguments) includes (a), excludes (b) and (c). `p_query = <doc_number of (c)>` finds (c).
10. As VN1004 (manager), Recent includes (b).
11. As EMP-001, Recent includes (c).
12. Keyset: with `p_limit 1`, page 2 (`p_before_at/p_before_id` = last row of page 1) never repeats page 1's id.
13. `list_claimable_orders` no longer exists (the RPC call errors).

**Claim labels, tier guards, limiter, password flag**
14. `claim_link_labels` as EMP-003 for a claim logged by EMP-002 returns 0 rows; for its own claim it returns 1.
15. Inserting an `orders_quotes` row with `pricing_tier 'DP'` for the seeded architect customer, as owner, errors.
16. Inserting an `order_items` row with `base_unit_price = dp_price` into an MRP order for a retail customer errors. UPDATING an existing retail line's `base_unit_price` to the DP value also errors. Updating only its `requested_qty` succeeds.
17. Authenticated EMP-002 cannot select or insert `auth_attempts`. `svc.rpc('auth_fail', ...)` returns an increasing count.
18. EMP-004 (manager) updating `must_change_password` on a team member errors. The service role can set it.

### 1.13 Docs
- `docs/DB_SCHEMA.md`: a new "Migration 011" section (enum, 5 columns, `auth_attempts`, 7 functions, 3 triggers, 6 indexes, policy note).
- Update the 010 section to say `list_claimable_orders` was replaced.
- `CLAUDE.md`: folder map migrations list "… 010 delivered-order claims, 011 launch hardening + expo flows"; "run `001` … `011`".

**Gate:** see section 0. Phase 1 changes NO app code except one bridge in `src/lib/claims.ts`:
- `listClaimableOrders` → call `search_claimable_orders` with `p_customer_id`, `p_query`, `p_sku`, `p_limit 30`, so the build stays green;
- `loadClaimLinkMeta` keeps its current shape but calls `claim_link_labels` with the claim ids instead of the admin client.

The function signature changes for this: pass `rows` that include `id`. Update `claims/page.tsx`, which already selects `id`.

---

## Phase 2: Issue 1 (dead ends), Issue 3 (brand split + MRP lock), #2 customer-view mode

**Read first:**
- `src/lib/nav.ts`, `src/lib/auth/session.ts`, `src/lib/auth/permissions.ts`;
- `src/lib/catalogue.ts` (`getViewer`, `getBrandView`), `src/lib/catalogue-shared.ts`, `src/lib/customer-session.ts`, `src/lib/customer-shared.ts`;
- `src/components/product-page.tsx`, `negotiation-strip.tsx`, `price-mode-toggle.tsx`, `brand-switcher.tsx`, `catalogue-chooser.tsx`, `top-bar.tsx`, `presentation-controls.tsx`, `active-customer-pill.tsx`, `home-customer-bar.tsx`;
- `src/app/(internal)/layout.tsx`, `page.tsx`, `catalogue/page.tsx`, `customers/actions.ts`, `customers/page.tsx`, `customers/new/onboarding-form.tsx`, `orders/[id]/page.tsx`, `src/app/(internal)/actions.ts`, `src/middleware.ts`.

### 2.1 Issue 1: no dead-end links + return to product
**Root cause** (do not re-diagnose): the strip shows for `create_orders`, while `/customers*` needs `manage_customers` (accounts staff EMP-005, or any manager or sales person with Customers switched off).

1. **`src/lib/nav.ts`: add `ROUTE_PERMISSION` and `canOpen`.**
   - Signature: `ROUTE_PERMISSION: { prefix: string; need: Permission | readonly Permission[] | 'owner' | 'team' }[]` and `canOpen(profile, href): boolean`.

     | Prefix | Needs |
     |---|---|
     | `/catalogue`, `/products`, `/p`, `/scan` | `view_catalogue` |
     | `/customers` | `manage_customers` |
     | `/orders` | `['create_orders','verify_stock']` |
     | `/claims` | `log_claims` |
     | `/admin/products`, `/admin/qr-studio` | `manage_products` (owner passes) |
     | `/admin` | `'owner'` |
     | `/team` | `'team'` (= `canManageTeam`) |
     | `/`, `/account` | open |

   - Longest prefix wins. Unknown paths: true.
   - Mirror the page guards exactly. Add a code comment pointing to them.
2. **`negotiationFor`** (`product-page.tsx`):
   - when there is no customer and `!canAccess(profile,'manage_customers')`, return `{ state: 'no_visit_rights' }`;
   - `NegotiationStrip` renders one line in `bg-tint`: "Ask a sales colleague to start a visit to quote this." No links.
3. **Strip links**, `needs_customer` state:
   - "New customer visit" → `/customers/new?next=<encoded /products/id or /p/sku>`;
   - "Returning customer" → `/customers?find=1&next=<same>`;
   - pass `returnTo` from `ProductPage` (`/products/${detail.id}`, or `/p/${initialSku}` when opened from `/p`).
4. **`customers/page.tsx`:**
   - `find=1` autofocuses the search field;
   - read `next` with `safeNextPath(sp.next, '')` and forward it to `StartVisitButton` / the result rows' start buttons as a prop;
   - `customers/[id]/detail-actions.tsx` `StartVisitButton` accepts `next`.
5. **`customers/actions.ts`:**
   - `startCustomerSession(customerId, brand?, opts?: { next?: string; channel?: VisitChannel })` and `createCustomerAndStartVisit` accept `next`;
   - on success return `{ ok: true, data: { redirect: safeNextPath(next, '/catalogue') } }`;
   - the client components `router.push` that path; today they go to the catalogue.
   - Use the `ActionResult<T>` data form from `src/lib/utils.ts`.
6. **Gate cross-feature links with `canOpen`;** if not allowed, render plain text with the same typography:
   - `orders/[id]/page.tsx` customer name;
   - `active-customer-pill.tsx` customer link and Orders link;
   - `home-customer-bar.tsx` links;
   - `claims/page.tsx` (replace its local booleans with `canOpen`);
   - `catalogue/page.tsx` "Start a customer visit".
7. **Clearer denial:**
   - `requirePermission(p)` redirects to `/?denied=${first flag}`; `requireRole` keeps `/?denied=1`;
   - Home (`page.tsx`) maps a flag to the `PERMISSION_LABEL[flag].label`: "This needs the "Customers and visits" switch. Ask your manager.";
   - unknown or `1` → today's text;
   - middleware gate denial stays `/?denied=1`.

### 2.2 Issue 3: brand split only for B2B; strict MRP lock for retail and architects
**Already true** (do not rebuild): `getViewer` selects MRP-only columns for an MRP-only segment, `setPriceMode` refuses 'dealer' when locked, and the order tier comes from the segment.

1. **`src/lib/catalogue.ts`**
   - `getBrandView(param?)` reads `getViewer()` first. If `viewer?.customer && isMrpOnlySegment(viewer.customer.segment)`, return `'BOTH'`, ignoring `param` and the cookie.
   - Export `brandSplitAllowed(viewer: Viewer): boolean` = `!viewer.customer || isB2B(viewer.customer.segment)`.
   - Middleware still writes the brand cookie from `?brand=`. That's harmless: `getBrandView` ignores it while a retail visit is active.
2. **`catalogue/page.tsx`**
   - When `!brandSplitAllowed(viewer)`: no `BrandSwitcher`, no `CatalogueChooser` (`choosing` is false), no tagline row; heading "All products"; `CategoryChipRow` gets `brand={undefined}`.
   - `ProductCard showBrand` stays true (brand dots still tell VESLA / Wonderwud apart).
3. **Home (`page.tsx`) and the internal layout:** use `getBrandView()` (already used), so retail automatically gets BOTH and the default theme.
4. **`price-mode-toggle.tsx`:** split `locked` into `lockReason: 'segment' | 'no_dp' | null`. When `'segment'`, render NO buttons; render a status chip instead:
   - `role="status"`, `Lock` icon, "Retail · MRP locked" or "Architect · MRP locked" (from `SEGMENT_SHORT`);
   - classes `inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-tint px-4 text-xs font-semibold text-ink-2`.
   - `Viewer` gets `lockReason` (set in `getViewer`; `priceLocked` stays for compatibility).
   - Callers: `catalogue/page.tsx`, `product-page.tsx`, `top-bar.tsx` if it renders the toggle.
5. **`customers/actions.ts`**
   - `switchCustomerBrand`: refuse anything but `BOTH` for an MRP-only active customer ("Retail buyers and architects see all products.").
   - `startCustomerSession` / create: for MRP-only segments, pass `BOTH` (the DB forces it too, Phase 1.2).
6. **`onboarding-form.tsx`**
   - Show the "Which brand are you showing?" fieldset only when `isB2B(segment)`.
   - When the segment changes to retail or architect, `setBrand('BOTH')`.
   - The returning card keeps its default.
7. **Server action hardening** (`src/app/(internal)/actions.ts` `setPriceMode`): keep as is. Add `if (viewer?.presenting && mode === 'dealer') refuse` (see 2.3).

### 2.3 Feature #2: customer-view (presentation) mode
**Goal:** the customer holds the tablet and sees only photos, colours, specs and MRP. No staff chrome, no SKU codes, no discount strip, no B2B toggle, no customer data. Exit needs a long press plus a 4-digit PIN chosen when entering.

**Cookie:** `indfurn_present`.
- HttpOnly, `sameSite: lax`, `secure` from `isHttpsRequest()`, `path: /`, maxAge 4 h.
- Value: `uid.exp.pinHmac.sig`, signed with the visit-cookie secret helpers in `src/lib/customer-session.ts`.
- Add `encodePresentCookie(uid, pin)`, `decodePresentCookie(raw)`, `verifyPresentPin(raw, pin)`. `pinHmac = HMAC(secret, uid + ':' + pin)`; compare in constant time.
- The cookie is valid only when its `uid` equals the signed-in user. Otherwise it's ignored and cleared on the next action.

**Server rules:**
- `getViewer()`: when the cookie is valid, set `presenting = true`, `priceMode = 'mrp'` (only when `priced`), `priceLocked = true`, `lockReason = 'segment'` if a customer is active, else `'presenting'`.
  - So a B2B customer holding the tablet still gets MRP-only COLUMNS from the server.
- New file `src/app/(internal)/present-actions.ts`:
  - `enterPresentMode(pin: string)`: `authorizePermission('view_catalogue')`; Zod `/^\d{4}$/`; sets the cookie; `revalidatePath('/', 'layout')`.
  - `exitPresentMode(pin: string)`: rate limit `present-exit:<uid>`, 5 per 5 min. Wrong PIN → `{ ok:false, error:'Wrong PIN' }`. After 5 wrong attempts: `deactivateVisit()`, sign out, return `{ ok:false, signedOut:true }` (the client goes to `/login`).
- `setPriceMode('dealer')` is refused while presenting.
- `/api/orders/items` (`guardSalesRoute` caller) returns 403 while presenting. Add the check in `src/lib/api-utils.ts` `guardSalesRoute`, reading the cookie.

**Middleware** (`src/middleware.ts`):
- If the `indfurn_present` cookie is present (presence check only; the signature is verified server-side, and presence can only RESTRICT), then any path outside `/catalogue`, `/products/*`, `/p/*`, `/api/search` and the `PUBLIC_*` lists redirects to `/catalogue`.
- APIs answer 403 JSON.
- Server Action POSTs (header `next-action`) on allowed pages are allowed.

**UI:**
- **Entry:** a "Customer view" button in `TopBar` on catalogue and product screens (sales and owner; hidden for warehouse, who have no prices anyway). It opens a small sheet: "Choose a 4-digit PIN to exit" (`inputMode="numeric"`, two fields: enter + confirm).
- **While presenting** (`viewer.presenting`):
  - the layout hides `SideNav`, `BottomNav`, `TopBar` search, the account menu, `PresentationControls`, `PasskeyPrompt` and the price toggle;
  - `ProductCard` / `ProductShowcase` hide `sku_code` (pass `hideCodes`);
  - `NegotiationStrip` is not rendered;
  - the spec table drops the "Product code" row;
  - category chips and the brand switcher (when allowed) stay;
  - catalogue cards show MRP only.
- **Exit handle:** a 44px semi-transparent `bg-surface/80` circle, bottom-right, `aria-label="Staff exit"`. A long press of 1.2 s (pointerdown timer; cancel on move > 10px) opens the PIN sheet. A keyboard user gets Enter held 1.2 s or a visible "Staff exit" button in the sheet trigger with `aria-describedby`.
- Layout padding stays the same; nothing jumps. Respect reduced motion.

### 2.4 Smoke checks (inside `appUp`)
**Issue 1**
1. EMP-005 (accounts) `GET /products/<id>` → 200, HTML has no `href="/customers`, and contains "Ask a sales colleague".
2. EMP-002 `GET /products/<id>` HTML contains `/customers?find=1&amp;next=%2Fproducts%2F` (escaped as React renders it).
3. Link crawl, for each of EMP-002, EMP-005, EMP-003, EMP-006:
   - GET `/`, `/catalogue?brand=BOTH`, `/products/<id>`, and for EMP-002 / EMP-005 one `/orders/<seed order id>`;
   - extract `href="(/[^"#]*)"` and dedupe;
   - skip `/login`, `/account`, `/_next`, `/api`, `/icons`, `/manifest`;
   - GET each one (manual redirect) and check none answers 307 to `/?denied`.
4. `GET /customers` as EMP-005 → 307 to `/?denied=manage_customers`.
5. `startCustomerSession` with `next=//evil.com` falls back to `/catalogue` (unit check of `safeNextPath` already exists; add the action-level check only if it is reachable, otherwise a unit check of the helper the action uses).

**Issue 3** (sales cookie + `visitCookie(retailCustomer)`, plus `indfurn_price_mode=dealer` and `indfurn_brand=WESTLA`, plus `?brand=vesla`)
6. `/catalogue` HTML has no `"dp":` and no `dp_price`, no `aria-label="Brand"` switcher, and contains "MRP locked".
7. The same holds for `/products/<id>` and `/p/<sku>`.
8. With the architect visit cookie, the same holds, and the HTML contains "Architect · MRP locked".
9. With the B2B visit cookie, `/catalogue?brand=WESTLA` HTML DOES contain the brand switcher.
10. `POST /api/orders/items` with the retail visit stores `pricing_tier = 'MRP'` and `base_unit_price = mrp`. Check via svc, then clean up.

**Feature #2**
11. As EMP-002 with a forged `indfurn_present` cookie for ANOTHER uid: ignored (the B2B toggle still renders with a B2B visit).
12. With a valid present cookie (build it with the exported helper) plus a B2B visit: `/catalogue` has no `"dp":`. `GET /orders` → 307 to `/catalogue`. `POST /api/orders/items` → 403. `GET /customers` → 307 to `/catalogue`.

Then run the **gate**.

---

## Phase 3: Issue 2 (claims search) + Issue 4 (adaptive hero + banner admin)

**Read first:**
- `src/lib/claims.ts`, `src/lib/validation/claim.ts`, `src/app/api/claims/eligible-orders/route.ts`, `src/app/(internal)/claims/new/page.tsx`, `claim-form.tsx`;
- `src/components/home-hero.tsx`, `src/lib/catalogue-shared.ts` (hero section), `src/lib/catalogue.ts` (`getHeroBannerSlides`);
- `src/app/(internal)/admin/products/banners/{page.tsx,actions.ts,banner-manager.tsx}`, `src/lib/images/compress.ts`, `src/app/(internal)/page.tsx` (hero call site).

### 3.1 Issue 2: claims, scalable and private
1. **`src/lib/validation/claim.ts`:** add `claimSearchSchema`:
   ```ts
   {
     orderId?: uuid;
     customerId?: uuid;
     q?: string;          // trim, max 60
     sku?: string;        // trim, upper, max 50
     mobile?: string;     // digits only after stripping spaces/+91, /^[6-9]\d{9}$/ else dropped
     from?: date;         // YYYY-MM-DD
     to?: date;
     cursor?: { at: string /* ISO */; id: uuid };
   }
   ```
2. **`src/lib/claims.ts`:** `searchClaimableOrders(input): Promise<{ orders: ClaimableOrder[]; nextCursor: { at: string; id: string } | null }>`.
   - Calls the RPC with `p_limit: 16`; if 16 rows come back, pop the last one and set `nextCursor` from row 15.
   - Signs images and runs `assertPriceFree` as today.
   - Remove the Phase 1 bridge `listClaimableOrders`.
3. **`api/claims/eligible-orders/route.ts`:** replace GET with **POST**.
   - `authorizePermission('log_claims')`; keep the 120/min rate limit.
   - `claimSearchSchema.safeParse(body)`, 400 on failure.
   - Returns `{ ok, orders, nextCursor }` with `Cache-Control: private, no-store`.
   - GET returns 405.
4. **`claims/new/page.tsx`** server prefetch, exactly one call:
   - `?orderId=` → `{ orderId }`;
   - else `?sku=` → `{ sku }`;
   - else an active customer (only for `manage_customers`) → `{ customerId }`;
   - else `{}` (Recent, 15 rows).
   - Pass `initialCursor`. Never call without a limit.
5. **`claim-form.tsx`:** replace the two-tab "By customer / All delivered orders" UI.
   - **Search field:** one field with placeholder "PI number, customer, mobile or product".
     - If the input (spaces and `+91` stripped) is 10 digits starting 6–9, send it as `mobile` (and not as `q`); otherwise as `q`.
     - Debounce 250 ms; at least 2 characters before searching.
   - **Scan button** → `/scan?then=claim` (already returns `?sku=`).
   - **Active-customer chip:** when the page received an active customer, show "For <name>", removable (×). Removing it reverts to Recent.
   - **Date chips:** "Last 7 days", "Last 30 days", "Any date" (default "Any date"), mapped to `from`.
   - **List** headed "Recent" (no search) or "Results". "Load more" button (`variant="outline"`) when `nextCursor`; it appends.
   - **Empty states:** "No delivered orders match. Try the PI number or scan the product." Warehouse with no search: "Search or scan to find older orders. Recent shows the last 14 days."
   - Keep the existing order → item → quantity → evidence flow unchanged below the list.
   - Remove the `/api/customers/search` customer picker from this form (the active-customer chip replaces it).
6. **Mobile privacy:** the form never displays a matched mobile. The RPC never returns one.

### 3.2 Issue 4: adaptive hero + banner admin
1. **`catalogue-shared.ts`**
   - Types:
     ```ts
     HeroSlideMeta = { path: string; w: number; h: number; fx: number; fy: number }
     HeroBannerPaths = Partial<Record<BrandView, (string | HeroSlideMeta)[] | string>> & { delayMs?: number }
     NormalizedHeroBanners = Record<BrandView, HeroSlideMeta[]> & { delayMs }
     ```
   - `normalizeHeroBanners`: a string → `{ path, w: 1600, h: 900, fx: 50, fy: 50 }`; objects are validated:
     - path regex as today;
     - `w`, `h` integers 320–6000;
     - `w/h` between 1 and 3;
     - `fx`, `fy` integers 0–100.
     - Invalid entries are dropped.
   - Add `HERO_RECOMMENDED = { w: 2400, h: 1350, minW: 1600, minH: 900, minRatio: 4/3, maxRatio: 21/9 }`.
   - Add `heroFrame(first: HeroSlideMeta | null, bp: 'phone' | 'tablet' | 'desktop'): { aspect: number; minH: number; maxH: string }`:
     - phone: aspect = `clamp(w/h, 0.8, 16/9)`, minH 240, maxH `'68vh'`;
     - tablet: aspect = `clamp(w/h, 1.5, 21/9)`, minH 280, maxH `'56vh'`;
     - desktop: aspect = `clamp(w/h, 4/3, 21/9)`, minH 420, maxH `'520px'`;
     - legacy / no meta: 16/9.
   - Export `focalPosition(s) = \`${s.fx}% ${s.fy}%\``.
2. **`catalogue.ts` `getHeroBannerSlides`:** returns `{ slides: { url, w, h, fx, fy }[]; delayMs; isCustom }`. Default public slides get `{ w: 1400, h: 1000, fx: 50, fy: 60 }`. `getHeroBannerUrl` adapts.
3. **`home-hero.tsx` layout** (the stage and the copy share one `<section>`):
   - **< 768:** image frame full width, `style={{ aspectRatio: heroFrame(first,'phone').aspect }}`, `min-h-[240px] max-h-[68vh]`; copy overlaid on the bottom scrim (as today).
   - **768–1279 (stacked):**
     - frame full width with `aspectRatio` from `heroFrame(first,'tablet')`, `min-h-[280px] max-h-[56vh]`;
     - BELOW it, a copy bar: `flex items-center justify-between gap-6 border-t border-line bg-surface px-6 py-5`, holding badge + headline on the left (headline `text-2xl md:text-[28px]`) and the CTA + prev/next + counter on the right;
     - no scrim at this size, and no subtitle (keeps it to one line).
   - **≥ 1280 (`xl:`):** today's 5/7 split. The stage uses `heroFrame(first,'desktop')` with `min-h-[420px] max-h-[520px]`.
   - **Implementation:** compute the three aspects on the server-safe side (pure function), set CSS variables `--hero-ar-phone`, `--hero-ar-tablet`, `--hero-ar-desktop` on the frame, and use Tailwind arbitrary properties `[aspect-ratio:var(--hero-ar-phone)] md:[aspect-ratio:var(--hero-ar-tablet)] xl:[aspect-ratio:var(--hero-ar-desktop)]`. No JS measuring, no layout shift.
   - Every `<img>`: `object-cover`, `style={{ objectPosition: focalPosition(slide) }}`, real `width`/`height` from the meta. Custom slides never use `object-contain`. Default public slides keep `object-contain` only at `xl` (unchanged look).
   - Swipe, autoplay, pause and progress logic stay unchanged.
4. **`banners/actions.ts`**
   - `saveHeroBanner(view, slide)` takes `{ path, w, h, fx, fy }`, validated with Zod (same ranges as `normalizeHeroBanners`).
   - New `setBannerFocus(view, path, fx, fy)`, same auth (`authorizePermission('manage_products')`).
   - `reorderHeroBanners` / `removeHeroBannerSlide` work on `.path`.
   - Writes store objects.
5. **`banner-manager.tsx`** (and `page.tsx`, which passes meta with signed urls)
   - **Measure** with `createImageBitmap(file)` before compressing.
   - **Compress** with `{ maxDimension: 2400, targetMB: 0.6 }`; check `compressToWebp` accepts these options and extend it if it doesn't.
   - **Soft warnings** shown as amber text using `text-gold-ink`; the upload still proceeds:
     - "Small image: 1200 × 700. Use at least 1600 × 900 for sharp tablets."
     - "Very wide or tall image: it will be cropped on phones."
   - **Guidance card** at the top: "Recommended 2400 × 1350 px (16:9). Minimum 1600 × 900. Any shape from 4:3 to 21:9 works. JPG, PNG or WebP up to 15 MB; we store a sharp WebP of about 0.5 MB. Keep the product inside the middle 70% so phones do not crop it."
   - **Per-slide card:** a size line ("2400 × 1350 · 16:9") and a warning badge under the minimum.
   - **Live preview:** for the selected slide, a segmented control Phone / Tablet / Desktop (44px buttons). It renders a scaled frame using `heroFrame` + `focalPosition`, with a dashed `border-line-strong` safe-area box (inset 15%). Tapping or clicking inside the preview sets the focal point (rounded percentages), calls `setBannerFocus`, and updates optimistically.
   - **Manager layout:** single column below `xl`; reorder and remove buttons `size-11` (44px); the remove button is `h-11`.

### 3.3 Smoke checks
**Claims**
1. `GET /api/claims/eligible-orders` → 405.
2. Warehouse `POST {}` → ≤ 15 orders, `nextCursor` present when more than 15 exist (otherwise null), and no key matching `/price|total|discount|gst|mobile|whatsapp|gstin/i` anywhere in the JSON.
3. Warehouse `POST { mobile: '<seed mobile>' }` finds the order, and the JSON text does not contain that mobile.
4. Sales `POST {}` excludes seed (b); `POST { q: '<doc_number of b>' }` includes it.
5. `POST { cursor }` page 2 shares no ids with page 1.
6. `GET /claims/new` HTML for warehouse contains at most 15 occurrences of the order-card marker (`data-claim-order` attribute; add it in the form). Sales with no customer: ≤ 15.
7. `POST { q: 'x' }` (1 character) behaves as Recent.

**Hero**
8. `normalizeHeroBanners`: a legacy string gives the 1600 × 900 default; an object with `w: 100` is dropped; a hostile path is dropped.
9. `heroFrame` clamps: 3:1 on phone gives 16/9; 1:1 on tablet gives 1.5.
10. `saveHeroBanner` with `w: 99999` is refused (call through the existing banner-action HTTP path if smoke already drives it; otherwise a unit check of the Zod schema).

**Browser pass** (built-in browser pane, dev:local): `/` at 375, 768, 1024 and 1280 with a 16:9, a 3:2 and a 21:9 banner uploaded in `/admin/products/banners` (owner EMP-001). Then `/claims/new` as IN1026 and EMP-002.

Then run the **gate**.

---

## Phase 4: #1 phone-order start, #4 expo quick capture, #5 visit handover, #7 live payment status

**Read first:**
- `src/app/(internal)/customers/{actions.ts,page.tsx,new/page.tsx,new/onboarding-form.tsx,[id]/page.tsx,[id]/detail-actions.tsx}`;
- `src/lib/customers.ts`, `src/lib/customer-shared.ts`, `src/lib/validation/*customer*`;
- `src/app/api/customers/{lookup,search}/route.ts`, `src/components/top-bar.tsx`, `home-customer-bar.tsx`, `returning-visitor-card.tsx`, `src/app/(internal)/page.tsx`;
- `src/app/(internal)/orders/[id]/payments-panel.tsx`, `src/app/api/orders/[id]/route.ts`, `src/lib/orders.ts`, `src/app/(internal)/admin/leads/*`.

### 4.1 Shared
- `src/lib/customer-shared.ts`: `VISIT_CHANNELS = ['SHOWROOM','PHONE','EXPO','FIELD'] as const`, `VisitChannel`, `CHANNEL_LABEL = { SHOWROOM:'Showroom', PHONE:'Phone call', EXPO:'Expo', FIELD:'Field visit' }`.
- `startCustomerSession` and `createCustomerAndStartVisit` accept `channel` (Zod enum, default `SHOWROOM`) and pass `p_channel` to the RPCs.
- Show the channel on `/customers/[id]` visit history and as a new `/admin/leads` column (+ `.xlsx` "Channel" column).

### 4.2 #1 "Who's calling?" phone-order start
**Entry:** a `Phone` icon button (44px, `aria-label="Who's calling?"`) in `TopBar`, only for `manage_customers` and not while presenting. On Home, `home-customer-bar.tsx` gets a secondary "Phone order" button. Per the one-control rule, hide the top-bar button on `/` (`navPlacement`-style check by pathname).

**Sheet** (`src/components/phone-order-sheet.tsx`, client; bottom sheet < `lg`, dialog ≥ `lg`). One input: "Mobile, GSTIN or name". Then:
- **10 digits** (normalise `+91`, spaces, a leading 0) → `POST /api/customers/lookup { mobile }`.
- **15-character GSTIN** → `POST /api/customers/lookup { gstin }`.
- **Otherwise** (≥ 2 characters) → `POST /api/customers/search { q }`.
- **Results:** up to 6 rows (name, business, segment badge, last visit). Tapping one calls `startCustomerSession(id, undefined, { channel: 'PHONE', next })`, where `next` is the current path if it is a product page, else `/catalogue`. If the customer has an open draft, show a second button "Open draft" → start the session, then `/orders/<draftId>`. This needs `draft_count` / `draftId`; extend `CustomerMatch` with `openDraftId: string | null` in `findReturningCustomer` and in the search route results.
- **No match on a valid mobile** → button "New caller" → `/customers/new?quick=1&channel=PHONE&mobile=<digits>`.
  - Exception to "no PII in URLs": mobile in a URL is NOT allowed. Instead store the digits in `sessionStorage['indfurn_prefill_mobile']` and navigate to `/customers/new?quick=1&channel=PHONE`; the form reads and clears it.
- Debounce 250 ms. Rate limits are already on both routes.

### 4.3 #4 30-second expo quick capture
**Route:** `/customers/new?quick=1[&channel=EXPO|PHONE]`. The page passes `quick` and `channel` (default `EXPO` when quick, else `SHOWROOM`; Zod-parse the param).

**`OnboardingForm` in quick mode:**
- Fields: full name, mobile (prefilled from sessionStorage), segment, brand (B2B only, per Phase 2), one-line note ("What were they looking at?").
- Hidden: WhatsApp, business name (shown only for B2B segments), GSTIN and GST check, addresses, salesman, visiting card.
- The live returning-customer lookup still runs on mobile, and on name ≥ 2 characters (existing behaviour). A match shows `ReturningVisitorCard`, which starts a visit with the same channel. **No duplicates.**
- Submit "Save and open catalogue" → `createCustomerAndStartVisit({ ..., profile_complete: false, channel })`.
- Validation: a quick schema in `src/lib/validation` (`quickCustomerSchema`). Name 2–80 characters, mobile per the existing regex, segment enum, note ≤ 200 → stored in `customers.notes`.
- The DB still enforces unique GSTIN; mobile duplicates are blocked by the app lookup as today.

**Normal `/customers/new`** gets a link "Quick capture (30 sec)" → `?quick=1`. Expo-day staff can bookmark it.

**"Complete profile":**
- `/customers/[id]` shows an amber `Alert` "Profile incomplete" with a "Complete profile" button when `profile_complete = false`.
- It opens `src/app/(internal)/customers/[id]/complete-profile-form.tsx`: WhatsApp, business name, GSTIN + "Fetch & check GST health" (reuse the existing GST check component and action from onboarding), billing and shipping addresses, salesman, visiting card upload (reuse the onboarding upload code; extract it into a shared component if needed).
- Server action `completeCustomerProfile(customerId, input)`: `authorizePermission('manage_customers')`, Zod; updates through the user session (RLS); sets `profile_complete = true`. The GSTIN-unique conflict → "This GSTIN belongs to <name>" with a link (only if `canOpen`).

**Listing:** `/customers` gets an "Incomplete" filter chip (`?incomplete=1` → `listCustomers({ incomplete: true })`). `/admin/leads` gets a "Profile" column (Complete / Incomplete).

### 4.4 #5 Hand over a visit
- **Entry:** on the active customer's page (`/customers/[id]` when it's the active visit) and in `ActiveCustomerPill`, a "Hand over" button (`manage_customers` only, not while presenting).
- **Sheet:** lists `handover_targets()` via the server action `listHandoverTargets()`, as name + designation rows, plus a confirm step: "Hand <customer> to <colleague>? Your screen will end this visit."
- **Action** `handOverVisit(toProfileId)` in `customers/actions.ts`:
  1. `authorizePermission('manage_customers')`; Zod uuid;
  2. `getActiveCustomer()` must exist;
  3. `rpc('handover_customer_visit', { p_visit, p_to })`;
  4. on success `deactivateVisit()`, `revalidatePath('/', 'layout')`, return `{ ok: true }`;
  5. the client goes to `/` with a toast "Handed to <name>".
- **Receiver:** Home (`page.tsx`, sales branch) gets a card "Handed to you":
  - lists visits where `handled_by = me and handed_over_at > now() - interval '12 hours'` and the visit is not the active one: customer, from whom, minutes ago;
  - "Continue" → server action `resumeHandedVisit(visitId)`: `authorizePermission('manage_customers')`, reads the visit through RLS, requires `handled_by = me`, then `activateVisit(customer_id, visit_id, brand_presented)`, then `/catalogue`.
  - Add `listHandedVisits()` to `src/lib/customers.ts`.
- **Security:** the giver's tablet loses the visit immediately. `getActiveCustomer` already requires `handled_by = me`, so even a stale cookie on the giver's device resolves to no customer. Drafts are per customer, so the receiver continues the same draft.
- **Draft continuity (checked during planning; no RLS change needed):**
  - `orders_quotes` / `order_items` policies (`002_rls_policies.sql` ~351–371) are based on permission flags, NOT on who created the draft. `orders_sales_update` / `items_sales_update` use `app.can_work_orders()`; `items_sales_insert` / `items_sales_delete` use `has_permission('create_orders')`.
  - `findOpenDraft` (`src/lib/orders.ts:90`) finds the draft by `customer_id`, not by creator.
  - So a receiver with `create_orders` can add, edit and remove lines on the giver's open draft. `orders_quotes.created_by` keeps the giver: correct for attribution, and it puts the draft in BOTH people's "own" claims scope later.
  - Edge case: a receiver with `manage_customers` but WITHOUT `create_orders` can continue the visit but not the draft. The product page then shows the Phase 2 "Ask a sales colleague" line (not a dead link).
  - In `handover_targets()` (Phase 1.3), sort colleagues who also have effective `create_orders` first, and add a boolean column `can_quote` so the sheet can label the others "Visit only".

  (This adds one column to the 1.3 function. Its return type becomes `table (id uuid, full_name text, designation text, can_quote boolean)`.)

### 4.5 #7 Live "payment received"
- **API:** add `GET` to `src/app/api/orders/[id]/route.ts`. It is a status probe with no amounts:
  - `requirePermission`-equivalent `authorizePermission(['create_orders','verify_stock'])` (403 JSON), UUID check, rate limit `order-status:<uid>` 60/min;
  - reads through the user session `orders_quotes.status, updated_at` + the latest `payment_links.status, expires_at` for the order;
  - returns `{ ok, status, linkStatus, linkExpiresAt, version: updated_at }` with `Cache-Control: private, no-store`.
  - No money fields. The page itself already shows amounts to people allowed to see them.
- **`payments-panel.tsx`:**
  - while a link is `ACTIVE`, not expired, and `document.visibilityState === 'visible'`, poll every 5 s (stop after 30 min, or when `linkStatus !== 'ACTIVE'`);
  - when `version` changes or `linkStatus === 'PAID'`, call `router.refresh()` and show a success banner "Payment received" (`role="status"`, `bg-ok/[0.08] border-ok/30 text-ok`, `tick-in` class on the new balance);
  - `EXPIRED` → "Link expired. Create a new one." No polling for warehouse (the page already redirects them).

### 4.6 Smoke checks
**#1 Phone-order start**
1. EMP-002 `startCustomerSession(..., { channel:'PHONE' })`, driven through the existing visit flow the smoke uses (or `rpc start_customer_visit` with `p_channel`), stores `channel = 'PHONE'`.
2. `POST /api/customers/lookup { mobile }` returns `openDraftId` for the seed customer with a draft. Warehouse gets 403 on both routes.

**#4 Quick capture**
3. Quick create via the RPC with `profile_complete false` + `channel 'EXPO'` → the customer appears with `?incomplete=1` in `/customers` HTML.
4. A duplicate mobile on the quick path is blocked (lookup match) — the existing duplicate check covers it; add one assertion on the action result.
5. `completeCustomerProfile` flips it to true (via the HTTP page or an RPC-level update under the sales session).

**#5 Handover**
6. EMP-002 starts a visit, then the handover action / RPC to VN1004:
   - EMP-002's next `GET /catalogue` with the old visit cookie shows no customer strip;
   - VN1004's Home HTML contains "Handed to you" and the customer name;
   - warehouse Home does not.
6b. **Draft continuity:** before the handover, EMP-002 adds one line to the customer's draft (`POST /api/orders/items`). After the handover, VN1004, with a visit cookie for the handed visit (or via `resumeHandedVisit`), posts a second line:
   - expect 200 and the SAME `orderId`;
   - the draft now has 2 lines;
   - `orders_quotes.created_by` is still EMP-002.
   - Then VN1004 `PATCH /api/orders/<id>` changes the first line's qty → 200.

**#7 Payment status**
7. `GET /api/orders/<id>` as EMP-002 → 200; the JSON has keys only from `{ok,status,linkStatus,linkExpiresAt,version}`; as warehouse → 403; with a bad UUID → 400.
8. After the existing mock-pay smoke step, `status` is `ADVANCE_PAID` / `FULLY_PAID` and `linkStatus` is `PAID`.

Then run the **gate**.

---

## Phase 5: security hardening + offline badge + runbook + final verification

**Read first:**
- `src/lib/rate-limit.ts`, `src/app/login/actions.ts`, `src/app/api/auth/employee-lookup/route.ts`, `src/app/api/webauthn/**`, `src/lib/webauthn/rp.ts`;
- `src/middleware.ts`, `src/app/layout.tsx` (inline `beforeinstallprompt` script), `next.config.ts`, `src/lib/customer-session.ts`, `src/lib/auth/session.ts`;
- `src/app/(internal)/admin/employees/actions.ts`, `src/app/(internal)/team/actions.ts`, `scripts/import-staff-excel.ts`;
- `scripts/local-supabase/dev.ts` (writes `.env.local`), `.env.example`, `public/sw.js`.

### 5.1 C1: trusted client IP + per-account limiter
- **`rate-limit.ts`: `clientIp(headers)`**
  - Read `TRUSTED_PROXY_HOPS` (int, default `1`).
  - With `x-vercel-forwarded-for` present (Vercel), use its first entry.
  - Else take XFF entries; pick `entries[entries.length - hops]` (right-most trusted hop); fall back to `x-real-ip`, then `'unknown'`.
  - Document in `.env.example`: Caddy appends the real IP (default 1 hop). A second proxy means `2`.
- **New `src/lib/auth/attempts.ts`** (server-only, service role):
  - `accountLocked(key): Promise<{ locked: boolean; retryAfterMin: number }>`: `auth_fail_count(key, 900) >= 10`;
  - `recordFailure(key, ip)`: `rpc auth_fail`;
  - `clearFailures(key)`.
- **`login/actions.ts` `signIn`**
  - Keep the in-memory per-IP limiter.
  - Before calling Supabase: `if (await accountLocked('signin:'+code)) return { error: 'Too many attempts. Try again in N min.' }`. The same text is returned for unknown IDs, so nothing is revealed.
  - On any failure, `recordFailure`. On success, `clearFailures`.
- **Passkey login verify:** key `passkey:<response.id>` (credential id); 10 per 15 min → 429 generic.
- **Employee lookup:** keep the per-IP limit using the new `clientIp`.
- **Expo-day lockout rescue:** every password reset done by the owner (`src/app/(internal)/admin/employees/actions.ts`) or a manager (`src/app/(internal)/team/actions.ts`) calls `clearFailures('signin:' + employeeCode)`.
  - Use the normalised upper-case code, the same key format `signIn` writes.
  - Call it right after the service-role password update succeeds.
  - A locked-out salesperson can then sign in immediately with the new password.
  - Smoke: lock the throw-away code (11 failures), run the reset path (or call `auth_fail_clear` through the same helper the actions use), and the new password signs in at once.
- **Smoke** (inside `appUp`), rotating-XFF test:
  - make 11 bad-password sign-in attempts for a throw-away staff code (create via `svc.auth.admin.createUser` + profile, as the smoke already does for TMP users), each with a different random `x-forwarded-for`;
  - attempt 11 returns "Too many attempts";
  - the correct password on attempt 12 is ALSO refused (locked);
  - after `svc.rpc('auth_fail_clear')`, the correct password works.
  - Drive the server action the way existing smoke drives forms if possible; otherwise test `accountLocked` + `recordFailure` directly plus one HTTP assertion on the lookup route.
  - **Note:** the smoke's `runIp` XFF stays valid because a single-entry XFF is also the right-most hop.

### 5.2 C2: must change password
- **Where the flag is set:** with the service role, set `profiles.must_change_password = true`:
  - in `admin/employees/actions.ts` (create staff, reset password);
  - in `team/actions.ts` (create, reset);
  - in `scripts/import-staff-excel.ts` (new people only).
  - Dev seeds keep false.
- **`getSessionProfile`** selects `must_change_password` and exposes `mustChangePassword`.
- **`requireSession`:** if `mustChangePassword`, `redirect('/change-password')`.
- **`authorize` / `authorizePermission`:** return `{ ok:false, error:'Set a new password first.' }`.
- **New route `src/app/change-password/page.tsx`**, outside `(internal)` so the layout redirect cannot loop:
  - signed-in check via `getSessionProfile` (else `/login`);
  - form: new password + confirm (min 10 characters, at least 1 letter and 1 digit; Zod in `src/lib/validation/password.ts`).
- **Action:** `supabase.auth.updateUser({ password })` with the user session; on success, the service role sets the flag false; then `redirect(getHomeRouteForUser(...))`.
- **Middleware:** `/change-password` needs a session (default) and is not in `PUBLIC_PATHS`.
- **Smoke:**
  - create a TMP user with the flag true; `/catalogue` → 307 `/change-password`; an API call (`/api/search?q=ch`) → 403 JSON;
  - the dev users (EMP-002) are unaffected.

### 5.3 H1: nonce CSP
- **`middleware.ts`:** per request, `const nonce = btoa(crypto.randomUUID())`. Build:
  ```
  default-src 'self';
  script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''};
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data: ${supabaseOrigin};
  media-src 'self' blob: ${supabaseOrigin};
  connect-src 'self' ${supabaseOrigin}${isDev ? ' ws: wss:' : ''};
  font-src 'self' data:;
  worker-src 'self';
  manifest-src 'self';
  frame-ancestors 'none';
  object-src 'none';
  base-uri 'none';
  form-action 'self';
  upgrade-insecure-requests   (only when the request is https)
  ```
  - `supabaseOrigin` = `new URL(NEXT_PUBLIC_SUPABASE_URL).origin`. When Supabase is local, it's proxied same-origin; still include the origin.
  - Set it as a REQUEST header `content-security-policy` (Next applies the nonce to its own scripts) plus `x-nonce`, and as a RESPONSE header `Content-Security-Policy`. Apply it on the early-return redirects too (cheap) or at least on `NextResponse.next`.
  - Env `CSP_REPORT_ONLY=true` switches the response header name to `Content-Security-Policy-Report-Only` (default false; the runbook says to try it on staging first).
- **`src/app/layout.tsx`:** read `(await headers()).get('x-nonce')` and put `nonce={nonce}` on the inline `beforeinstallprompt` `<script>` and any other inline script. Check for `<Script>` usages with `grep -rn "<script\|next/script" src`.
- **Middleware matcher:** static assets stay excluded (they need no CSP).
- **Smoke:**
  - `/login` response has `content-security-policy` containing `frame-ancestors 'none'`, `worker-src 'self'`, `style-src 'self' 'unsafe-inline'`, and a `nonce-`;
  - every inline `<script` in the `/login` HTML carries `nonce=`.
- **Browser pass, run TWICE:**
  1. under `npm run dev:local`;
  2. against a **production build**, where `'unsafe-eval'` must NOT be in the header: `npm run build`, then `next start` on port 3001 with the same `.env.local` and the local Supabase still running from dev:local, opened via `preview_start` with a `.claude/launch.json` entry named `prod-check`.
- Each pass: zero CSP violations in the console (`read_console_messages`, `onlyErrors: true`, pattern `Content Security Policy`) on:
  - `/login`, `/owner/login`, `/`, `/catalogue`, a product;
  - `/scan` (camera), `/claims/new` (video preview uses `blob:`), `/orders/<id>` (PDF download);
  - `/admin/products/banners`.
- Also check the production response header does not contain `unsafe-eval`.

### 5.4 H3, H4, M1, M3
- **H3:** confirm Phase 1 removed every service-role read from `src/lib/claims.ts` (`grep -n createAdminClient src/lib/claims.ts` → none).
- **H4** (`next.config.ts`): add `*.trycloudflare.com` to `actionOrigins` only when `isDev || process.env.WEBAUTHN_ALLOW_TUNNELS === 'true'`.
- **M1** (`customer-session.ts`):
  - `secret()` uses `VISIT_COOKIE_SECRET` (require ≥ 32 characters in production, throw otherwise);
  - in dev, fall back to the current derived key;
  - `decodeVisitCookie` accepts a signature from either the new secret or the legacy derived key for this release (two `timingSafeEqual` checks);
  - `scripts/local-supabase/dev.ts` writes a random `VISIT_COOKIE_SECRET` into `.env.local` if missing;
  - add it to `.env.example`.
  - The present-mode cookie (Phase 2) uses the same `sign()`.
- **M3:** `rp.ts` and middleware `redirectTo` read `x-forwarded-host/proto` only when `TRUSTED_PROXY_HOPS > 0` (default 1); with `0` they use `host` and `nextUrl.protocol`. Document it in `.env.example` and the runbook (the production proxy must overwrite these headers).

### 5.5 M2/F1: 30-minute idle lock (paused on `/admin/*`)
- Also (noted after Phase 2): make `indfurn_present` fail closed when its 4-hour expiry passes: lock / sign out to `/login?locked=1` instead of silently returning to the staff screens.
- **New `src/components/idle-lock.tsx`** (client), mounted in `(internal)/layout.tsx`:
  - activity events: `pointerdown`, `keydown`, `wheel`, `touchstart`, `visibilitychange` → visible;
  - store `lastActive` in `sessionStorage`; check every 30 s and on visibility change;
  - paused while `usePathname().startsWith('/admin')` (activity is still recorded there);
  - after 30 min with no activity: call server action `lockSession()` (in `src/app/login/actions.ts`: read the role with `getSessionProfile()` BEFORE signing out, then `deactivateVisit()`, clear the present cookie, `supabase.auth.signOut()`).
    - It returns `{ redirect }`:
      - **`super_admin`** → `/owner/login?locked=1`, with NO `next`. The standalone Owner app has no address bar, and `/login` refuses owners. The owner door stays unlisted: only the owner's own session ever gets this target.
      - **everyone else** → `/login?locked=1&next=<encoded current path>` (through `safeNextPath`).
    - The client then `window.location.assign(redirect)`.
  - `/owner/login` shows the same "Locked after 30 minutes" note when `locked=1`.
  - The owner rarely leaves `/admin/*` (exempt), but Home, catalogue and orders are not exempt.
  - Smoke: `lockSession` target for an owner is `/owner/login?locked=1`, and for sales it starts with `/login?locked=1`. Expose the target logic as a pure `lockTarget(role, path)` in `src/lib/idle.ts` and test it. Also check the `/login` HTML never contains `owner` (the existing check stays green).
  - at 29 min, show a 60-s countdown toast "Locking in 60 s. Tap to stay signed in."
- **`/login`:** with `locked=1`, show the note "Locked after 30 minutes without use. Sign in to continue." Face ID / fingerprint makes it one tap.
- **Smoke:** a unit-level check that the idle timeout constant is 30 min and the `/admin` exemption exists (export `IDLE_MS` and `isIdleExempt(pathname)` from the component's sibling `src/lib/idle.ts`, and test them).

### 5.6 F2: online/offline badge
- **`src/components/connection-badge.tsx`** (client) in `TopBar`:
  - listens to `online` / `offline` plus `navigator.onLine`;
  - when offline, shows the pill "Offline" (`bg-danger/10 text-danger border border-danger/30`, 28px tall, `role="status"`);
  - when back online, shows "Back online" for 3 s; nothing otherwise.
  - No data caching (the service worker rules are unchanged).
- **`src/lib/net.ts` `fetchJson(input, init)`:**
  - on a network `TypeError`, wait 800 ms and retry ONCE, only for idempotent-safe calls (GET, or POST with the header `x-idempotent: 1`);
  - otherwise throw `NetworkError` → the existing "No connection. Try again." UI.
  - Use it in `negotiation-strip.tsx`, `claim-form.tsx` (search only, never submit), and the phone-order sheet lookups.

### 5.7 F4: `docs/LAUNCH_RUNBOOK.md` (new; checklist only)
1. Supabase Cloud: run `001…011` in order plus `seed.sql` in the SQL editor (or 008→011 on the existing project). Spot-check queries for each migration (copy them from DB_SCHEMA.md).
2. Env vars (Vercel / VPS):
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`;
   - `NEXT_PUBLIC_APP_URL` (final domain; passkeys bind to it);
   - `VISIT_COOKIE_SECRET` (32+ random characters);
   - `TRUSTED_PROXY_HOPS` (Vercel: 1; Caddy: 1 with `header_up X-Forwarded-For {remote_host}`);
   - `GST_MOCK_MODE`, `PAYMENT_MOCK_MODE` (exactly `true` to mock), `RAZORPAY_*`;
   - `CSP_REPORT_ONLY` (true on staging day 1, then false);
   - `WEBAUTHN_ALLOWED_HOSTS` (empty in production unless needed).
3. `npm run create-admin`. Import the real catalogue and staff (`import:staff -- --yes`); hand out one-time passwords in person (each person sets their own at first sign-in).
4. Owner tasks: company GSTIN, address and bank details in `/admin/settings`; upload banners at 2400 × 1350; decide which staff get `manage_products`.
5. Device pass: iPhone Safari, iPad, Android Chrome.
   - Install both apps; passkey register and sign-in; scan a sticker; present mode; idle lock.
   - Warehouse DevTools Network audit: no `price`, `dp`, `mrp` or `total` keys anywhere.
6. Expo-day checklist: tablets charged, signed in, Customer view practised, quick-capture link bookmarked, mobile hotspot as a Wi-Fi backup.

### 5.8 Docs + TASKS
- **`docs/TASKS.md`:**
  - tick everything delivered in Phases 1–5;
  - add a "Phase 2 (after Dec 10)" list with #3, #6, #8, #10–#17 (one line each, from the feature review), plus "Offline catalogue thumbnails (needs a per-user cache design)".
- **`CLAUDE.md`:** short sections for migration 011, customer-view mode, idle lock, CSP, the per-account limiter, `must_change_password`, `canOpen`, and the claims search contract.

### 5.9 Final verification (stop and report)
1. `npm run typecheck && npm run lint && npm run build`.
2. Stop dev:local, then `npm run local:reset`, then `npm run dev:local`, then `npm run local:smoke`. Report the pass count and any failure beyond the 3 known local-DB ones.
3. Browser pane pass at 375 / 768 / 1024 / 1280:
   - EMP-002 sales: product → Returning customer → back on the product; phone-order sheet; quick capture; handover to VN1004; Customer view enter and exit with PIN.
   - EMP-005 accounts: product page has no dead link.
   - IN1026 warehouse: `/claims/new` search, mobile and scan, with no prices in Network.
   - Retail visit: "MRP locked", no brand switcher.
   - Owner: banner previews and focal point; `/orders/<id>` payment link with mock pay showing "Payment received" live.
   - CSP console clean.
4. Report what was NOT verified (real devices, real Supabase, real Razorpay) in `docs/TASKS.md` under "Not verified".

---

## Appendix A: file index (where each item lands)

| Item | Phase | Main files |
|---|---|---|
| Migration 011 | 1 | `supabase/migrations/011_launch_hardening_and_expo_flows.sql`, the `001` / `002` mirrors, `scripts/local-supabase/seed-dev.ts`, `docs/DB_SCHEMA.md` |
| Issue 1 | 2 | `src/lib/nav.ts`, `src/lib/auth/session.ts`, `src/components/{product-page,negotiation-strip,active-customer-pill,home-customer-bar}.tsx`, `src/app/(internal)/{page.tsx,customers/*,orders/[id]/page.tsx,claims/page.tsx,catalogue/page.tsx}` |
| Issue 3 | 2 | `src/lib/catalogue.ts`, `src/components/price-mode-toggle.tsx`, `src/app/(internal)/catalogue/page.tsx`, `customers/actions.ts`, `customers/new/onboarding-form.tsx` |
| #2 Customer view | 2 | `src/lib/customer-session.ts`, `src/lib/catalogue.ts`, `src/app/(internal)/present-actions.ts`, `src/middleware.ts`, `src/lib/api-utils.ts`, `src/app/(internal)/layout.tsx`, `src/components/{top-bar,product-card,product-showcase}.tsx`, new `src/components/present-exit.tsx` |
| Issue 2 | 3 | `src/lib/claims.ts`, `src/lib/validation/claim.ts`, `src/app/api/claims/eligible-orders/route.ts`, `src/app/(internal)/claims/new/{page,claim-form}.tsx` |
| Issue 4 | 3 | `src/lib/catalogue-shared.ts`, `src/lib/catalogue.ts`, `src/components/home-hero.tsx`, `src/app/(internal)/admin/products/banners/*`, `src/lib/images/compress.ts` |
| #1 Phone order | 4 | new `src/components/phone-order-sheet.tsx`, `src/components/top-bar.tsx`, `home-customer-bar.tsx`, `src/lib/customers.ts`, `src/app/api/customers/{lookup,search}/route.ts` |
| #4 Quick capture | 4 | `customers/new/{page,onboarding-form}.tsx`, new `customers/[id]/complete-profile-form.tsx`, `customers/actions.ts`, `src/lib/validation/*`, `admin/leads/*` |
| #5 Handover | 4 | `customers/actions.ts`, `src/lib/customers.ts`, `src/components/active-customer-pill.tsx`, `src/app/(internal)/page.tsx`, new `src/components/handover-sheet.tsx` |
| #7 Payment live | 4 | `src/app/api/orders/[id]/route.ts`, `src/app/(internal)/orders/[id]/payments-panel.tsx` |
| Security | 5 | `src/lib/rate-limit.ts`, new `src/lib/auth/attempts.ts`, `src/app/login/actions.ts`, webauthn routes, `src/middleware.ts`, `src/app/layout.tsx`, `next.config.ts`, `src/lib/customer-session.ts`, `src/lib/auth/session.ts`, new `src/app/change-password/*`, new `src/components/{idle-lock,connection-badge}.tsx`, `src/lib/{idle,net}.ts`, `.env.example`, `scripts/local-supabase/dev.ts` |
| Docs | 5 | `docs/LAUNCH_RUNBOOK.md`, `docs/TASKS.md`, `CLAUDE.md` |

## Appendix B: decisions already made (do not reopen)
- Claims Recent list: own + team (sales, managers, accounts), all (owner), 14 days (warehouse / production). Search can reach any delivered order for `log_claims`.
- Warehouse mobile search: exact 10-digit match only, never returned.
- Quotation / PI PDFs stay text and table only (no thumbnails).
- Idle lock 30 min, paused on `/admin/*`.
- CSP allows `style-src 'self' 'unsafe-inline'` and `worker-src 'self'`.
- Dev seed users keep `must_change_password = false`.
- Idle lock redirect: owner → `/owner/login?locked=1` (no `next`); everyone else → `/login?locked=1&next=…`.
- A password reset by the owner or a manager also clears that person's sign-in lockout.
- `order_items_guard_tier` fires on insert AND on updates of `base_unit_price`, `product_id` or `variant_id`.
- Handover needs no order RLS change: order policies are flag-based, and drafts are found by customer.
- CSP must be violation-free under both dev:local and a production build (no `'unsafe-eval'` in production).
- Retail and architect visits always see BOTH brands (General included). The brand switcher exists only with no customer or a B2B customer.
