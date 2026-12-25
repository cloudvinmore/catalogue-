# Database schema reference

Source of truth: `supabase/migrations/001_initial_schema.sql` (tables, enums, triggers, functions, buckets),
`002_rls_policies.sql` (RLS, views, grants, storage policies) and `003_catalogue_search_claims.sql` (M3: search,
category chips, claim review; also the upgrade path for databases created with the M2 versions of 001/002) and
`004_staff_card_fields.sql` (staff ID card columns on `profiles`; 001 declares them too for fresh installs) and
`005_webauthn_passkeys.sql` (Face ID / fingerprint tables; 001 declares the tables, 002 the RLS, 005 adds both to existing databases).
`006_customer_visits.sql` (M4: visit RPCs, customer indexes, claim→customer RLS, visiting-card path rule; 001/002 carry the same objects for fresh installs) and
`007_orders_workflow.sql` (M5: order status machine + item guard, `order_payments` ledger, order lifecycle and advance RPCs, `revision_of_id`/`stock_notes`; mirrored into 001/002) and
`008_manager_hierarchy_permissions.sql` (Phase A: manager / accounts / production roles, `profiles.manager_id` + `permissions`, permission helpers and ceilings, profile write guard,
permission-driven RLS, `products_mrp` view). Its four `-- >>> 008:<name>` blocks are copied verbatim into 001 (enum, columns, functions) and 002 (policies); `local:smoke` checks they match.
`009_catalogue_editor_and_claim_video.sql` (Update 3: `manage_products` writes products / variants / product images / the `hero_banners` setting, `damage_claims.video_path` + `claim-videos` bucket + evidence trigger,
claim photo uploads need `log_claims`, `search_products_fuzzy`). Blocks `009:claims`, `009:upsert`, `009:bucket` are mirrored into 001 and `009:access` into 002 (smoke checks them too).
`010_delivered_order_claims.sql` (Delivery confirmation `orders_quotes.delivered_at`/`delivered_by` + `mark_order_delivered`, delivered-order linking on `damage_claims` + `guard_claim_order` trigger + updated `claims_select` / `claims_internal_insert`, and price-free `list_claimable_orders` RPC, replaced in 011). Blocks `010:claims` are mirrored into 001 and `010:access` into 002 (smoke checks them too).
`011_launch_hardening_and_expo_flows.sql` (visit channel and handover, claim search and labels, dealer-price guards, sign-in limiter, `must_change_password`; see the section at the end).
`012_hero_banner_videos.sql` (private `hero-videos` bucket for looping Home banner videos, MP4 / WebM up to 25 MB, read by every internal role, written by `manage_products` under `banners/`; no table change).
New enum values are compared as text in 008 because Postgres refuses to use an enum value in the transaction that added it (the SQL editor runs a file as one transaction).
All files are idempotent; run 001 → … → 024 in order (if you re-run any of 002–009 later, re-run 010, 011 and 013 afterward; after re-running 012 re-run 013; after 008, 013 or 015 re-run 016; after 002, 014, 015 or 016 re-run 017; after any of 002, 003, 008, 009, 013–017 re-run 018 and 020; after 016 (also when one of the rules above sends you to it) re-run 022 and 023, because it brings back the 12-column `list_staff_for_media` and the older photo write rules; after 018 re-run 021, 022, 023 and 024, because it also brings back the ten-flag `effective_permissions` (strips `verify_payments`, `manage_despatch`, `gate_security` on the next write) and the request functions without Security (021 also switches Verify payments / Despatch back on for Accounts and Warehouse accounts); after 022 re-run 023; 002 on its own needs 001 first, because it grants on the older function signatures). Latest: `024_security_staff_requests.sql`. Keep this file in sync.

**Since 040** the chain ends `… 038 → 039 → 040` (040 needs 029 and 033; no earlier file replaces anything it creates).

**Since 039** the chain ends `… 036 → 037 → 038 → 039`: after re-running any earlier file run 030 … 039 again (038 again after any of 014 to 031; 039 again after any of 013, 018, 026 or 036, which bring back the older confirm / resubmit / counts functions).

## Lean core (028): what is retired
- `user_role` keeps `warehouse_staff`, `accounts_staff`, `production_staff`, `security_staff` for history only: those accounts are inactive and the constraint `profiles_retired_roles_inactive` keeps them so. Internal roles: super_admin, manager, sales_staff, marketing_staff.
- Permission keys are 8: view_catalogue, view_mrp, view_dp, manage_customers, create_orders, manage_products, manage_team, manage_media. verify_stock, log_claims, verify_payments, manage_despatch and gate_security were stripped from every profile.
- Frozen (kept, no longer written by the app): `order_payments`, `payment_links`, `despatch_passes`, `gate_vehicle_logs`, `stock_checks`, `damage_claims`, their buckets, and the PI / stock / delivery columns on `orders_quotes`. Execute is revoked from public, anon and authenticated on: request_stock_check, confirm_stock_verified, lock_pi, apply_advance, verify_order_payment, send_order_to_warehouse, get_order_despatch_status, list_warehouse_despatches, update_warehouse_despatch, lookup_gate_pass_by_token, confirm_gate_despatch_exit, list_stock_checks, get_stock_check, respond_stock_check, mark_order_delivered, search_claimable_orders.
- Still callable: `finalize_quotation`, `create_order_revision`, `reopen_draft`.
- Staff requests name a manager and a team role (sales_staff, marketing_staff). Pending requests for retired roles were rejected.
- `app.valid_product_specs` allows 40 keys (was 26).
- The sections below describe each migration as written; where they mention a retired role, flag or module, 028 supersedes them.

## Enums (schema `public`)
| Enum | Values |
|---|---|
| user_role | super_admin, sales_staff, warehouse_staff, dealer_owner, dealer_staff, manager, accounts_staff, production_staff (008), marketing_staff = Digital Marketing (013) |
| approval_status | APPROVED, PENDING, REJECTED |
| brand_pool | WESTLA, WONDERWOOD, GENERAL |
| brand_view | WESTLA, WONDERWOOD, BOTH, GENERAL (GENERAL added by 035) |
| markup_type / discount_type | PERCENT, FIXED |
| customer_segment | B2B_REGISTERED, B2B_UNREGISTERED, RETAIL, ARCHITECT_DESIGNER |
| gst_health | HEALTHY, CAUTION, HIGH_RISK, NOT_CHECKED |
| doc_type | DRAFT, QUOTATION, PI |
| order_status | DRAFT, QUOTATION_SENT, PENDING_STOCK_CHECK, STOCK_VERIFIED, PI_LOCKED, ADVANCE_PAID, FULLY_PAID, CANCELLED |
| pricing_tier | DP, MRP |
| payment_mode | PAYMENT_LINK, CASH, BANK_TRANSFER |
| gst_type | INTRA_STATE, INTER_STATE |
| payment_gateway | RAZORPAY, CASHFREE, MOCK |
| link_status | ACTIVE, PAID, EXPIRED, CANCELLED |
| claim_type | MANUFACTURING_DEFECT, TRANSIT_DAMAGE, MISSING_PART, CUSTOMER_RETURN |
| claim_status | OPEN, UNDER_REVIEW, RESOLVED, REJECTED |

## Tables
| # | Table | Columns (key constraints) |
|---|---|---|
| 1 | profiles | id (PK→auth.users, cascade), employee_code (unique, UPPER, required for internal roles), username (unique), full_name, phone, designation, department, organisation ('Indfurn'), doj (date), blood_group (`A|B|AB|O` + `+ve`/`-ve`), emergency_phone (`^[6-9]\d{9}$`), role, dealer_org_id→dealer_orgs, approval_status (APPROVED), assigned_salesman_id→profiles, can_share (false), is_active (true), created_at, updated_at, manager_id→profiles (set null, indexed; must be a manager or the owner; 008), permissions jsonb (`{}`; ten boolean flags, stored already clamped; 008). Checks: `profiles_internal_has_code` (every internal role incl. manager/accounts/production), `profiles_permissions_object`, `profiles_dp_needs_mrp`, `profiles_price_ceiling` |
| 2 | dealer_orgs *(P2)* | id, shop_name, gstin, assigned_brand brand_view (BOTH), default_markup_type (PERCENT), default_markup_value (0), created_at |
| 3 | products | id, sku_code (unique, UPPER, 2–40), name, brand brand_pool, sub_brand, categories text[] (GIN), description, specs jsonb (flat text; app keys availability, moq, packing, frame_material, leg_base, dimensions, finish, weight, warranty, manufacturer + custom), manufacturer_info, dp_price numeric(10,2), mrp_price numeric(10,2), gst_rate (18.00, 0–28), pieces_per_set (1), tags text[] (GIN, lowercased), is_active, created_at, updated_at, search_text (lowercase SKU + name + sub-brand + categories + tags, trigger-maintained, trigram index). Trigram index on name. 018 + 039: `publish_status` (PUBLISHED / PENDING_MEDIA / PENDING_PRICING / CHANGES_REQUESTED / PENDING_APPROVAL / REJECTED), `submitted_by`→profiles, `review_note` (≤500) |
| 4 | product_variants | id, product_id→products (cascade), variant_sku (unique, UPPER), color_name, color_hex (#RRGGBB), price_delta (0), images text[] (storage paths in `product-images`), is_hero (max one per product, partial unique index), is_active, created_at, updated_at |
| 5 | dealer_catalogue_rules *(P2)* | id, dealer_org_id→dealer_orgs, product_id→products, is_visible (true), custom_markup_override; unique(dealer_org_id, product_id) |
| 6 | customers | id, full_name, mobile_number (indexed, `^[6-9]\d{9}$`), whatsapp_number, business_name, segment, gstin (unique, GSTIN regex, UPPER), gst_health_status (NOT_CHECKED), billing_address, shipping_address, assigned_salesman_id→profiles, default_brand_view (BOTH), card_front_url, card_back_url, visit_count (1), last_visited_at, notes, created_by→profiles, created_at |
| 7 | customer_visits | id, customer_id→customers (cascade), handled_by→profiles, event_tag ('DEC_2026_EXPO'), brand_presented brand_view, interested_categories text[], interested_product_ids uuid[], visit_notes, visited_at, channel, handed_over_from, handed_over_at (011), ended_at, active_session_id (037: an open visit has ended_at null; at most one per customer) |
| 8 | gst_cache | gstin (PK), legal_name, trade_name, status, address, filing_history jsonb, health_rating gst_health, raw_response jsonb, fetched_at, expires_at (now()+30d) |
| 9 | orders_quotes | id, doc_type (DRAFT), doc_number (unique, `QT-YYYY-NNNN`/`PI-YYYY-NNNN`), customer_id→customers (restrict), visit_id→customer_visits, created_by, status (DRAFT), pricing_tier (MRP), subtotal, item_discount_total, advance_paid, advance_discount_rate (10), advance_discount_amount, advance_payment_mode, gst_type (INTRA_STATE), gst_amount, grand_total, balance_payable, verified_by, verified_at, locked_at, delivered_at (010), delivered_by→profiles (010), notes, revision_of_id→orders_quotes (M5: a revision is a NEW draft), stock_notes (M5), created_at, updated_at |
| 10 | order_items | id, order_id→orders_quotes (cascade), product_id, variant_id (set null), sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty (>0), verified_qty, base_unit_price, discount_type, discount_value (0), net_unit_price, gst_rate (18), line_total (the taxable value: MRP documents back GST out of the price, DP documents add it), created_at |
| 15 | order_payments (M5) | id, order_id→orders_quotes (restrict), mode payment_mode, amount (>0), reference, utr_number, payment_method, payment_link_id→payment_links, gateway_event_id (UNIQUE: webhook idempotency key), recorded_by, created_at. Written only by `apply_advance` |
| 11 | payment_links | id, order_id→orders_quotes (restrict), gateway, gateway_link_id (unique), short_url, qr_image_url, amount (>0), advance_discount_rate, status (ACTIVE), expires_at, utr_number, payment_method, paid_at, raw_webhook jsonb, created_at |
| 12 | damage_claims | id, order_id→orders_quotes (010, set null), order_item_id→order_items (010, set null), quantity (>0, default 1, 010), product_id, variant_id, sku_scanned, customer_id, claim_type, photos text[] (≤4, paths `claims/<uid>/<uuid>.webp` in `claim-photos`), video_path (009, nullable, CHECK `claims/<uuid>/<uuid>.(mp4|webm|mov)` in `claim-videos`), notes, status (OPEN), logged_by (default auth.uid()), resolution_note, reviewed_by→profiles, reviewed_at, created_at, updated_at |
| 13 | share_logs *(P2)* | id, dealer_user_id→profiles (default auth.uid()), product_id, recipient_name, recipient_phone, shared_at |
| 14 | app_settings | key (PK), value jsonb, updated_at. Keys: default_advance_discount_rate, company_profile, company_bank_details, quotation_disclaimer, pi_terms, hero_banners (Update 1: `{ WESTLA?, WONDERWOOD?, BOTH?, GENERAL? }` → storage path `banners/<view>-<stamp>.webp` in `product-images`; since 009 readable by every internal role and writable by `manage_products`, the only key split off) |
| 15 | doc_sequences *(internal)* | prefix ('QT'/'PI'), year, last_value; PK(prefix, year). No RLS policies — only via `next_doc_number()` |
| 16 | user_passkeys | id, user_id→profiles (cascade), credential_id (unique, base64url), public_key (base64url COSE), counter (0), transports text[], device_name, created_at, last_used_at. Written by the server after it verifies the WebAuthn response (service role) |
| 18 | staff_requests (018) | id (chosen by the client, names the portrait), employee_code (UPPER; one PENDING per code), full_name, designation, department, organisation (Indfurn / Vinmore), target_role (the five team roles or `security_staff` (024), never super_admin or manager), target_manager_id→profiles (cascade; NULL exactly for Security, 024), phone, show_phone_on_card, avatar_path (`requests/<id>.webp` in `staff-avatars`), status (PENDING / APPROVED / REJECTED), submitted_by, reviewed_by, review_note, created_at, reviewed_at |
| 19 | customer_followups (020) | id, customer_id→customers (cascade), visit_id→customer_visits (set null), assigned_to→profiles (cascade, default auth.uid()), due_date (date), note (≤500), status (`OPEN`/`DONE`/`DISMISSED`, default `OPEN`), created_by→profiles (set null, default auth.uid()), created_at, completed_at. Indexes: `(assigned_to, status, due_date)`, `(customer_id, created_at desc)` |
| 17 | webauthn_challenges *(internal)* | id, challenge, purpose ('register'/'authenticate'), user_id→profiles (null for sign-in), rp_id, origin, expires_at (now()+5 min). Single use, service role only |

## Views (security_invoker = false; the WHERE clause is the access check; anon revoked)
| View | Who | Columns / filter |
|---|---|---|
| products_public | any active internal role | products minus dp_price/mrp_price/gst_rate (+ search_text); `auth.uid() is not null AND is_active AND publish_status = 'PUBLISHED' AND app.is_internal()` |
| product_variants_public | any active internal role | variants minus price_delta; active variant of active product |
| products_mrp (008) | anyone with `view_mrp` | every product column except dp_price (mrp_price, gst_rate, search_text, …); only active, PUBLISHED rows for everyone, the owner included (018). The MRP-only read path |
| products_dealer *(P2)* | approved dealer_owner / dealer_staff | brand pool + GENERAL, rule visibility; `dp_price` NULL for dealer_staff; `marked_up_price` from org default or per-SKU override |

## Functions
| Function | Notes |
|---|---|
| app.role() → user_role | caller's role if active + APPROVED, else NULL (security definer) |
| app.is_admin(), app.is_internal() | boolean wrappers used in policies as `(select app.x())`; is_internal covers all six internal roles (008) |
| app.is_sales_or_admin() | 008: owner OR `can_manage_customers()` OR `can_work_orders()` (same answer as before for the three original roles); kept for the M4/M5 RPC checks, `next_doc_number`, app_settings read |
| app.permission_keys() | the ten flags: manage_media (013) plus view_catalogue, view_mrp, view_dp, manage_customers, create_orders, verify_stock, log_claims, manage_products, manage_team |
| app.default_permissions(role text) → jsonb | role defaults (all nine keys). owner: all; manager: all but manage_products; sales: all but manage_products/manage_team; accounts: catalogue, MRP, DP, orders, verify; warehouse/production: catalogue, claims |
| app.is_price_blocked(role text, department text) | warehouse_staff, production_staff, or (not owner and department ~* `warehouse|production`) |
| app.effective_permissions(role text, department text, flags jsonb) → jsonb | ceilings: view_dp ⇒ view_mrp; create_orders/verify_stock ⇒ view_mrp; manage_products ⇒ view_dp; price-blocked ⇒ no view_mrp/view_dp/manage_customers/create_orders/verify_stock/manage_products; manage_team only for managers; `marketing_staff` never `view_mrp` (018); owner all; non-internal none. Mirrored by `effectivePermissions` in `src/lib/auth/permissions.ts` |
| app.is_graphics() → boolean | 018: Graphics / Digital Marketing = effective `manage_media` without `manage_products`, never the owner or a manager. Mirrored by `isGraphics` |
| app.has_permission(text) → boolean | security definer; caller's effective flag (false when signed out, inactive, unapproved or unknown key) |
| app.is_manager(), app.can_manage_customers(), app.can_work_orders(), app.is_internal_role(text), app.is_team_role(text) | 008 policy helpers. Team roles = sales, warehouse, accounts, production |
| public.my_permissions() → jsonb | 008 RPC: the caller's effective flags (all false when not active + approved) |
| app.dealer_org_id() → uuid | caller's dealer org (approved dealer roles only) |
| public.next_doc_number(prefix) → text | `PI-2026-0001`; Asia/Kolkata year; sales/admin or service role |
| public.catalogue_categories(brands brand_pool[] = null) → (category, products) | category chips with counts, read from products_public (security invoker, internal only) |
| public.create_customer_with_visit(p_customer jsonb, p_brand brand_view) → jsonb `{customer_id, visit_id}` | M4. Atomic: (035: the brand passed is saved for every segment, no Retail / Architect override) customer row (created_by = caller, default_brand_view = brand) + first `customer_visits` row. Security invoker; raises 42501 unless sales/admin; the GSTIN unique constraint rejects duplicates |
| public.start_customer_visit(p_customer uuid, p_brand brand_view) → uuid | M4. Returning visitor: `visit_count + 1`, `last_visited_at = now()`, remembers the brand, inserts a visit (returns its id). No duplicate profile. Sales/admin only |
| public.record_visit_interest(p_visit uuid, p_product uuid, p_categories text[]) → void | M4. Appends the product id and its categories to a visit, de-duplicated. Sales/admin only |
| app.product_search_text(sku, name, sub_brand, categories, tags) → text | builds `products.search_text` |
| public.finalize_quotation(order) → jsonb | M5. DRAFT → QUOTATION_SENT, assigns `QT-YYYY-NNNN`. Needs items. Sales/admin (security invoker) |
| public.request_stock_check(order) / reopen_draft(order) | M5. DRAFT → PENDING_STOCK_CHECK (doc_type PI, items freeze) / back to DRAFT (clears verification) |
| public.confirm_stock_verified(order, items jsonb, totals jsonb, notes) | M5. Needs EVERY item (`{id, verified_qty ≤ requested, line_total}`) and totals that add up; sets STOCK_VERIFIED + `verified_by/at` + stock_notes |
| public.lock_pi(order) → jsonb | M5. Only from STOCK_VERIFIED: assigns `PI-YYYY-NNNN`, PI_LOCKED, `locked_at`, snapshots `default_advance_discount_rate` into the order |
| public.create_order_revision(order) → uuid | M5. New DRAFT cloned from a QUOTATION_SENT or PI_LOCKED order (verified quantities), `revision_of_id` set; the source is never touched |
| public.apply_advance(order, amount, mode, reference, utr, method, link, event, raw) → jsonb | M5, security definer (sales/admin or service role). Locks the order row, ignores a repeated `event` (idempotent), rejects overpayment, then `advance_paid`, `advance_discount_amount = round2(advance_paid × rate/100)`, `balance_payable = max(0, grand_total − advance_paid − discount)`, status ADVANCE_PAID / FULLY_PAID, link → PAID |
| public.admin_upsert_products(jsonb, prune bool) → jsonb | atomic product+variant upsert (by id, else sku_code / variant_sku); keeps existing images when payload has none; guarantees one hero; needs `manage_products` (009; was owner only) |
| public.search_products_fuzzy(term text, limit int = 8) → (id, sku_code, name, brand, score) | 009. Typo-tolerant search over `products_public` (pg_trgm `word_similarity` ≥ 0.45, terms of 3+ letters, ≤ 20 rows); security invoker, so internal-only and price-free; anon revoked. The app calls it only when the word search finds nothing |

## Triggers
- `app.set_updated_at` on profiles, products, product_variants, orders_quotes, damage_claims, app_settings
- `app.normalize_product` (UPPER sku, dedupe/trim categories, lowercase tags, refresh search_text), `app.normalize_variant`, `app.normalize_customer` (UPPER gstin)
- `app.stamp_claim_review` (damage_claims UPDATE): sets reviewed_by/reviewed_at when status or resolution_note changes
- `app.guard_claim_evidence` (damage_claims BEFORE INSERT or UPDATE OF photos, video_path; 009): every photo and the clip must be under `claims/<logged_by>/` (refuses another person's upload); older rows are only checked when that evidence changes
- `app.guard_locked_order` (orders_quotes UPDATE/DELETE): once PI_LOCKED/ADVANCE_PAID/FULLY_PAID, totals/doc fields frozen; only payment fields, notes and forward status changes allowed; delete blocked
- `app.guard_order_status` (orders_quotes UPDATE, M5): allowed moves only: DRAFT→QUOTATION_SENT/PENDING_STOCK_CHECK/CANCELLED, PENDING_STOCK_CHECK→STOCK_VERIFIED/DRAFT/CANCELLED, STOCK_VERIFIED→PI_LOCKED/DRAFT/CANCELLED, QUOTATION_SENT→CANCELLED, PI_LOCKED→ADVANCE_PAID/FULLY_PAID/CANCELLED, ADVANCE_PAID→FULLY_PAID. STOCK_VERIFIED needs verified_by/at; PI_LOCKED needs them plus a `PI-` number; QUOTATION_SENT needs a `QT-` number
- `app.guard_locked_items` (order_items INSERT/UPDATE/DELETE): items change only while the parent is a DRAFT; during PENDING_STOCK_CHECK only `verified_qty`/`line_total` may change; any locked status is frozen
- `app.guard_profile_write` (profiles BEFORE INSERT/UPDATE, security definer, 008): permissions must be an object of known keys with boolean values; `{}` on insert (or a role change that leaves the flags untouched) becomes the role defaults; `manager_id` must point at a manager or the owner and never at yourself; the owner has no manager. Caller rules: service role / SQL (no `auth.uid()`) and the owner may write anything; a **manager** only rows with `manager_id = auth.uid()` and a team role (never super_admin, manager or dealer roles, no dealer org) and may never grant a flag the row did not already have unless the manager holds it; any other session is refused. Finally stores `effective_permissions(...)`

## RLS summary
| Table | select | insert/update | delete |
|---|---|---|---|
| profiles | self; internal→internal staff (all six roles); admin all; dealer org members | admin insert/update; manager insert/update only `manager_id = auth.uid()` + team role (008, plus the trigger) | service role |
| products | `view_dp` (008: dp_price lives here) | `manage_products` (009, `products_editor_*`) | `manage_products` |
| product_variants | `view_mrp` (008) | `manage_products` (009, `variants_editor_*`) | `manage_products` |
| customers, customer_visits | `manage_customers` OR order handlers (create_orders / verify_stock) | `manage_customers` | admin |
| orders_quotes, order_items | order handlers (create_orders / verify_stock) | insert: `create_orders`; update: order handlers | orders: admin, DRAFT only; items: `create_orders` |
| gst_cache | admin (the app never reads it with a user session: `/api/gst/verify` uses the service role after `authorize`) | service role | service role |
| payment_links | order handlers | service role | — |
| order_payments | order handlers | none directly (`apply_advance` only) | — |
| damage_claims | admin all; internal own | `log_claims` insert (own, OPEN; `customer_id` only with `manage_customers`; evidence trigger); admin update | admin |
| app_settings | `is_sales_or_admin()` (owner, customer or order handlers); key `hero_banners`: any internal role (009) | admin; key `hero_banners` also `manage_products` (009) | admin |
| user_passkeys | own rows only | service role (after server-side WebAuthn verification) | own rows (remove a device) |
| webauthn_challenges | none (service role only) | service role | service role |
| dealer_orgs / dealer_catalogue_rules / share_logs | per Phase 2 rules in 002 | | |

## Storage buckets (private; 1 MB webp/jpeg/png unless noted)
- `product-images`: read internal + approved dealers; insert / update / delete `manage_products` (009; owner included), and only under `products/` or `banners/`. Paths `products/<SKU>/<VARIANT_SKU>/<uuid>.webp`, `banners/<view>-<stamp>.webp`
- `visiting-cards`: `manage_customers` read; insert only into `cards/<own uid>/...` (M4, `manage_customers` since 008); admin delete. Path `cards/<uploader uid>/<uuid>-front|back.webp`
- `claim-photos`: `log_claims` insert (009; was any internal role) only under `claims/<own uid>/`; read own or admin; admin delete (staff cannot delete submitted evidence;
  abandoned uploads are removed server-side only when no claim references them)
- `hero-videos` (012): 25 MB, `video/mp4`, `video/webm`; read every active internal role (`app.is_internal()`), insert / update / delete `manage_products` under `banners/` only. Path `banners/<view>-<stamp>.mp4|webm`; its poster is a normal banner WebP in `product-images` (same stem). `app_settings.hero_banners` slides may be `{ path, kind: 'video', posterPath, w, h, fx, fy }`
- `claim-videos` (009): 15 MB, `video/mp4`, `video/webm`, `video/quicktime`; same rules as `claim-photos` (`log_claims`, own folder, read own or admin, admin delete). Path `claims/<uploader uid>/<uuid>.mp4|webm|mov`

## Phase B (control panels, roster importer): no schema change
Migration 008 is unchanged. What Phase B adds on top of it, for anyone reading the data:
- `/team` and `/admin/employees` write `profiles` through the caller's session, so `profiles_insert_manager` / `profiles_update_manager` and `app.guard_profile_write` decide. The service role is used only for Auth (create login, ban / unban, password reset), and only after a session write or read proved the person is on the caller's team.
- `npm run import:staff` writes `profiles` with the service role (no `auth.uid()`, so the trigger treats it as the owner) in two passes: the four department managers first (`manager_id` null), then their teams (`manager_id` = that manager's id). Flags are sent as all nine booleans, so the trigger never substitutes role defaults, and `effective_permissions` still clamps them (IN1026 asks for `verify_stock`; the Warehouse department ceiling stores it as false).
- Switched-off staff (production team, cook, housekeeping, security) have `is_active = false` and a banned Auth user. Cook / housekeeping / security keep role `accounts_staff` with all nine flags false.
- Dev seed codes `IN1026`, `VN1004`, `IN1032`, `IN1027`, `IN1001` match real roster IDs on purpose (the import updates them in place); `EMP-004` / `EMP-005` replace the old `VN1001` / `VN1002` seed users, which clashed with real IDs.

## Update 3 (migration 009): what a catalogue editor can and cannot reach
- Can: `products` / `product_variants` insert, update, delete; `admin_upsert_products`; `product-images` under `products/` and `banners/`; the `hero_banners` row of `app_settings`.
- Cannot (unchanged rules): `profiles` writes (owner / manager policies + `guard_profile_write`), customers and visits (`manage_customers`), orders and payments (order flags), claim review (`claims_admin_update`), every other `app_settings` key (`settings_admin_write`), `gst_cache`.
- `manage_products` itself is only grantable where 008 allows it: needs `view_dp` (so `view_mrp`), and the warehouse / production ceiling stores it as false.

## Migration 010 — Delivered-Order Claims
- **Columns & indexes:** `orders_quotes.delivered_at`, `orders_quotes.delivered_by` (partial index `orders_delivered_idx` where `delivered_at IS NOT NULL`); `damage_claims.order_id`, `damage_claims.order_item_id`, `damage_claims.quantity` (`CHECK (quantity > 0)`), indexed by `order_id` and `order_item_id`.
- **Triggers:**
  - `orders_guard_delivery` (`app.guard_order_delivery`): only locked PIs (`PI_LOCKED`, `ADVANCE_PAID`, `FULLY_PAID`) may carry `delivered_at`; delivered orders cannot be cancelled, and delivery metadata cannot be modified or cleared.
  - `damage_claims_guard_order` (`app.guard_claim_order`, `SECURITY DEFINER`, `set search_path = ''`): enforces `order_id` + `order_item_id` on insert and any link edit, confirms delivered PI order, matches/auto-fills `customer_id`, `product_id`, `variant_id`, `sku_scanned`, and caps `quantity <= coalesce(verified_qty, requested_qty)`. Allows status/resolution updates on legacy pre-010 rows when link columns are untouched.
- **RPCs (`SECURITY DEFINER`, `set search_path = ''`, revoked from `public, anon`):**
  - `public.mark_order_delivered(p_order uuid)` — requires `app.can_work_orders()`, stamps `delivered_at` + `delivered_by` atomically on locked PIs.
  - `public.list_claimable_orders(...)` — **replaced by `search_claimable_orders` in migration 011** (the old function no longer exists).
- **RLS updates (`damage_claims`):** `claims_select` opens order-linked claims to `app.can_work_orders()` and customer-linked claims to `app.can_manage_customers()` (warehouse still sees only own `logged_by` claims); `claims_internal_insert` requires `log_claims`, `logged_by = auth.uid()`, `status = 'OPEN'`, and `app.is_delivered_order_customer(order_id, customer_id)`.

## Migration 011: launch hardening and expo flows
Blocks `011:schema` (mirrored into 001) and `011:access` (mirrored into 002); smoke checks both. The old function signatures are dropped in `011:access`, because the earlier part of 002 still grants on them.

- **Enum:** `visit_channel` = `SHOWROOM`, `PHONE`, `EXPO`, `FIELD`.
- **Columns:** `customer_visits.channel` (default `SHOWROOM`), `customer_visits.handed_over_from` (→ profiles, set null), `customer_visits.handed_over_at`, `customers.profile_complete` (default true), `profiles.must_change_password` (default false).
- **Table `auth_attempts`** (`id`, `key` 3..120 chars, `ip`, `created_at`): failed sign-ins per account. RLS on with no policies; no grants to `anon` / `authenticated`.
- **Functions** (`search_path = ''`, revoked from `public, anon`):
  - `start_customer_visit(p_customer, p_brand, p_channel)` and `create_customer_with_visit(p_customer, p_brand, p_channel)` (security invoker). Replace the two-argument versions; two-argument calls still work through the defaults. RETAIL and ARCHITECT_DESIGNER are always stored as `BOTH`. `p_customer.profile_complete` is optional (default true).
  - `handover_customer_visit(p_visit, p_to)` (definer): the caller needs `manage_customers` and is the visit's `handled_by` (or the owner); the target is an active, approved internal colleague with effective `manage_customers`; not self; the visit is under 12 hours old.
  - `handover_targets()` (definer): `id, full_name, designation, can_quote` (effective `create_orders`), quoting colleagues first, never the caller.
  - `search_claimable_orders(p_order_id, p_customer_id, p_query, p_sku, p_mobile, p_from, p_to, p_before_at, p_before_id, p_limit)` (definer): needs `log_claims`; `p_limit` 1..31 (default 15); keyset on `(delivered_at, id)` descending; dates are Asia/Kolkata days. With any filter (query of 2+ characters, SKU, order, customer, valid 10-digit mobile) any delivered order can match. With none ("Recent"): owner all; managers who work customers or orders their team's; sales and accounts their own (created, delivered or verified); everyone else, warehouse managers included, the last 14 days. Never returns contact details, addresses or money.
  - `claim_link_labels(p_claim_ids)` (definer): `claim_id, doc_number, customer_label, product_name`, only for claims visible under `claims_select`; first 200 ids.
  - `auth_fail(p_key, p_ip)`, `auth_fail_count(p_key, p_window_seconds)`, `auth_fail_clear(p_key)`: **service role only**.
- **Triggers:**
  - `orders_guard_tier` (`app.guard_order_tier`): no `DP` order for RETAIL or ARCHITECT_DESIGNER (insert, or update of `pricing_tier` / `customer_id`).
  - `order_items_guard_tier` (`app.guard_item_tier`): on insert and updates of `base_unit_price` / `product_id` / `variant_id`, an MRP-only customer's line must equal `round(mrp_price + price_delta, 2)`. Skipped when `product_id` is null, when only `variant_id` is being cleared (colour deleted), and for a revision line copying the price of the same customer's earlier MRP document.
  - `profiles_guard_write` (re-declared `app.guard_profile_write`): `must_change_password` is written only by the service role (forced false on other inserts; a SQL-editor update is refused too).
- **Indexes:** `customer_visits_handover_idx`, `customer_visits_handed_from_idx`, `customers_incomplete_idx`, `customers_whatsapp_idx`, `customers_full_name_trgm`, `customers_business_name_trgm`, `orders_delivered_recent_idx`, `orders_doc_number_lower_idx`, `order_items_sku_upper_idx`, `auth_attempts_key_time_idx`.
- **Policy note:** no new policy. `customers_sales_update` (008, `app.can_manage_customers()`) already allows completing a profile.
- **Existing data:** rows are not rewritten. Before upgrading a live project, look for legacy DP orders on retail or architect customers: `select o.id from orders_quotes o join customers c on c.id = o.customer_id where o.pricing_tier = 'DP' and c.segment <> 'B2B_REGISTERED';`

## Digital Marketing and media rights (migration 013)
- Role `marketing_staff` (staff door, internal, a team role). Defaults: `view_catalogue`, `manage_media`. Ceiling: `view_mrp` only when the owner switches it on (036; 018 forbade it), never `view_dp`, `manage_products`, `manage_customers`, `create_orders`, `verify_stock`, `manage_team`; `log_claims` only if switched on.
- Flag `manage_media` ("Product images & banners"): needs `view_catalogue` only; never warehouse / production. `app.can_manage_media()` = `manage_media` or `manage_products`.
- Opens: `product-images` (`products/`, `banners/`) and `hero-videos` (`banners/`) insert / update / delete; the `hero_banners` row of `app_settings`; three security definer RPCs:
  - `update_product_media(product, description, specs)`: description and flat text specs (no ₹).
  - `update_variant_media(variant, images[], is_hero) → text[]`: at most 10 photos, new ones under the colour's own folder; returns photos no colour uses any more.
  - `unreferenced_product_images(paths[]) → text[]`: cleanup of abandoned uploads.
- No write policy on `products` / `product_variants`: prices, SKUs, brand, status, create and delete stay `manage_products`.
- Since 018 media-only people list and open every product (hidden and pending ones too) through the price-free `list_products_for_media` / `get_product_for_media`.
- Blocks `013:enum`, `013:schema` are mirrored into 001 and `013:access` into 002 (smoke checks them). 008's blocks also name the new role and flag, so re-running 001 or 008 never strips them.


## Migration 014: public staff ID card
| `profiles` column | Notes |
|---|---|
| `id_card_token text not null unique` | 48 hex characters (192 bit) from `gen_random_bytes(24)`; backfilled and defaulted. Trigger `app.guard_card_fields` lets no signed-in caller choose or change it directly |
| `avatar_path text` | `<profile id>/<file>` in `staff-avatars` (enforced by the same trigger) |
| `show_phone_on_card boolean not null default false` | opt-in |

- Bucket `staff-avatars`: private, 500 KB, WebP / JPEG / PNG. Read: internal staff. Write: `app.can_manage_avatar(folder)` = owner, or a `manage_team` manager for a direct report.
- `public.get_public_staff_card(p_token)`: SECURITY DEFINER, empty `search_path`, granted to anon, authenticated, service_role (the only anon grant). Since 052 it returns `status, employee_code, full_name, designation, department, organisation, avatar_path, public_phone, doj, desk_phone`; no row for the owner, dealers or unknown tokens. An ACTIVE card carries everything (`public_phone` only with `show_phone_on_card`; `doj` the joining date); an INACTIVE one (switched off or unapproved) carries only `employee_code`, `organisation` and `desk_phone`, every other column null. `desk_phone` = `nullif(btrim(app_settings.company_profile ->> 'phone'), '')`, the company's own office number.

## Migration 015: own card details and 192-bit card links
- Tokens shorter than 48 hex are replaced; default and check constraint require 48.
- `public.update_own_card(p_change jsonb)`: SECURITY DEFINER, authenticated only. Writes `phone`, `show_phone_on_card` (always false for the owner) and `avatar_path` of `auth.uid()`; any other key is refused, as is a `must_change_password` account. `app.guard_profile_write` lets exactly these columns through for one's own row. There is still no self-update RLS policy.
- `public.rotate_id_card_token(p_id)`: SECURITY DEFINER; owner or direct manager (`app.can_manage_avatar`). The old link stops at once.
- Storage `staff-avatars`: everyone internal may insert / update / delete inside their own folder.

## Migration 016: staff photos & ID cards studio
- `public.list_staff_for_media()`: SECURITY DEFINER, authenticated. Needs `app.can_manage_media()` (`manage_media` or `manage_products`) or the owner. Every internal non-owner profile with `id, employee_code, full_name, designation, department, organisation, role, is_active, phone, show_phone_on_card, avatar_path, id_card_token` only.
- `public.update_staff_media_profile(p_target_id, p_full_name, p_designation, p_organisation, p_phone, p_show_phone_on_card, p_avatar_path)`: same callers; refuses the owner and non-internal rows; writes only those six columns; a changed organisation must be Indfurn or Vinmore, a changed phone 10 digits, a photo path inside the person's folder. Returns the previous `avatar_path`.
- `app.guard_profile_write`: new exception, active only while the RPC names its target in `app.staff_media_target`, and only if nothing but the six columns (and `updated_at`) differs. There is no new RLS policy on `profiles`.
- Storage `staff-avatars`: media insert / update / delete through `app.can_media_avatar(folder)` (any non-owner internal folder).
- Blocks `016:schema` / `016:access` are mirrored into 001 / 002 (smoke checks them).

## Migration 017: who may change a profile photo
- `app.can_edit_avatar(folder)`: the owner (any); `app.can_manage_media()` for any internal non-owner, themselves included; an active manager for their own folder, and with `manage_team` for a direct report in a team role.
- Storage `staff-avatars` insert / update / delete use only that function (policies `staff avatars: editor *`). The 014 leader, 015 own and 016 media write policies are dropped. Read is unchanged.
- `app.guard_card_fields` refuses (42501) a signed-in change of `avatar_path` that the function does not allow, whichever RPC or update it comes through. `update_own_card` still saves phone and card choice for everyone.
- `app.can_manage_avatar` (014) now only governs card link renewal. Blocks `017:schema` / `017:access` are mirrored into 001 / 002.

## Migration 018: pending verification and the staff photo lock
Idempotent, one file, run after 017. Blocks `018:schema` / `018:access` are copied verbatim into 001 / 002. Run it **before** deploying the app that goes with it (the app reads `publish_status`).

**Staff ID photos**
- Only the owner and Graphics (`app.is_graphics()`) may write `staff-avatars` (`app.can_edit_avatar`): any non-owner internal folder, and `requests/`. All older write policies are dropped. Reading is unchanged (internal).
- `app.guard_card_fields` refuses a signed-in `avatar_path` change by anyone else, and a photo on a new profile from anyone but the owner. `update_own_card` takes only `phone` and `show_phone_on_card`.
- `list_staff_for_media` / `update_staff_media_profile` need Graphics or the owner (managers and catalogue editors lose the studio).

**Products**
- `publish_status`: `PUBLISHED`, `PENDING_MEDIA` (priced, waiting for photos), `PENDING_PRICING` (a draft with photos, waiting for MRP / DP / GST), `CHANGES_REQUESTED` (sent back with `review_note`).
- Constraints: prices above 0 unless the status is `PENDING_PRICING` / `CHANGES_REQUESTED` and the row is inactive; anything not `PUBLISHED` is inactive. Existing products with a 0 price were moved to `PENDING_PRICING` and hidden.
- `products_public`, `product_variants_public`, `products_mrp`, `products_dealer` show only active `PUBLISHED` rows.
- `admin_upsert_products` accepts `publish_status` `PUBLISHED` or `PENDING_MEDIA` (left out: stored value; new rows: `PUBLISHED`).
- Price-free `SECURITY DEFINER` functions (media rights or owner): `create_product_draft(jsonb)` (price 0, hidden, `PENDING_PRICING`, at least one colour and one new photo), `update_product_details(id, jsonb)` (name, brand, categories, description, specs only), `list_products_for_media(pending_only)`, `get_product_for_media(id)`, `confirm_product_media(id)` (`PENDING_MEDIA` + photo + both prices above 0 → live), `resubmit_product_draft(id)`.
- Pricing and sending back are ordinary `products` updates by `manage_products` (RLS `products_editor_*`).

**Staff requests**
- `staff_requests`: select for the owner, the submitter and the named manager; no direct writes.
- `list_active_managers()` (Graphics / owner): `id, full_name, department` only. `submit_staff_request(jsonb)`: creates no account. `reject_staff_request(id, note)` returns the portrait path. `complete_staff_request(id, profile_id)` closes it once a profile with that code exists under that manager. Review rights: `app.can_review_staff_request` = owner, or the named manager with `manage_team`.
- On approval the server creates the login, inserts the profile with the approver's session, then moves the portrait with the service role (a manager has no storage write).

**Badge numbers**
- `get_pending_verification_counts()` → `{ productsNeedMedia, productsNeedPricing, staffNeedPhoto, staffToVerify, total }`. Media (including sent-back drafts) and photo counts: owner and Graphics. Pricing: owner and `manage_products`. Verify: owner (all), a manager their own. Everyone else gets zeros.

## `019_fix_pending_and_recent_products.sql`
- Trigger `products_publish_turns_on` (`app.publish_turns_product_on`): an update that moves `publish_status` to `PUBLISHED` sets `is_active = true` and clears `review_note`.
- One-time repair: published, priced, switched-off products with `submitted_by` set and `updated_at` before 2026-12-06 are switched on.

## `020_followups_and_daily_pulse.sql`
Blocks `020:schema` (mirrored into `001_initial_schema.sql`) and `020:access` (mirrored into `002_rls_policies.sql`); `local:smoke` verifies both.
- **Table `customer_followups`:** follow-up reminders with `due_date`, `note` (≤500 chars), `status` (`OPEN` / `DONE` / `DISMISSED`), `assigned_to`, `completed_at`. Trigger `customer_followups_guard_write` (`app.guard_followup_write`) trims notes, stamps `created_by` and `completed_at`, and restricts reassignment to managers/owner.
- **RLS (`app.can_access_followup`):** Owner reads/writes all; Managers with `manage_customers` read/write self + direct team (`profiles.manager_id = auth.uid()`); Sales read/write own `assigned_to` rows; Warehouse, Production, Digital Marketing (`marketing_staff`), Security, and Dealers have zero access (`false`). Only Owner may delete rows.
- **RPC `public.get_daily_pulse()`:** `SECURITY DEFINER`, `set search_path = ''`, authenticated only (`anon` revoked). Returns `{ allowed, scope, visitsToday, conversionsWeek, idleDrafts, topProducts }` for Owner (all teams) and Managers (self + direct reports only); non-Owner/non-Manager callers receive `allowed: false` and empty zeros. `conversionsWeek.totalAmount` is omitted unless the caller holds effective `view_mrp`, and `idleDrafts` (>3 days idle `DRAFT` orders) is omitted (`[]`) unless the caller holds effective `create_orders`. `topProducts` is price-free (`id, skuCode, name, brand, quoteHits, visitHits`).

## `021_accounts_despatch_gate.sql`
Blocks `021:enum` + `021:schema` (mirrored into `001_initial_schema.sql`) and `021:access` (mirrored into `002_rls_policies.sql`); `local:smoke` verifies all three.
- **Role & permissions:** adds `'security_staff'` to `public.user_role` (ceiling: ONLY `gate_security: true`, enforced in `app.effective_permissions` and `profiles_security_ceiling` constraint) and three permissions: `verify_payments` (needs `view_mrp`; default on for `accounts_staff` & Accounts managers / `IN1037`), `manage_despatch` (never `marketing_staff`; default on for `warehouse_staff` & Warehouse managers / `IN1026`), and `gate_security` (default on for `security_staff`).
- **Accountant verification (`public.order_payments`):** columns `verified_status` (`PENDING` | `VERIFIED` | `REJECTED`), `verified_by`, `verified_at`, `verification_note`. `public.apply_advance` marks `PAYMENT_LINK` entries `VERIFIED` immediately and offline `CASH` / `BANK_TRANSFER` entries `PENDING`. `public.verify_order_payment(p_payment_id, p_status, p_note)` (`SECURITY DEFINER`, requires `verify_payments` or `super_admin`) updates verification and calls `app.ensure_despatch_pass(order_id)`. Read-only `SELECT` policies (`*_verify_select`) let `verify_payments` holders read orders, items, payment links, payments, and customers without grant to edit drafts.
- **Price-free Despatch (`public.despatch_passes`, `doc_sequences` prefix `'GP'`):** unique `order_id`, `pass_number` (`GP-YYYY-NNNN`), `gate_token`, `status` (`READY_FOR_PACKING` | `PACKING` | `LOADED_GATE_PASS_ISSUED` | `EXITED_GATE`), `packed_items`, `vehicle_number`, `driver_name`, `driver_phone`, `warehouse_note`, `issued_at`, `exited_at`. Direct table access revoked from `authenticated`/`anon`; all reads & updates go through strictly price-free `SECURITY DEFINER` RPCs: `list_warehouse_despatches()`, `update_warehouse_despatch(...)`, and `lookup_gate_pass_by_token(p_token)` (none ever emit money, mobile, or GSTIN).
- **Security Gate Vehicle Log (`public.gate_vehicle_logs` + private bucket `gate-photos` ≤ 1 MB):** `direction` (`IN` | `OUT`), `vehicle_number`, `plate_photo_path` (`<uid>/<uuid>.(webp|jpg|jpeg|png)`), `despatch_pass_id`, `driver_name`, `purpose`, `notes`. `confirm_gate_despatch_exit(p_gate_token, p_vehicle_number, p_plate_photo_path, p_notes)` (`gate_security` / `super_admin`) atomically sets `despatch_passes.status = 'EXITED_GATE'`, stamps `orders_quotes.delivered_at` / `delivered_by`, and inserts an `OUT` gate log row.

## `022_manager_optional_staff_photo_pending.sql`
Blocks `022:schema` (mirrored into `001_initial_schema.sql`) and `022:access` (mirrored into `002_rls_policies.sql`); `smoke.ts` verifies both.
- **Direct-report optional staff photo uploads (`app.can_edit_avatar(p_folder)`, `app.guard_card_fields()` & `storage.objects` `staff avatars: editor *`):** Extends `staff-avatars` storage `INSERT` / `UPDATE` / `DELETE` and `profiles.avatar_path` writes so active, approved Managers (`app.is_manager() and app.has_permission('manage_team')`) can optionally upload/update/remove ID photos **only** for their own direct reports (`manager_id = auth.uid()`, excluding `super_admin` and other departments), alongside Owner and Graphics (`manage_media`). Regular staff self-uploads via `/account` remain 100% blocked in UI, server action, trigger, and storage RLS.
- **`public.list_staff_for_media()`:** Recreated to also emit `manager_name text` (reporting manager's `full_name`) for the Graphics `/pending` queue and `/admin/staff-media`.
- **`public.get_pending_verification_counts()`:** Adds `teamStaffNeedPhoto` (`is_active and avatar_path is null and manager_id = v_uid`) for active Managers with `manage_team`, folding it into Manager `total` without double-counting Owner or Graphics (`staffNeedPhoto`).

## `023_media_rights_staff_photos.sql`
Blocks `023:schema` (mirrored into `001_initial_schema.sql`) and `023:access` (mirrored into `002_rls_policies.sql`); `smoke.ts` verifies both. Replaces the "Graphics only" staff photo rule of 018 / 022.
- **`app.can_work_staff_photos()`:** the owner, or anyone with media rights (`app.can_manage_media()`: `manage_media` or `manage_products`). A marketing person who also holds Manage products is included (under 018 they were not, and got a 0 count and no list).
- It now drives `app.can_edit_avatar` (staff-avatars writes: any non-owner internal folder, and `requests/`), `list_staff_for_media`, `update_staff_media_profile` and the photo and media counts of `get_pending_verification_counts`. This includes managers and catalogue editors with media rights.
- Managers **without** media rights keep the 022 rule (their own direct reports only), counted as `teamStaffNeedPhoto`.
- Unchanged: new staff requests (`submit_staff_request`, `list_active_managers`) stay Graphics + owner. No price column is read.

## `024_security_staff_requests.sql`
Block `024:schema` (mirrored into `001_initial_schema.sql`); `smoke.ts` verifies it. Run after 023.
- `staff_requests.target_role` accepts `security_staff`. `target_manager_id` is nullable, and `staff_requests_reviewer_check` makes it NULL exactly for Security requests, so only the owner reads and reviews them.
- `submit_staff_request` takes a Security request without a manager and stores department `Security`. `complete_staff_request` needs the new profile to have the same manager (or none) and to be a gate account exactly when the request is.
- `app.can_review_staff_request` returns false, never NULL, when there is no manager (a NULL would have passed the `not` guards).

## `025_discount_approval_and_reprice.sql`
Blocks `025:schema` (mirrored into `001_initial_schema.sql`) and `025:access` (mirrored into `002_rls_policies.sql`); `smoke.ts` verifies both. Run after 024. **After re-running 007, 011, 018, 022 or 023, run 025 again** (they bring back the older `create_order_revision`, `app.guard_item_tier` or `get_pending_verification_counts`).
- **Setting:** `app_settings.discount_caps` = `{"sales_max_pct": 5, "manager_max_pct": 10}` (owner-only write, as every other setting; read by order handlers).
- **`orders_quotes` columns:** `discount_approval_status` (`NONE` | `PENDING` | `APPROVED` | `REJECTED`, default `NONE`), `discount_approval_requested_by` / `_requested_at`, `discount_approved_by` / `_approved_at` (the reviewer, for a rejection too), `discount_approval_note` (requester's reason while pending, reviewer's note afterwards), `discount_max_pct_snapshot numeric(5,2)` (highest line discount the request or approval covers).
- **Limits:** owner none; a manager with `create_orders` = manager limit; everyone else = staff limit (`app.discount_cap_of`). A line's discount is the typed percentage, a rupee discount as a percentage of the rate, or what the net price really gives away, whichever is larger (`app.line_discount_pct`; `line_total` is not used).
- **Triggers:** `orders_guard_discount_fields` (approval columns refuse any direct write by `authenticated`; inserts start at `NONE`), `orders_guard_discount_lock` (entering `PI_LOCKED`: refused above the caller's limit without an approval that covers the discount; also refused if the totals are more than ₹1 away from the lines), `order_items_discount_sync` (a discount raised after approval goes back to `PENDING`, or `NONE` when the person raising it may give it; a request no longer needed is cleared).
- **`app.guard_item_tier` (replaced):** every order line written must carry today's rate: MRP + colour delta, or (customers who may have dealer price) DP + delta. Revision copies and a deleted colour keep the earlier rate, as before. This stops a limit being sidestepped by lowering the rate.
- **RPCs (`security definer`):** `request_discount_approval(p_order_id, p_note)` (needs `create_orders`; only above the caller's limit, before lock), `review_discount_approval(p_order_id, p_decision, p_note, p_seen_pct)` (owner: any; manager with `view_mrp` + `create_orders`: direct reports only and up to the manager limit, else "Requires Owner approval"; `p_seen_pct` refuses approving more than was on screen), `list_discount_approvals()` (the caller's decidable requests with %, ₹ off and total; `42501` for everyone else).
- **`create_order_revision`** now carries an approval to the new draft (same customer, discount not higher).
- **`get_pending_verification_counts()`** adds `discount_approvals` (and includes it in `total`): 0 for everyone but the owner and eligible managers.
- **Price drift (app only, no schema):** a draft, quotation or PI in stock check whose `order_items.base_unit_price` differs from today's catalogue is flagged on the order page and the Orders list; "Update to Latest Prices" rewrites the lines through the trigger above. Locked PIs are never compared or changed.

## `026_stock_pings_audit_scoreboard.sql`
Blocks `026:schema` (mirrored into `001_initial_schema.sql`) and `026:access` (mirrored into `002_rls_policies.sql`); `smoke.ts` verifies both. Run after 025. **After re-running 018, 022, 023 or 025, run 026 again** (they bring back an older `get_pending_verification_counts`).
- **`public.stock_checks`** ("Ask Warehouse"): `product_id`, `variant_id`, `product_name_snapshot`, `color_name_snapshot`, `sku_snapshot`, `requested_qty` (1 to 9999), `customer_label` (name only), `sales_note`, `status` (`PENDING` | `AVAILABLE` | `PARTIAL` | `OUT_OF_STOCK`), `available_qty`, `warehouse_note`, `requested_by`, `responded_by`, `created_at`, `responded_at`. **No price column.** RLS on with no policy and no grant to `anon` / `authenticated`: only the functions below reach it.
- **Who:** ask = owner, or `create_orders` / `manage_customers` (`app.can_request_stock_check`); answer and see all = owner, `manage_despatch` or role `warehouse_staff` (`app.can_answer_stock_checks`); a manager also sees their direct reports' pings; everyone else their own (`app.can_see_stock_check`).
- **RPCs (`security definer`):** `request_stock_check(p_product_id, p_variant_id, p_qty, p_customer_label, p_note)` (published product only; the same ping within 2 minutes returns the waiting one; notes with a phone number, GSTIN or price are refused, a label holding one is dropped), `list_stock_checks()` (last 48 h, waiting first, 200 at most), `get_stock_check(p_id)`, `respond_stock_check(p_id, p_status, p_available_qty, p_note)` (one answer per ping; partial = 1 to asked minus 1). `request_stock_check(p_order)` (the PI stock check, 007) is a separate overload and unchanged.
- **`get_pending_verification_counts()`** adds `stock_checks_pending` (waiting pings of the last 48 h; 0 unless the caller answers them) and includes it in `total`.
- **`public.price_audit_logs`**: `actor_id`, `actor_code`, `actor_name`, `action` (`SWITCH_B2B_MODE` | `VIEW_DP_PRODUCT`), `customer_id`, `customer_name`, `product_id`, `product_sku`, `created_at`. One policy: `select` for the owner. No insert, update or delete policy or grant: append-only.
- **`log_price_audit(p_action, p_customer_id, p_customer_name, p_product_id, p_product_sku)`**: records `auth.uid()`; does nothing for the owner or without `view_dp`; names and SKU are read from the database; the same actor, action and product within 5 minutes is one row. It records what the app asks it to: a direct API read of `products` with a signed-in session is not logged.
- **`orders_quotes.quoted_at`** (new, trigger `orders_stamp_quoted_at`): when a quotation was issued. Quotations from before 026 fall back to `updated_at`.
- **`get_expo_scoreboard(p_date date default null)`**: owner only (`42501` otherwise), IST day. `summary` (visits by channel; quotations issued and not cancelled; PIs locked that day and their `grand_total`, GST included; `pendingStockPings` now), `leaderboard` (active sales staff and managers with `create_orders` or `manage_customers`, by `created_by` / `handled_by`), `topProducts` (8: visits that viewed the product, pieces on the day's quotations and locked PIs). A locked PI replaced by a locked revision is counted once, as the revision.

## Migration 027: Accounts verify and Send to Warehouse
- Re-asserts `verify_payments` (merge, not replace) for every active, approved `accounts_staff` and every active manager in an Accounts department.
- `despatch_passes.sent_by`, `sent_at`: set only when the owner or a manager sent the PI before Accounts verified a payment.
- `public.send_order_to_warehouse(p_order_id, p_note)`: owner, or a manager with `create_orders` / `verify_payments`; locked PI only; one pass per order (idempotent, so a later verification adds no second pass). The note becomes the warehouse note and is refused if it holds a price, phone number or GSTIN.
- `public.get_order_despatch_status(p_order_id)`: pass number, stage and a flag only. No price, no person.

## `029_single_device_lock.sql`
Blocks `029:schema` (mirrored into `001_initial_schema.sql`) and `029:access` (mirrored into `002_rls_policies.sql`). Run after 028, and again after re-running any of 002 to 028 (they restore the helpers and policies without the device check).

**Tables** (RLS on, **no policies**, no grants to `anon` / `authenticated`):
- `staff_devices`: `kind` (`personal` | `shared`; Phase 2 adds `dealer`), `profile_id` (null for shared), `key_hash` unique (SHA-256 of the cookie), `label`, `ua_summary`, `bound_at`, `last_seen_at`, `created_by`, `revoked_at`. Partial unique index: one live personal device per person.
- `staff_device_settings`: `profile_id` pk, `lock_enabled` (no row = on).
- `auth_device_sessions`: `session_id` pk (the JWT claim), `profile_id`, `device_id` (null for a session allowed on no device), `created_at`, `last_seen_at`.
- `device_block_events`: `profile_id`, `employee_code`, `reason` (`other_device` | `no_key` | `unregistered_session` | `shared_not_allowed`), `portal`, `ua_summary`, `ip_hint` (last part removed), `created_at`. Pruned after 90 days by the list function.
- `device_pairing_codes`: `code_hash` unique, `label`, `created_by`, `expires_at` (10 minutes), `used_at` (single use).

**Setting**: `app_settings.device_lock` = `{"mode":"off" | "audit" | "enforce"}`. Restrictive policies refuse any direct insert, update or delete of that key.

**Helpers**: `app.device_lock_mode()`, `app.current_session_id()`, `app.session_ok()` (true unless enforce; then the session must be registered to `auth.uid()`), `app.session_bound(session, profile)` (registered on an allowed device, or lock off). `app.session_ok()` is part of `app.role()`, `app.has_permission()`, `app.dealer_org_id()`, `public.my_permissions()`, view `products_dealer` and the policies `profiles_select_self`, `passkeys_select_own`, `passkeys_delete_own`, `share_logs_select`, "claim photos / videos: read own or admin" (`share_logs_dealer_insert` passes through `dealer_org_id()`). `get_public_staff_card` is unchanged.

**Functions** (`security definer`):
- `my_device_status(p_key_hash)` → `ok` | `blocked` | `off`; writes "last seen" at most every 5 minutes. Audit never answers `blocked`.
- Owner only (`42501` otherwise): `admin_list_staff_devices()` (jsonb: mode, live devices without key hashes, people with the lock off), `admin_list_device_blocks(p_days)`, `admin_reset_staff_device(p_profile)`, `admin_set_device_lock(p_profile, p_enabled)`, `admin_create_pairing_code(p_label, p_code_hash)`, `admin_revoke_shared_device(p_id)`, `admin_set_device_lock_mode(p_mode)` (refuses `enforce` unless the caller's session is registered on an allowed device; drops other sessions that are not), `admin_sign_out_everyone()` (every session row but the caller's).

## `030_dealer_onboarding.sql`
Blocks `030:schema` (mirrored into `001_initial_schema.sql`) and `030:access` (mirrored into `002_rls_policies.sql`). Run after 029, and again after re-running any earlier file.

**Columns**: `dealer_orgs` + `dealer_code` (unique, `DL` + 4 to 6 digits), `status` (`PENDING` | `ACTIVE` | `SUSPENDED` | `REVOKED`), `contact_name`, `mobile`, `allowed_brands brand_pool[]`, `salesperson_id`, `customer_id`, `max_sub_users` (0 to 20, default 2), `seats_requested`, `seats_requested_at`, `approved_by`, `approved_at`, `status_changed_at`, `created_by`. `profiles` + `terms_version`, `terms_accepted_at`, `activated_at`.

**Table** `dealer_invites` (RLS on, no policies): code and token HMACs, kind `OWNER` | `STAFF` | `REINSTALL`, firm / contact / mobile, suggested brands, failed attempts, expiry, used / revoked.

**Changes**: `doc_sequences` prefixes add `DL`, `CMP`, `LB`; `staff_devices.kind` adds `dealer` (one live per profile). `app.session_ok()` and `my_device_status` always enforce for dealers; `app.dealer_org_id()` needs an `ACTIVE` firm; `app.guard_profile_write` lets an approver change a dealer's `approval_status` and a dealer record their own terms, only inside the RPCs.

**Removed**: view `products_dealer`, policies `dealer_orgs_owner_update` and `dealer_orgs_member_select`, dealer read on `product-images`.

**Functions** (`security definer`): `create_dealer_invite`, `admin_list_dealers`, `admin_decide_dealer`, `admin_set_dealer_status`, `admin_reset_dealer_device`, `dealer_accept_terms` (two arguments since 041), `my_dealer_context`; service role only: `dealer_invite_check`, `dealer_reserve_code`, `register_dealer_from_invite`; helpers `app.is_dealer_uid`, `app.can_approve_dealers`, `app.is_dealer_salesperson`, `app.next_internal_number`. Where an older section above mentions `products_dealer` or dealer access to product photos, this section replaces it.

## `031_dealer_pricing_catalogue_team.sql`
Blocks `031:schema` (mirrored into `001_initial_schema.sql`) and `031:access` (mirrored into `002_rls_policies.sql`). Run after 030, and again after re-running any earlier file.

**Table** `dealer_pricing` (RLS on, no policies, nothing granted to anon or authenticated): `dealer_org_id`, `profile_id` (null = the firm's row), `policy` `NO_PRICE` | `SRP` | `MRP` (043) | `DP` | `MARKUP`, `markup_pct` (1 to 500, only with `MARKUP`), `updated_by`, `updated_at`. One firm row per firm, one row per person.

**Column** `profiles.dealer_blocked`: INDFURN switched this dealer login off; the firm cannot switch it on.

**Views** (`security_invoker = false`, `security_barrier`; select only, authenticated): `dealer_products` (product fields without any price or tax column + `price`, `price_label`, `gst_included`) and `dealer_variants` (colour fields + the same three). Rows exist only for a registered session of a usable dealer login whose firm is `ACTIVE`: published active product, assigned brand, not hidden in `dealer_catalogue_rules`. `price`: `SRP` = MRP + colour delta; `DP` = dealer price + delta; `MARKUP` = that times the firm's and the person's markup factors.

**Rules**: `app.dealer_staff_options` (firm `NO_PRICE` → NO_PRICE; `SRP` → NO_PRICE, SRP; `MRP` → NO_PRICE, MRP (043); `DP` → NO_PRICE, SRP, DP, MARKUP; `MARKUP` → NO_PRICE, SRP, MARKUP); `app.dealer_price_rule()` clamps a team login to them on every read.

**Functions**: approvers: `admin_set_dealer_pricing` (`DP` owner only), `admin_decide_seat_request`, `admin_set_dealer_person_active`, `admin_list_dealers` (now with pricing, seat request and team). Firm login: `dealer_list_team`, `dealer_invite_staff`, `dealer_decide_staff`, `dealer_set_staff_pricing`, `dealer_set_staff_active`, `dealer_reset_staff_device`, `dealer_request_seats`. Service role: `dealer_reserve_staff_code`; `register_dealer_from_invite` now handles `STAFF` invites. Switching a login off deletes its `auth_device_sessions` rows.

**Changes**: `app.guard_profile_write` lets a firm owner approve and switch their own team; dealers no longer use the staff own-card path. Policy `dealer_rules_owner_select` is dropped (it exposed `custom_markup_override`).

## `032_dealer_enquiries_lookbook.sql`
Blocks `032:schema` (mirrored into `001_initial_schema.sql`) and `032:access` (mirrored into `002_rls_policies.sql`). Run after 031; run 030, 031, 032 again after re-running any earlier file.

**Table** `dealer_enquiries` (RLS on; authenticated may only select, no insert / update / delete): `dealer_org_id`, `sent_by`, `target` `SALESPERSON` | `DEALER_OWNER`, `recipient_id`, `items` jsonb (1 to 20 lines of `product_id`, `variant_id`, `sku`, `name`, `colour`, `qty`; no price), `item_count`, `created_at`. Policy `dealer_enquiries_internal_select`: `app.session_ok()` and (an approver, or the firm's assigned salesperson).

**Table** `lookbook_shares` (RLS on; select only): `ref` (unique, `LB-YYYY-NNNN`, numbered through `doc_sequences` prefix `LB` by `app.next_internal_number`, year in IST), `prepared_by`, `dealer_org_id` (null for staff), `customer_name`, `note`, `product_ids` (1 to 12), `created_at`. Policy `lookbook_shares_select`: owner reads all, anyone else their own.

**Functions** (security definer, `search_path = ''`, authenticated only): `log_dealer_enquiry(p_items jsonb)` needs a usable dealer login (`app.dealer_org_id()`), checks every line against `dealer_products` / `dealer_variants` (client names, SKUs and prices are never trusted), stores it, and returns `{ id, target, name, phone, items }`: a `dealer_owner` reaches the firm's assigned active salesperson, a `dealer_staff` the firm's active owner. `log_lookbook_share(p_product_ids uuid[], p_customer text, p_note text)` for staff with `view_catalogue` or a dealer login; returns `{ ref }`.

**Security fix** (older open task): `products_public`, `product_variants_public` and `products_mrp` run with their owner's rights and Postgres lets a simple view be written through, so any signed-in login could have inserted, updated or deleted products. 032 revokes all from public, anon and authenticated and grants select to authenticated only. The check row reads back `product_views_writable_expect_false`.

## `033_dealer_complaints_pickup.sql`
Blocks `033:schema` (mirrored into `001_initial_schema.sql`) and `033:access` (mirrored into `002_rls_policies.sql`). Run after 032; run 030 to 033 again after re-running any earlier file.

**Bucket** `complaint-media` (private, 1 MB; `image/webp`, `audio/mp4`, `audio/webm`): `complaints/<uid>/…` (dealers), `inspections/<uid>/…` (`manage_customers`), `pickups/<uid>/…` (any internal login). Read through `app.can_read_complaint_media(name)`: the uploader's folder; a complaint's voice note / photos / pickup photo for the firm's owner (or the raiser), the firm's salesperson and approvers; inspection photos for the salesperson and approvers only.

**`dealer_complaints`** (RLS on; select only): `token_no` `CMP-YYYY-NNNN` (`doc_sequences` prefix CMP), `dealer_org_id`, `raised_by`, `product_id` / `variant_id` / `product_text`, `description`, `voice_path`, `photos` (up to 3), `status` `REGISTERED | AWAITING_INSPECTION | INSPECTED | APPROVED | REJECTED | PICKED_UP | CLOSED`, `decision` `RETURN | REPLACEMENT | SERVICE | CREDIT_NOTE`, `dealer_message`, `pickup_token` (48 hex, unique, single use), `picked_up_at`, `picked_up_by`, `collector_name`, `pickup_photo_path`, timestamps. Dealer-safe columns only. Policies: the firm's owner (all of the firm) or the raiser; internal = `app.can_work_complaint(dealer_org_id)`.

**`complaint_inspections`** (internal only, select only): `complaint_id` (unique), `inspector_id`, `recommendation` (decisions or `REJECT`), `notes`, `photos`. One policy, for the firm's salesperson and approvers. No dealer policy exists.

**Functions**: `app.can_work_complaint(org)` = approver or the org's `salesperson_id`. RPCs (security definer, `search_path = ''`, no anon): `dealer_submit_complaint` (description or voice; photo / voice paths must sit in the caller's folder; product checked against `dealer_products`; 20 a day per firm), `sales_acknowledge_complaint`, `sales_submit_inspection`, `office_decide_complaint(id, 'APPROVE'|'REJECT', decision, message)` (approvers; mints the token for RETURN / REPLACEMENT / SERVICE), `office_close_complaint`, `lookup_complaint_pickup(token)` and `confirm_complaint_pickup(token, photo)` (any active internal login; price-free; a second confirmation is refused), `list_complaints_internal`, `get_complaint_internal` (the only read that joins the inspection), `get_complaint_counts`.

## `034_security_audit_fixes.sql`
Blocks `034:schema` (mirrored into `001_initial_schema.sql`) and `034:access` (mirrored into `002_rls_policies.sql`). Run after 033; run 030 to 034 again after re-running any earlier file (an older file brings back the mode-dependent `session_ok` and the table-wide read on `profiles`).

**Sessions (SEC-01)**: `app.session_ok()` = the JWT's `session_id` has a row in `auth_device_sessions` for `auth.uid()`, in every lock mode (`off` / `audit` / `enforce` now differ only in the device comparison, `my_device_status`). A sign-in straight against Supabase Auth with the anon key reads nothing. `app.role()` and `app.has_permission()` also require `not must_change_password`: a flagged account holds no role or flag until it sets its own password (its own row stays readable through `my_profile()`).

**`profiles` column privileges (SEC-02)**: `authenticated` may select only `id, employee_code, username, full_name, designation, department, organisation, role, dealer_org_id, approval_status, assigned_salesman_id, can_share, is_active, created_at, updated_at, manager_id, avatar_path, show_phone_on_card, terms_version, terms_accepted_at, activated_at, dealer_blocked` (RLS still decides the rows). `phone`, `doj`, `blood_group`, `emergency_phone`, `id_card_token`, `permissions`, `must_change_password` are read only through:
- `public.my_profile()` (setof profiles): the caller's own row, registered session.
- `public.staff_profiles()` (setof profiles): own row; the owner: everyone; a manager with `manage_team`: their direct team (team roles).
- `public.list_sales_executives()` (`id, full_name`): active approved sales staff and managers whose effective flags include `manage_customers`; any internal login.
`select=*` on profiles fails for every login. A new profiles column is unreadable until added to the grant. Insert / update grants and policies are unchanged.

**Complaint media (SEC-03)**: `app.complaint_media_referenced(name)` (definer) = the path is a complaint's `voice_path`, `pickup_photo_path` or in `photos`, or in an inspection's `photos`. The policy `complaint media: delete own` adds `not app.complaint_media_referenced(name)`.

**Limiter (SEC-04)**: `public.auth_fail_count_ip(key, ip, window_seconds = 900)`, service role only. The app locks one account from one address at 10 failures and the account everywhere at 50 (15 min), and never locks the person's own registered device.

## `035_strict_customer_brand_lock.sql`
**Enum**: `brand_view` gains `GENERAL` (`alter type … add value if not exists`, a standalone statement; in the Cloud bundle it runs in step 1). `customer_visits.brand_presented` and `customers.default_brand_view` can now hold `WESTLA`, `WONDERWOOD`, `GENERAL` or `BOTH`.

**Visit RPCs**: `create_customer_with_visit(jsonb, brand_view, visit_channel)` and `start_customer_visit(uuid, brand_view, visit_channel)` are the 011 bodies without the rule that turned a Retail or Architect brand into `BOTH`: the brand passed is stored for every segment. Security invoker, same checks and grants. Existing customers keep what they were saved with (Retail and Architect rows stay `BOTH` until a brand is picked).

**What the catalogue shows is the app's job**: while a visit is open the server reads `customer_visits.brand_presented` with the visit (`getActiveCustomer`) and filters every read with `brandsForView` (one brand = only that brand). No new policy or column. The check row at the bottom of 035 reads back `general_in_brand_view_expect_1`, `visit_functions_without_override_expect_2`, `visit_functions_signed_in_only_expect_2`.

## `036_marketing_mrp_toggle.sql`
**Ceiling**: `app.effective_permissions` lets `marketing_staff` hold `view_mrp` (default off); still never `view_dp`, `manage_customers`, `create_orders`. `app.guard_profile_write` raises 42501 when anyone but the owner changes `view_mrp` on a Digital Marketing profile. Mirrored by `effectivePermissions` / `permissionStates`.

**Digital Marketing** = `app.is_digital_marketing()`: `marketing_staff` with at least one switch on. With every switch off it is the driver account, which keeps return pickup. For Digital Marketing, `app.can_work_complaint` is false, `lookup_complaint_pickup` / `confirm_complaint_pickup` refuse, and the `complaint-media` pickup upload policy refuses.

**MRP only**: `products_mrp` returns `gst_rate` as null to `marketing_staff` (it never had `dp_price`). `products` still needs `view_dp`. `product_variants.price_delta` is readable with `view_mrp` (it is part of the MRP).

**Media functions** (price-free, `app.can_work_product_media()`): `update_product_details` also takes `tags` (at most 20, no ₹); `get_product_for_media` also returns `tags` and `pieces_per_set`; `update_variant_details(variant, name, hex)`; `add_product_colour(product, sku, name, hex) → uuid` (`price_delta` 0, at most 30 colours). No new write policy on `products` / `product_variants`.

Run after 035, and again after re-running 018, 031, 033 or any earlier file. The check row reads back `marketing_mrp_expect_true`, `marketing_dp_expect_false`, `marketing_with_mrp_now`.

## `037_exclusive_customer_visit_lock.sql`
One handler on one device per customer; handover is how it moves.

**Columns**: `customer_visits.ended_at` (open = null), `customer_visits.active_session_id` (the JWT `session_id` holding it; null between a handover and the receiver's Continue, and on rows opened before 037). Partial unique index `customer_visits_one_open_per_customer (customer_id) where ended_at is null`. The first run ends every open visit older than 12 hours and all but the newest open one per customer.

**Live visit** (`app.visit_is_live`): open, under 12 hours old, handler active, and its session (if any) still in `auth_device_sessions` with no newer sign-in by that person on the same device. A visit that is not live is closed by the next start.

**Functions** (all SECURITY DEFINER; anon cannot execute):
| Function | Rule |
|---|---|
| `create_customer_with_visit`, `start_customer_visit` | `manage_customers`. Another user holds it: `CUSTOMER_LOCKED:<name>`. Own visit on another session: `CUSTOMER_LOCKED_OTHER_DEVICE:…`. Own visit on this session: returned as is (no new row, no extra visit count, brand unchanged). A new visit ends this session's other open visits |
| `handover_customer_visit(p_visit, p_to)` | 011 rules plus the visit must be live; clears `active_session_id` |
| `resume_handed_visit(p_visit)` | the handler claims it for this session; refused if ended or claimed on another of theirs |
| `close_customer_visit(p_visit)` | the handler, the owner, or a manager with `manage_team` and `manage_customers` (emergency release) |
| `release_session_visits()` | ends what this session holds; the app calls it on sign-out and lock |
| `customer_visit_locks(p_customers)` | only the visits that would block the caller: `customer_id, visit_id, handler_name, own` |

**Writes**: `authenticated` has no insert on `customer_visits`, and update only on `interested_product_ids, interested_categories, visit_notes, event_tag`.

**Orders**: triggers `orders_visit_lock` and `order_items_visit_lock` raise P0001 ("This customer is currently with <Name>. Ask them to hand over first.", shown as 409) when someone else, or the caller's other device, holds the customer's live visit. With no live visit, drafts are editable as before. No JWT (SQL editor, service role) is never blocked.

**Re-runs**: 011 and 035 bring back invoker versions of the visit functions, which can no longer write; run 037 again after them.

## `038_dealer_branding_and_staff_approval.sql`
Blocks `038:schema` (mirrored into `001_initial_schema.sql`) and `038:access` (mirrored into `002_rls_policies.sql`). Run after 037, before deploying the app that uses it. Run again after re-running any of 014 to 031.

**Columns**: `dealer_orgs.logo_path` (must start `dealer-logos/<org id>/`), `city` (80), `address` (300); constraint `dealer_orgs_branding_check`.

**Table** `dealer_staff_photos` (RLS on, no policies; service role only): `profile_id` (pk), `dealer_org_id`, `avatar_path`, `updated_at`.

**Files** (bucket `staff-avatars`, private, 500 KB): `dealer-logos/<org>/<file>` (insert and delete: `app.can_brand_dealers()`; read: internal staff and that firm's registered logins; no dealer write) and `dealer-staff-avatars/<org>/<profile>/<file>` (read, insert, delete: `app.can_edit_dealer_photo`, so the firm's owner for any of its team logins and a team login for itself; internal staff cannot read these).

**Functions** (security definer, `search_path = ''`, no anon):
| Function | Rule |
|---|---|
| `marketing_list_dealer_firms()` | owner or media rights. ACTIVE and SUSPENDED firms: `id, dealer_code, name, city, address, logo_path, status, allowed_brands, created_at`. No price, phone, contact or device field |
| `marketing_update_dealer_branding(org, logo_path, city, address)` | same callers. Writes only those three columns; returns the logo it replaced |
| `dealer_update_staff_avatar(profile, path)` | the firm's owner or that person; returns the photo it replaced |
| `admin_decide_dealer_staff(profile, 'APPROVE'\|'REJECT')` | `app.can_approve_dealers()`. PENDING `dealer_staff` only. Approve needs an ACTIVE firm and a free seat, and adds a `NO_PRICE` `dealer_pricing` row if none. Reject deletes sessions, revokes the device and open invites |
| `dealer_decide_staff(...)` | always `42501` "Dealer staff approvals are handled by INDFURN" |

**Redefined**: `my_dealer_context()` (`me.avatar_url` and `me.photo_folder`; `org.firm_logo_path`, `firm_city`, `firm_address`), `dealer_list_team()` (`staff[].avatar_path`, `photo_folder`), storage policy `staff avatars: internal read` (excludes `dealer-staff-avatars`). The two paths are Storage paths, signed by the app with the caller's session.

## `039_product_approval_gate.sql`
Blocks `039:schema` (mirrored into `001_initial_schema.sql`) and `039:access` (mirrored into `002_rls_policies.sql`). Run after 038, before deploying the app that uses it. 018's status check was widened to match, so the whole bundle stays re-runnable.

**Rule**: media rights without `manage_products` (Digital Marketing, Graphics) may enter complete products, prices included; only `manage_products` or the owner publishes them or changes a live product's details and prices.

**Statuses added**: `PENDING_APPROVAL`, `REJECTED` (both inactive by `products_pending_is_hidden`, so every catalogue, search, kiosk and dealer read leaves them out).

**Triggers** (the hard lock, whatever function or policy the write comes through; `app.needs_product_approval()` = a signed-in user who is neither the owner nor holds `manage_products`):
- `products_zz_approval_guard`: no insert or update to published / active; no change to a `PUBLISHED` row; `PENDING_APPROVAL` / `REJECTED` rows change only through `submit_product_for_approval`; no delete of a live product.
- `product_variants_zz_approval_guard`: on a live product no delete, no `price_delta` / SKU / availability change, new colours at delta 0 only (photos, hero, colour name and swatch stay open); waiting products as above.

**Table** `product_update_requests` (`id, product_id` → products cascade, `proposed_changes` jsonb, `note`, `status` PENDING / APPROVED / REJECTED, `submitted_by, reviewed_by, review_note, created_at, reviewed_at`; one PENDING per product). RLS select: your own with media rights, or `manage_products`, or owner. No insert / update / delete grant: written only by the functions.

**Functions** (security definer, `search_path = ''`, no anon):
| Function | Rule |
|---|---|
| `submit_product_for_approval(jsonb)` | media rights. New, or an own / ownerless `PENDING_APPROVAL` / `CHANGES_REQUESTED` / `PENDING_PRICING` product. MRP and DP above 0, DP ≤ MRP, at least one photo. Always ends hidden, `PENDING_APPROVAL`, `submitted_by` = caller. Returns `{id, orphans}` |
| `get_product_submission(id)` | media rights. Without `manage_products`: live products (for a change request, `mrp_price` / `dp_price` / `price_delta` null since 042), or own / ownerless unpublished ones with their prices |
| `approve_product_submission(id, seen, edits)` | `manage_products` or owner. `PENDING_APPROVAL` only, refused if `updated_at` moved since `seen`; applies edits, checks prices and photo, publishes |
| `request_product_changes(id, note)` / `reject_product_submission(id, note)` | `manage_products` or owner: `CHANGES_REQUESTED` (note required) / `REJECTED` |
| `submit_product_update_request(product, changes, note)` | media rights, live product. Replaces your own waiting request; refuses if another person's is waiting |
| `approve_product_update_request(id, overrides)` / `reject_product_update_request(id, note)` | `manage_products` or owner; approval applies everything in one transaction |

**Redefined**: `confirm_product_media` (without `manage_products` → `PENDING_APPROVAL` instead of live), `resubmit_product_draft` (priced → `PENDING_APPROVAL`), `get_pending_verification_counts` (adds `productsAwaitingApproval`, `productUpdateRequests`, `myChangesRequested`; the 028-retired keys are gone).

Note: since 042 a media-only account reads no price of a live product; it proposes new figures without seeing the current ones. Catalogue views and `products` RLS are unchanged.

## `040_push_notifications_and_complaint_alerts.sql`
Blocks `040:schema` (mirrored into `001_initial_schema.sql`) and `040:access` (mirrored into `002_rls_policies.sql`). Run after 039, before deploying the app that uses it.

**Tables**
- `push_subscriptions` (`id, profile_id` → profiles cascade, `endpoint` unique, `p256dh, auth, user_agent, device_key_hash, created_at, updated_at`; index on `profile_id`). A check allows only the browser vendors' push hosts, so a saved row cannot make the server call anywhere else. RLS: own rows only, with `app.session_ok()`.
- `user_notifications` (`id, profile_id, kind, title, body, href, entity_id, read_at, created_at`; partial index `(profile_id, created_at desc)` where unread). `kind` is COMPLAINT_NEW / COMPLAINT_INSPECTED / COMPLAINT_DECIDED / COMPLAINT_PICKED_UP / DEALER_APPROVED. RLS: select own rows; the only update grant is `read_at`. No client insert or delete.

**Functions** (security definer, `search_path = ''`, no anon):
| Function | Who | Rule |
|---|---|---|
| `save_push_subscription(endpoint, p256dh, auth, user_agent, device_hash)` | authenticated | registered session, active, password changed; refused on a shared showroom tablet (22023); takes the endpoint over from whoever had it; keeps the newest 10 per person |
| `complaint_push_targets(id)` | service role only | token, firm, item, status, decision, salesperson, approver ids, dealer ids. Reads nothing from `complaint_inspections` and no price |
| `list_complaint_queue(scope, id)` | authenticated with `manage_customers` | the complaints `app.can_work_complaint` allows, with the dealer's contact name and mobile; `action` = still waiting on someone; 200 rows, closed last |

**Trigger** `staff_devices_forget_push`: revoking a device (reset, re-pairing) deletes its push subscriptions.

## `041_dealer_terms_acceptances.sql`
Blocks `041:schema` (mirrored into `001_initial_schema.sql`) and `041:access` (mirrored into `002_rls_policies.sql`). Run after 040, together with the app deploy. Run again after re-running 030.

| Table | Columns | Notes |
|---|---|---|
| `dealer_terms_documents` | `document_hash` (PK), `version`, `body`, `published_at` | The exact wording, one row per text. A check recomputes `sha256(body)`. Inserted by the app server (service role). |
| `dealer_terms_acceptances` | `id`, `profile_id`, `partner_code`, `person_name`, `role`, `dealer_org_id`, `dealer_code`, `firm_name`, `terms_version`, `document_hash` (FK), `accepted_at` | One row per acceptance, written only by `dealer_accept_terms`. No FK to the login or firm, so removing either keeps the record. |

Both are append-only (no update or delete grant for any role, and `app.refuse_record_change` refuses UPDATE / DELETE / TRUNCATE). Select: `app.can_approve_dealers()` (owner, or a manager with `manage_customers`). A dealer cannot read them.

**Function**: `dealer_accept_terms(p_version int, p_document_hash text)` (`security definer`) replaces the one-argument version. Same login / ACTIVE firm / registered session checks, refuses a hash that is not stored for that version, updates `profiles.terms_version` / `terms_accepted_at` / `activated_at` as before and inserts the record (a repeat of the same text within a minute is not recorded twice). Acceptances made before 041 have no record.

Read it in the SQL Editor:

```sql
select a.accepted_at, a.partner_code, a.person_name, a.firm_name, a.terms_version, a.document_hash
  from public.dealer_terms_acceptances a order by a.accepted_at desc;
-- the wording behind one record
select body from public.dealer_terms_documents where document_hash = '<hash>';
```

## `042_price_read_lockdown.sql`
Blocks `042:schema` (mirrored into `001_initial_schema.sql`) and `042:access` (mirrored into `002_rls_policies.sql`). No new tables. Run after 041, and again after re-running 039 or 040 (they restore the older functions and the push write grant). The last statement is a check row: 3, false, true.

**Redefined** (media-only = `app.needs_product_approval()`):
| Function | Change |
|---|---|
| `get_product_submission(id)` | media-only + `PUBLISHED`: `mrp_price`, `dp_price` and every `price_delta` are null. GST rate stays |
| `app.check_product_changes(product, changes)` | media-only: `mrp_price` and `dp_price` must come together; the "colour brings a price to zero or below" comparison is skipped, and runs when a Manager approves |
| `resubmit_product_draft(id)` | media-only: only their own, or an ownerless, sent-back product |

**Grant**: `authenticated` loses `insert` and `update` on `push_subscriptions` (select and delete stay). `save_push_subscription` is the only writer, so the 10-browser cap holds.

## `043_salesperson_dealer_approval_and_mrp_policy.sql`
Blocks `043:schema` (mirrored into `001_initial_schema.sql`) and `043:access` (mirrored into `002_rls_policies.sql`). No new tables. Run after 042, and again after re-running 030, 031, 036 or 039 (they restore the older functions and views).

**Price option `MRP`**: `dealer_pricing.policy` accepts it. In `dealer_products` / `dealer_variants` it is the MRP (plus the colour delta) with `price_label = 'MRP'` and `gst_included = true`. A firm on `MRP` can give a team login `MRP` or `NO_PRICE` only.

**Setting**: `app_settings.salesperson_dealer_approval` = `{"enabled": true}` (seeded on; owner-only write).

**Salesperson approval**: `app.salesperson_can_approve_dealers()` (registered session, active `sales_staff` with `manage_customers`, switch on) and `app.salesperson_owns_dealer(org)` (`dealer_orgs.salesperson_id` or `created_by` is the caller).

| Function | Who, and what |
|---|---|
| `admin_decide_dealer(org, approve, brands, salesperson, seats, pricing_policy, markup)` | Replaces the five-argument form. Owner / manager with customers: as before, and may send a price option (`DP` owner only). Salesperson: own `PENDING` dealer, approve only, `pricing_policy` must be `MRP`; markup, salesperson and seats are ignored (the firm keeps its salesperson, 2 seats) |
| `sales_list_my_pending_dealers()` | Salesperson with the switch on: own waiting registrations only (firm, contact, mobile, brands, owner login id). No price |
| `can_self_approve_dealers()` | Boolean the app reads with the session |
| `get_pending_verification_counts()` | Adds `myDealerApprovals` (0 while the switch is off), included in `total` |

`admin_set_dealer_pricing` accepts `MRP` and stays owner / manager only. `guard_profile_write` gains one path: a salesperson may move the pending firm login of their own dealer to `APPROVED`.

## `044_dealer_complaints_gate.sql`
Blocks `044:schema` (mirrored into `001_initial_schema.sql`) and `044:access` (mirrored into `002_rls_policies.sql`). No new tables. Run after 043, and again after re-running 033 (it restores the ungated `dealer_submit_complaint`).

- **Setting** `app_settings.dealer_complaints` = `{ "enabled": false, "pilot_org_ids": [] }`, seeded closed, never overwritten by a re-run. Written by the owner from `/admin/settings`; three restrictive policies (`settings_dealer_complaints_owner_insert` / `_update` / `_delete`) keep every other writer out.
- **`app.dealer_complaints_open(p_org uuid)`** (definer, not callable by signed-in users): true when `enabled` is true or the firm's id is in `pilot_org_ids`. A missing row or a null firm is closed.
- **`public.my_dealer_complaints_open()`** (definer, authenticated): the same answer for the caller's own firm. A dealer session cannot read `app_settings`; the dealer app asks this (`src/lib/dealer/features.ts`) and treats an error as closed.
- **`public.dealer_submit_complaint`**: the 033 function with one added check after the sign-in check; a closed firm gets 42501 "Complaints are not open yet". Existing complaints, staff screens, inspection and pickup are untouched.

## 045_ops_role_and_duties.sql

INDFURN Team: internal role `ops_staff` and five duty flags. Run after 044, as one query (a `commit;` after the enum value). Run it again after re-running 008, 013, 014, 021, 028, 032, 033, 036 or 043.

| Object | Change |
|---|---|
| enum `user_role` | adds `ops_staff` |
| `app.permission_keys()` | 8 to 13: adds `ops_dispatch`, `ops_receiving`, `ops_warehouse`, `ops_service`, `ops_accounts` |
| `app.is_internal_role` | includes `ops_staff` |
| `app.is_price_blocked` | true for `ops_staff`, whatever the department |
| `app.default_permissions` | `ops_staff` = `view_catalogue` only; owner = all 13 |
| `app.effective_permissions` | always 13 keys. `ops_staff` keeps only `view_catalogue` and `ops_*`; every other internal role has `ops_*` false |
| `profiles_ops_ceiling` (check) | an `ops_staff` row can never store a price, customer, order, product, team or media flag as true |
| `profiles_internal_has_code` (check) | `ops_staff` needs a Staff ID |
| `app.has_ops_duty(text)` | new, security definer: the named duty is effective for the caller (through `app.has_permission`). authenticated + service_role only |
| `app.guard_profile_write` | a manager cannot create, change, or move anyone into or out of `ops_staff` |
| `app.can_work_complaint` | the salesperson branch is closed to `ops_staff` |
| `dealer_enquiries_internal_select` | the salesperson branch is closed to `ops_staff` |
| `profiles_select_internal` | staff directory includes `ops_staff` rows (column grants unchanged) |
| `get_public_staff_card` | resolves `ops_staff` ID cards |
| data | `marketing_staff` accounts with every switch off (the driver accounts) become `ops_staff` with no duty |

Return pickup functions are unchanged and open to `ops_staff` as an internal role. Product reads for the role go through `products_public` / `product_variants_public`.

## 046_complaint_decisions_v2.sql

Complaint stages 1 to 3 and routing to the Team duties. Run after 045, as one query. Run it again after re-running 033, 036, 040 or 045.

| Object | Change |
|---|---|
| `dealer_complaints` | dealer-safe columns `registered_by`, `service_mode` (ON_SITE / OFF_SITE), `charge_mode` (PAID / FOC), `driver_name`, `vehicle_no`, `assigned_at`; `decision` adds REPAIR_SERVICE, TECHNICAL_GUIDANCE, SPARE_SUPPLY (SERVICE, CREDIT_NOTE stay) |
| `complaint_inspections` | internal `priority` (HIGH / NORMAL), `service_location` (DEALER_POINT / CUSTOMER_POINT), `estimated_cost`; `recommendation` takes the new values |
| `complaint_decisions` | new, internal: one row per decided complaint (priority, service_location, approved_cost, credit_required, office_note, decided_by, decided_at). RLS: select for people who can work the complaint; no write grant |
| `complaint_tasks` | new, no price or cost column: complaint_id, duty, kind, role (OWNER / VIEW), status (OPEN / DONE / CANCELLED), assignee, due_at, done_at, done_by, details. RLS: select for holders of the row's duty and dealer approvers; no write grant |
| trigger `dealer_complaints_tasks_follow` | PICKED_UP finishes the PICKUP task; CLOSED cancels open tasks |
| `sales_list_complaint_firms`, `sales_register_complaint` | new: a `manage_customers` person registers a complaint for a firm they can work. `raised_by` = the firm's owner login |
| `sales_submit_inspection` | 7 arguments (priority, service location, estimated cost, with defaults); the 4-argument version is dropped |
| `office_decide_complaint` | 11 arguments; writes the complaint, `complaint_decisions` and the tasks in one transaction. Pickup token for RETURN and REPLACEMENT only. The 4-argument version is dropped |
| `app.complaint_closable`, `office_close_complaint`, `get_complaint_counts` | closable = rejected, or no open OWNER task and nothing waiting to be picked up |
| `get_complaint_internal` | adds the assessment fields, `office`, `tasks`, `closable`, `registered_by_name` |
| `ops_list_tasks`, `ops_complete_task`, `ops_list_drivers`, `ops_assign_pickup` | new, for Team duty holders. No cost is read or returned. Completing refuses VIEW and PICKUP tasks; assigning needs an open OWNER dispatch task |
| storage policy `complaint media: staff complaint insert` | `manage_customers` people upload under `complaints/<uid>/` |
| `user_notifications_kind_check` | adds `COMPLAINT_ASSIGNED`, `OPS_TASK_NEW` |
| `complaint_push_targets` | adds `duty_ids` (per duty with an open task) and `driver_id`; still service role only |

Routing at approval: RETURN = dispatch PICKUP + warehouse VIEW. REPLACEMENT = dispatch PICKUP + dispatch REPLACEMENT_DELIVERY + warehouse VIEW. REPAIR_SERVICE = service REPAIR + dispatch VIEW. TECHNICAL_GUIDANCE = service GUIDANCE. SPARE_SUPPLY = dispatch SPARE_DELIVERY + service PART_ID. Reject = no tasks. A VIEW task closes itself once the OWNER tasks are done.

## 047_returns_triage_accounts.sql

Complaint stages 4 and 5. Run after 046, as one query. Run it again after re-running 033, 036, 040, 045 or 046.

| Object | Change |
|---|---|
| `dealer_complaints` | dealer-safe columns `received_at` (set when the warehouse confirms the return) and `credit_note_ref` (text, 1 to 60 characters) |
| `complaint_returns` | new, internal: recommended and confirmed bucket (DIRECT_TO_STOCK / REPAIR_TO_STOCK / REPAIR_TO_PROMO / SCRAP), notes, who and when. RLS on, no policy, no grant for a signed-in role |
| `complaint_tasks` | new kinds RECEIVE (receiving, OWNER, with `due_at`), TRIAGE (warehouse, OWNER, created by the recommendation), ACCOUNTS (accounts, OWNER); partial index `complaint_tasks_sla_idx` |
| `app_settings.return_sla` | seeded `{"hours": 24}`; three restrictive owner-only write policies; read in SQL by `app.return_sla_hours()` (1 to 720, else 24) |
| `confirm_complaint_pickup` | creates the RECEIVE task before the status change; returns `id` too. Returns already PICKED_UP when 047 ran got a RECEIVE task with a fresh window |
| `ops_list_returns(p_complaint)` | new: `pending` (open returns with the recommendation) and `history` (20 latest confirmed). Receiving, warehouse, approvers |
| `ops_recommend_triage(p_complaint_id, p_bucket, p_note)` | new, `ops_receiving`: saves the recommendation, opens the TRIAGE task |
| `ops_confirm_triage(p_complaint_id, p_bucket, p_note)` | new, `ops_warehouse`: saves the final bucket, finishes RECEIVE and TRIAGE, sets `received_at`, opens ACCOUNTS when `complaint_decisions.credit_required` |
| `ops_record_credit_note(p_complaint_id, p_credit_note_ref)` | new, `ops_accounts`: number only (no amount), finishes ACCOUNTS, closes the complaint unless another OWNER task is open |
| `ops_complete_task` | refuses RECEIVE, TRIAGE, ACCOUNTS; opens ACCOUNTS after the last task of a credit ticket with no pickup; closes a ticket whose credit note is already recorded. Returns `credit` and `closed` |
| `ops_claim_overdue_escalations()` | new, **service role only**: stamps `escalated_at` on open RECEIVE tasks past `due_at` once (`for update skip locked`, 50 a call) and returns them with the warehouse recipients |
| `get_complaint_voucher_data(p_complaint_id)` | new: ticket, firm, item, SKU, qty, decision, charge mode, driver, vehicle. Dealer approvers, or a dispatch / service holder with a task on the ticket; null when there is nothing to hand over |
| `get_complaint_internal` | adds `received_at`, `credit_note_ref` |
| `user_notifications_kind_check` | adds `RETURN_PICKED_UP`, `RETURN_TRIAGE_READY`, `RETURN_SLA_ESCALATED`, `CREDIT_NOTE_NEEDED`, `CREDIT_NOTE_DONE` |

## 048_sales_own_orders_customers_scope.sql

A salesperson reads their own orders and customers; `super_admin` and `manager` are unchanged.

| Object | Change |
|---|---|
| `app.sees_all_sales_data()` | new: true for an active `super_admin` or `manager` |
| `app.my_customer_ids()` | new, security definer: ids of customers the caller created, is assigned, attended or handed over, quoted, or has a follow-up for |
| `customers` | select and update policies add: sees all, or `created_by` / `assigned_salesman_id` is the caller, or id in `my_customer_ids()`. Insert and delete unchanged |
| `customer_visits` | select, insert, update policies add: sees all, or `handled_by` is the caller. New partial index on `handed_over_from` |
| `orders_quotes` | select, insert, update policies add: sees all, or `created_by` is the caller (insert and update also need a readable `customer_id`) |
| `order_items`, `payment_links`, `order_payments` | policies follow the parent order's `created_by` |
| `*_verify_select` (5 policies from 021) | dropped: they read everything on a flag retired in 028 |
| `customer_followups` | new `followups_manager_select` (managers read all); new restrictive insert / update policies: a salesperson only for a customer they can read |
| `lookup_customer_by_mobile_or_gstin(p_mobile, p_gstin)` | new, security definer, `manage_customers` + registered session: exact match only, GSTIN first, at most 5 rows of `id, full_name, business_name, mobile_number, segment, default_brand, profile_complete, gst_status` |
| `request_discount_approval` | a salesperson may only ask for their own order |

Run after 047, and again after re-running 002, 008, 020, 021 or 025.

## 049_cleanup_location_salesperson_and_ops_roster.sql

A dealer's salesperson is Sales Staff only; retired roster accounts can return as INDFURN Team; the complaint location is no longer asked for.

| Object | Change |
|---|---|
| `complaint_inspections.service_location`, `complaint_decisions.service_location` | kept, nullable, default `'DEALER_POINT'`; before-insert triggers (`app.default_service_location`) fill it, since the RPCs insert the column explicitly |
| `app.is_dealer_salesperson(profile)` | narrowed to `role = 'sales_staff'` (still active, approved, `manage_customers`) |
| `dealer_orgs` | trigger `dealer_orgs_guard_salesperson`: a new or changed `salesperson_id` must pass `app.is_dealer_salesperson`. Existing manager / owner assignments are set to null once by 049 |
| `dealer_invites` | new column `salesperson_id` (set null on profile delete), indexed |
| `create_dealer_invite` | eleventh argument `p_salesperson_id uuid default null`; ten-argument form dropped. OWNER invites: required from the owner and managers, the caller for `sales_staff` |
| `register_dealer_from_invite` | salesperson = invite's, else the customer's, else the inviter, each only if Sales Staff; otherwise null |
| `admin_decide_dealer` | same signature; refuses a salesperson who is not Sales Staff |
| `admin_update_dealer_org(p_org, p_salesperson_id)` | new, security definer, dealer approvers only: reassigns a firm's salesperson |
| `owner_activate_as_team(p_profile, p_duties text[])` | new, security definer, owner only: an inactive retired-role account (or inactive manager of a retired department) becomes an active `ops_staff` with those duties. Returns the Staff ID |
| `ops_list_drivers()` | rows gain `driver` (no desk duty, or a driver / delivery designation), drivers first |

Run after 048, and again after re-running 030, 031, 043, 045 or 046.

## 050_pickup_security_driver_jobs_and_credit_guard.sql

Run after 049, and deploy the matching app code straight afterwards. Re-run after 033, 036, 046, 047 or 049.

| Object | Change |
| --- | --- |
| `app.handles_return_pickup(uuid)` | new: true for the owner, and for an active approved `ops_staff` with `ops_dispatch`, `ops_receiving` or `ops_warehouse`, or with no desk duty in a department matching warehouse / logistic / despatch / dispatch. Not callable by a session |
| `app.can_handle_return_pickup()` | new: registered internal session + the rule above for `auth.uid()`. SQL twin of `canHandleReturnPickup` |
| `lookup_complaint_pickup`, `confirm_complaint_pickup` | raise `42501` "Your account does not handle return pickups" unless `app.can_handle_return_pickup()` |
| `complaint media: pickup insert` (storage policy) | requires `app.can_handle_return_pickup()` |
| `dealer_complaints` | table select revoked from `authenticated`; select granted per column, every column except `pickup_token`. A new column must be added to the grant |
| `my_dealer_pickup_tokens()` | new: `{ complaint_id: token }` for the calling dealer login's approved complaints that wait for a pickup |
| `ops_list_drivers()` | only `ops_staff` who pass `app.handles_return_pickup`; `driver` = no desk duty, drivers first |
| `ops_assign_pickup` | a picked person must pass `app.handles_return_pickup` |
| `ops_my_assigned_pickups()` | new: the caller's open PICKUP tasks (`task_id`, `complaint_id`, `token_no`, `firm_name`, `city`, `address`, `dealer_phone`, `item_label`, `vehicle_no`, `assigned_at`). No code, no amount |
| `ops_record_credit_note` | also refuses `Rs` / `INR` directly before digits, a value that is only a decimal number, and `<digits>/-` |

## 051_bulk_product_drafts_for_media.sql

Run after 050, as one query, and before deploying the matching app code. Re-run after 018 or 039. `001` carries the `051:schema` block and `002` the `051:access` block, verbatim.

| Object | Change |
| --- | --- |
| `products_prices_vs_status` (constraint) | now `(mrp_price > 0 and dp_price > 0) or (publish_status in ('PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED') and not is_active)`: a hidden draft waiting for photos may carry 0 prices. A live or approval-pending row still needs both above 0 |
| `bulk_submit_product_drafts(p_products jsonb) returns jsonb` | new, `security definer`, `authenticated` only (anon and public revoked). Needs `auth.uid()` and `app.can_work_product_media()`. 1 to 100 new products per call, each in its own sub-transaction: `{ created, failed, results: [{ sku, ok, id } or { sku, ok: false, error }] }`. Validates with `app.assert_product_details`, `app.assert_product_tags`, SKU / colour SKU patterns, 1 to 30 colours, at most one main colour, GST 0 to 28, optional MRP + DP together (`app.assert_product_prices`), else both stored as 0. Always inserts `is_active = false`, `publish_status = 'PENDING_MEDIA'`, `submitted_by = auth.uid()`, variants with `images = '{}'`. An existing SKU or colour SKU is refused (`23505`). Cannot publish or touch a live row; the 039 triggers still judge each insert |
| `confirm_product_media(uuid)` | 039 body with one change: photos on a draft without prices go to `PENDING_PRICING` (hidden, a Manager prices it on To Price) instead of raising; with prices, a caller who needs approval lands on `PENDING_APPROVAL`, anyone else on `PUBLISHED` (active). Nobody who needs approval can reach `PUBLISHED` through it |

Check row at the end of the file: `bulk_drafts_function_expect_1`, `hidden_media_drafts_may_carry_0_price_expect_true`, `confirm_routes_unpriced_to_pricing_expect_true`, `anon_can_run_expect_false`, `authenticated_can_run_expect_true`, `approval_guard_triggers_expect_2`.

## 052_public_staff_card_doj_and_desk.sql

Run after 051, as one query, and before deploying the matching app code. Re-run after 002, 014 or 045 (they bring back an older card function). `002` carries the `052:access` block, verbatim.

| Object | Change |
| --- | --- |
| `get_public_staff_card(p_token text)` | result gains `doj date` (ACTIVE only) and `desk_phone text` (both kinds, null until `company_profile.phone` is filled in). An INACTIVE card now also answers `employee_code` and `organisation`; `full_name`, `designation`, `department`, `avatar_path`, `public_phone` and `doj` stay null for it. The result type changed, so the function is dropped and created again; role list (`ops_staff` included), `security definer`, empty `search_path` and grants (anon, authenticated, service_role; public revoked) are the 045 ones |

Check row at the end of the file: `card_returns_doj_and_desk_expect_1`, `team_cards_still_resolve_expect_1`, `anon_can_check_a_card_expect_true`, `active_cards_without_a_staff_id_expect_0`, `inactive_cards_leaking_expect_0`, `inactive_cards_now`, `desk_phone_filled_in_on_settings`.

## 053_staff_card_scans_and_emergency_toggle.sql

Run after 052, as one query, before deploying the matching app code. Re-run after 002, 014, 015, 018, 034, 045 or 052. `001` carries the `053:schema` block and `002` the `053:access` block, verbatim.

| Object | Change |
| --- | --- |
| `public.profiles.show_emergency_on_card` | `boolean not null default false`; readable by `authenticated` (`grant select (show_emergency_on_card)` — private values `blood_group` and `emergency_phone` stay revoked from `authenticated`), writable by owner/manager via `CardSettings` and by staff themselves via `update_own_card`. `my_profile()` and `staff_profiles()` refreshed after column addition |
| `app.guard_profile_write()` & `update_own_card(p_change jsonb)` | Updated from 045 to permit `show_emergency_on_card` alongside `phone`, `show_phone_on_card` and `avatar_path` (forced `false` for `super_admin`) |
| `public.get_public_staff_card(p_token text)` | Dropped and recreated (`returns table` extended) with `profile_id uuid` (used server-side only to record scans, never serialized to client), `blood_group text`, and `emergency_phone text` (returned ONLY when `l.live and p.show_emergency_on_card`; INACTIVE cards keep all personal/medical columns null) |
| `public.staff_card_scans` | New append-only server log (`id bigserial`, `profile_id uuid -> profiles(id) on delete cascade`, `employee_code`, `full_name`, `organisation`, `card_status in ('ACTIVE','INACTIVE')`, `event_type in ('VIEW','CALL','WHATSAPP','VCARD','EMERGENCY_CALL','FLIP')`, `city`, `region`, `country`, `device_label`, `visitor_hash`, `scanner_profile_id`, `scanner_name`, `scanner_code`, `created_at`). Indexes: `(created_at desc, id desc)`, `(profile_id, created_at desc)`, partial `(created_at desc) where card_status = 'INACTIVE'`, partial `(scanner_profile_id) where scanner_profile_id is not null`. RLS enabled; all privileges revoked from `public`, `anon`, `authenticated`; only `service_role` writes |
| `public.list_staff_card_scans(p_limit, p_only_revoked)` & `public.staff_card_scan_summary()` | New `security definer` read RPCs (`authenticated` only). Owner (`app.is_admin()`) sees all staff scans; managers (`app.is_manager()` with `manage_team`) see own scans plus direct reports (`manager_id = auth.uid()`); anyone else raises `42501`. Summary returns `total_30d`, `unique_30d`, `revoked_7d`, and latest revoked scan metadata (`latest_revoked_at`, `latest_revoked_code`, `latest_revoked_name`, `latest_revoked_city`, `latest_revoked_device`) |

Check row at the end of the file: `show_emergency_column_expect_true`, `scans_rls_expect_true`, `direct_scans_access_expect_false`, `toggle_readable_expect_true`, `private_emergency_values_expect_false`, `card_rpc_updated_expect_1`, `anon_can_check_card_expect_true`, `scan_rpcs_privileges_expect_true`, `inactive_cards_leaking_expect_0`, `active_hidden_emergency_leaking_expect_0`.

## 054_qa_audit_security_and_integrity_fixes.sql

Run after 053, as one query. Re-run after 007, 025, 039, 042, 046, 047, 050, 051, 052 or 053 (they bring back older bodies). `001` carries the `054:schema` block and `002` the `054:access` block, verbatim. Safe before or after the matching app deploy.

| Object | Change |
| --- | --- |
| `public.order_items.discount_set_by` | new `uuid -> profiles(id) on delete set null` + index. Stamped by the trigger below: whose limit the line's current discount was given under (kept when the discount stays or comes down, copied from the source line on a revision) |
| `app.guard_item_discount_cap()` + trigger `order_items_zz_discount_cap` | `before insert or update`, only for `authenticated` / `anon` callers with `auth.uid()`. Refuses a discount value without a type; refuses adding (or raising the qty of) a product that is inactive, unpublished, out of stock or a dead colour (`app.product_unorderable`), except a revision's unchanged copy; refuses a line discount (`app.line_discount_pct`, including the implied discount of `net_unit_price`) above `app.discount_cap_of(auth.uid())` unless it is unchanged / lower than before, an unchanged agreed discount on a new rate, a revision's unchanged copy, or covered by an APPROVED order snapshot |
| `app.revision_source_line(...)`, `app.product_unorderable(uuid, uuid)`, `app.quote_blockers(uuid)` | new helpers, `security definer`, not callable by API roles. `quote_blockers` returns the first reason a draft cannot be quoted: unorderable line, value without type, a discount above its setter's limit, or `grand_total` more than max(₹1, ₹0.02 per line) away from its lines (MRP: Σ net × qty; DP: Σ line + GST) |
| `public.finalize_quotation(uuid)` | 007 body + `app.quote_blockers` before a number is given |
| `public.products.prices_set_by` | new `uuid -> profiles(id) on delete set null` + index; backfilled from `submitted_by` for unpublished rows (before the trigger exists). Trigger `products_aa_price_author` (`app.stamp_price_author`) sets it to `auth.uid()` on insert or when MRP / DP / GST change, keeps it otherwise; no signed-in user (SQL editor, service role) = left as written |
| `public.get_product_submission(uuid)` | prices (`mrp_price`, `dp_price`, `gst_rate`, variant `price_delta`) only when the caller holds `manage_products`, or the row is unpublished and `prices_set_by = auth.uid()`; new key `prices_visible` |
| `public.confirm_product_media(uuid)` | 051 body; `submitted_by = coalesce(submitted_by, auth.uid())` in both waiting branches |
| `public.resubmit_product_draft(uuid)` | 042 body; a caller who needs approval keeps the existing submitter and becomes it only on an unpriced, ownerless row |
| `app.check_publish_floor()` + constraint triggers `products_publish_floor`, `product_variants_publish_floor` | `deferrable initially deferred`. A row being written that ends PUBLISHED + active needs MRP and DP above 0 and every active colour at `least(mrp, dp) + price_delta > 0` (`23514`) |
| `public.bulk_submit_product_drafts(jsonb)` | 051 body; a colour on a draft with no prices cannot have a negative `price_delta` |
| `app.looks_like_amount(text)` + `public.ops_record_credit_note(uuid, text)` | immutable amount test (Rs / INR before or after a number, rupee(s), `/-`, two-decimal amounts, the 050 patterns); the credit note function uses it. Mirrored in `src/lib/ops/credit-note.ts` |
| `public.ops_list_tasks(text, uuid)` | 046 body + `received_at` and, for ACCOUNTS tasks, `credit_note_ref` (still `returns jsonb`, no signature change) |
| `public.update_own_card(jsonb)` | 053 body; switching the phone on needs a saved number, switching emergency info on needs a blood group or emergency phone; clearing the phone switches it off |
| `public.get_public_staff_card(text)` | dropped and created again without `profile_id` (anon never receives an internal id); the scan logger reads it with the service role |
| `public.list_staff_card_scans(int, boolean)`, `public.staff_card_scan_summary()` | a manager sees a direct report's scans only while that person is in a team role (`app.is_team_role`) |

Check row at the end of the file: `guard_triggers_expect_2`, `floor_triggers_expect_2`, `author_columns_expect_true`, `submission_masks_by_author_expect_true`, `quote_rechecks_lines_expect_true`, `card_rpc_profile_id_expect_0`, `anon_can_check_card_expect_true`, `valid_refs_refused_expect_false`, `amounts_refused_expect_true`, `live_products_below_floor_expect_0`.

## 055_dealer_catalogue_access_rules.sql (Dealer catalogue access)

Run after 054, as one query. Re-run after 002, 030, 031, 033, 043 or 044 (they restore the older views, `admin_list_dealers`, the `app.*` execute grant on `catalogue_access_count`, or the complaint insert path). `001` carries the `055:schema` block and `002` the `055:access` block, verbatim. Safe before or after the matching app deploy (older code ignores the new columns and RPCs; newer code treats `PGRST202` as defaults).

| Object | Change |
| --- | --- |
| `public.dealer_orgs` columns | 10 typed rule columns (defaults match the 043 behaviour): `allowed_categories text[]` (null = all), `product_filter_mode text` (`'EXCLUDE'`), `hidden_product_ids uuid[]` (`'{}'`), `allowed_product_ids uuid[]` (`'{}'`), `hidden_variant_ids uuid[]` (`'{}'`), `min_price numeric(12,2)`, `max_price numeric(12,2)`, `price_filter_basis text` (`'MRP'`), `catalogue_access_updated_at timestamptz`, `catalogue_access_updated_by uuid -> profiles(id) on delete set null` (indexed: `dealer_orgs_access_updated_by_idx`). No new policy: dealers still cannot read `dealer_orgs` |
| `dealer_orgs` check constraints | `dealer_orgs_filter_mode_check` (`EXCLUDE` / `INCLUDE`), `dealer_orgs_price_basis_check` (`MRP` / `DP`), `dealer_orgs_price_range_check` (> 0 and `min_price <= max_price`), `dealer_orgs_access_lists_check` (categories null or 1..100 without nulls; product lists ≤ 2000, variant list ≤ 5000, no nulls) |
| `app.catalogue_price_ok`, `app.dealer_product_in_scope`, `app.dealer_variant_in_scope` | Pure `immutable parallel safe` SQL predicates (`search_path = ''`, no table access). Executable by `authenticated, service_role` (revoked from `public, anon`) for the views' caller. Mirrored in TS by `src/lib/dealer/catalogue-access.ts` (Run 2) |
| `app.catalogue_access_count(...)` | `stable security definer` count of visible published models using the same predicates. **Revoked from `public, anon, authenticated`** (calling it directly would be a price oracle); used only inside `admin_set_dealer_catalogue_access` |
| `public.admin_set_dealer_catalogue_access(p_org uuid, p_access jsonb)` | `security definer`, `authenticated` only (anon/public revoked). `app.can_approve_dealers()` or `42501`. Validates allowed keys, non-empty `brand_pool` text values before cast, `categories` (null or 1..100 trimmed strings ≤ 60), `mode`, UUID regex before cast (existing `products` / `product_variants` only, caps 2000 / 2000 / 5000), and `price` (absent leaves stored bounds untouched; present checks `view_dp` / `view_mrp` against both stored and new basis). Zero-visible guard runs only for non-default rules and passes bounds only when the caller holds the effective basis flag. Updates `dealer_orgs` without ending dealer sessions |
| `public.admin_list_dealers()` | Exact 031 body (latest definition across 031..054, including `owner.is_active`, `device`, `staff`, `seats_requested`, `salespeople`, `blocks`) plus `'catalogue_access'` per dealer (`price` is `null` when unset, `{ locked: true }` when caller lacks `view_mrp` / `view_dp` for its basis). `authenticated` only |
| `public.admin_dealer_catalogue_index()` | `security definer`, `authenticated` only. `app.can_approve_dealers()` or `42501`. Returns `{ can: { mrp, dp }, products }` for active published products (`hero_path` = hero variant's first image, else first active variant with an image); `mrp_price` / `price_delta` present only with `view_mrp`, `dp_price` only with `view_dp`, stripped by `jsonb_strip_nulls` when absent |
| `public.my_dealer_catalogue_shape()` | `security definer`, `authenticated` only (placed in `055:access` after `dealer_products` so fresh `001 -> 002` installs validate cleanly). Returns `{ stamp, brands }` for a usable dealer login on a registered session (`stamp` = 12-char `md5` salted by firm id, `brands` = distinct brands from `dealer_products`). Returns null otherwise |
| `public.dealer_products`, `public.dealer_variants` | Exact 043 column lists (18 / 11) in the same order, `security_invoker = false, security_barrier = true`, select-only for `authenticated`. Adds `dealer_orgs` join, `app.dealer_product_in_scope`, and `app.dealer_variant_in_scope` (a product with active colours is hidden when no active colour stays in scope; a product with no active colours stays visible) |
| `app.dealer_complaint_product_name()` + trigger `dealer_complaints_aa_product_name` | `before insert` on `public.dealer_complaints` (helper revoked from `public, anon, authenticated`): fills `product_text` with `left(p.name, 200)` when `product_id` is set and `product_text` is null. Also runs a one-time idempotent backfill on existing rows where `product_text is null` |

Check row at the end of the file: `access_columns_expect_10`, `access_checks_expect_4`, `firms_with_custom_rules`, `dealer_products_columns_expect_18`, `dealer_variants_columns_expect_11`, `hidden_price_columns_expect_0`, `access_columns_in_views_expect_0`, `dealer_views_writable_expect_false`, `count_helper_callable_expect_false`, `anon_can_call_expect_false`, `writers_gated_expect_2`, `defaults_allow_expect_true`, `each_rule_refuses_expect_false`, `rules_allow_expect_true`, `complaint_snapshot_trigger_expect_1`.

## 057_product_extras_mto_media.sql (product extras)

Run after 056, as one query. Re-run after 012 or 055. `001` carries the `057:schema` block and `002` the `057:access` block, verbatim (056's two blocks are mirrored the same way). Idempotent; safe before or after the matching app deploy.

| Object | Change |
| --- | --- |
| `public.product_extras` | `product_id` pk -> `products` cascade, `moq_qty` / `pack_qty int` (null or > 0; counted in the unit sold), `made_to_order bool`, `video_path`, `manual_path`, `updated_by`, `updated_at` |
| `public.mto_shades` | `id`, unique `name`, `hex`, `swatch_path` (`product-images/products/shades/`), `is_active`, `created_at` |
| `public.product_mto_shades` | `product_id`, `shade_id`, `position`; pk on the pair, index on `shade_id` |
| Access to the three tables | RLS on, no policies, no grants to `anon` / `authenticated` |
| `public.product_extras_public`, `public.dealer_product_extras` | Owner-rights (`security_barrier`) views joined to `products_public` / `dealer_products`: `product_id, moq_qty, pack_qty, made_to_order, video_path, manual_path, shades` (`[]` unless made to order; active shades only). Select only. No price column |
| `get_product_extras(uuid)` | Media rights; MOQ, carton, made-to-order and shade ids only with `manage_products` |
| `save_product_extras(uuid, jsonb)` | Only the keys sent are changed. Media-only callers change only the two paths. Checks folders, ranges, up to 60 existing shades |
| `unreferenced_product_files(text[])` | Which of these paths no product uses, so the app can delete them |
| `list_mto_shades()`, `save_mto_shade(...)` | `manage_products` |
| Bucket `product-files` | Private, 26214400 bytes, `video/mp4`, `video/webm`, `application/pdf`. Internal read; media rights write under `videos/` and `manuals/`; no dealer policy |

The check row at the end of the file expects: 3 tables with RLS, 0 table policies, no direct access, 2 views with 14 columns in all, 0 price columns, views not writable, nothing for anon, 1 bucket, 4 storage policies, `dealer_products` 18 columns, `dealer_variants` 11.

## 058: loose-piece charge

| Object | What it is |
| --- | --- |
| `order_items.pack_qty` | Carton size used for the line; null where none applies (MRP, no carton) |
| `order_items.loose_qty` / `loose_pct` / `loose_surcharge` | `int` / `numeric(5,2)` / `numeric(12,2)`, default 0. `line_total` does not include the charge; the order's `gst_amount` and `grand_total` do |
| `app_settings.loose_piece_rule` | `{"pct": 5}`; owner writes only (restrictive policies), 0 to 50 |
| `app.loose_piece_charge(uuid, int, numeric, text)` | The formula. Not executable by `anon` or `authenticated` |
| Trigger `order_items_loose_piece` | Before insert / update. Drafts: recalculated, client values overwritten. Otherwise the stored values stay |
| `app.quote_blockers` | Also refuses a charge that differs from today's rule, and counts it in the total check. Re-running 054 brings back the old one: run 058 again |

## 059: wishlist, demand, view counts

| Object | What it is |
| --- | --- |
| `dealer_wishlists` | `(profile_id, product_id)` primary key, `dealer_org_id`, `created_at`. A login selects only its own rows; no write grant |
| `dealer_set_wishlist(uuid, boolean)` | The only writer. The design must be in the caller's `dealer_products`; 200 per login. Returns `{saved, total}` |
| `list_wishlist_demand(uuid, text, int, int)` | Owner and dealer approvers: all firms. Sales / Manager with `manage_customers`: assigned firms. Everyone else 42501. No price column |
| `product_view_daily` | `(product_id, day, audience)` with `views`; no person or firm. No client grant |
| `bump_product_view(uuid)` | Adds one view; audience comes from the caller's role |

## 060_quotation_fix.sql

Run after 059, as one query. **Run it again after re-running 054** (054 restores the older `app.product_unorderable`). `001` carries the `060:schema` block and `002` the `060:access` block, verbatim. No app change goes with it.

| Object | What it is |
| --- | --- |
| `app.quote_blockers(uuid)` | Executable by `authenticated` (not `public` / `anon`): `finalize_quotation` is `security invoker` and calls it. 054 and 058 had revoked this, so no login could create a quotation; their revoke lines now name `public, anon` only. The `app` schema is not exposed by the Data API |
| `app.product_unorderable(uuid, uuid)` | 054 rules, plus a colour listed in `products.specs.out_of_stock_variants`. Used by the order line trigger and `quote_blockers`. Not executable by clients |
| `customer_followups_created_by_idx`, `customer_followups_visit_idx` | The two missing indexes |

A `security invoker` function in `public` may only call `app.*` helpers that `authenticated` can execute. The check row at the end of 060 expects: quote check runnable by `authenticated` and not by `anon`, 0 blocked invoker functions, 2 indexes, the colour check present.

## 061_permanent_staff_cards.sql

Run after 060, as one query. **Run it again after re-running 002, 014, 015, 045, 052, 053, or 054** (they restore older `get_public_staff_card` or `rotate_id_card_token`). `001` carries the `061:schema` block and `002` the `061:access` block, verbatim.

| Object | What it is |
| --- | --- |
| `public.staff_cards` | Permanent card registry (`token` 48-hex PK, nullable `profile_id`, `status` `ACTIVE`/`PAUSED`/`REVOKED`, `batch_label`, `https://` `redirect_url`, `custom_meta` jsonb, pause/revoke/replacement audit columns). Partial unique index allows at most one live (`ACTIVE`/`PAUSED`) card per profile. Zero direct client access; RLS enabled |
| `app.sync_staff_card_from_profile()` | `after insert or update of id_card_token` trigger keeping `staff_cards` mirrored whenever `profiles.id_card_token` changes outside the card RPCs (`app.staff_card_op = 'rpc'`) |
| `public.staff_card_print_exports` | Audit log for bulk PVC PDF & Designer Pack downloads (`exported_by*`, `export_kind`, `layout`, `card_count`, `included_sensitive`, `employee_codes`, `created_at`). Zero direct client access; RLS enabled |
| `app_settings.allow_media_print_card_details` | Seeded `{"enabled": false}`. Controls whether `list_staff_for_card_print()` returns `doj`, `blood_group`, and `emergency_phone` to non-owner media staff |
| `public.get_public_staff_card(p_token)` | Same 12-column signature as 054 (no `profile_id`), now consulting `staff_cards.status` so `PAUSED` and `REVOKED` tokens immediately resolve as `INACTIVE` (zero personal data) |
| `public.get_staff_card_redirect(p_token)` | Anon-callable helper returning `redirect_url` only when card and profile are both `ACTIVE` and URL starts with `https://` |
| `public.owner_list_staff_cards()`, `owner_set_staff_card_status(...)`, `owner_replace_staff_card(...)`, `owner_restore_staff_card(...)`, `owner_reassign_staff_card(...)`, `owner_update_staff_card_meta(...)`, `owner_list_card_print_exports(int)` | Owner-only (`app.is_admin()`) card lifecycle and export audit RPCs |
| `public.rotate_id_card_token(uuid)` | Restricted to Owner-only (`app.is_admin()`); delegates to `owner_replace_staff_card` so old tokens remain in history |
| `public.list_staff_for_card_print()` | Callable by `app.can_work_staff_photos()`. Excludes `super_admin`, dealers, and prices; returns `work_phone` only when `show_phone_on_card = true`, and `doj`/`blood_group`/`emergency_phone` only for Owner or when `allow_media_print_card_details.enabled = true` |
| `public.log_staff_card_print_export(...)` | Callable by `app.can_work_staff_photos()`. Records export audit rows using `auth.uid()` |

## 062_performance_indexes_and_rpcs.sql

Run after 061, as one query. Idempotent. Needs 048, 055 and 057 on the database. `001` carries the `062:indexes` block and `002` the `062:rpcs` block, verbatim. All 9 RPCs are `security invoker`, `set search_path = ''`, revoked from `public, anon`, granted to `authenticated`, and preserve 100% of RLS, `048` own-record scoping, and `055` dealer rules.

| Object | What it is |
| --- | --- |
| 8 composite / partial indexes | `products_live_created_idx`, `products_live_updated_idx`, `orders_scope_status_updated_idx`, `orders_status_updated_idx`, `customers_created_by_last_visit_idx`, `customers_salesman_last_visit_idx`, `customer_followups_open_due_idx` (`where status = 'OPEN'`), `product_variants_color_lower_idx` (`where is_active`) |
| `public.catalogue_colours(text[], text)` / `dealer_catalogue_colours(text, text)` | Single SQL colour aggregation over `products_public` / `dealer_products` (replaces 5,000 + 10,000-row JS scan and fixes >1,000-row PostgREST truncation) |
| `public.dealer_catalogue_categories(text)` / `dealer_brand_counts()` | Single SQL category and brand counts over `dealer_products` (`055` rules automatic) |
| `public.catalogue_letters(...)` / `dealer_catalogue_letters(...)` | Distinct starting letters (`A–Z` / `'#'`) when no search term is typed |
| `public.order_status_counts(uuid, timestamptz, timestamptz)` | Single-pass status counts replacing 5 head queries (`app.sees_all_sales_data()` + `048` scoping preserved) |
| `public.customer_pill_counts(timestamptz)` | Single-pass `total`, `newThisWeek`, `incomplete` counts replacing 3 head queries. RLS is the gate and the function repeats the `048` own-customer rule (`app.sees_all_sales_data()`, creator, assigned salesperson, `app.my_customer_ids()`) |
| `public.count_products_missing_details()` | Single-pass count of live products missing colour photos, MOQ, packing, or availability over price-free views. A detail counts under its field name in any capitalisation, as `readMissingDetails` does |

## 063_complaint_tasks_alerts_and_dealer_facts.sql

Run after 062, as one query. Idempotent. Run again after 033, 036, 040, 043, 045, 046, 047, 050, 054 or 055. `001` carries the `063:schema` block and `002` the `063:access` block, verbatim.

| Object | What it is |
| --- | --- |
| `app.settle_complaint_tasks` | Closes VIEW tasks unless an OWNER task other than ACCOUNTS is open. Stuck rows are repaired once |
| `app.resolve_complaint_alerts(uuid)` + triggers `dealer_complaints_alerts_follow`, `complaint_tasks_alerts_follow_new`, `complaint_tasks_alerts_follow` | Mark a work alert read once its work is done |
| `app.supersede_notification` + trigger `user_notifications_supersede` | A repeat alert marks the earlier unread one read. Nothing is deleted |
| index `user_notifications_entity_unread_idx` | Unread alerts by record |
| `ops_list_tasks` | Adds `registered_at`, `decided_at`, `approved_by_name`, `open_with`, `service_contacts` (dispatch rows of a repair or spare supply; only Service staff whose phone is on their card). No cost field |
| `ops_recommend_triage` | Returns `changed`, so the warehouse is told once |
| `admin_list_dealers`, `sales_list_my_pending_dealers` | Add `gstin`, `city`, `address` (the salesperson list reads a customer only where the 048 rule allows) |

## 064_product_3d_ar_models.sql

Run after 063, as one query. Idempotent. Run again after 012 or 057. `001` carries the `064:schema` block and `002` the `064:access` block, verbatim. Safe before or after the matching app deploy.

| Object | What it is |
| --- | --- |
| `public.product_extras` | Adds `model_glb_path`, `model_usdz_path` and `model_ar_placement` (`floor` default, or `wall`). Still RLS on, no policies, no client grants |
| `public.product_models_public`, `public.dealer_product_models` | Owner-rights (`security_barrier`) views joined to `products_public` / `dealer_products`, so every dealer rule applies: `product_id` and the three model columns, only rows with a model. Select only for `authenticated`. No price column. The 057 views are unchanged |
| `get_product_extras(uuid)` | Also returns the three model fields, for media rights too |
| `save_product_extras(uuid, jsonb)` | Also accepts them. Paths must be `3d/<uuid>/<name>.glb` / `.usdz`; no `.usdz` without a `.glb` |
| `unreferenced_product_files(text[])` | Also counts the two model paths as in use |
| Bucket `product-files` | Adds `model/gltf-binary`, `model/vnd.usdz+zip` and `application/octet-stream`. Still private, 26214400 bytes. Media rights write under `3d/` too; no dealer policy |

The check row expects: 3 model columns, 2 views with 8 columns, 0 price columns, signed-in reads true, direct writes false, anon access false, 3 functions updated, 1 bucket, 3 write policies with `3d`, 4 storage policies.

## 065_alert_resolution_and_ops_facts.sql

Run after 064, as one query. Idempotent. Run again after re-running 033, 046, 047, 050, 054 or 063. `001` carries the `065:schema` block and `002` the `065:access` block, verbatim. Safe before or after the matching app deploy. Applied on Supabase Cloud (2026-12-24).

| Object | Change |
| --- | --- |
| `public.user_notifications.resolved_at` + `user_notifications_entity_unresolved_idx` | New nullable timestamp (`where resolved_at is null` partial index). Not in `authenticated`'s update column grant (`read_at` only). Finished work alerts are stamped and hidden from the Bell without deleting rows |
| `app.resolve_complaint_alerts(uuid)` | Stamps `resolved_at = now()` alongside `read_at` once the complaint work it asked for is finished (backfilled on existing rows). News alerts for dealers or salespeople stay unresolved |
| `public.get_complaint_counts()` | Adds `to_answer`, matching the Pending complaints queue (approver decisions plus unassigned/own new or checking tickets) |
| `public.ops_list_tasks(text, uuid)` | Adds `recommendation` and published `approver_phone` (`manager`/`sales_staff` with `show_phone_on_card`, never owner) on `ACCOUNTS` tasks only. Still zero prices, costs, office notes or dealer messages |
| `public.ops_my_assigned_pickups()` | Adds `decision` and `contact_name` (still zero pickup codes or amounts) |
| `public.ops_list_returns(uuid)` | Adds `incoming`: approved complaints with open `PICKUP` tasks awaiting collection (no dates) |

The check row expects: `resolved_column_expect_1 = 1`, `finished_alerts_left_expect_0 = 0`, `resolved_but_unread_expect_0 = 0`, `people_can_resolve_expect_false = false`, `functions_updated_expect_4 = 4`, `ops_functions_reading_cost_expect_0 = 0`, `closed_doors_open_expect_false = false`, `signed_in_execute_expect_true = true`.

## 066_mcp_read_only_tokens.sql

Run after 065, as one query. Idempotent. Run again after re-running 002, 003, 008-011, 013, 014, 018, 020-022, 025-031 or any file with `grant execute on all functions in schema app to authenticated`. `001` carries the `066:schema` block and `002` the `066:access` block, verbatim. Safe before or after the matching app deploy.

| Object | What it is |
| --- | --- |
| `public.mcp_access_tokens` | Access keys for AI assistants: `label`, `scope` (`catalogue_stock` / `owner_briefing`), `token_prefix`, `token_hash` (SHA-256; the key itself is never stored), `created_by`, `created_at`, `last_used_at`, `revoked_at`, `revoked_by` |
| Its access | RLS on. Policies for the owner only: select, insert, and an update that can only revoke. `token_hash` is not selectable by anyone signed in. No delete. The service role has no table grant and works through the functions |
| `public.products.visual_tags` | Optional words about how a product looks (500 characters). Added at the end of `products_public` |
| `app.mcp_scope`, `app.mcp_require` | The scope of a live key (its creator must still be an active owner); raise `28000` for a bad key and `42501` for the wrong scope |
| `app.mcp_spec`, `app.mcp_availability`, `app.mcp_product` | One spec value, the stock status in use, and one product with no price column |
| `mcp_verify_token`, `mcp_touch_token` | Look up a key by its hash; stamp `last_used_at` at most every 5 minutes (the only function that writes) |
| `mcp_catalogue_taxonomy`, `mcp_catalogue_search`, `mcp_catalogue_products` | Any key: counts, search, product details |
| `mcp_sales_briefing`, `mcp_pending_summary`, `mcp_complaints_summary`, `mcp_demand_summary` | `owner_briefing` keys only. Counts and short lists: no price, phone, GSTIN, address or customer |

All nine `mcp_*` functions are executable by the service role only.

The check row expects: `visual_tags_in_view_expect_1 = 1`, `price_columns_in_view_expect_0 = 0`, `keys_rls_on_expect_true = true`, `key_policies_expect_insert_select_update = INSERT,SELECT,UPDATE`, `hash_or_delete_open_expect_false = false`, `server_functions_expect_9 = 9`, `functions_open_to_people_expect_0 = 0`, `functions_reading_prices_or_contacts_expect_0 = 0`, `functions_that_can_write_expect_1 = 1`.

## 067_ai_access_requests_and_audit.sql

Run after 066, as one query, **before** deploying the matching app. Idempotent. Run again after re-running 066 or any file 066 lists. `001` carries the `067:schema` block and `002` the `067:access` block, verbatim.

| Object | What it is |
| --- | --- |
| `public.ai_access_requests` | A manager's request: `requester_id`, `requested_scope` (`catalogue_stock` / `manager_briefing`), `note`, `status` (`pending`, `approved`, `declined`, `claimed`, `revoked`), who decided, when and why. One open request per person. RLS: a person inserts and reads their own; the owner reads all and decides |
| `public.ai_activity_logs` | What each key asked for: person, channel, tool, cleaned summary, number of results, outcome, time. Append-only; only the owner reads it |
| `public.ai_oauth_codes` | One-time codes for the ChatGPT sign-in: hash only, 5 minutes, used once. No policy and no grant |
| `public.mcp_access_tokens` | Gains `assigned_to` (empty = an owner's own key), `request_id`, `client_channel` (`mcp` / `chatgpt`) and the scope `manager_briefing` |
| `app.ai_access_allows`, `app.can_request_ai_access` | Who may hold which scope: a manager, or `ops_staff` with `ops_warehouse`; a briefing only with `manage_customers`. Checked again on every call |
| `app.mcp_scope`, `app.mcp_require` | Replaced: a manager's key stops when their role, switches, account or approval no longer allow it |
| Triggers on requests and keys | A request moves only pending → approved / declined and approved → revoked; revoking a manager's key ends the request and its other keys |
| `grant_ai_access`, `claim_approved_ai_request`, `my_ai_access`, `ai_oauth_issue_code` | For signed-in people; each checks the caller itself |
| `ai_oauth_exchange`, `mcp_log_activity`, `mcp_catalogue_health` | Service role only |
| `app.mcp_product`, `mcp_catalogue_search`, `mcp_sales_briefing`, `mcp_pending_summary`, `mcp_demand_summary` | Replaced: second photo and photo count, several categories in one search, brand and category figures, a manager's view without staff requests. Same signatures, still price-free |

The check row expects: `tables_with_rls_expect_3 = 3`, `policies_expect_… = ai_access_requests:INSERT,ai_access_requests:SELECT,ai_access_requests:UPDATE,ai_activity_logs:SELECT`, `anything_left_open_expect_false = false`, `server_functions_expect_11 = 11`, and 0 in the last four columns.

## 068_promotions_catalogue_and_stock.sql

Run after 067, as one query. Idempotent. Run again after re-running 002, 003, 007, 008, 031, 032, 054, 055, 058, 062, or 066. `001` carries the `068:schema` block and `002` the `068:access` block, verbatim. Does **not** alter `brand_pool` or `brand_view`.

| Object | What it is |
| --- | --- |
| `public.products.is_promo`, `promo_display_floor` | Boolean flags (`is_promo default false`, `promo_display_floor default true`) + partial indexes `products_is_promo_idx` & `products_promo_live_idx` |
| `public.product_variants.promo_stock` | Nullable non-negative integer (`check (promo_stock is null or promo_stock >= 0)`) + partial index `product_variants_promo_stock_idx`; ignored for non-promo products |
| `public.order_items.promo_reserved_qty` | Non-negative integer tracking how many promo pieces this line currently holds (prevents double-deduction and false self-OOS when shelf hits `0`), plus partial index `orders_quotes_open_draft_idx` (`where status = 'DRAFT'`) |
| `public.promo_stock_ledger` | Append-only audit table (`variant_id`, `product_id`, `delta`, `balance_after`, `reason`, `order_id` → `orders_quotes`, `actor_id` → `profiles`, `note`, `created_at`). RLS: readable ONLY by `app.can_manage_promotions()` (`super_admin` and `manager` with `manage_products`); zero direct client writes |
| `public.app_settings` (`'promo_catalogue'`) | Campaign settings JSON: `{ enabled, title, starts_at, ends_at, dealer_visible, show_dealer_promo_count, deduct_on }` |
| `app.can_manage_promotions()` | Private helper returning `true` ONLY for `super_admin` or `role = 'manager' and has_permission('manage_products')` (blocks `sales_staff`, `marketing_staff`, `ops_staff`, managers without `manage_products`, and dealers). Enforced on `reserve_promo_stock` (`MANUAL_ADJUST`/`BULK_IMPORT`), `admin_set_promo_product`, `admin_set_promo_settings`, `admin_promo_ledger`, and `promo_stock_ledger_admin_select` |
| `public.promo_in_draft_counts(p_product_id)` | Price-free `SECURITY DEFINER` RPC returning `(variant_id, product_id, in_draft_qty)` across open `DRAFT` quotations for `app.is_internal()` ONLY (dealers & `anon` get 0 rows; zero prices/customers/orders exposed) |
| `app.apply_promo_stock` / `public.reserve_promo_stock` | Row-locked (`SELECT ... FOR UPDATE`) atomic stock delta + ledger insert; no-op for non-promo products; raises `PROMO_SOLD_OUT` / `PROMO_INSUFFICIENT_STOCK:<rem>` on oversell |
| `public.admin_set_promo_product` | Atomic toggle of `is_promo`/`promo_display_floor` + per-variant `promo_stock` updates (consistent `ORDER BY id FOR UPDATE`, clears stale manual OOS specs on positive stock, writes `MANUAL_ADJUST` or `BULK_IMPORT` ledger entries) |
| `public.admin_set_promo_settings`, `public.admin_promo_ledger` | Campaign settings writer (Owner-only `show_dealer_promo_count`) and recent ledger reader (`app.can_manage_promotions()`) |
| `order_items_zzz_promo_stock`, `orders_zzz_promo_cancel` | Triggers atomically reserving/updating/restoring promo stock on draft add/qty change/colour swap/delete (including cascade-deleted drafts passing `null` `order_id`) and restoring on `CANCELLED` (locks multiple variants in ascending ID order). `guard_locked_items` allows internal trigger zeroing of `promo_reserved_qty` on cancel only |
| `finalize_quotation`, `app.quote_blockers`, `log_dealer_enquiry` | Reserves any unreserved promo lines on quote finalisation (`deduct_on = 'issued'`), excludes already-reserved qty from blockers, and blocks dealer enquiries exceeding available promo stock without leaking raw counts |
| Catalogue views (`products_public`, `products_mrp`, `product_variants_public`, `dealer_products`, `dealer_variants`) | Append `is_promo` / `promo_display_floor` / `promo_stock` (staff) and dealer-safe `promo_in_stock` + gated `promo_stock_visible` (never raw `promo_stock` on `dealer_variants`). `dealer_products` includes promo rows only while `app.promo_dealer_open()` is true |
| Regular vs. Promo RPCs | Existing `catalogue_categories`, `catalogue_colours`, `catalogue_letters`, `dealer_*` RPCs exclude `is_promo = true`; new `promo_catalogue_*` & `dealer_promo_*` RPCs serve Promotions exclusively (`dealer_promo_*` and `my_dealer_catalogue_shape` auto-hide `0`-stock promo models via `coalesce(promo_in_stock, false)`); `my_dealer_catalogue_shape` includes `promo_open`, `promo_count`, `promo_title`, `promo_starts_at`, `promo_ends_at`, `promo_show_count` |

The check row expects: `product_cols_expect_2 = 2`, `variant_col_expect_1 = 1`, `order_item_col_expect_1 = 1`, `ledger_rls_expect_true = true`, `ledger_direct_write_expect_false = false`, `anon_reads_ledger_expect_false = false`, `dealer_variant_cols_expect_2 = 2`, `dealer_raw_stock_col_expect_0 = 0`, `promo_triggers_expect_2 = 2`, `setting_expect_1 = 1`, `anon_rpcs_expect_false = false`, `apply_engine_open_expect_false = false`, `manage_helper_open_expect_false = false`, `finalize_helper_open_expect_true = true`.
