-- =====================================================================
-- INDFURN Smart Catalogue — 002_rls_policies.sql
-- Idempotent. Run AFTER 001_initial_schema.sql.
--
-- Price isolation model:
--   * public.products (base table, contains dp_price) SELECT needs the view_dp permission;
--       public.product_variants needs view_mrp; public.products_mrp (view, no dp_price) needs view_mrp.
--       Permissions and their hard ceilings live in the Phase A block (also 008_manager_hierarchy_permissions.sql).
--   * public.products_public / public.product_variants_public (views, NO price
--       columns) for every active internal role incl. warehouse_staff.
--   * Dealers (Phase 2) get nothing from the placeholders below: 030 (end of this file) drops products_dealer.
--   * anon has no grants on anything in public.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Schema + function privileges
-- ---------------------------------------------------------------------
grant usage on schema app to authenticated, service_role;
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.next_doc_number(text) from public, anon;
grant execute on function public.next_doc_number(text) to authenticated, service_role;
revoke all on function public.admin_upsert_products(jsonb, boolean) from public, anon;
grant execute on function public.admin_upsert_products(jsonb, boolean) to authenticated, service_role;

-- Nothing in this app is public: strip anon from every table/view/sequence.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;

-- ---------------------------------------------------------------------
-- Enable RLS on all tables
-- ---------------------------------------------------------------------
alter table public.profiles               enable row level security;
alter table public.dealer_orgs            enable row level security;
alter table public.products               enable row level security;
alter table public.product_variants       enable row level security;
alter table public.dealer_catalogue_rules enable row level security;
alter table public.customers              enable row level security;
alter table public.customer_visits        enable row level security;
alter table public.gst_cache              enable row level security;
alter table public.orders_quotes          enable row level security;
alter table public.order_items            enable row level security;
alter table public.payment_links          enable row level security;
alter table public.order_payments         enable row level security;
alter table public.damage_claims          enable row level security;
alter table public.share_logs             enable row level security;
alter table public.app_settings           enable row level security;
alter table public.doc_sequences          enable row level security;   -- no policies: function-only
alter table public.user_passkeys          enable row level security;
alter table public.webauthn_challenges    enable row level security;   -- no policies: service role only

-- ---------------------------------------------------------------------
-- profiles  (inserts/role changes go through the service role only)
-- ---------------------------------------------------------------------
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_select_admin on public.profiles;
create policy profiles_select_admin on public.profiles for select to authenticated
  using ((select app.is_admin()));

drop policy if exists profiles_select_dealer_org on public.profiles;
create policy profiles_select_dealer_org on public.profiles for select to authenticated
  using (dealer_org_id is not null and dealer_org_id = (select app.dealer_org_id()));

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

-- ---------------------------------------------------------------------
-- dealer_orgs
-- ---------------------------------------------------------------------
drop policy if exists dealer_orgs_admin_all on public.dealer_orgs;
create policy dealer_orgs_admin_all on public.dealer_orgs for all to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

drop policy if exists dealer_orgs_member_select on public.dealer_orgs;
create policy dealer_orgs_member_select on public.dealer_orgs for select to authenticated
  using (id = (select app.dealer_org_id()));

drop policy if exists dealer_orgs_owner_update on public.dealer_orgs;
create policy dealer_orgs_owner_update on public.dealer_orgs for update to authenticated
  using (id = (select app.dealer_org_id()) and (select app.role()) = 'dealer_owner')
  with check (id = (select app.dealer_org_id()) and (select app.role()) = 'dealer_owner');

-- ---------------------------------------------------------------------
-- products / product_variants (base tables WITH prices)
-- ---------------------------------------------------------------------

-- Writes (insert / update / delete) need manage_products: Update 3 block at the end of this file (also in 009).

-- ---------------------------------------------------------------------
-- Price-free views for every internal role (warehouse uses ONLY these).
-- security_invoker = false: the view reads the base table as its owner, so the
-- WHERE clause below is the access control. It requires a signed-in, active,
-- approved internal user and only exposes active rows.
-- ---------------------------------------------------------------------
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and (select app.is_internal());

create or replace view public.product_variants_public with (security_invoker = false) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images,
         v.is_hero, v.is_active
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where (select auth.uid()) is not null
     and v.is_active = true
     and p.is_active = true
     and (select app.is_internal());

-- Phase 2: dealer catalogue. Brand pool (+GENERAL) and per-SKU visibility are
-- enforced here; dp_price is NULL unless the caller is the dealer_owner.
create or replace view public.products_dealer with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags,
         case when me.role = 'dealer_owner' then p.dp_price end as dp_price,
         round(case o.default_markup_type
                 when 'PERCENT' then p.dp_price * (1 + coalesce(r.custom_markup_override, o.default_markup_value) / 100)
                 else p.dp_price + coalesce(r.custom_markup_override, o.default_markup_value)
               end, 2) as marked_up_price
    from public.products p
    join public.profiles me on me.id = (select auth.uid())
    join public.dealer_orgs o on o.id = me.dealer_org_id
    left join public.dealer_catalogue_rules r on r.dealer_org_id = o.id and r.product_id = p.id
   where (select auth.uid()) is not null
     and me.role in ('dealer_owner','dealer_staff')
     and me.is_active and me.approval_status = 'APPROVED'
     and p.is_active = true
     and coalesce(r.is_visible, true)
     and (p.brand = 'GENERAL' or o.assigned_brand = 'BOTH' or p.brand::text = o.assigned_brand::text);

revoke all on public.products_public, public.product_variants_public, public.products_dealer from public, anon;
grant select on public.products_public, public.product_variants_public, public.products_dealer to authenticated;

-- ---------------------------------------------------------------------
-- dealer_catalogue_rules (Phase 2)
-- ---------------------------------------------------------------------
drop policy if exists dealer_rules_admin_all on public.dealer_catalogue_rules;
create policy dealer_rules_admin_all on public.dealer_catalogue_rules for all to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
drop policy if exists dealer_rules_owner_select on public.dealer_catalogue_rules;
create policy dealer_rules_owner_select on public.dealer_catalogue_rules for select to authenticated
  using (dealer_org_id = (select app.dealer_org_id()) and (select app.role()) = 'dealer_owner');

-- ---------------------------------------------------------------------
-- customers / customer_visits  (sales + admin only; delete admin only)
-- ---------------------------------------------------------------------
drop policy if exists customers_admin_delete on public.customers;
create policy customers_admin_delete on public.customers for delete to authenticated
  using ((select app.is_admin()));

drop policy if exists visits_admin_delete on public.customer_visits;
create policy visits_admin_delete on public.customer_visits for delete to authenticated
  using ((select app.is_admin()));

-- ---------------------------------------------------------------------
-- gst_cache: server (service role) writes; admin may read for audits.
-- ---------------------------------------------------------------------
drop policy if exists gst_cache_admin_select on public.gst_cache;
create policy gst_cache_admin_select on public.gst_cache for select to authenticated
  using ((select app.is_admin()));

-- ---------------------------------------------------------------------
-- orders_quotes / order_items (locked-PI guard is a trigger in 001)
-- ---------------------------------------------------------------------
drop policy if exists orders_admin_delete on public.orders_quotes;
create policy orders_admin_delete on public.orders_quotes for delete to authenticated
  using ((select app.is_admin()) and status = 'DRAFT');

-- ---------------------------------------------------------------------
-- damage_claims: any internal user logs; admin sees/resolves all.
-- ---------------------------------------------------------------------
drop policy if exists claims_select on public.damage_claims;
create policy claims_select on public.damage_claims for select to authenticated
  using ((select app.is_admin()) or ((select app.is_internal()) and logged_by = (select auth.uid())));
drop policy if exists claims_admin_update on public.damage_claims;
create policy claims_admin_update on public.damage_claims for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
drop policy if exists claims_admin_delete on public.damage_claims;
create policy claims_admin_delete on public.damage_claims for delete to authenticated
  using ((select app.is_admin()));

-- ---------------------------------------------------------------------
-- share_logs (Phase 2)
-- ---------------------------------------------------------------------
drop policy if exists share_logs_dealer_insert on public.share_logs;
create policy share_logs_dealer_insert on public.share_logs for insert to authenticated
  with check (
    dealer_user_id = (select auth.uid())
    and (select app.dealer_org_id()) is not null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.can_share)
  );
drop policy if exists share_logs_select on public.share_logs;
create policy share_logs_select on public.share_logs for select to authenticated
  using (dealer_user_id = (select auth.uid()) or (select app.is_admin()));

-- ---------------------------------------------------------------------
-- app_settings: sales/admin read (bank details, terms); admin writes.
-- ---------------------------------------------------------------------
drop policy if exists settings_sales_select on public.app_settings;
create policy settings_sales_select on public.app_settings for select to authenticated
  using ((select app.is_sales_or_admin()));
drop policy if exists settings_admin_write on public.app_settings;
create policy settings_admin_write on public.app_settings for all to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

-- ---------------------------------------------------------------------
-- Storage policies (buckets created in 001; all private)
-- ---------------------------------------------------------------------
drop policy if exists "product images: internal read" on storage.objects;
create policy "product images: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and ((select app.is_internal()) or (select app.dealer_org_id()) is not null));
-- product-images writes (catalogue editors, products/ and banners/ only): Update 3 block at the end of this file.

drop policy if exists "visiting cards: admin delete" on storage.objects;
create policy "visiting cards: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'visiting-cards' and (select app.is_admin()));

-- claim photo uploads (log_claims, own folder only): Update 3 block at the end of this file.
drop policy if exists "claim photos: read own or admin" on storage.objects;
create policy "claim photos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-photos' and ((select app.is_admin()) or owner_id = (select auth.uid())::text));
drop policy if exists "claim photos: admin delete" on storage.objects;
create policy "claim photos: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'claim-photos' and (select app.is_admin()));

-- ---------------------------------------------------------------------
-- Passkeys: a user reads/removes only their own devices; inserts and challenges are service role only
-- ---------------------------------------------------------------------
revoke all on public.user_passkeys, public.webauthn_challenges from anon, authenticated;
grant select, delete on public.user_passkeys to authenticated;
drop policy if exists passkeys_select_own on public.user_passkeys;
create policy passkeys_select_own on public.user_passkeys for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists passkeys_delete_own on public.user_passkeys;
create policy passkeys_delete_own on public.user_passkeys for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- Milestone 4 (also in 006): visit RPC grants, claims customer link, visiting-card path rule
-- ---------------------------------------------------------------------
revoke all on function public.create_customer_with_visit(jsonb, public.brand_view) from public, anon;
revoke all on function public.start_customer_visit(uuid, public.brand_view) from public, anon;
revoke all on function public.record_visit_interest(uuid, uuid, text[]) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view) to authenticated, service_role;
grant execute on function public.start_customer_visit(uuid, public.brand_view) to authenticated, service_role;
grant execute on function public.record_visit_interest(uuid, uuid, text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Milestone 5 (also in 007): order RPC grants; advances are written only by public.apply_advance (order_payments read policy: Phase A block)
-- ---------------------------------------------------------------------

revoke all on function public.finalize_quotation(uuid) from public, anon;
revoke all on function public.request_stock_check(uuid) from public, anon;
revoke all on function public.reopen_draft(uuid) from public, anon;
revoke all on function public.confirm_stock_verified(uuid, jsonb, jsonb, text) from public, anon;
revoke all on function public.lock_pi(uuid) from public, anon;
revoke all on function public.create_order_revision(uuid) from public, anon;
revoke all on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.finalize_quotation(uuid) to authenticated, service_role;
grant execute on function public.request_stock_check(uuid) to authenticated, service_role;
grant execute on function public.reopen_draft(uuid) to authenticated, service_role;
grant execute on function public.confirm_stock_verified(uuid, jsonb, jsonb, text) to authenticated, service_role;
grant execute on function public.lock_pi(uuid) to authenticated, service_role;
grant execute on function public.create_order_revision(uuid) to authenticated, service_role;
grant execute on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Phase A (also in 008): permission-driven policies, manager team writes, products_mrp view
-- ---------------------------------------------------------------------
-- >>> 008:policies
-- Function privileges (app.* helpers are not exposed through the API schema; policies need EXECUTE).
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated, service_role;

-- profiles: internal staff see internal staff; the owner writes anything; a manager inserts / updates ONLY their own team
drop policy if exists profiles_select_internal on public.profiles;
create policy profiles_select_internal on public.profiles for select to authenticated
  using ((select app.is_internal()) and role::text in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'));

drop policy if exists profiles_insert_admin on public.profiles;
create policy profiles_insert_admin on public.profiles for insert to authenticated
  with check ((select app.is_admin()));

drop policy if exists profiles_insert_manager on public.profiles;
create policy profiles_insert_manager on public.profiles for insert to authenticated
  with check ((select app.is_manager()) and manager_id = (select auth.uid()) and app.is_team_role(role::text));

drop policy if exists profiles_update_manager on public.profiles;
create policy profiles_update_manager on public.profiles for update to authenticated
  using ((select app.is_manager()) and manager_id = (select auth.uid()) and app.is_team_role(role::text))
  with check ((select app.is_manager()) and manager_id = (select auth.uid()) and app.is_team_role(role::text));

-- products / product_variants base tables: dp_price lives in `products`, so it needs view_dp.
drop policy if exists products_select_sales on public.products;
drop policy if exists products_select_dp on public.products;
create policy products_select_dp on public.products for select to authenticated
  using ((select app.has_permission('view_dp')));

drop policy if exists variants_select_sales on public.product_variants;
drop policy if exists variants_select_priced on public.product_variants;
create policy variants_select_priced on public.product_variants for select to authenticated
  using ((select app.has_permission('view_mrp')));

-- MRP-only view: every product column except dp_price, for anyone with view_mrp. Hidden products only for the owner.
create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price, p.gst_rate, p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and (p.is_active or (select app.is_admin()));
revoke all on public.products_mrp from public, anon;
grant select on public.products_mrp to authenticated;

-- customers / visits: read by customer handlers and order handlers (orders show the customer), written by customer handlers
drop policy if exists customers_sales_select on public.customers;
create policy customers_sales_select on public.customers for select to authenticated
  using ((select app.can_manage_customers()) or (select app.can_work_orders()));
drop policy if exists customers_sales_insert on public.customers;
create policy customers_sales_insert on public.customers for insert to authenticated
  with check ((select app.can_manage_customers()));
drop policy if exists customers_sales_update on public.customers;
create policy customers_sales_update on public.customers for update to authenticated
  using ((select app.can_manage_customers())) with check ((select app.can_manage_customers()));

drop policy if exists visits_sales_select on public.customer_visits;
create policy visits_sales_select on public.customer_visits for select to authenticated
  using ((select app.can_manage_customers()) or (select app.can_work_orders()));
drop policy if exists visits_sales_insert on public.customer_visits;
create policy visits_sales_insert on public.customer_visits for insert to authenticated
  with check ((select app.can_manage_customers()));
drop policy if exists visits_sales_update on public.customer_visits;
create policy visits_sales_update on public.customer_visits for update to authenticated
  using ((select app.can_manage_customers())) with check ((select app.can_manage_customers()));

-- orders / items / payments: order handlers only (rows carry prices, so all of them need view_mrp)
drop policy if exists orders_sales_select on public.orders_quotes;
create policy orders_sales_select on public.orders_quotes for select to authenticated
  using ((select app.can_work_orders()));
drop policy if exists orders_sales_insert on public.orders_quotes;
create policy orders_sales_insert on public.orders_quotes for insert to authenticated
  with check ((select app.has_permission('create_orders')));
drop policy if exists orders_sales_update on public.orders_quotes;
create policy orders_sales_update on public.orders_quotes for update to authenticated
  using ((select app.can_work_orders())) with check ((select app.can_work_orders()));

drop policy if exists items_sales_select on public.order_items;
create policy items_sales_select on public.order_items for select to authenticated
  using ((select app.can_work_orders()));
drop policy if exists items_sales_insert on public.order_items;
create policy items_sales_insert on public.order_items for insert to authenticated
  with check ((select app.has_permission('create_orders')));
drop policy if exists items_sales_update on public.order_items;
create policy items_sales_update on public.order_items for update to authenticated
  using ((select app.can_work_orders())) with check ((select app.can_work_orders()));
drop policy if exists items_sales_delete on public.order_items;
create policy items_sales_delete on public.order_items for delete to authenticated
  using ((select app.has_permission('create_orders')));

drop policy if exists payment_links_sales_select on public.payment_links;
create policy payment_links_sales_select on public.payment_links for select to authenticated
  using ((select app.can_work_orders()));
drop policy if exists order_payments_sales_select on public.order_payments;
create policy order_payments_sales_select on public.order_payments for select to authenticated
  using ((select app.can_work_orders()));

-- claims: log_claims to file one; linking a customer needs manage_customers
drop policy if exists claims_internal_insert on public.damage_claims;
create policy claims_internal_insert on public.damage_claims for insert to authenticated
  with check (
    (select app.has_permission('log_claims')) and logged_by = (select auth.uid()) and status = 'OPEN'
    and (customer_id is null or (select app.can_manage_customers()))
  );

-- visiting cards: customer handlers only
drop policy if exists "visiting cards: sales read" on storage.objects;
create policy "visiting cards: sales read" on storage.objects for select to authenticated
  using (bucket_id = 'visiting-cards' and (select app.can_manage_customers()));
drop policy if exists "visiting cards: sales insert" on storage.objects;
create policy "visiting cards: sales insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'visiting-cards' and (select app.can_manage_customers())
    and (storage.foldername(name))[1] = 'cards'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
-- <<< 008:policies

-- ---------------------------------------------------------------------
-- Update 3 (also in 009): catalogue editors (manage_products) write products, variants, product images and the Home banner
-- paths; claim videos bucket policies; claim photo uploads need log_claims; typo-tolerant search
-- ---------------------------------------------------------------------
-- >>> 009:access
-- products / product_variants: catalogue editors (manage_products) write them, as only the owner could before.
drop policy if exists products_admin_insert on public.products;
drop policy if exists products_admin_update on public.products;
drop policy if exists products_admin_delete on public.products;
drop policy if exists products_editor_insert on public.products;
create policy products_editor_insert on public.products for insert to authenticated
  with check ((select app.has_permission('manage_products')));
drop policy if exists products_editor_update on public.products;
create policy products_editor_update on public.products for update to authenticated
  using ((select app.has_permission('manage_products'))) with check ((select app.has_permission('manage_products')));
drop policy if exists products_editor_delete on public.products;
create policy products_editor_delete on public.products for delete to authenticated
  using ((select app.has_permission('manage_products')));

drop policy if exists variants_admin_insert on public.product_variants;
drop policy if exists variants_admin_update on public.product_variants;
drop policy if exists variants_admin_delete on public.product_variants;
drop policy if exists variants_editor_insert on public.product_variants;
create policy variants_editor_insert on public.product_variants for insert to authenticated
  with check ((select app.has_permission('manage_products')));
drop policy if exists variants_editor_update on public.product_variants;
create policy variants_editor_update on public.product_variants for update to authenticated
  using ((select app.has_permission('manage_products'))) with check ((select app.has_permission('manage_products')));
drop policy if exists variants_editor_delete on public.product_variants;
create policy variants_editor_delete on public.product_variants for delete to authenticated
  using ((select app.has_permission('manage_products')));

-- product-images bucket: catalogue editors upload, replace and delete product photos (products/...) and Home banners
-- (banners/...). Reading stays as in 002 (every internal role).
drop policy if exists "product images: admin insert" on storage.objects;
drop policy if exists "product images: admin update" on storage.objects;
drop policy if exists "product images: admin delete" on storage.objects;
drop policy if exists "product images: editor insert" on storage.objects;
create policy "product images: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor update" on storage.objects;
create policy "product images: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select app.has_permission('manage_products')))
  with check (
    bucket_id = 'product-images' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor delete" on storage.objects;
create policy "product images: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and (select app.has_permission('manage_products')));

-- app_settings: the Home banner paths are split from the rest. Any internal role reads them (Home), catalogue editors write
-- them. Every other key (company profile, bank details, terms, advance rate) keeps settings_sales_select / settings_admin_write.
drop policy if exists settings_hero_banners_select on public.app_settings;
create policy settings_hero_banners_select on public.app_settings for select to authenticated
  using (key = 'hero_banners' and (select app.is_internal()));
drop policy if exists settings_hero_banners_insert on public.app_settings;
create policy settings_hero_banners_insert on public.app_settings for insert to authenticated
  with check (key = 'hero_banners' and (select app.has_permission('manage_products')));
drop policy if exists settings_hero_banners_update on public.app_settings;
create policy settings_hero_banners_update on public.app_settings for update to authenticated
  using (key = 'hero_banners' and (select app.has_permission('manage_products')))
  with check (key = 'hero_banners' and (select app.has_permission('manage_products')));

-- Claim evidence: photos (claim-photos) and the optional clip (claim-videos) are uploaded only by people who may log claims,
-- only into claims/<own uid>/; read by the uploader and the owner; deleted by the owner only (the server removes abandoned
-- uploads with the service role, and only when no claim references them).
drop policy if exists "claim photos: internal insert" on storage.objects;
create policy "claim photos: internal insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'claim-photos' and (select app.has_permission('log_claims'))
    and (storage.foldername(name))[1] = 'claims'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "claim videos: insert own folder" on storage.objects;
create policy "claim videos: insert own folder" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'claim-videos' and (select app.has_permission('log_claims'))
    and (storage.foldername(name))[1] = 'claims'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "claim videos: read own or admin" on storage.objects;
create policy "claim videos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-videos' and ((select app.is_admin()) or owner_id = (select auth.uid())::text));
drop policy if exists "claim videos: admin delete" on storage.objects;
create policy "claim videos: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'claim-videos' and (select app.is_admin()));

-- Typo-tolerant product search ("Stanly" finds Stanley, "Ambar" finds Amber). Reads the price-free view, so it inherits its
-- internal-only filter and never returns a price. The app calls it only when the plain word search finds nothing.
-- A fixed 0.45 word similarity (pg_trgm's own default is 0.6, which misses one-letter slips in short names: "zebrno" scores
-- 0.57 against "zebrano"). The catalogue is a few hundred products, so scoring every active row is cheap.
create or replace function public.search_products_fuzzy(p_term text, p_limit int default 8)
returns table (id uuid, sku_code text, name text, brand public.brand_pool, score real)
language sql stable security invoker set search_path = '' as $$
  select s.id, s.sku_code, s.name, s.brand, s.score
    from (select p.id, p.sku_code, p.name, p.brand,
                 extensions.word_similarity(lower(btrim(p_term)), p.search_text) as score
            from public.products_public p
           where length(btrim(coalesce(p_term, ''))) >= 3) s
   where s.score >= 0.45
   order by s.score desc, s.name
   limit least(greatest(coalesce(p_limit, 8), 1), 20)
$$;
revoke all on function public.search_products_fuzzy(text, int) from public, anon;
grant execute on function public.search_products_fuzzy(text, int) to authenticated;

-- New app.* helpers (the claim evidence trigger) follow the schema rule: callable by the API roles, never by anon.
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 009:access

-- ---------------------------------------------------------------------
-- Delivered-order claims policies & RPC grants (also in 010)
-- ---------------------------------------------------------------------
-- >>> 010:access
-- Claims visibility:
--   * owner sees all; internal staff see their own logged claims
--   * order handlers (can_work_orders) see order-linked claims (/orders/[id])
--   * customer handlers (can_manage_customers) see customer-linked claims (/customers/[id])
--   * warehouse still only sees claims they personally logged (never another person's or customer tables)
drop policy if exists claims_select on public.damage_claims;
create policy claims_select on public.damage_claims for select to authenticated
  using (
    (select app.is_admin())
    or ((select app.is_internal()) and logged_by = (select auth.uid()))
    or ((select app.can_work_orders()) and order_id is not null)
    or ((select app.can_manage_customers()) and customer_id is not null)
  );

-- Claims insert:
--   * requires log_claims + logged_by = auth.uid() + OPEN status
--   * requires order_id + order_item_id matching a delivered PI order & its customer
drop policy if exists claims_internal_insert on public.damage_claims;
create policy claims_internal_insert on public.damage_claims for insert to authenticated
  with check (
    (select app.has_permission('log_claims'))
    and logged_by = (select auth.uid())
    and status = 'OPEN'
    and order_id is not null
    and order_item_id is not null
    and app.is_delivered_order_customer(order_id, customer_id)
  );

revoke all on function public.mark_order_delivered(uuid) from public, anon;
grant execute on function public.mark_order_delivered(uuid) to authenticated, service_role;
revoke all on function public.list_claimable_orders(uuid, text, text) from public, anon;
grant execute on function public.list_claimable_orders(uuid, text, text) to authenticated, service_role;
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 010:access

-- >>> 011:access
-- Old signatures (006 / 010) go, so PostgREST never sees an ambiguous overload.
drop function if exists public.start_customer_visit(uuid, public.brand_view);
drop function if exists public.create_customer_with_visit(jsonb, public.brand_view);
drop function if exists public.list_claimable_orders(uuid, text, text);

revoke all on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) to authenticated, service_role;
revoke all on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) to authenticated, service_role;
revoke all on function public.handover_customer_visit(uuid, uuid) from public, anon;
grant execute on function public.handover_customer_visit(uuid, uuid) to authenticated, service_role;
revoke all on function public.handover_targets() from public, anon;
grant execute on function public.handover_targets() to authenticated, service_role;
revoke all on function public.search_claimable_orders(uuid, uuid, text, text, text, date, date, timestamptz, uuid, int) from public, anon;
grant execute on function public.search_claimable_orders(uuid, uuid, text, text, text, date, date, timestamptz, uuid, int) to authenticated, service_role;
revoke all on function public.claim_link_labels(uuid[]) from public, anon;
grant execute on function public.claim_link_labels(uuid[]) to authenticated, service_role;

revoke all on public.auth_attempts from public, anon, authenticated;
revoke all on sequence public.auth_attempts_id_seq from public, anon, authenticated;
revoke all on function public.auth_fail(text, text) from public, anon, authenticated;
grant execute on function public.auth_fail(text, text) to service_role;
revoke all on function public.auth_fail_count(text, int) from public, anon, authenticated;
grant execute on function public.auth_fail_count(text, int) to service_role;
revoke all on function public.auth_fail_clear(text) from public, anon, authenticated;
grant execute on function public.auth_fail_clear(text) to service_role;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 011:access

-- >>> 013:access
-- profiles: internal staff (Digital Marketing included) see internal staff
drop policy if exists profiles_select_internal on public.profiles;
create policy profiles_select_internal on public.profiles for select to authenticated
  using ((select app.is_internal()) and role::text in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'));

revoke all on function public.update_product_media(uuid, text, jsonb) from public, anon;
grant execute on function public.update_product_media(uuid, text, jsonb) to authenticated, service_role;
revoke all on function public.update_variant_media(uuid, text[], boolean) from public, anon;
grant execute on function public.update_variant_media(uuid, text[], boolean) to authenticated, service_role;
revoke all on function public.unreferenced_product_images(text[]) from public, anon;
grant execute on function public.unreferenced_product_images(text[]) to authenticated, service_role;

-- product-images (products/, banners/) and hero-videos (banners/): media rights, which manage_products includes.
drop policy if exists "product images: editor insert" on storage.objects;
create policy "product images: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor update" on storage.objects;
create policy "product images: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select app.can_manage_media()))
  with check (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor delete" on storage.objects;
create policy "product images: editor delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "hero videos: editor insert" on storage.objects;
create policy "hero videos: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );
drop policy if exists "hero videos: editor update" on storage.objects;
create policy "hero videos: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'hero-videos' and (select app.can_manage_media()))
  with check (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );
drop policy if exists "hero videos: editor delete" on storage.objects;
create policy "hero videos: editor delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );

-- app_settings: media people write ONLY the hero_banners key, exactly as catalogue editors do.
drop policy if exists settings_hero_banners_insert on public.app_settings;
create policy settings_hero_banners_insert on public.app_settings for insert to authenticated
  with check (key = 'hero_banners' and (select app.can_manage_media()));
drop policy if exists settings_hero_banners_update on public.app_settings;
create policy settings_hero_banners_update on public.app_settings for update to authenticated
  using (key = 'hero_banners' and (select app.can_manage_media()))
  with check (key = 'hero_banners' and (select app.can_manage_media()));

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 013:access

-- >>> 014:access
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('staff-avatars', 'staff-avatars', false, 512000, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Objects are <profile id>/<file>. Writing needs the owner, or a manage_team manager whose direct report that folder is.
create or replace function app.can_manage_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id::text = p_folder
       and (app.role()::text = 'super_admin'
            or (p.manager_id = auth.uid() and app.has_permission('manage_team') and app.is_team_role(p.role::text)))
  )
$$;

drop policy if exists "staff avatars: internal read" on storage.objects;
create policy "staff avatars: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'staff-avatars' and (select app.is_internal()));
drop policy if exists "staff avatars: leader insert" on storage.objects;
create policy "staff avatars: leader insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: leader update" on storage.objects;
create policy "staff avatars: leader update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: leader delete" on storage.objects;
create policy "staff avatars: leader delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));

-- Public ID card check. Exact token only; the owner and unknown tokens give no row; a switched-off or unapproved person
-- gives the status alone, so a card is revoked the moment the account is.
create or replace function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         case when l.live then p.employee_code end,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         case when l.live then p.organisation end,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 014:access

-- >>> 015:access
-- Everyone may keep a photo in their own folder (the 014 leader policies still cover the owner and managers).
drop policy if exists "staff avatars: own insert" on storage.objects;
create policy "staff avatars: own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));
drop policy if exists "staff avatars: own update" on storage.objects;
create policy "staff avatars: own update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()))
  with check (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));
drop policy if exists "staff avatars: own delete" on storage.objects;
create policy "staff avatars: own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));

-- The ONLY way to change your own row: phone, phone opt-in and photo of auth.uid(). Any other key is refused.
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card','avatar_path']) <> '{}'::jsonb then
    raise exception 'Only your phone, photo and card choice can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone              = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    avatar_path        = case when p_change ? 'avatar_path' then p_change->>'avatar_path' else p.avatar_path end,
    -- the owner has no public card
    show_phone_on_card = case when p.role::text = 'super_admin' then false
                              when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                              else p.show_phone_on_card end
   where p.id = v_uid;
end $$;

-- New card link: the old QR stops working at once, the account stays as it is. Owner, or the direct manager.
create or replace function public.rotate_id_card_token(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null or not coalesce(app.can_manage_avatar(p_id::text), false) then
    raise exception 'You cannot renew that card' using errcode = '42501';
  end if;
  update public.profiles set id_card_token = v_token where id = p_id;
  return v_token;
end $$;

revoke all on function public.update_own_card(jsonb) from public, anon;
revoke all on function public.rotate_id_card_token(uuid) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;
grant execute on function public.rotate_id_card_token(uuid) to authenticated;
-- <<< 015:access

-- >>> 016:access
-- Media people may write portraits in any non-owner staff folder. The owner's folder stays with the owner (014 / 015).
create or replace function app.can_media_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can_manage_media() and exists (
    select 1 from public.profiles p
     where p.id::text = p_folder and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
  )
$$;

drop policy if exists "staff avatars: media insert" on storage.objects;
create policy "staff avatars: media insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: media update" on storage.objects;
create policy "staff avatars: media update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: media delete" on storage.objects;
create policy "staff avatars: media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));

revoke all on function app.can_media_avatar(text) from public, anon;
grant execute on function app.can_media_avatar(text) to authenticated, service_role;
revoke all on function public.list_staff_for_media() from public, anon;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
-- <<< 016:access

-- >>> 017:access
-- One write rule for staff-avatars. Replaces the 014 (leader), 015 (own folder) and 016 (media) write policies.
-- Reading stays as in 014 (every internal person).
drop policy if exists "staff avatars: leader insert" on storage.objects;
drop policy if exists "staff avatars: leader update" on storage.objects;
drop policy if exists "staff avatars: leader delete" on storage.objects;
drop policy if exists "staff avatars: own insert" on storage.objects;
drop policy if exists "staff avatars: own update" on storage.objects;
drop policy if exists "staff avatars: own delete" on storage.objects;
drop policy if exists "staff avatars: media insert" on storage.objects;
drop policy if exists "staff avatars: media update" on storage.objects;
drop policy if exists "staff avatars: media delete" on storage.objects;

drop policy if exists "staff avatars: editor insert" on storage.objects;
create policy "staff avatars: editor insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor update" on storage.objects;
create policy "staff avatars: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor delete" on storage.objects;
create policy "staff avatars: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
-- <<< 017:access

-- >>> 018:access
-- staff_requests: read your own submissions, the ones naming you, or (owner) all. Writes only through the functions above.
alter table public.staff_requests enable row level security;
revoke all on public.staff_requests from public, anon, authenticated;
grant select on public.staff_requests to authenticated;
grant all on public.staff_requests to service_role;
drop policy if exists staff_requests_select on public.staff_requests;
create policy staff_requests_select on public.staff_requests for select to authenticated
  using (
    (select app.is_admin())
    or ((select app.is_internal()) and submitted_by = (select auth.uid()))
    or ((select app.is_manager()) and target_manager_id = (select auth.uid()))
  );

-- Catalogue isolation: only published, active products leave these views.
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

create or replace view public.product_variants_public with (security_invoker = false) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images,
         v.is_hero, v.is_active
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where (select auth.uid()) is not null
     and v.is_active = true
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

create or replace view public.products_dealer with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags,
         case when me.role = 'dealer_owner' then p.dp_price end as dp_price,
         round(case o.default_markup_type
                 when 'PERCENT' then p.dp_price * (1 + coalesce(r.custom_markup_override, o.default_markup_value) / 100)
                 else p.dp_price + coalesce(r.custom_markup_override, o.default_markup_value)
               end, 2) as marked_up_price
    from public.products p
    join public.profiles me on me.id = (select auth.uid())
    join public.dealer_orgs o on o.id = me.dealer_org_id
    left join public.dealer_catalogue_rules r on r.dealer_org_id = o.id and r.product_id = p.id
   where (select auth.uid()) is not null
     and me.role in ('dealer_owner','dealer_staff')
     and me.is_active and me.approval_status = 'APPROVED'
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and coalesce(r.is_visible, true)
     and (p.brand = 'GENERAL' or o.assigned_brand = 'BOTH' or p.brand::text = o.assigned_brand::text);

create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price, p.gst_rate, p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and p.is_active = true
     and p.publish_status = 'PUBLISHED';

revoke all on public.products_public, public.product_variants_public, public.products_dealer, public.products_mrp from public, anon;
grant select on public.products_public, public.product_variants_public, public.products_dealer, public.products_mrp to authenticated;

-- staff-avatars writes: one rule (app.can_edit_avatar). Every older write policy goes.
drop policy if exists "staff avatars: leader insert" on storage.objects;
drop policy if exists "staff avatars: leader update" on storage.objects;
drop policy if exists "staff avatars: leader delete" on storage.objects;
drop policy if exists "staff avatars: own insert" on storage.objects;
drop policy if exists "staff avatars: own update" on storage.objects;
drop policy if exists "staff avatars: own delete" on storage.objects;
drop policy if exists "staff avatars: media insert" on storage.objects;
drop policy if exists "staff avatars: media update" on storage.objects;
drop policy if exists "staff avatars: media delete" on storage.objects;
drop policy if exists "staff avatars: editor insert" on storage.objects;
create policy "staff avatars: editor insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor update" on storage.objects;
create policy "staff avatars: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor delete" on storage.objects;
create policy "staff avatars: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

revoke all on function public.update_own_card(jsonb) from public, anon;
revoke all on function public.list_staff_for_media() from public, anon;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
revoke all on function public.admin_upsert_products(jsonb, boolean) from public, anon;
revoke all on function public.create_product_draft(jsonb) from public, anon;
revoke all on function public.update_product_details(uuid, jsonb) from public, anon;
revoke all on function public.list_products_for_media(boolean) from public, anon;
revoke all on function public.get_product_for_media(uuid) from public, anon;
revoke all on function public.confirm_product_media(uuid) from public, anon;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
revoke all on function public.list_active_managers() from public, anon;
revoke all on function public.submit_staff_request(jsonb) from public, anon;
revoke all on function public.reject_staff_request(uuid, text) from public, anon;
revoke all on function public.complete_staff_request(uuid, uuid) from public, anon;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;
grant execute on function public.list_staff_for_media() to authenticated;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
grant execute on function public.admin_upsert_products(jsonb, boolean) to authenticated, service_role;
grant execute on function public.create_product_draft(jsonb) to authenticated;
grant execute on function public.update_product_details(uuid, jsonb) to authenticated;
grant execute on function public.list_products_for_media(boolean) to authenticated;
grant execute on function public.get_product_for_media(uuid) to authenticated;
grant execute on function public.confirm_product_media(uuid) to authenticated;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
grant execute on function public.list_active_managers() to authenticated;
grant execute on function public.submit_staff_request(jsonb) to authenticated;
grant execute on function public.reject_staff_request(uuid, text) to authenticated;
grant execute on function public.complete_staff_request(uuid, uuid) to authenticated;
grant execute on function public.get_pending_verification_counts() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 018:access

-- >>> 020:access
alter table public.customer_followups enable row level security;
revoke all on public.customer_followups from public, anon;
grant select, insert, update, delete on public.customer_followups to authenticated, service_role;

drop policy if exists followups_select on public.customer_followups;
create policy followups_select on public.customer_followups for select to authenticated
  using ((select app.can_access_followup(assigned_to)));

drop policy if exists followups_insert on public.customer_followups;
create policy followups_insert on public.customer_followups for insert to authenticated
  with check ((select app.can_access_followup(assigned_to)) and (created_by is null or created_by = (select auth.uid())));

drop policy if exists followups_update on public.customer_followups;
create policy followups_update on public.customer_followups for update to authenticated
  using ((select app.can_access_followup(assigned_to)))
  with check ((select app.can_access_followup(assigned_to)));

drop policy if exists followups_delete on public.customer_followups;
create policy followups_delete on public.customer_followups for delete to authenticated
  using ((select app.is_admin()));

revoke all on function public.get_daily_pulse() from public, anon;
grant execute on function public.get_daily_pulse() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 020:access

-- >>> 021:access
alter table public.despatch_passes enable row level security;
revoke all on public.despatch_passes from public, anon, authenticated;
grant all on public.despatch_passes to service_role;

alter table public.gate_vehicle_logs enable row level security;
revoke all on public.gate_vehicle_logs from public, anon;
grant select, insert, update, delete on public.gate_vehicle_logs to authenticated, service_role;

drop policy if exists gate_logs_select on public.gate_vehicle_logs;
create policy gate_logs_select on public.gate_vehicle_logs for select to authenticated
  using (
    (select app.is_admin())
    or (select app.has_permission('gate_security'))
    or (select app.has_permission('manage_despatch'))
  );

drop policy if exists gate_logs_insert on public.gate_vehicle_logs;
create policy gate_logs_insert on public.gate_vehicle_logs for insert to authenticated
  with check (
    ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and logged_by = (select auth.uid())
  );

drop policy if exists gate_logs_admin_update on public.gate_vehicle_logs;
create policy gate_logs_admin_update on public.gate_vehicle_logs for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

drop policy if exists gate_logs_admin_delete on public.gate_vehicle_logs;
create policy gate_logs_admin_delete on public.gate_vehicle_logs for delete to authenticated
  using ((select app.is_admin()));

drop policy if exists "gate photos: read" on storage.objects;
create policy "gate photos: read" on storage.objects for select to authenticated
  using (
    bucket_id = 'gate-photos'
    and (
      (select app.is_admin())
      or (select app.has_permission('gate_security'))
      or (select app.has_permission('manage_despatch'))
    )
  );

drop policy if exists "gate photos: insert" on storage.objects;
create policy "gate photos: insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "gate photos: update" on storage.objects;
create policy "gate photos: update" on storage.objects for update to authenticated
  using (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "gate photos: delete" on storage.objects;
create policy "gate photos: delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'gate-photos'
    and (
      (select app.is_admin())
      or ((select app.has_permission('gate_security')) and (storage.foldername(name))[1] = (select auth.uid())::text)
    )
  );

drop policy if exists customers_verify_select on public.customers;
create policy customers_verify_select on public.customers for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists orders_verify_select on public.orders_quotes;
create policy orders_verify_select on public.orders_quotes for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists items_verify_select on public.order_items;
create policy items_verify_select on public.order_items for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists payment_links_verify_select on public.payment_links;
create policy payment_links_verify_select on public.payment_links for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists order_payments_verify_select on public.order_payments;
create policy order_payments_verify_select on public.order_payments for select to authenticated
  using ((select app.has_permission('verify_payments')));

revoke all on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) to authenticated, service_role;

revoke all on function public.verify_order_payment(uuid, text, text) from public, anon;
grant execute on function public.verify_order_payment(uuid, text, text) to authenticated;

revoke all on function public.list_warehouse_despatches() from public, anon;
grant execute on function public.list_warehouse_despatches() to authenticated;

revoke all on function public.update_warehouse_despatch(uuid, jsonb, text, text, text, text, boolean) from public, anon;
grant execute on function public.update_warehouse_despatch(uuid, jsonb, text, text, text, text, boolean) to authenticated;

revoke all on function public.lookup_gate_pass_by_token(text) from public, anon;
grant execute on function public.lookup_gate_pass_by_token(text) to authenticated;

revoke all on function public.confirm_gate_despatch_exit(text, text, text, text) from public, anon;
grant execute on function public.confirm_gate_despatch_exit(text, text, text, text) to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 021:access

-- >>> 022:access
-- Reaffirm staff-avatars policies using updated app.can_edit_avatar(folder).
drop policy if exists "staff avatars: editor insert" on storage.objects;
create policy "staff avatars: editor insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

drop policy if exists "staff avatars: editor update" on storage.objects;
create policy "staff avatars: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

drop policy if exists "staff avatars: editor delete" on storage.objects;
create policy "staff avatars: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;

revoke all on function public.list_staff_for_media() from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;

revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 022:access

-- >>> 023:access
revoke all on function app.can_work_staff_photos() from public, anon;
grant execute on function app.can_work_staff_photos() to authenticated, service_role;
revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;
revoke all on function public.list_staff_for_media() from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 023:access

-- >>> 025:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function public.create_order_revision(uuid) from public, anon;
grant execute on function public.create_order_revision(uuid) to authenticated, service_role;
revoke all on function public.request_discount_approval(uuid, text) from public, anon;
grant execute on function public.request_discount_approval(uuid, text) to authenticated;
revoke all on function public.review_discount_approval(uuid, text, text, numeric) from public, anon;
grant execute on function public.review_discount_approval(uuid, text, text, numeric) to authenticated;
revoke all on function public.list_discount_approvals() from public, anon;
grant execute on function public.list_discount_approvals() to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 025:access

-- >>> 026:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

-- Stock pings: no policy on purpose. Only the functions below read or write them.
alter table public.stock_checks enable row level security;
revoke all on table public.stock_checks from anon, authenticated;

-- Price audit: the owner reads. There is no insert, update or delete policy on purpose (append-only).
alter table public.price_audit_logs enable row level security;
revoke all on table public.price_audit_logs from anon, authenticated;
revoke all on sequence public.price_audit_logs_id_seq from anon, authenticated;
grant select on table public.price_audit_logs to authenticated;
drop policy if exists price_audit_logs_owner_read on public.price_audit_logs;
create policy price_audit_logs_owner_read on public.price_audit_logs
  for select to authenticated using ((select app.is_admin()));

revoke all on function public.request_stock_check(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.request_stock_check(uuid, uuid, int, text, text) to authenticated;
revoke all on function public.list_stock_checks() from public, anon;
grant execute on function public.list_stock_checks() to authenticated;
revoke all on function public.get_stock_check(uuid) from public, anon;
grant execute on function public.get_stock_check(uuid) to authenticated;
revoke all on function public.respond_stock_check(uuid, text, int, text) from public, anon;
grant execute on function public.respond_stock_check(uuid, text, int, text) to authenticated;
revoke all on function public.log_price_audit(text, uuid, text, uuid, text) from public, anon;
grant execute on function public.log_price_audit(text, uuid, text, uuid, text) to authenticated;
revoke all on function public.get_expo_scoreboard(date) from public, anon;
grant execute on function public.get_expo_scoreboard(date) to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 026:access

-- >>> 027:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.send_order_to_warehouse(uuid, text) from public, anon;
grant execute on function public.send_order_to_warehouse(uuid, text) to authenticated;
revoke all on function public.get_order_despatch_status(uuid) from public, anon;
grant execute on function public.get_order_despatch_status(uuid) to authenticated;
-- <<< 027:access

-- >>> 028:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.submit_staff_request(jsonb) from public, anon;
grant execute on function public.submit_staff_request(jsonb) to authenticated;

-- Freeze the retired ERP functions: every overload, found by name. Nothing is dropped, so the records stay readable
-- to the database owner and a later phase can bring them back.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'request_stock_check','confirm_stock_verified','lock_pi','apply_advance','verify_order_payment',
         'send_order_to_warehouse','get_order_despatch_status','list_warehouse_despatches','update_warehouse_despatch',
         'lookup_gate_pass_by_token','confirm_gate_despatch_exit','list_stock_checks','get_stock_check','respond_stock_check',
         'mark_order_delivered','search_claimable_orders'
       )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.signature);
  end loop;
end $$;
-- <<< 028:access

-- >>> 029:access
-- ---------------------------------------------------------------------
-- Device tables: closed to the Data API. The service role (sign-in flow, pairing, break-glass script) reads and writes.
-- ---------------------------------------------------------------------
alter table public.staff_devices         enable row level security;
alter table public.staff_device_settings enable row level security;
alter table public.auth_device_sessions  enable row level security;
alter table public.device_block_events   enable row level security;
alter table public.device_pairing_codes  enable row level security;

revoke all on public.staff_devices, public.staff_device_settings, public.auth_device_sessions,
              public.device_block_events, public.device_pairing_codes from anon, authenticated;
grant select, insert, update, delete on public.staff_devices, public.staff_device_settings, public.auth_device_sessions,
              public.device_block_events, public.device_pairing_codes to service_role;
revoke all on sequence public.device_block_events_id_seq from anon, authenticated;
grant usage, select on sequence public.device_block_events_id_seq to service_role;

-- app_settings.device_lock is written only by admin_set_device_lock_mode (so the self-lockout guard cannot be skipped).
drop policy if exists settings_device_lock_no_insert on public.app_settings;
create policy settings_device_lock_no_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'device_lock');
drop policy if exists settings_device_lock_no_update on public.app_settings;
create policy settings_device_lock_no_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'device_lock') with check (key <> 'device_lock');
drop policy if exists settings_device_lock_no_delete on public.app_settings;
create policy settings_device_lock_no_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'device_lock');

-- ---------------------------------------------------------------------
-- Policies and views that read auth.uid() without going through app.role() / app.has_permission()
-- ---------------------------------------------------------------------
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()) and (select app.session_ok()));

drop policy if exists passkeys_select_own on public.user_passkeys;
create policy passkeys_select_own on public.user_passkeys for select to authenticated
  using (user_id = (select auth.uid()) and (select app.session_ok()));
drop policy if exists passkeys_delete_own on public.user_passkeys;
create policy passkeys_delete_own on public.user_passkeys for delete to authenticated
  using (user_id = (select auth.uid()) and (select app.session_ok()));

drop policy if exists share_logs_dealer_insert on public.share_logs;
create policy share_logs_dealer_insert on public.share_logs for insert to authenticated
  with check (
    dealer_user_id = (select auth.uid())
    and (select app.dealer_org_id()) is not null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.can_share)
  );
drop policy if exists share_logs_select on public.share_logs;
create policy share_logs_select on public.share_logs for select to authenticated
  using ((dealer_user_id = (select auth.uid()) and (select app.session_ok())) or (select app.is_admin()));

drop policy if exists "claim photos: read own or admin" on storage.objects;
create policy "claim photos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-photos' and ((select app.is_admin()) or (owner_id = (select auth.uid())::text and (select app.session_ok()))));
drop policy if exists "claim videos: read own or admin" on storage.objects;
create policy "claim videos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-videos' and ((select app.is_admin()) or (owner_id = (select auth.uid())::text and (select app.session_ok()))));

-- 018 body plus the session check.
create or replace view public.products_dealer with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags,
         case when me.role = 'dealer_owner' then p.dp_price end as dp_price,
         round(case o.default_markup_type
                 when 'PERCENT' then p.dp_price * (1 + coalesce(r.custom_markup_override, o.default_markup_value) / 100)
                 else p.dp_price + coalesce(r.custom_markup_override, o.default_markup_value)
               end, 2) as marked_up_price
    from public.products p
    join public.profiles me on me.id = (select auth.uid())
    join public.dealer_orgs o on o.id = me.dealer_org_id
    left join public.dealer_catalogue_rules r on r.dealer_org_id = o.id and r.product_id = p.id
   where (select auth.uid()) is not null
     and (select app.session_ok())
     and me.role in ('dealer_owner','dealer_staff')
     and me.is_active and me.approval_status = 'APPROVED'
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and coalesce(r.is_visible, true)
     and (p.brand = 'GENERAL' or o.assigned_brand = 'BOTH' or p.brand::text = o.assigned_brand::text);

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated, service_role;
revoke all on function public.my_device_status(text) from public, anon;
grant execute on function public.my_device_status(text) to authenticated;
revoke all on function public.admin_list_staff_devices() from public, anon;
grant execute on function public.admin_list_staff_devices() to authenticated;
revoke all on function public.admin_list_device_blocks(int) from public, anon;
grant execute on function public.admin_list_device_blocks(int) to authenticated;
revoke all on function public.admin_reset_staff_device(uuid) from public, anon;
grant execute on function public.admin_reset_staff_device(uuid) to authenticated;
revoke all on function public.admin_set_device_lock(uuid, boolean) from public, anon;
grant execute on function public.admin_set_device_lock(uuid, boolean) to authenticated;
revoke all on function public.admin_create_pairing_code(text, text) from public, anon;
grant execute on function public.admin_create_pairing_code(text, text) to authenticated;
revoke all on function public.admin_revoke_shared_device(uuid) from public, anon;
grant execute on function public.admin_revoke_shared_device(uuid) to authenticated;
revoke all on function public.admin_set_device_lock_mode(text) from public, anon;
grant execute on function public.admin_set_device_lock_mode(text) to authenticated;
revoke all on function public.admin_sign_out_everyone() from public, anon;
grant execute on function public.admin_sign_out_everyone() to authenticated;
-- <<< 029:access

-- >>> 030:access
-- ---------------------------------------------------------------------
-- Placeholder leaks from 001 / 002, closed
-- ---------------------------------------------------------------------
-- Returned raw dp_price to every dealer owner, and a marked-up price computed from it.
drop view if exists public.products_dealer;
-- Let a dealer owner rewrite their own firm's row (brand pool, markup). All dealer writes are functions now.
drop policy if exists dealer_orgs_owner_update on public.dealer_orgs;
-- Replaced by my_dealer_context(), which returns only safe fields.
drop policy if exists dealer_orgs_member_select on public.dealer_orgs;
-- Let a dealer list and sign every brand's photos through the Storage API. Dealer photos are signed on the server.
drop policy if exists "product images: internal read" on storage.objects;
create policy "product images: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and (select app.is_internal()));

alter table public.dealer_invites enable row level security;
revoke all on public.dealer_invites from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_invites to service_role;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function app.next_internal_number(text, int) from authenticated;

revoke all on function public.my_device_status(text) from public, anon;
grant execute on function public.my_device_status(text) to authenticated;

-- Registration happens before anyone is signed in: the app server only.
revoke all on function public.dealer_invite_check(text, text, text) from public, anon, authenticated;
grant execute on function public.dealer_invite_check(text, text, text) to service_role;
revoke all on function public.dealer_reserve_code() from public, anon, authenticated;
grant execute on function public.dealer_reserve_code() to service_role;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;

revoke all on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int) from public, anon;
grant execute on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int) to authenticated;
revoke all on function public.admin_set_dealer_status(uuid, text) from public, anon;
grant execute on function public.admin_set_dealer_status(uuid, text) to authenticated;
revoke all on function public.admin_reset_dealer_device(uuid) from public, anon;
grant execute on function public.admin_reset_dealer_device(uuid) to authenticated;
revoke all on function public.dealer_accept_terms(int) from public, anon;
grant execute on function public.dealer_accept_terms(int) to authenticated;
revoke all on function public.my_dealer_context() from public, anon;
grant execute on function public.my_dealer_context() to authenticated;
-- <<< 030:access

-- >>> 031:access
-- ---------------------------------------------------------------------
-- Closed pricing table
-- ---------------------------------------------------------------------
alter table public.dealer_pricing enable row level security;
revoke all on public.dealer_pricing from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_pricing to service_role;

-- A 002 placeholder: it let a dealer owner read custom_markup_override.
drop policy if exists dealer_rules_owner_select on public.dealer_catalogue_rules;

-- ---------------------------------------------------------------------
-- The only product reads a dealer has. The WHERE clause is the access check: usable dealer login, ACTIVE firm,
-- registered session (app.dealer_price_rule), published active product, an assigned brand, not hidden for the firm.
-- price is null for NO_PRICE. No dp, mrp, markup, delta or tax-rate column exists here.
-- ---------------------------------------------------------------------
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

-- Read only: default privileges would otherwise leave write access on a view that bypasses RLS.
revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function app.next_internal_number(text, int) from authenticated;

revoke all on function public.dealer_reserve_staff_code(uuid) from public, anon, authenticated;
grant execute on function public.dealer_reserve_staff_code(uuid) to service_role;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;

revoke all on function public.admin_set_dealer_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.admin_set_dealer_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.admin_decide_seat_request(uuid, boolean, int) from public, anon;
grant execute on function public.admin_decide_seat_request(uuid, boolean, int) to authenticated;
revoke all on function public.admin_set_dealer_person_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_dealer_person_active(uuid, boolean) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.dealer_list_team() from public, anon;
grant execute on function public.dealer_list_team() to authenticated;
revoke all on function public.dealer_invite_staff(text, text, text, text, int) from public, anon;
grant execute on function public.dealer_invite_staff(text, text, text, text, int) to authenticated;
revoke all on function public.dealer_decide_staff(uuid, boolean) from public, anon;
grant execute on function public.dealer_decide_staff(uuid, boolean) to authenticated;
revoke all on function public.dealer_set_staff_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.dealer_set_staff_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.dealer_set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.dealer_set_staff_active(uuid, boolean) to authenticated;
revoke all on function public.dealer_reset_staff_device(uuid, text, text, int) from public, anon;
grant execute on function public.dealer_reset_staff_device(uuid, text, text, int) to authenticated;
revoke all on function public.dealer_request_seats(int) from public, anon;
grant execute on function public.dealer_request_seats(int) to authenticated;
-- <<< 031:access

-- >>> 032:access
-- ---------------------------------------------------------------------
-- Enquiries and lookbook shares: written only by the two functions above.
-- ---------------------------------------------------------------------
alter table public.dealer_enquiries enable row level security;
revoke all on public.dealer_enquiries from public, anon, authenticated;
grant select on public.dealer_enquiries to authenticated;
grant select, insert, update, delete on public.dealer_enquiries to service_role;

drop policy if exists dealer_enquiries_internal_select on public.dealer_enquiries;
create policy dealer_enquiries_internal_select on public.dealer_enquiries for select to authenticated using (
  app.session_ok() and (
    app.can_approve_dealers()
    or exists (select 1 from public.dealer_orgs o
                where o.id = dealer_enquiries.dealer_org_id and o.salesperson_id = (select auth.uid()))
  )
);

alter table public.lookbook_shares enable row level security;
revoke all on public.lookbook_shares from public, anon, authenticated;
grant select on public.lookbook_shares to authenticated;
grant select, insert, update, delete on public.lookbook_shares to service_role;

drop policy if exists lookbook_shares_select on public.lookbook_shares;
create policy lookbook_shares_select on public.lookbook_shares for select to authenticated using (
  app.session_ok() and (app.role()::text = 'super_admin' or prepared_by = (select auth.uid()))
);

-- ---------------------------------------------------------------------
-- Older security fix: these views run with their owner's rights and Postgres lets a simple view be written through, so
-- a login without manage_products could insert, update or delete products here. Read only, for everyone.
-- ---------------------------------------------------------------------
revoke all on public.products_public, public.product_variants_public, public.products_mrp from public, anon, authenticated;
grant select on public.products_public, public.product_variants_public, public.products_mrp to authenticated;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function public.log_dealer_enquiry(jsonb) from public, anon;
grant execute on function public.log_dealer_enquiry(jsonb) to authenticated;
revoke all on function public.log_lookbook_share(uuid[], text, text) from public, anon;
grant execute on function public.log_lookbook_share(uuid[], text, text) to authenticated;
-- <<< 032:access

-- >>> 033:access
-- ---------------------------------------------------------------------
-- Tables: reads only; every write is an RPC above.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints enable row level security;
revoke all on public.dealer_complaints from public, anon, authenticated;
grant select on public.dealer_complaints to authenticated;
grant select, insert, update, delete on public.dealer_complaints to service_role;

drop policy if exists dealer_complaints_dealer_select on public.dealer_complaints;
create policy dealer_complaints_dealer_select on public.dealer_complaints for select to authenticated using (
  app.session_ok()
  and dealer_org_id = (select app.dealer_org_id())
  and ((select app.role()::text) = 'dealer_owner' or raised_by = (select auth.uid()))
);
drop policy if exists dealer_complaints_internal_select on public.dealer_complaints;
create policy dealer_complaints_internal_select on public.dealer_complaints for select to authenticated using (
  app.session_ok() and app.can_work_complaint(dealer_org_id)
);

alter table public.complaint_inspections enable row level security;
revoke all on public.complaint_inspections from public, anon, authenticated;
grant select on public.complaint_inspections to authenticated;
grant select, insert, update, delete on public.complaint_inspections to service_role;

-- Internal only: a dealer has no policy here, so no route to the recommendation, notes or photos.
drop policy if exists complaint_inspections_internal_select on public.complaint_inspections;
create policy complaint_inspections_internal_select on public.complaint_inspections for select to authenticated using (
  app.session_ok() and app.is_internal()
  and exists (select 1 from public.dealer_complaints c
               where c.id = complaint_inspections.complaint_id and app.can_work_complaint(c.dealer_org_id))
);

-- ---------------------------------------------------------------------
-- complaint-media: dealers upload under complaints/<uid>/, inspectors under inspections/<uid>/, collectors under
-- pickups/<uid>/. Reads go through app.can_read_complaint_media(name).
-- ---------------------------------------------------------------------
drop policy if exists "complaint media: dealer insert" on storage.objects;
create policy "complaint media: dealer insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.dealer_org_id()) is not null
    and (storage.foldername(name))[1] = 'complaints'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: inspector insert" on storage.objects;
create policy "complaint media: inspector insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_manage_customers())
    and (storage.foldername(name))[1] = 'inspections'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.is_internal())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: read" on storage.objects;
create policy "complaint media: read" on storage.objects for select to authenticated
  using (bucket_id = 'complaint-media' and (select app.can_read_complaint_media(name)));
drop policy if exists "complaint media: delete own" on storage.objects;
create policy "complaint media: delete own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'complaint-media' and (select app.session_ok())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.can_work_complaint(uuid) from public, anon, authenticated;
revoke all on function app.can_read_complaint_media(text) from public, anon, authenticated;
grant execute on function app.can_work_complaint(uuid) to authenticated;
grant execute on function app.can_read_complaint_media(text) to authenticated;

revoke all on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) to authenticated;
revoke all on function public.sales_acknowledge_complaint(uuid) from public, anon;
grant execute on function public.sales_acknowledge_complaint(uuid) to authenticated;
revoke all on function public.sales_submit_inspection(uuid, text, text, text[]) from public, anon;
grant execute on function public.sales_submit_inspection(uuid, text, text, text[]) to authenticated;
revoke all on function public.office_decide_complaint(uuid, text, text, text) from public, anon;
grant execute on function public.office_decide_complaint(uuid, text, text, text) to authenticated;
revoke all on function public.office_close_complaint(uuid, text) from public, anon;
grant execute on function public.office_close_complaint(uuid, text) to authenticated;
revoke all on function public.lookup_complaint_pickup(text) from public, anon;
grant execute on function public.lookup_complaint_pickup(text) to authenticated;
revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.list_complaints_internal(text) from public, anon;
grant execute on function public.list_complaints_internal(text) to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
-- <<< 033:access

-- >>> 034:access
-- ---------------------------------------------------------------------
-- SEC-02. profiles: directory columns only. (Revoking the table privilege also drops any column grants, so this
-- block can run again.) Insert / update / delete grants and every RLS policy stay as they were.
-- ---------------------------------------------------------------------
revoke select on public.profiles from public, anon, authenticated;
grant select (
  id, employee_code, username, full_name, designation, department, organisation, role, dealer_org_id,
  approval_status, assigned_salesman_id, can_share, is_active, created_at, updated_at, manager_id, avatar_path,
  show_phone_on_card, terms_version, terms_accepted_at, activated_at, dealer_blocked
) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- SEC-03. Delete only what no complaint or inspection points at.
-- ---------------------------------------------------------------------
drop policy if exists "complaint media: delete own" on storage.objects;
create policy "complaint media: delete own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'complaint-media' and (select app.session_ok())
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and not app.complaint_media_referenced(name)
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.complaint_media_referenced(text) from public, anon, authenticated;
grant execute on function app.complaint_media_referenced(text) to authenticated, service_role;

revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;
revoke all on function public.staff_profiles() from public, anon;
grant execute on function public.staff_profiles() to authenticated;
revoke all on function public.list_sales_executives() from public, anon;
grant execute on function public.list_sales_executives() to authenticated;

revoke all on function public.auth_fail_count_ip(text, text, int) from public, anon, authenticated;
grant execute on function public.auth_fail_count_ip(text, text, int) to service_role;
-- <<< 034:access

-- >>> 035:access
revoke all on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) to authenticated, service_role;
revoke all on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) to authenticated, service_role;
-- <<< 035:access

-- >>> 036:access
-- ---------------------------------------------------------------------
-- MRP view: the 018 body, with GST rate withheld from Digital Marketing (its "Show MRP" is the MRP figure alone).
-- ---------------------------------------------------------------------
create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price,
         (case when (select app.role()::text) = 'marketing_staff' then null else p.gst_rate end)::numeric(5,2) as gst_rate,
         p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and p.is_active = true
     and p.publish_status = 'PUBLISHED';
revoke all on public.products_mrp from public, anon, authenticated;
grant select on public.products_mrp to authenticated;

drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.is_internal()) and not (select app.is_digital_marketing())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

revoke all on function app.is_digital_marketing() from public, anon;
grant execute on function app.is_digital_marketing() to authenticated, service_role;
revoke all on function public.update_variant_details(uuid, text, text) from public, anon;
revoke all on function public.add_product_colour(uuid, text, text, text) from public, anon;
grant execute on function public.update_variant_details(uuid, text, text) to authenticated;
grant execute on function public.add_product_colour(uuid, text, text, text) to authenticated;
-- <<< 036:access

-- >>> 037:access
-- ---------------------------------------------------------------------
-- Visits are opened, moved and closed only by the functions above. record_visit_interest keeps its columns.
-- ---------------------------------------------------------------------
revoke insert, update on public.customer_visits from authenticated;
grant update (interested_product_ids, interested_categories, visit_notes, event_tag) on public.customer_visits to authenticated;

revoke all on function app.visit_is_live(public.customer_visits), app.end_session_visits(uuid),
  app.assert_customer_free(uuid) from public, anon, authenticated;

revoke all on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel),
  public.start_customer_visit(uuid, public.brand_view, public.visit_channel), public.handover_customer_visit(uuid, uuid),
  public.resume_handed_visit(uuid), public.close_customer_visit(uuid), public.release_session_visits(),
  public.customer_visit_locks(uuid[]) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel),
  public.start_customer_visit(uuid, public.brand_view, public.visit_channel), public.handover_customer_visit(uuid, uuid),
  public.resume_handed_visit(uuid), public.close_customer_visit(uuid), public.release_session_visits(),
  public.customer_visit_locks(uuid[]) to authenticated, service_role;
-- <<< 037:access

-- >>> 038:access
-- ---------------------------------------------------------------------
-- Closed table
-- ---------------------------------------------------------------------
alter table public.dealer_staff_photos enable row level security;
revoke all on public.dealer_staff_photos from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_staff_photos to service_role;

-- ---------------------------------------------------------------------
-- Storage (bucket staff-avatars). A dealer can never write or delete under dealer-logos/.
-- ---------------------------------------------------------------------
-- 014's rule plus: a dealer team's personal photos are the firm's, not for INDFURN staff.
drop policy if exists "staff avatars: internal read" on storage.objects;
create policy "staff avatars: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'staff-avatars' and (select app.is_internal())
         and (storage.foldername(name))[1] is distinct from 'dealer-staff-avatars');

drop policy if exists "dealer logos: brand insert" on storage.objects;
create policy "dealer logos: brand insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos'
    and (select app.can_brand_dealers()) and app.dealer_logo_folder((storage.foldername(name))[2])
  );
drop policy if exists "dealer logos: brand delete" on storage.objects;
create policy "dealer logos: brand delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos' and (select app.can_brand_dealers()));
drop policy if exists "dealer logos: own firm read" on storage.objects;
create policy "dealer logos: own firm read" on storage.objects for select to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos'
    and (storage.foldername(name))[2] = (select app.dealer_org_id())::text
  );

drop policy if exists "dealer photos: own firm read" on storage.objects;
create policy "dealer photos: own firm read" on storage.objects for select to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );
drop policy if exists "dealer photos: own firm insert" on storage.objects;
create policy "dealer photos: own firm insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );
drop policy if exists "dealer photos: own firm delete" on storage.objects;
create policy "dealer photos: own firm delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.can_brand_dealers() from public, anon;
grant execute on function app.can_brand_dealers() to authenticated, service_role;
revoke all on function app.dealer_logo_folder(text) from public, anon;
grant execute on function app.dealer_logo_folder(text) to authenticated, service_role;
revoke all on function app.can_edit_dealer_photo(text, text) from public, anon;
grant execute on function app.can_edit_dealer_photo(text, text) to authenticated, service_role;

revoke all on function public.marketing_list_dealer_firms() from public, anon;
grant execute on function public.marketing_list_dealer_firms() to authenticated;
revoke all on function public.marketing_update_dealer_branding(uuid, text, text, text) from public, anon;
grant execute on function public.marketing_update_dealer_branding(uuid, text, text, text) to authenticated;
revoke all on function public.dealer_update_staff_avatar(uuid, text) from public, anon;
grant execute on function public.dealer_update_staff_avatar(uuid, text) to authenticated;
revoke all on function public.admin_decide_dealer_staff(uuid, text) from public, anon;
grant execute on function public.admin_decide_dealer_staff(uuid, text) to authenticated;
revoke all on function public.dealer_decide_staff(uuid, boolean) from public, anon;
grant execute on function public.dealer_decide_staff(uuid, boolean) to authenticated;
revoke all on function public.my_dealer_context() from public, anon;
grant execute on function public.my_dealer_context() to authenticated;
revoke all on function public.dealer_list_team() from public, anon;
grant execute on function public.dealer_list_team() to authenticated;
-- <<< 038:access

-- >>> 039:access
alter table public.product_update_requests enable row level security;
drop policy if exists product_update_requests_select on public.product_update_requests;
create policy product_update_requests_select on public.product_update_requests for select to authenticated
  using (
    (submitted_by = (select auth.uid()) and (select app.can_manage_media()))
    or (select app.has_permission('manage_products'))
    or (select app.is_admin())
  );
-- no insert / update / delete for anyone signed in: the functions above are the only writers
revoke all on public.product_update_requests from anon, authenticated;
grant select on public.product_update_requests to authenticated;

revoke all on function app.needs_product_approval() from public, anon, authenticated;
revoke all on function app.guard_product_approval() from public, anon, authenticated;
revoke all on function app.guard_variant_approval() from public, anon, authenticated;
revoke all on function app.assert_product_tags(jsonb) from public, anon, authenticated;
revoke all on function app.assert_product_prices(numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function app.json_amount(jsonb) from public, anon, authenticated;
revoke all on function app.check_product_changes(uuid, jsonb) from public, anon, authenticated;
revoke all on function app.apply_product_changes(uuid, jsonb) from public, anon, authenticated;

revoke all on function public.submit_product_for_approval(jsonb) from public, anon;
revoke all on function public.get_product_submission(uuid) from public, anon;
revoke all on function public.confirm_product_media(uuid) from public, anon;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
revoke all on function public.approve_product_submission(uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.request_product_changes(uuid, text) from public, anon;
revoke all on function public.reject_product_submission(uuid, text) from public, anon;
revoke all on function public.submit_product_update_request(uuid, jsonb, text) from public, anon;
revoke all on function public.approve_product_update_request(uuid, jsonb) from public, anon;
revoke all on function public.reject_product_update_request(uuid, text) from public, anon;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.submit_product_for_approval(jsonb) to authenticated;
grant execute on function public.get_product_submission(uuid) to authenticated;
grant execute on function public.confirm_product_media(uuid) to authenticated;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
grant execute on function public.approve_product_submission(uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.request_product_changes(uuid, text) to authenticated;
grant execute on function public.reject_product_submission(uuid, text) to authenticated;
grant execute on function public.submit_product_update_request(uuid, jsonb, text) to authenticated;
grant execute on function public.approve_product_update_request(uuid, jsonb) to authenticated;
grant execute on function public.reject_product_update_request(uuid, text) to authenticated;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 039:access

-- >>> 040:access
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions for all to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()))
  with check ((select app.session_ok()) and profile_id = (select auth.uid()));

alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public, anon, authenticated;
grant select on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;
grant select, insert, update, delete on public.user_notifications to service_role;

drop policy if exists user_notifications_own_select on public.user_notifications;
create policy user_notifications_own_select on public.user_notifications for select to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()));
drop policy if exists user_notifications_own_update on public.user_notifications;
create policy user_notifications_own_update on public.user_notifications for update to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()))
  with check ((select app.session_ok()) and profile_id = (select auth.uid()));

revoke all on function app.forget_push_on_device_revoke() from public, anon, authenticated;
revoke all on function public.save_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text, text) to authenticated;
revoke all on function public.complaint_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.complaint_push_targets(uuid) to service_role;
revoke all on function public.list_complaint_queue(text, uuid) from public, anon;
grant execute on function public.list_complaint_queue(text, uuid) to authenticated;
-- <<< 040:access

-- >>> 041:access
-- The one-argument version saves no record. Dropped here, after 030's grant lines have run.
drop function if exists public.dealer_accept_terms(int);

alter table public.dealer_terms_documents enable row level security;
revoke all on public.dealer_terms_documents from public, anon, authenticated, service_role;
grant select on public.dealer_terms_documents to authenticated;
grant select, insert on public.dealer_terms_documents to service_role;
drop policy if exists dealer_terms_documents_approvers on public.dealer_terms_documents;
create policy dealer_terms_documents_approvers on public.dealer_terms_documents for select to authenticated
  using ((select app.can_approve_dealers()));

alter table public.dealer_terms_acceptances enable row level security;
revoke all on public.dealer_terms_acceptances from public, anon, authenticated, service_role;
grant select on public.dealer_terms_acceptances to authenticated;
grant select on public.dealer_terms_acceptances to service_role;
drop policy if exists dealer_terms_acceptances_approvers on public.dealer_terms_acceptances;
create policy dealer_terms_acceptances_approvers on public.dealer_terms_acceptances for select to authenticated
  using ((select app.can_approve_dealers()));

revoke all on function app.refuse_record_change() from public, anon, authenticated;
revoke all on function public.dealer_accept_terms(int, text) from public, anon;
grant execute on function public.dealer_accept_terms(int, text) to authenticated;
-- <<< 041:access

-- >>> 042:access
-- a browser is saved only through save_push_subscription, which keeps the per-person cap; reading and removing stay
revoke insert, update on public.push_subscriptions from authenticated;
-- <<< 042:access

-- >>> 043:access
-- The dealer catalogue views (031) with MRP. Same columns: one display price, its label and whether GST is in it.
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'MRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'MRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- The five-argument form (030) would make a call ambiguous.
drop function if exists public.admin_decide_dealer(uuid, boolean, text[], uuid, int);

-- Used only inside the definer functions above.
revoke all on function app.salesperson_can_approve_dealers() from public, anon, authenticated;
revoke all on function app.salesperson_owns_dealer(uuid) from public, anon, authenticated;

revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) to authenticated;
revoke all on function public.admin_set_dealer_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.admin_set_dealer_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.can_self_approve_dealers() from public, anon;
grant execute on function public.can_self_approve_dealers() to authenticated;
revoke all on function public.sales_list_my_pending_dealers() from public, anon;
grant execute on function public.sales_list_my_pending_dealers() to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 043:access

-- >>> 044:access
-- Only the owner writes the gate. Restrictive, so no permissive policy added later for another key can open it.
drop policy if exists settings_dealer_complaints_owner_insert on public.app_settings;
create policy settings_dealer_complaints_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'dealer_complaints' or (select app.is_admin()));
drop policy if exists settings_dealer_complaints_owner_update on public.app_settings;
create policy settings_dealer_complaints_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'dealer_complaints' or (select app.is_admin()))
  with check (key <> 'dealer_complaints' or (select app.is_admin()));
drop policy if exists settings_dealer_complaints_owner_delete on public.app_settings;
create policy settings_dealer_complaints_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'dealer_complaints' or (select app.is_admin()));

-- Used only inside the definer functions above.
revoke all on function app.dealer_complaints_open(uuid) from public, anon, authenticated;

revoke all on function public.my_dealer_complaints_open() from public, anon;
grant execute on function public.my_dealer_complaints_open() to authenticated;
revoke all on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) to authenticated;
-- <<< 044:access

-- >>> 045:access
revoke all on function app.has_ops_duty(text) from public, anon;
grant execute on function app.has_ops_duty(text) to authenticated, service_role;

-- Colleagues see each other in the staff directory (names and card columns only, see 034). 013 policy plus ops_staff.
drop policy if exists profiles_select_internal on public.profiles;
create policy profiles_select_internal on public.profiles for select to authenticated
  using ((select app.is_internal()) and role::text in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff'));

-- Dealer enquiries are sales conversations: the 032 policy, closed to a Team account named as an old salesperson.
drop policy if exists dealer_enquiries_internal_select on public.dealer_enquiries;
create policy dealer_enquiries_internal_select on public.dealer_enquiries for select to authenticated using (
  app.session_ok() and (
    app.can_approve_dealers()
    or ((select app.role()::text) is distinct from 'ops_staff'
        and exists (select 1 from public.dealer_orgs o
                     where o.id = dealer_enquiries.dealer_org_id and o.salesperson_id = (select auth.uid())))
  )
);

-- Team members carry the same staff ID card. The 014 function with ops_staff in its list: without it, a driver's
-- printed QR would stop resolving the moment the account moves.
create or replace function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         case when l.live then p.employee_code end,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         case when l.live then p.organisation end,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;
-- <<< 045:access

-- >>> 046:access
-- The older signatures go: the earlier part of 002 still grants on them, and beside the new ones a call would be ambiguous.
drop function if exists public.sales_submit_inspection(uuid, text, text, text[]);
drop function if exists public.office_decide_complaint(uuid, text, text, text);

-- Internal only: a dealer has no policy that matches, so no route to the office record.
alter table public.complaint_decisions enable row level security;
revoke all on public.complaint_decisions from public, anon, authenticated;
grant select on public.complaint_decisions to authenticated;
grant select, insert, update, delete on public.complaint_decisions to service_role;

drop policy if exists complaint_decisions_internal_select on public.complaint_decisions;
create policy complaint_decisions_internal_select on public.complaint_decisions for select to authenticated using (
  (select app.session_ok()) and (select app.is_internal())
  and exists (select 1 from public.dealer_complaints c
               where c.id = complaint_decisions.complaint_id and app.can_work_complaint(c.dealer_org_id))
);

-- Tasks: the duty's own holders, and approvers. Every write is an RPC.
alter table public.complaint_tasks enable row level security;
revoke all on public.complaint_tasks from public, anon, authenticated;
grant select on public.complaint_tasks to authenticated;
grant select, insert, update, delete on public.complaint_tasks to service_role;

drop policy if exists complaint_tasks_select on public.complaint_tasks;
create policy complaint_tasks_select on public.complaint_tasks for select to authenticated using (
  (select app.session_ok()) and (select app.is_internal())
  and (app.has_ops_duty(duty) or (select app.can_approve_dealers()))
);

-- A colleague registering a complaint for a dealer uploads its photos and voice note into their own folder.
drop policy if exists "complaint media: staff complaint insert" on storage.objects;
create policy "complaint media: staff complaint insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_manage_customers())
    and (storage.foldername(name))[1] = 'complaints'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

revoke all on function app.settle_complaint_tasks(uuid) from public, anon, authenticated;
revoke all on function app.complaint_tasks_follow_status() from public, anon, authenticated;
revoke all on function app.complaint_closable(uuid, text, text) from public, anon, authenticated;

revoke all on function public.sales_list_complaint_firms() from public, anon;
grant execute on function public.sales_list_complaint_firms() to authenticated;
revoke all on function public.sales_register_complaint(uuid, uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.sales_register_complaint(uuid, uuid, uuid, text, text, text, text[]) to authenticated;
revoke all on function public.sales_submit_inspection(uuid, text, text, text[], text, text, numeric) from public, anon;
grant execute on function public.sales_submit_inspection(uuid, text, text, text[], text, text, numeric) to authenticated;
revoke all on function public.office_decide_complaint(uuid, text, text, text, text, text, text, text, numeric, boolean, text) from public, anon;
grant execute on function public.office_decide_complaint(uuid, text, text, text, text, text, text, text, numeric, boolean, text) to authenticated;
revoke all on function public.office_close_complaint(uuid, text) from public, anon;
grant execute on function public.office_close_complaint(uuid, text) to authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_complete_task(uuid, text) from public, anon;
grant execute on function public.ops_complete_task(uuid, text) to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
revoke all on function public.ops_assign_pickup(uuid, uuid, text, text) from public, anon;
grant execute on function public.ops_assign_pickup(uuid, uuid, text, text) to authenticated;
revoke all on function public.complaint_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.complaint_push_targets(uuid) to service_role;
-- <<< 046:access

-- >>> 047:access
-- Buckets and notes: no policy and no grant for a signed-in role. ops_list_returns is the only read.
alter table public.complaint_returns enable row level security;
revoke all on public.complaint_returns from public, anon, authenticated;
grant select, insert, update, delete on public.complaint_returns to service_role;

-- Only the owner writes the SLA. Restrictive, so no permissive policy added later for another key can open it.
drop policy if exists settings_return_sla_owner_insert on public.app_settings;
create policy settings_return_sla_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'return_sla' or (select app.is_admin()));
drop policy if exists settings_return_sla_owner_update on public.app_settings;
create policy settings_return_sla_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'return_sla' or (select app.is_admin()))
  with check (key <> 'return_sla' or (select app.is_admin()));
drop policy if exists settings_return_sla_owner_delete on public.app_settings;
create policy settings_return_sla_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'return_sla' or (select app.is_admin()));

-- Used only inside the definer functions.
revoke all on function app.return_sla_hours() from public, anon, authenticated;
revoke all on function app.ensure_credit_task(uuid) from public, anon, authenticated;

revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.ops_list_returns(uuid) from public, anon;
grant execute on function public.ops_list_returns(uuid) to authenticated;
revoke all on function public.ops_recommend_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_recommend_triage(uuid, text, text) to authenticated;
revoke all on function public.ops_confirm_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_confirm_triage(uuid, text, text) to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
revoke all on function public.ops_complete_task(uuid, text) from public, anon;
grant execute on function public.ops_complete_task(uuid, text) to authenticated;
revoke all on function public.get_complaint_voucher_data(uuid) from public, anon;
grant execute on function public.get_complaint_voucher_data(uuid) to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.ops_claim_overdue_escalations() from public, anon, authenticated;
grant execute on function public.ops_claim_overdue_escalations() to service_role;
-- <<< 047:access

-- >>> 048:access
-- Everyone who is not the owner or a manager is scoped to their own rows. An unknown or inactive caller is scoped too.
create or replace function app.sees_all_sales_data() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text in ('super_admin', 'manager'), false)
$$;

-- The customers that are the caller's own. SECURITY DEFINER, so the customers policy does not recurse through the policies of
-- visits, orders and follow-ups; policies call it once per statement as an InitPlan.
create or replace function app.my_customer_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null or not app.session_ok() or not (app.can_manage_customers() or app.can_work_orders())
      then '{}'::uuid[]
    else array(
      select c.id from public.customers c where c.created_by = auth.uid()
      union
      select c.id from public.customers c where c.assigned_salesman_id = auth.uid()
      union
      select v.customer_id from public.customer_visits v where v.handled_by = auth.uid()
      union
      select v.customer_id from public.customer_visits v where v.handed_over_from = auth.uid()
      union
      select o.customer_id from public.orders_quotes o where o.created_by = auth.uid()
      union
      select f.customer_id from public.customer_followups f where f.assigned_to = auth.uid()
    )
  end
$$;

revoke all on function app.sees_all_sales_data(), app.my_customer_ids() from public, anon;
grant execute on function app.sees_all_sales_data(), app.my_customer_ids() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Customers. Delete stays owner only (customers_admin_delete) and insert stays manage_customers (customers_sales_insert).
-- created_by / assigned_salesman_id are also read off the row itself, so INSERT ... RETURNING sees the new row.
-- ---------------------------------------------------------------------
drop policy if exists customers_sales_select on public.customers;
create policy customers_sales_select on public.customers for select to authenticated
  using (
    ((select app.can_manage_customers()) or (select app.can_work_orders()))
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  );

drop policy if exists customers_sales_update on public.customers;
create policy customers_sales_update on public.customers for update to authenticated
  using (
    (select app.can_manage_customers())
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  )
  with check (
    (select app.can_manage_customers())
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  );

-- ---------------------------------------------------------------------
-- Visits: a salesperson reads the visits they handle now, which includes one handed over TO them and not one they handed away.
-- ---------------------------------------------------------------------
drop policy if exists visits_sales_select on public.customer_visits;
create policy visits_sales_select on public.customer_visits for select to authenticated
  using (
    ((select app.can_manage_customers()) or (select app.can_work_orders()))
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

drop policy if exists visits_sales_insert on public.customer_visits;
create policy visits_sales_insert on public.customer_visits for insert to authenticated
  with check (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

drop policy if exists visits_sales_update on public.customer_visits;
create policy visits_sales_update on public.customer_visits for update to authenticated
  using (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  )
  with check (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

-- ---------------------------------------------------------------------
-- Orders and quotations: a salesperson's own only, and only for a customer they can already read
-- (writing an order must not be a way to make somebody else's customer readable).
-- ---------------------------------------------------------------------
drop policy if exists orders_sales_select on public.orders_quotes;
create policy orders_sales_select on public.orders_quotes for select to authenticated
  using (
    (select app.can_work_orders())
    and ((select app.sees_all_sales_data()) or created_by = (select auth.uid()))
  );

drop policy if exists orders_sales_insert on public.orders_quotes;
create policy orders_sales_insert on public.orders_quotes for insert to authenticated
  with check (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or (
        created_by = (select auth.uid())
        and exists (select 1 from public.customers c where c.id = orders_quotes.customer_id)
      )
    )
  );

drop policy if exists orders_sales_update on public.orders_quotes;
create policy orders_sales_update on public.orders_quotes for update to authenticated
  using (
    (select app.can_work_orders())
    and ((select app.sees_all_sales_data()) or created_by = (select auth.uid()))
  )
  with check (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or (
        created_by = (select auth.uid())
        and exists (select 1 from public.customers c where c.id = orders_quotes.customer_id)
      )
    )
  );

-- ---------------------------------------------------------------------
-- Order lines follow their order.
-- ---------------------------------------------------------------------
drop policy if exists items_sales_select on public.order_items;
create policy items_sales_select on public.order_items for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_insert on public.order_items;
create policy items_sales_insert on public.order_items for insert to authenticated
  with check (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_update on public.order_items;
create policy items_sales_update on public.order_items for update to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  )
  with check (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_delete on public.order_items;
create policy items_sales_delete on public.order_items for delete to authenticated
  using (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

-- Frozen payment history (028) follows its order too.
drop policy if exists payment_links_sales_select on public.payment_links;
create policy payment_links_sales_select on public.payment_links for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = payment_links.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists order_payments_sales_select on public.order_payments;
create policy order_payments_sales_select on public.order_payments for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_payments.order_id and o.created_by = (select auth.uid()))
    )
  );

-- 021's read-everything policies hang off a flag 028 retired. Permissive policies are OR-ed, so they must not come back to life.
drop policy if exists customers_verify_select on public.customers;
drop policy if exists orders_verify_select on public.orders_quotes;
drop policy if exists items_verify_select on public.order_items;
drop policy if exists payment_links_verify_select on public.payment_links;
drop policy if exists order_payments_verify_select on public.order_payments;

-- ---------------------------------------------------------------------
-- Follow-ups. Reading: a manager sees every follow-up (writes stay with 020's own-and-team rule; sales stays own).
-- Writing: a salesperson only about a customer they can already read, or a follow-up would grant them one.
-- ---------------------------------------------------------------------
drop policy if exists followups_manager_select on public.customer_followups;
create policy followups_manager_select on public.customer_followups for select to authenticated
  using ((select app.is_manager()) and (select app.can_manage_customers()));

drop policy if exists followups_scope_insert on public.customer_followups;
create policy followups_scope_insert on public.customer_followups as restrictive for insert to authenticated
  with check (
    (select app.sees_all_sales_data())
    or exists (select 1 from public.customers c where c.id = customer_followups.customer_id)
  );

drop policy if exists followups_scope_update on public.customer_followups;
create policy followups_scope_update on public.customer_followups as restrictive for update to authenticated
  using (true)
  with check (
    (select app.sees_all_sales_data())
    or exists (select 1 from public.customers c where c.id = customer_followups.customer_id)
  );

-- ---------------------------------------------------------------------
-- Returning customer, by the exact number they give. Identity only: no visits, notes, addresses, salesperson or orders.
-- GSTIN first, then mobile. Anything that is not a whole mobile or a whole GSTIN finds nothing (no prefix or pattern search).
-- ---------------------------------------------------------------------
create or replace function public.lookup_customer_by_mobile_or_gstin(p_mobile text default null, p_gstin text default null)
returns table (
  id uuid,
  full_name text,
  business_name text,
  mobile_number text,
  segment text,
  default_brand text,
  profile_complete boolean,
  gst_status text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_mobile text := btrim(coalesce(p_mobile, ''));
  v_gstin  text := upper(btrim(coalesce(p_gstin, '')));
begin
  if auth.uid() is null or not app.session_ok() or not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if v_gstin ~ '^[0-9A-Z]{15}$' then
    return query
      select c.id, c.full_name::text, c.business_name::text, c.mobile_number::text, c.segment::text,
             c.default_brand_view::text, c.profile_complete, c.gst_health_status::text
        from public.customers c
       where c.gstin = v_gstin
       limit 1;
    if found then
      return;
    end if;
  end if;

  if v_mobile ~ '^[6-9][0-9]{9}$' then
    return query
      select c.id, c.full_name::text, c.business_name::text, c.mobile_number::text, c.segment::text,
             c.default_brand_view::text, c.profile_complete, c.gst_health_status::text
        from public.customers c
       where c.mobile_number = v_mobile
       order by c.last_visited_at desc nulls last, c.created_at desc
       limit 5;
  end if;
end $$;

revoke all on function public.lookup_customer_by_mobile_or_gstin(text, text) from public, anon;
grant execute on function public.lookup_customer_by_mobile_or_gstin(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 025's request_discount_approval runs as its owner, past RLS: the only change is that a salesperson reaches their own order only.
-- ---------------------------------------------------------------------
create or replace function public.request_discount_approval(p_order_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  o     public.orders_quotes%rowtype;
  v_pct numeric;
begin
  if v_uid is null or not app.has_permission('create_orders')
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot request a discount approval' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes q where q.id = p_order_id for update;
  if not found or (not app.sees_all_sales_data() and o.created_by is distinct from v_uid) then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if o.status::text not in ('DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED') then
    raise exception 'A discount is approved before the PI is locked' using errcode = 'P0001';
  end if;
  v_pct := app.order_discount_pct(p_order_id);
  if v_pct <= app.discount_cap_of(v_uid) then
    raise exception 'This discount is within your limit. No approval is needed.' using errcode = 'P0001';
  end if;
  if o.discount_approval_status = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1) then
    raise exception 'This discount is already approved' using errcode = 'P0001';
  end if;
  update public.orders_quotes
     set discount_approval_status = 'PENDING',
         discount_approval_requested_by = v_uid,
         discount_approval_requested_at = now(),
         discount_approved_by = null,
         discount_approved_at = null,
         discount_approval_note = nullif(btrim(left(coalesce(p_note, ''), 500)), ''),
         discount_max_pct_snapshot = v_pct
   where id = p_order_id;
  return jsonb_build_object('status', 'PENDING', 'discount_pct', v_pct, 'needs_owner', v_pct > app.manager_discount_cap());
end $$;

revoke all on function public.request_discount_approval(uuid, text) from public, anon;
grant execute on function public.request_discount_approval(uuid, text) to authenticated;
-- <<< 048:access

-- >>> 049:access
-- The older signature goes: the earlier part of 002 still grants on it, and beside the new one a call would be ambiguous.
drop function if exists public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int);

revoke all on function app.guard_dealer_salesperson() from public, anon, authenticated;
revoke all on function app.default_service_location() from public, anon, authenticated;

revoke all on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int, uuid) from public, anon;
grant execute on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int, uuid) to authenticated;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;
revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) to authenticated;
revoke all on function public.admin_update_dealer_org(uuid, uuid) from public, anon;
grant execute on function public.admin_update_dealer_org(uuid, uuid) to authenticated;
revoke all on function public.owner_activate_as_team(uuid, text[]) from public, anon;
grant execute on function public.owner_activate_as_team(uuid, text[]) to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
-- <<< 049:access

-- >>> 050:access
-- Every column a signed-in session may read, which is all of them except pickup_token. Revoking the table privilege also
-- drops earlier column grants, so this can run again. A column added to dealer_complaints later must be added here by its
-- own migration (and be safe for the dealer who owns the row), or no screen can select it.
revoke select on public.dealer_complaints from public, anon, authenticated;
grant select (
  id, token_no, dealer_org_id, raised_by, product_id, variant_id, product_text, description, voice_path, photos,
  status, decision, dealer_message, picked_up_at, picked_up_by, collector_name, pickup_photo_path,
  acknowledged_at, decided_at, closed_at, created_at, updated_at,
  registered_by, service_mode, charge_mode, driver_name, vehicle_no, assigned_at, received_at, credit_note_ref
) on public.dealer_complaints to authenticated;

-- The photo taken at a pickup is uploaded by the person who confirms it.
drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_handle_return_pickup())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

-- About another person: used only inside the definer functions.
revoke all on function app.handles_return_pickup(uuid) from public, anon, authenticated;
-- About the caller only: the storage policy above asks it with the caller's own role.
revoke all on function app.can_handle_return_pickup() from public, anon, authenticated;
grant execute on function app.can_handle_return_pickup() to authenticated, service_role;

revoke all on function public.lookup_complaint_pickup(text) from public, anon;
grant execute on function public.lookup_complaint_pickup(text) to authenticated;
revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.my_dealer_pickup_tokens() from public, anon;
grant execute on function public.my_dealer_pickup_tokens() to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
revoke all on function public.ops_assign_pickup(uuid, uuid, text, text) from public, anon;
grant execute on function public.ops_assign_pickup(uuid, uuid, text, text) to authenticated;
revoke all on function public.ops_my_assigned_pickups() from public, anon;
grant execute on function public.ops_my_assigned_pickups() to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
-- <<< 050:access

-- >>> 051:access
revoke all on function public.bulk_submit_product_drafts(jsonb) from public, anon;
grant execute on function public.bulk_submit_product_drafts(jsonb) to authenticated;
revoke all on function public.confirm_product_media(uuid) from public, anon;
grant execute on function public.confirm_product_media(uuid) to authenticated;
-- <<< 051:access

-- >>> 052:access
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text, doj date, desk_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile')
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;
-- <<< 052:access

-- >>> 053:access
-- ---------------------------------------------------------------------
-- 1. RLS & privileges on staff_card_scans (zero direct client policies)
-- ---------------------------------------------------------------------
alter table public.staff_card_scans enable row level security;
revoke all on public.staff_card_scans from public, anon, authenticated;
revoke all on sequence public.staff_card_scans_id_seq from public, anon, authenticated;
grant select, insert, update, delete on public.staff_card_scans to service_role;
grant usage, select on sequence public.staff_card_scans_id_seq to service_role;

-- Directory column grant for the boolean toggle (values of blood_group / emergency_phone remain revoked).
grant select (show_emergency_on_card) on public.profiles to authenticated;

revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;
revoke all on function public.staff_profiles() from public, anon;
grant execute on function public.staff_profiles() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Own card update: phone, phone opt-in, emergency info opt-in
-- ---------------------------------------------------------------------
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card','show_emergency_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choices can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  if p_change ? 'show_emergency_on_card' and jsonb_typeof(p_change->'show_emergency_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone                  = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card
    show_phone_on_card     = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                                  else p.show_phone_on_card end,
    show_emergency_on_card = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_emergency_on_card' then (p_change->>'show_emergency_on_card')::boolean
                                  else p.show_emergency_on_card end
   where p.id = v_uid;
end $$;
revoke all on function public.update_own_card(jsonb) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Public staff card resolver: adds profile_id (server-side logging),
--    blood_group and emergency_phone (ACTIVE + show_emergency_on_card only)
-- ---------------------------------------------------------------------
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (
  profile_id uuid,
  status text,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  avatar_path text,
  public_phone text,
  doj date,
  desk_phone text,
  blood_group text,
  emergency_phone text
)
language sql stable security definer set search_path = '' as $$
  select p.id,
         case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile'),
         case when l.live and p.show_emergency_on_card then p.blood_group end,
         case when l.live and p.show_emergency_on_card then p.emergency_phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Role-scoped scan log & summary RPCs (Owner all; Team managers own + direct reports)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_card_scans(int, boolean);
create function public.list_staff_card_scans(p_limit int default 120, p_only_revoked boolean default false)
returns table (
  id bigint,
  profile_id uuid,
  employee_code text,
  full_name text,
  organisation text,
  card_status text,
  event_type text,
  city text,
  region text,
  country text,
  device_label text,
  scanner_name text,
  scanner_code text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_limit      int := least(greatest(coalesce(p_limit, 120), 1), 300);
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  select s.id,
         s.profile_id,
         s.employee_code,
         s.full_name,
         s.organisation,
         s.card_status,
         s.event_type,
         s.city,
         s.region,
         s.country,
         s.device_label,
         s.scanner_name,
         s.scanner_code,
         s.created_at
    from public.staff_card_scans s
   where (not coalesce(p_only_revoked, false) or s.card_status = 'INACTIVE')
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     )
   order by s.created_at desc, s.id desc
   limit v_limit;
end $$;
revoke all on function public.list_staff_card_scans(int, boolean) from public, anon;
grant execute on function public.list_staff_card_scans(int, boolean) to authenticated;

create or replace function public.staff_card_scan_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_total_30d  int := 0;
  v_unique_30d int := 0;
  v_revoked_7d int := 0;
  v_rev_at     timestamptz;
  v_rev_code   text;
  v_rev_name   text;
  v_rev_city   text;
  v_rev_device text;
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int,
         count(distinct s.visitor_hash) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days' and s.visitor_hash is not null)::int,
         count(*) filter (where s.card_status = 'INACTIVE' and s.event_type = 'VIEW' and s.created_at >= now() - interval '7 days')::int
    into v_total_30d, v_unique_30d, v_revoked_7d
    from public.staff_card_scans s
   where s.created_at >= now() - interval '30 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     );

  select s.created_at, s.employee_code, s.full_name, s.city, s.device_label
    into v_rev_at, v_rev_code, v_rev_name, v_rev_city, v_rev_device
    from public.staff_card_scans s
   where s.card_status = 'INACTIVE'
     and s.event_type = 'VIEW'
     and s.created_at >= now() - interval '7 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     )
   order by s.created_at desc, s.id desc
   limit 1;

  return jsonb_build_object(
    'total_30d', coalesce(v_total_30d, 0),
    'unique_30d', coalesce(v_unique_30d, 0),
    'revoked_7d', coalesce(v_revoked_7d, 0),
    'latest_revoked_at', v_rev_at,
    'latest_revoked_code', v_rev_code,
    'latest_revoked_name', v_rev_name,
    'latest_revoked_city', v_rev_city,
    'latest_revoked_device', v_rev_device
  );
end $$;
revoke all on function public.staff_card_scan_summary() from public, anon;
grant execute on function public.staff_card_scan_summary() to authenticated;
-- <<< 053:access

-- >>> 054:access
-- ---------------------------------------------------------------------
-- 6. Helpers are not callable from the Data API
-- ---------------------------------------------------------------------
revoke all on function app.revision_source_line(uuid, uuid, uuid, numeric, text, numeric) from public, anon, authenticated;
revoke all on function app.product_unorderable(uuid, uuid) from public, anon, authenticated;
revoke all on function app.guard_item_discount_cap() from public, anon, authenticated;
revoke all on function app.quote_blockers(uuid) from public, anon;
revoke all on function app.stamp_price_author() from public, anon, authenticated;
revoke all on function app.check_publish_floor() from public, anon, authenticated;
revoke all on function public.finalize_quotation(uuid) from public, anon;
grant execute on function public.finalize_quotation(uuid) to authenticated, service_role;
revoke all on function public.get_product_submission(uuid) from public, anon;
grant execute on function public.get_product_submission(uuid) to authenticated;
revoke all on function public.confirm_product_media(uuid) from public, anon;
grant execute on function public.confirm_product_media(uuid) to authenticated;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
revoke all on function public.bulk_submit_product_drafts(jsonb) from public, anon;
grant execute on function public.bulk_submit_product_drafts(jsonb) to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Own card: a choice can be switched on only with the value behind it (P1-9)
-- ---------------------------------------------------------------------
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_me    public.profiles%rowtype;
  v_phone text;
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card','show_emergency_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choices can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  if p_change ? 'show_emergency_on_card' and jsonb_typeof(p_change->'show_emergency_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  select * into v_me from public.profiles where id = v_uid;
  v_phone := nullif(btrim(case when p_change ? 'phone' then p_change->>'phone' else v_me.phone end), '');
  -- (054) switching on needs the value behind it; switching off always works
  if (p_change->'show_phone_on_card') = 'true'::jsonb and v_phone is null then
    raise exception 'Save a mobile number before showing it on your card' using errcode = '22023';
  end if;
  if (p_change->'show_emergency_on_card') = 'true'::jsonb
     and nullif(btrim(coalesce(v_me.blood_group, '')), '') is null
     and nullif(btrim(coalesce(v_me.emergency_phone, '')), '') is null then
    raise exception 'Ask your manager or admin to add your blood group or emergency phone first' using errcode = '22023';
  end if;
  update public.profiles p set
    phone                  = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card; a cleared phone is no longer shown
    show_phone_on_card     = case when p.role::text = 'super_admin' or v_phone is null then false
                                  when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                                  else p.show_phone_on_card end,
    show_emergency_on_card = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_emergency_on_card' then (p_change->>'show_emergency_on_card')::boolean
                                  else p.show_emergency_on_card end
   where p.id = v_uid;
end $$;
revoke all on function public.update_own_card(jsonb) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Public staff card resolver: 053 body without profile_id (P1-12)
-- ---------------------------------------------------------------------
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (
  status text,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  avatar_path text,
  public_phone text,
  doj date,
  desk_phone text,
  blood_group text,
  emergency_phone text
)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile'),
         case when l.live and p.show_emergency_on_card then p.blood_group end,
         case when l.live and p.show_emergency_on_card then p.emergency_phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 9. Card scans: a manager sees only direct reports still in a team role (P2-3)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_card_scans(int, boolean);
create function public.list_staff_card_scans(p_limit int default 120, p_only_revoked boolean default false)
returns table (
  id bigint,
  profile_id uuid,
  employee_code text,
  full_name text,
  organisation text,
  card_status text,
  event_type text,
  city text,
  region text,
  country text,
  device_label text,
  scanner_name text,
  scanner_code text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_limit      int := least(greatest(coalesce(p_limit, 120), 1), 300);
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  select s.id,
         s.profile_id,
         s.employee_code,
         s.full_name,
         s.organisation,
         s.card_status,
         s.event_type,
         s.city,
         s.region,
         s.country,
         s.device_label,
         s.scanner_name,
         s.scanner_code,
         s.created_at
    from public.staff_card_scans s
   where (not coalesce(p_only_revoked, false) or s.card_status = 'INACTIVE')
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     )
   order by s.created_at desc, s.id desc
   limit v_limit;
end $$;
revoke all on function public.list_staff_card_scans(int, boolean) from public, anon;
grant execute on function public.list_staff_card_scans(int, boolean) to authenticated;

create or replace function public.staff_card_scan_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_total_30d  int := 0;
  v_unique_30d int := 0;
  v_revoked_7d int := 0;
  v_rev_at     timestamptz;
  v_rev_code   text;
  v_rev_name   text;
  v_rev_city   text;
  v_rev_device text;
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int,
         count(distinct s.visitor_hash) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days' and s.visitor_hash is not null)::int,
         count(*) filter (where s.card_status = 'INACTIVE' and s.event_type = 'VIEW' and s.created_at >= now() - interval '7 days')::int
    into v_total_30d, v_unique_30d, v_revoked_7d
    from public.staff_card_scans s
   where s.created_at >= now() - interval '30 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     );

  select s.created_at, s.employee_code, s.full_name, s.city, s.device_label
    into v_rev_at, v_rev_code, v_rev_name, v_rev_city, v_rev_device
    from public.staff_card_scans s
   where s.card_status = 'INACTIVE'
     and s.event_type = 'VIEW'
     and s.created_at >= now() - interval '7 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     )
   order by s.created_at desc, s.id desc
   limit 1;

  return jsonb_build_object(
    'total_30d', coalesce(v_total_30d, 0),
    'unique_30d', coalesce(v_unique_30d, 0),
    'revoked_7d', coalesce(v_revoked_7d, 0),
    'latest_revoked_at', v_rev_at,
    'latest_revoked_code', v_rev_code,
    'latest_revoked_name', v_rev_name,
    'latest_revoked_city', v_rev_city,
    'latest_revoked_device', v_rev_device
  );
end $$;
revoke all on function public.staff_card_scan_summary() from public, anon;
grant execute on function public.staff_card_scan_summary() to authenticated;
-- <<< 054:access

-- >>> 055:access
-- ---------------------------------------------------------------------
-- 7. Dealer catalogue views: exact 043 column lists (18 / 11) in the same order + dealer_orgs access rules
-- ---------------------------------------------------------------------
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'MRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and (not exists (select 1 from public.product_variants v0 where v0.product_id = p.id and v0.is_active)
          or exists (select 1 from public.product_variants v1 where v1.product_id = p.id and v1.is_active
                       and app.dealer_variant_in_scope(v1.id, v1.price_delta, p.mrp_price, p.dp_price,
                             o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis)));

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'MRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
           o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis);

revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- The only new dealer-callable RPC. Placed after dealer_products so fresh 001 -> 002 installs validate the view cleanly.
create or replace function public.my_dealer_catalogue_shape() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'stamp', left(md5(o.id::text || ':' || coalesce(o.catalogue_access_updated_at::text, '') || ':' || array_to_string(o.allowed_brands, ',')), 12),
    'brands', coalesce((select jsonb_agg(distinct d.brand order by d.brand) from public.dealer_products d), '[]'::jsonb))
    from public.dealer_orgs o
   where o.id = app.dealer_org_id() and app.session_ok() and app.role()::text in ('dealer_owner','dealer_staff')
$$;

-- ---------------------------------------------------------------------
-- 8. Function privileges
-- ---------------------------------------------------------------------
-- Pure predicates stay executable for the view's caller (no table access).
revoke all on function app.catalogue_price_ok(numeric, numeric, numeric) from public, anon;
grant execute on function app.catalogue_price_ok(numeric, numeric, numeric) to authenticated, service_role;
revoke all on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) to authenticated, service_role;
revoke all on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) to authenticated, service_role;
-- Count reads prices (never callable by signed-in users: a direct call would be a DP oracle).
revoke all on function app.catalogue_access_count(public.brand_pool[], text[], text, uuid[], uuid[], uuid[], numeric, numeric, text) from public, anon, authenticated;
revoke all on function app.dealer_complaint_product_name() from public, anon, authenticated;

revoke all on function public.admin_set_dealer_catalogue_access(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_dealer_catalogue_access(uuid, jsonb) to authenticated;
revoke all on function public.admin_dealer_catalogue_index() from public, anon;
grant execute on function public.admin_dealer_catalogue_index() to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.my_dealer_catalogue_shape() from public, anon;
grant execute on function public.my_dealer_catalogue_shape() to authenticated;
-- <<< 055:access

-- >>> 056:access
alter table public.temp_marketing_media_status enable row level security;

revoke all on public.temp_marketing_media_status from public, anon, authenticated;
grant select, insert, update on public.temp_marketing_media_status to authenticated;

drop policy if exists temp_marketing_media_status_select on public.temp_marketing_media_status;
create policy temp_marketing_media_status_select on public.temp_marketing_media_status
  for select to authenticated
  using (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
  );

drop policy if exists temp_marketing_media_status_insert on public.temp_marketing_media_status;
create policy temp_marketing_media_status_insert on public.temp_marketing_media_status
  for insert to authenticated
  with check (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
    and updated_by = (select auth.uid())
  );

drop policy if exists temp_marketing_media_status_update on public.temp_marketing_media_status;
create policy temp_marketing_media_status_update on public.temp_marketing_media_status
  for update to authenticated
  using (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
  )
  with check (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
    and updated_by = (select auth.uid())
  );
-- <<< 056:access

-- >>> 057:access
-- ---------------------------------------------------------------------
-- Read views. Owner-rights (security_invoker = false): the joined view is the whole access check.
-- ---------------------------------------------------------------------
create or replace view public.product_extras_public with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.moq_qty, e.pack_qty, e.made_to_order, e.video_path, e.manual_path,
         case when e.made_to_order then coalesce((
           select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path)
                            order by ps.position, s.name)
             from public.product_mto_shades ps
             join public.mto_shades s on s.id = ps.shade_id
            where ps.product_id = e.product_id and s.is_active), '[]'::jsonb)
         else '[]'::jsonb end as shades
    from public.product_extras e
    join public.products_public p on p.id = e.product_id;

create or replace view public.dealer_product_extras with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.moq_qty, e.pack_qty, e.made_to_order, e.video_path, e.manual_path,
         case when e.made_to_order then coalesce((
           select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path)
                            order by ps.position, s.name)
             from public.product_mto_shades ps
             join public.mto_shades s on s.id = ps.shade_id
            where ps.product_id = e.product_id and s.is_active), '[]'::jsonb)
         else '[]'::jsonb end as shades
    from public.product_extras e
    join public.dealer_products p on p.id = e.product_id;

revoke all on public.product_extras_public, public.dealer_product_extras from public, anon, authenticated;
grant select on public.product_extras_public, public.dealer_product_extras to authenticated;

-- ---------------------------------------------------------------------
-- What an edit screen loads, published or not. Media rights alone get the two files and nothing commercial.
-- A product with no row (or an unknown id) answers with the defaults.
-- ---------------------------------------------------------------------
create or replace function public.get_product_extras(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_full boolean;
  v_row  public.product_extras%rowtype;
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  if not v_full then
    return jsonb_build_object('video_path', v_row.video_path, 'manual_path', v_row.manual_path);
  end if;
  return jsonb_build_object(
    'moq_qty', v_row.moq_qty,
    'pack_qty', v_row.pack_qty,
    'made_to_order', coalesce(v_row.made_to_order, false),
    'video_path', v_row.video_path,
    'manual_path', v_row.manual_path,
    'shade_ids', coalesce((select jsonb_agg(ps.shade_id order by ps.position, ps.shade_id)
                             from public.product_mto_shades ps where ps.product_id = p_product_id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- The one write path. A key that is absent is left as it is. Without manage_products every key except video_path and
-- manual_path is ignored, so a photo person can never change MOQ, carton size or made-to-order colours.
-- ---------------------------------------------------------------------
create or replace function public.save_product_extras(p_product_id uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_full   boolean;
  v_row    public.product_extras%rowtype;
  v_key    text;
  v_num    numeric;
  v_ids    uuid[];
  v_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_folder constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9][a-z0-9-]{0,59}';
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  perform 1 from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  v_row.product_id := p_product_id;
  v_row.made_to_order := coalesce(v_row.made_to_order, false);

  if p_payload ? 'video_path' then
    v_row.video_path := nullif(p_payload ->> 'video_path', '');
    if v_row.video_path is not null and v_row.video_path !~ ('^videos/' || v_folder || '\.(mp4|webm)$') then
      raise exception 'That video file path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'manual_path' then
    v_row.manual_path := nullif(p_payload ->> 'manual_path', '');
    if v_row.manual_path is not null and v_row.manual_path !~ ('^manuals/' || v_folder || '\.pdf$') then
      raise exception 'That assembly guide path is not valid.' using errcode = '22023';
    end if;
  end if;

  if v_full then
    foreach v_key in array array['moq_qty', 'pack_qty'] loop
      continue when not p_payload ? v_key;
      v_num := null;
      if jsonb_typeof(p_payload -> v_key) <> 'null' then
        if jsonb_typeof(p_payload -> v_key) <> 'number' then
          raise exception 'MOQ and pieces per carton must be whole numbers.' using errcode = '22023';
        end if;
        v_num := (p_payload ->> v_key)::numeric;
        if v_num <> trunc(v_num) or v_num < 1 or v_num > 100000 then
          raise exception 'MOQ and pieces per carton must be whole numbers from 1 to 100000.' using errcode = '22023';
        end if;
      end if;
      if v_key = 'moq_qty' then v_row.moq_qty := v_num::integer; else v_row.pack_qty := v_num::integer; end if;
    end loop;

    if p_payload ? 'made_to_order' then
      if jsonb_typeof(p_payload -> 'made_to_order') <> 'boolean' then
        raise exception 'Made to order is on or off.' using errcode = '22023';
      end if;
      v_row.made_to_order := (p_payload ->> 'made_to_order')::boolean;
    end if;

    if p_payload ? 'shade_ids' then
      if jsonb_typeof(p_payload -> 'shade_ids') <> 'array' or jsonb_array_length(p_payload -> 'shade_ids') > 60 then
        raise exception 'Choose up to 60 shades.' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements_text(p_payload -> 'shade_ids') t(v) where t.v is null or lower(t.v) !~ v_uuid) then
        raise exception 'One of the shades is not valid.' using errcode = '22023';
      end if;
      select coalesce(array_agg(t.v::uuid order by t.n), '{}') into v_ids
        from jsonb_array_elements_text(p_payload -> 'shade_ids') with ordinality t(v, n);
      if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
        raise exception 'A shade is listed twice.' using errcode = '22023';
      end if;
      if (select count(*) from public.mto_shades s where s.id = any(v_ids)) <> cardinality(v_ids) then
        raise exception 'One of the shades no longer exists. Reload and try again.' using errcode = '22023';
      end if;
      delete from public.product_mto_shades ps where ps.product_id = p_product_id;
      insert into public.product_mto_shades (product_id, shade_id, position)
      select p_product_id, t.id, (t.n - 1)::integer from unnest(v_ids) with ordinality t(id, n);
    end if;
  end if;

  insert into public.product_extras (product_id, moq_qty, pack_qty, made_to_order, video_path, manual_path, updated_by, updated_at)
  values (p_product_id, v_row.moq_qty, v_row.pack_qty, v_row.made_to_order, v_row.video_path, v_row.manual_path, (select auth.uid()), now())
  on conflict (product_id) do update
    set moq_qty = excluded.moq_qty, pack_qty = excluded.pack_qty, made_to_order = excluded.made_to_order,
        video_path = excluded.video_path, manual_path = excluded.manual_path,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;

-- Which of these product-files paths no product points at (safe to delete). Same idea as unreferenced_product_images.
create or replace function public.unreferenced_product_files(p_paths text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  return coalesce((select array_agg(t.path)
                     from unnest(p_paths) t(path)
                    where t.path is not null
                      and not exists (select 1 from public.product_extras e where e.video_path = t.path or e.manual_path = t.path)),
                  '{}');
end $$;

-- ---------------------------------------------------------------------
-- Shade library (manage_products).
-- ---------------------------------------------------------------------
create or replace function public.list_mto_shades() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.has_permission('manage_products'), false) then
    raise exception 'You do not have access to the shade library.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
                            'id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path, 'is_active', s.is_active,
                            'products', (select count(*) from public.product_mto_shades ps where ps.shade_id = s.id))
                          order by s.is_active desc, lower(s.name))
                     from public.mto_shades s), '[]'::jsonb);
end $$;

-- p_id null = a new shade.
create or replace function public.save_mto_shade(p_id uuid, p_name text, p_hex text, p_swatch_path text, p_is_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_name  text := btrim(coalesce(p_name, ''));
  v_hex   text := upper(nullif(btrim(coalesce(p_hex, '')), ''));
  v_photo text := nullif(btrim(coalesce(p_swatch_path, '')), '');
begin
  if not coalesce(app.has_permission('manage_products'), false) then
    raise exception 'You do not have access to the shade library.' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'Give the shade a name of up to 60 characters.' using errcode = '22023';
  end if;
  if v_hex is not null and v_hex !~ '^#[0-9A-F]{6}$' then
    raise exception 'The colour must look like #8B5A2B.' using errcode = '22023';
  end if;
  if v_photo is not null and v_photo !~ '^products/shades/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$' then
    raise exception 'That swatch photo path is not valid.' using errcode = '22023';
  end if;
  if exists (select 1 from public.mto_shades s where lower(s.name) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'A shade with this name already exists.' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.mto_shades (name, hex, swatch_path, is_active)
    values (v_name, v_hex, v_photo, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.mto_shades s
       set name = v_name, hex = v_hex, swatch_path = v_photo, is_active = coalesce(p_is_active, s.is_active)
     where s.id = p_id
    returning s.id into v_id;
    if v_id is null then
      raise exception 'Shade not found.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

revoke all on function public.get_product_extras(uuid) from public, anon;
grant execute on function public.get_product_extras(uuid) to authenticated, service_role;
revoke all on function public.save_product_extras(uuid, jsonb) from public, anon;
grant execute on function public.save_product_extras(uuid, jsonb) to authenticated, service_role;
revoke all on function public.unreferenced_product_files(text[]) from public, anon;
grant execute on function public.unreferenced_product_files(text[]) to authenticated, service_role;
revoke all on function public.list_mto_shades() from public, anon;
grant execute on function public.list_mto_shades() to authenticated, service_role;
revoke all on function public.save_mto_shade(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.save_mto_shade(uuid, text, text, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Storage: product-files. No dealer policy of any kind.
-- ---------------------------------------------------------------------
drop policy if exists "product files: internal read" on storage.objects;
create policy "product files: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'product-files' and (select app.is_internal()));

drop policy if exists "product files: media insert" on storage.objects;
create policy "product files: media insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );

drop policy if exists "product files: media update" on storage.objects;
create policy "product files: media update" on storage.objects for update to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  )
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );

drop policy if exists "product files: media delete" on storage.objects;
create policy "product files: media delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );
-- <<< 057:access

-- >>> 058:access
-- Only the owner sets the percentage, and only a number from 0 to 50.
drop policy if exists settings_loose_piece_owner_insert on public.app_settings;
create policy settings_loose_piece_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'loose_piece_rule' or ((select app.is_admin())
    and case when jsonb_typeof(value -> 'pct') = 'number' then (value ->> 'pct')::numeric between 0 and 50 else false end));
drop policy if exists settings_loose_piece_owner_update on public.app_settings;
create policy settings_loose_piece_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'loose_piece_rule' or (select app.is_admin()))
  with check (key <> 'loose_piece_rule' or ((select app.is_admin())
    and case when jsonb_typeof(value -> 'pct') = 'number' then (value ->> 'pct')::numeric between 0 and 50 else false end));
drop policy if exists settings_loose_piece_owner_delete on public.app_settings;
create policy settings_loose_piece_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'loose_piece_rule' or (select app.is_admin()));
-- <<< 058:access

-- >>> 059:access
alter table public.dealer_wishlists enable row level security;
alter table public.product_view_daily enable row level security;
revoke all on public.dealer_wishlists, public.product_view_daily from public, anon, authenticated;
grant select on public.dealer_wishlists to authenticated;
grant all on public.dealer_wishlists, public.product_view_daily to service_role;

-- Your own hearts, never a colleague's or another firm's. No write policy and no write grant.
drop policy if exists dealer_wishlists_own_select on public.dealer_wishlists;
create policy dealer_wishlists_own_select on public.dealer_wishlists for select to authenticated
  using (profile_id = (select auth.uid()) and (select app.session_ok()));

-- Save or unsave one design. Saving needs the product in this login's dealer_products (055 rules included).
create or replace function public.dealer_set_wishlist(p_product_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := app.dealer_org_id();
begin
  if v_uid is null or v_org is null or coalesce(app.role()::text, '') not in ('dealer_owner','dealer_staff') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_product_id is null or p_on is null then
    raise exception 'Nothing to save' using errcode = '22023';
  end if;

  if p_on then
    if not exists (select 1 from public.dealer_products d where d.id = p_product_id) then
      raise exception 'This product is not in your catalogue' using errcode = 'P0002';
    end if;
    -- One save at a time per login, so the limit holds.
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 59));
    if not exists (select 1 from public.dealer_wishlists w where w.profile_id = v_uid and w.product_id = p_product_id)
       and (select count(*) from public.dealer_wishlists w where w.profile_id = v_uid) >= 200 then
      raise exception 'Your wishlist is full (200 designs). Remove one to add another.' using errcode = '54000';
    end if;
    insert into public.dealer_wishlists (profile_id, product_id, dealer_org_id)
    values (v_uid, p_product_id, v_org)
    on conflict (profile_id, product_id) do nothing;
  else
    delete from public.dealer_wishlists w where w.profile_id = v_uid and w.product_id = p_product_id;
  end if;

  return jsonb_build_object('saved', p_on,
    'total', (select count(*) from public.dealer_wishlists w where w.profile_id = v_uid));
end $$;
revoke all on function public.dealer_set_wishlist(uuid, boolean) from public, anon;
grant execute on function public.dealer_set_wishlist(uuid, boolean) to authenticated;

-- What dealers have saved. No price column. Owner and dealer approvers see every firm; a salesperson sees the firms
-- assigned to them (the 032 rule); everyone else is refused. One entry per firm and product, however many of its
-- logins saved it.
create or replace function public.list_wishlist_demand(
  p_org_id uuid default null, p_search text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_all    boolean := coalesce(app.session_ok() and (app.is_admin() or app.can_approve_dealers()), false);
  v_sales  boolean := coalesce(app.role()::text in ('sales_staff','manager') and app.has_permission('manage_customers'), false);
  v_term   text := lower(btrim(coalesce(p_search, '')));
  v_limit  int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  if not (v_all or v_sales) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  with firms as (
    select o.id, o.shop_name, o.dealer_code
      from public.dealer_orgs o
     where o.status::text <> 'REVOKED' and (v_all or o.salesperson_id = v_uid)
  ),
  saved as (
    select w.dealer_org_id as org_id, w.product_id, max(w.created_at) as saved_at
      from public.dealer_wishlists w
      join firms f on f.id = w.dealer_org_id
     group by w.dealer_org_id, w.product_id
  ),
  demand as (
    select s.product_id, count(*)::int as dealers, max(s.saved_at) as latest
      from saved s group by s.product_id
  ),
  info as (
    select p.id, p.name, p.sku_code, p.brand::text as brand, p.is_active,
           p.specs ->> 'availability' as availability,
           p.specs -> 'out_of_stock_variants' as out_ids,
           coalesce((select jsonb_agg(v.id) from public.product_variants v where v.product_id = p.id and v.is_active), '[]'::jsonb) as variant_ids,
           (select v.images[1] from public.product_variants v
             where v.product_id = p.id and v.is_active and cardinality(v.images) > 0
             order by v.is_hero desc, v.variant_sku limit 1) as hero_path
      from public.products p
     where p.id in (select d.product_id from demand d)
  ),
  matching as (
    select s.org_id, s.product_id, s.saved_at
      from saved s
      join info i on i.id = s.product_id
     where (p_org_id is null or s.org_id = p_org_id)
       and (v_term = '' or position(v_term in lower(i.name)) > 0 or position(v_term in lower(i.sku_code)) > 0)
  ),
  page as (
    select * from matching order by saved_at desc, product_id, org_id limit v_limit offset v_offset
  ),
  top as (
    select * from demand order by dealers desc, latest desc, product_id limit 8
  )
  select jsonb_build_object(
    'entries', (select count(*) from saved),
    'matching', (select count(*) from matching),
    'firms', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.shop_name, 'code', f.dealer_code) order by f.shop_name, f.id)
        from firms f where exists (select 1 from saved s where s.org_id = f.id)), '[]'::jsonb),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
               'product_id', i.id, 'name', i.name, 'sku_code', i.sku_code, 'brand', i.brand, 'hidden', not i.is_active,
               'availability', i.availability, 'out_ids', i.out_ids, 'variant_ids', i.variant_ids, 'hero_path', i.hero_path,
               'dealers', t.dealers) order by t.dealers desc, t.latest desc, i.id)
        from top t join info i on i.id = t.product_id), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'org_id', f.id, 'firm', f.shop_name, 'firm_code', f.dealer_code, 'saved_at', g.saved_at,
               'product_id', i.id, 'name', i.name, 'sku_code', i.sku_code, 'brand', i.brand, 'hidden', not i.is_active,
               'availability', i.availability, 'out_ids', i.out_ids, 'variant_ids', i.variant_ids, 'hero_path', i.hero_path,
               'dealers', d.dealers) order by g.saved_at desc, i.id, f.id)
        from page g
        join info i on i.id = g.product_id
        join firms f on f.id = g.org_id
        join demand d on d.product_id = g.product_id), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;
revoke all on function public.list_wishlist_demand(uuid, text, int, int) from public, anon;
grant execute on function public.list_wishlist_demand(uuid, text, int, int) to authenticated;

-- One more view of a product today. The audience comes from the caller's role, never from the caller; anything else is ignored.
create or replace function public.bump_product_view(p_product_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role     text := app.role()::text;
  v_audience text;
begin
  if v_role in ('dealer_owner','dealer_staff') then
    if exists (select 1 from public.dealer_products d where d.id = p_product_id) then v_audience := 'DEALER'; end if;
  elsif v_role in ('super_admin','manager','sales_staff','marketing_staff','ops_staff') then
    if exists (select 1 from public.products p where p.id = p_product_id and p.is_active and p.publish_status::text = 'PUBLISHED') then
      v_audience := 'STAFF';
    end if;
  end if;
  if v_audience is null then return; end if;

  insert into public.product_view_daily as t (product_id, audience)
  values (p_product_id, v_audience)
  on conflict (product_id, day, audience) do update set views = t.views + 1;
end $$;
revoke all on function public.bump_product_view(uuid) from public, anon;
grant execute on function public.bump_product_view(uuid) to authenticated;
-- <<< 059:access

-- >>> 060:access
-- The colour check stays private: only definer functions call it.
revoke all on function app.product_unorderable(uuid, uuid) from public, anon, authenticated;
-- finalize_quotation is security invoker, so the person issuing the quotation must be able to run the check.
revoke all on function app.quote_blockers(uuid) from public, anon;
grant execute on function app.quote_blockers(uuid) to authenticated;
-- <<< 060:access

-- >>> 061:access
-- ---------------------------------------------------------------------
-- 1. RLS & privileges (zero direct client table access)
-- ---------------------------------------------------------------------
alter table public.staff_cards enable row level security;
revoke all on public.staff_cards from public, anon, authenticated;
grant select, insert, update, delete on public.staff_cards to service_role;

alter table public.staff_card_print_exports enable row level security;
revoke all on public.staff_card_print_exports from public, anon, authenticated;
revoke all on sequence public.staff_card_print_exports_id_seq from public, anon, authenticated;
grant select, insert, update, delete on public.staff_card_print_exports to service_role;
grant usage, select on sequence public.staff_card_print_exports_id_seq to service_role;

revoke all on function app.sync_staff_card_from_profile() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Public card resolver: checks staff_cards status (ACTIVE/PAUSED/REVOKED)
--    with the exact 054 return signature (no internal profile_id).
-- ---------------------------------------------------------------------
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (
  status text,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  avatar_path text,
  public_phone text,
  doj date,
  desk_phone text,
  blood_group text,
  emergency_phone text
)
language sql stable security definer set search_path = '' as $$
  with card_hit as (
    select sc.token, sc.profile_id, sc.status as card_status
      from public.staff_cards sc
     where sc.token = p_token
     union all
    select p.id_card_token, p.id, 'ACTIVE'::text
      from public.profiles p
     where p.id_card_token = p_token
       and not exists (select 1 from public.staff_cards sc2 where sc2.token = p_token)
     limit 1
  )
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile'),
         case when l.live and p.show_emergency_on_card then p.blood_group end,
         case when l.live and p.show_emergency_on_card then p.emergency_phone end
    from card_hit ch
    join public.profiles p on p.id = ch.profile_id
   cross join lateral (
     select (ch.card_status = 'ACTIVE' and p.is_active and p.approval_status::text = 'APPROVED') as live
   ) l
   where p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- Optional future redirect URL (ACTIVE card + live profile only; https:// enforced by constraint).
create or replace function public.get_staff_card_redirect(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select sc.redirect_url
    from public.staff_cards sc
    join public.profiles p on p.id = sc.profile_id
   where sc.token = p_token
     and sc.status = 'ACTIVE'
     and sc.redirect_url is not null
     and p.is_active
     and p.approval_status::text = 'APPROVED'
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_staff_card_redirect(text) from public;
grant execute on function public.get_staff_card_redirect(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. Owner-only card lifecycle RPCs
-- ---------------------------------------------------------------------
create or replace function public.owner_list_staff_cards() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(row_data) order by
             case row_data.status when 'ACTIVE' then 0 when 'PAUSED' then 1 else 2 end,
             row_data.employee_code nulls last,
             row_data.issued_at desc)
      from (
        select sc.token,
               sc.profile_id,
               p.employee_code,
               p.full_name,
               p.designation,
               p.department,
               p.organisation,
               p.role::text as role,
               coalesce(p.is_active, false) as profile_active,
               sc.status,
               sc.batch_label,
               sc.redirect_url,
               sc.custom_meta,
               sc.issued_at,
               sc.paused_at,
               sc.pause_note,
               sc.revoked_at,
               sc.revoked_reason,
               sc.revoked_note,
               sc.replaced_by_token,
               coalesce(scans.total_30d, 0) as scans_30d,
               scans.last_scan_at,
               scans.last_scan_city
          from public.staff_cards sc
          left join public.profiles p on p.id = sc.profile_id
          left join lateral (
            select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int as total_30d,
                   max(s.created_at) as last_scan_at,
                   (select s2.city from public.staff_card_scans s2
                     where s2.profile_id = sc.profile_id
                     order by s2.created_at desc, s2.id desc limit 1) as last_scan_city
              from public.staff_card_scans s
             where s.profile_id = sc.profile_id
          ) scans on sc.profile_id is not null
         where p.id is null or (p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
      ) row_data
  ), '[]'::jsonb);
end $$;
revoke all on function public.owner_list_staff_cards() from public, anon;
grant execute on function public.owner_list_staff_cards() to authenticated;

create or replace function public.owner_set_staff_card_status(
  p_token text,
  p_status text,
  p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card public.staff_cards%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if p_status not in ('ACTIVE', 'PAUSED') then
    raise exception 'Use Replace for permanently revoking a card' using errcode = '22023';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  if v_card.status = 'REVOKED' then
    raise exception 'Restore this revoked card first before changing its status' using errcode = '22023';
  end if;

  update public.staff_cards
     set status = p_status,
         paused_at = case when p_status = 'PAUSED' then now() else null end,
         pause_note = case when p_status = 'PAUSED' then left(v_note, 240) else null end,
         updated_at = now()
   where token = v_card.token;
end $$;
revoke all on function public.owner_set_staff_card_status(text, text, text) from public, anon;
grant execute on function public.owner_set_staff_card_status(text, text, text) to authenticated;

create or replace function public.owner_replace_staff_card(
  p_profile_id uuid,
  p_reason text default 'LOST',
  p_note text default null,
  p_batch_label text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_prof   public.profiles%rowtype;
  v_reason text := upper(btrim(coalesce(p_reason, 'LOST')));
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_batch  text := nullif(btrim(coalesce(p_batch_label, '')), '');
  v_new    text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if v_reason not in ('LOST', 'STOLEN', 'DAMAGED', 'REPLACED', 'OTHER') then
    raise exception 'Choose a valid replacement reason' using errcode = '22023';
  end if;
  select * into v_prof from public.profiles where id = p_profile_id for update;
  if not found or v_prof.role::text = 'super_admin' or not app.is_internal_role(v_prof.role::text) then
    raise exception 'That person has no permanent staff card' using errcode = '42501';
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = v_reason,
         revoked_note = left(v_note, 240),
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = p_profile_id
     and status in ('ACTIVE', 'PAUSED');

  insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
  values (v_new, p_profile_id, 'ACTIVE', left(v_batch, 120), now(), auth.uid());

  update public.staff_cards
     set replaced_by_token = v_new,
         updated_at = now()
   where profile_id = p_profile_id
     and status = 'REVOKED'
     and token <> v_new
     and replaced_by_token is null;

  update public.profiles
     set id_card_token = v_new
   where id = p_profile_id;

  perform set_config('app.staff_card_op', '', true);
  return v_new;
end $$;
revoke all on function public.owner_replace_staff_card(uuid, text, text, text) from public, anon;
grant execute on function public.owner_replace_staff_card(uuid, text, text, text) to authenticated;

-- Undo/restore a mistakenly revoked physical card back to ACTIVE on its profile.
create or replace function public.owner_restore_staff_card(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card public.staff_cards%rowtype;
  v_prof public.profiles%rowtype;
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  if v_card.profile_id is null then
    raise exception 'Assign this card to a staff member first' using errcode = '22023';
  end if;
  select * into v_prof from public.profiles where id = v_card.profile_id for update;
  if not found or v_prof.role::text = 'super_admin' or not app.is_internal_role(v_prof.role::text) then
    raise exception 'That staff profile is unavailable' using errcode = '42501';
  end if;
  if v_card.status = 'ACTIVE' and v_prof.id_card_token = v_card.token then
    return;
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = 'REPLACED',
         revoked_note = 'Replaced when previous card was restored',
         replaced_by_token = v_card.token,
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = v_card.profile_id
     and status in ('ACTIVE', 'PAUSED')
     and token <> v_card.token;

  update public.staff_cards
     set status = 'ACTIVE',
         paused_at = null,
         pause_note = null,
         revoked_at = null,
         revoked_by = null,
         revoked_reason = null,
         revoked_note = null,
         replaced_by_token = null,
         updated_at = now()
   where token = v_card.token;

  update public.profiles
     set id_card_token = v_card.token
   where id = v_card.profile_id;

  perform set_config('app.staff_card_op', '', true);
end $$;
revoke all on function public.owner_restore_staff_card(text) from public, anon;
grant execute on function public.owner_restore_staff_card(text) to authenticated;

-- Reassign a physical card token to another non-owner internal profile (e.g., recreated account).
create or replace function public.owner_reassign_staff_card(
  p_token text,
  p_new_profile_id uuid,
  p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card    public.staff_cards%rowtype;
  v_target  public.profiles%rowtype;
  v_old_id  uuid;
  v_standby text;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  select * into v_target from public.profiles where id = p_new_profile_id for update;
  if not found or v_target.role::text = 'super_admin' or not app.is_internal_role(v_target.role::text) then
    raise exception 'Choose an internal staff member' using errcode = '42501';
  end if;

  v_old_id := v_card.profile_id;
  if v_old_id = p_new_profile_id and v_card.status = 'ACTIVE' and v_target.id_card_token = v_card.token then
    return;
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  -- Detach temporarily so partial unique index never collides during swap/standby creation.
  update public.staff_cards
     set profile_id = null,
         status = 'PAUSED',
         updated_at = now()
   where token = v_card.token;

  if v_old_id is not null and v_old_id <> p_new_profile_id then
    if exists (select 1 from public.profiles where id = v_old_id and id_card_token = v_card.token) then
      v_standby := encode(extensions.gen_random_bytes(24), 'hex');
      insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
      values (v_standby, v_old_id, 'ACTIVE', 'Auto-issued after card reassignment', now(), auth.uid());
      update public.profiles set id_card_token = v_standby where id = v_old_id;
    end if;
  end if;

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = 'REPLACED',
         revoked_note = coalesce(left(v_note, 240), 'Replaced by reassigned physical card'),
         replaced_by_token = v_card.token,
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = p_new_profile_id
     and status in ('ACTIVE', 'PAUSED')
     and token <> v_card.token;

  update public.staff_cards
     set profile_id = p_new_profile_id,
         status = 'ACTIVE',
         paused_at = null,
         pause_note = null,
         revoked_at = null,
         revoked_by = null,
         revoked_reason = null,
         revoked_note = null,
         replaced_by_token = null,
         updated_at = now()
   where token = v_card.token;

  update public.profiles
     set id_card_token = v_card.token
   where id = p_new_profile_id;

  perform set_config('app.staff_card_op', '', true);
end $$;
revoke all on function public.owner_reassign_staff_card(text, uuid, text) from public, anon;
grant execute on function public.owner_reassign_staff_card(text, uuid, text) to authenticated;

create or replace function public.owner_update_staff_card_meta(
  p_token text,
  p_batch_label text default null,
  p_redirect_url text default null,
  p_custom_meta jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_batch    text := nullif(btrim(coalesce(p_batch_label, '')), '');
  v_redirect text := nullif(btrim(coalesce(p_redirect_url, '')), '');
  v_meta     jsonb := coalesce(p_custom_meta, '{}'::jsonb);
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if v_redirect is not null and v_redirect !~ '^https://[A-Za-z0-9.-]+(/[^\s]*)?$' then
    raise exception 'Redirect link must start with https://' using errcode = '22023';
  end if;
  if jsonb_typeof(v_meta) <> 'object' then
    raise exception 'Custom fields must be a JSON object' using errcode = '22023';
  end if;
  if pg_column_size(v_meta) > 8192 then
    raise exception 'Custom fields are too large' using errcode = '22023';
  end if;

  update public.staff_cards
     set batch_label = left(v_batch, 120),
         redirect_url = left(v_redirect, 500),
         custom_meta = v_meta,
         updated_at = now()
   where token = lower(btrim(coalesce(p_token, '')));
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.owner_update_staff_card_meta(text, text, text, jsonb) from public, anon;
grant execute on function public.owner_update_staff_card_meta(text, text, text, jsonb) to authenticated;

-- 015 replacement: OWNER ONLY now (managers can no longer accidentally break a 5-year PVC card).
create or replace function public.rotate_id_card_token(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can replace a permanent ID card QR' using errcode = '42501';
  end if;
  return public.owner_replace_staff_card(p_id, 'OTHER', 'Replaced from Staff settings', null);
end $$;
revoke all on function public.rotate_id_card_token(uuid) from public, anon;
grant execute on function public.rotate_id_card_token(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Scoped print-export directory & audit log RPCs (Owner + Media rights)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_for_card_print();
create function public.list_staff_for_card_print()
returns table (
  id uuid,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  role text,
  is_active boolean,
  avatar_path text,
  id_card_token text,
  card_status text,
  card_batch_label text,
  work_phone text,
  show_phone_on_card boolean,
  show_emergency_on_card boolean,
  doj date,
  blood_group text,
  emergency_phone text,
  desk_phone text,
  sensitive_allowed boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_owner     boolean := coalesce(app.is_admin(), false);
  v_sensitive boolean := false;
  v_desk      text;
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot export staff ID cards' using errcode = '42501';
  end if;

  v_sensitive := v_owner or coalesce((
    select (s.value ->> 'enabled')::boolean
      from public.app_settings s
     where s.key = 'allow_media_print_card_details'
       and jsonb_typeof(s.value -> 'enabled') = 'boolean'
  ), false);

  select nullif(btrim(s.value ->> 'phone'), '') into v_desk
    from public.app_settings s
   where s.key = 'company_profile';

  return query
    select p.id,
           p.employee_code,
           p.full_name,
           p.designation,
           p.department,
           p.organisation,
           p.role::text,
           p.is_active,
           p.avatar_path,
           p.id_card_token,
           coalesce(sc.status, 'ACTIVE')::text as card_status,
           sc.batch_label as card_batch_label,
           -- Hidden personal numbers NEVER leave this RPC.
           case when p.show_phone_on_card then p.phone else null end as work_phone,
           p.show_phone_on_card,
           p.show_emergency_on_card,
           case when v_sensitive then p.doj else null end as doj,
           case when v_sensitive then p.blood_group else null end as blood_group,
           case when v_sensitive then p.emergency_phone else null end as emergency_phone,
           v_desk as desk_phone,
           v_sensitive as sensitive_allowed
      from public.profiles p
      left join public.staff_cards sc on sc.token = p.id_card_token
     where p.role::text <> 'super_admin'
       and app.is_internal_role(p.role::text)
     order by p.is_active desc, p.employee_code;
end $$;
revoke all on function public.list_staff_for_card_print() from public, anon;
grant execute on function public.list_staff_for_card_print() to authenticated;

create or replace function public.log_staff_card_print_export(
  p_export_kind text,
  p_layout text,
  p_employee_codes text[],
  p_included_sensitive boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_me    public.profiles%rowtype;
  v_codes text[];
  v_count int;
begin
  if v_uid is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot export staff ID cards' using errcode = '42501';
  end if;
  if p_export_kind not in ('BULK_PDF', 'DESIGNER_PACK') then
    raise exception 'Invalid export type' using errcode = '22023';
  end if;

  select coalesce(array_agg(left(btrim(c), 32)), '{}'::text[]) into v_codes
    from unnest(coalesce(p_employee_codes, '{}'::text[])) c
   where nullif(btrim(c), '') is not null;
  v_count := least(greatest(coalesce(array_length(v_codes, 1), 0), 1), 1000);
  v_codes := v_codes[1:1000];

  select * into v_me from public.profiles where id = v_uid;

  insert into public.staff_card_print_exports (
    exported_by, exported_by_name, exported_by_code,
    export_kind, layout, card_count, included_sensitive, employee_codes
  )
  values (
    v_uid,
    coalesce(v_me.full_name, 'Staff'),
    v_me.employee_code,
    p_export_kind,
    left(nullif(btrim(coalesce(p_layout, '')), ''), 60),
    v_count,
    coalesce(p_included_sensitive, false),
    v_codes
  );
end $$;
revoke all on function public.log_staff_card_print_export(text, text, text[], boolean) from public, anon;
grant execute on function public.log_staff_card_print_export(text, text, text[], boolean) to authenticated;

create or replace function public.owner_list_card_print_exports(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(e) order by e.created_at desc, e.id desc)
      from (
        select id, exported_by_name, exported_by_code, export_kind, layout,
               card_count, included_sensitive, employee_codes, created_at
          from public.staff_card_print_exports
         order by created_at desc, id desc
         limit v_limit
      ) e
  ), '[]'::jsonb);
end $$;
revoke all on function public.owner_list_card_print_exports(int) from public, anon;
grant execute on function public.owner_list_card_print_exports(int) to authenticated;
-- <<< 061:access

-- >>> 062:rpcs
-- ---------------------------------------------------------------------
-- 2. Narrow SECURITY INVOKER RPCs (price-free / RLS-enforced)
-- ---------------------------------------------------------------------

-- Distinct colours for the staff catalogue toolbar (price-free public views).
create or replace function public.catalogue_colours(
  p_brands text[] default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.products_public p
      join public.product_variants_public v on v.product_id = p.id
     where (p_brands is null or p.brand::text = any (p_brands))
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (
    select * from raw_colours where clean_name <> ''
  ),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (
    select ckey, count(distinct product_id) as products
      from non_empty
     group by ckey
  )
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;
revoke all on function public.catalogue_colours(text[], text) from public, anon;
grant execute on function public.catalogue_colours(text[], text) to authenticated;

-- Distinct colours for the dealer catalogue toolbar (055 dealer views automatic).
create or replace function public.dealer_catalogue_colours(
  p_brand text default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.dealer_products p
      join public.dealer_variants v on v.product_id = p.id
     where (p_brand is null or p.brand::text = p_brand)
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (
    select * from raw_colours where clean_name <> ''
  ),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (
    select ckey, count(distinct product_id) as products
      from non_empty
     group by ckey
  )
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;
revoke all on function public.dealer_catalogue_colours(text, text) from public, anon;
grant execute on function public.dealer_catalogue_colours(text, text) to authenticated;

-- Categories visible to this dealer login (055 dealer views automatic).
create or replace function public.dealer_catalogue_categories(p_brand text default null)
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.dealer_products p, unnest(p.categories) as c
   where p_brand is null or p.brand::text = p_brand
   group by c
   order by count(*) desc, c asc
$$;
revoke all on function public.dealer_catalogue_categories(text) from public, anon;
grant execute on function public.dealer_catalogue_categories(text) to authenticated;

-- Brand counts visible to this dealer login (055 dealer views automatic).
create or replace function public.dealer_brand_counts()
returns table (brand text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select p.brand::text as brand, count(*) as products
    from public.dealer_products p
   group by p.brand::text
$$;
revoke all on function public.dealer_brand_counts() from public, anon;
grant execute on function public.dealer_brand_counts() to authenticated;

-- Distinct starting letters (A–Z / '#') for staff catalogue A–Z jump strip (price-free).
create or replace function public.catalogue_letters(
  p_brands text[] default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.products_public p
   where (p_brands is null or p.brand::text = any (p_brands))
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.product_variants_public v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;
revoke all on function public.catalogue_letters(text[], text, text, boolean) from public, anon;
grant execute on function public.catalogue_letters(text[], text, text, boolean) to authenticated;

-- Distinct starting letters (A–Z / '#') for dealer catalogue A–Z jump strip (055 dealer views automatic).
create or replace function public.dealer_catalogue_letters(
  p_brand text default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.dealer_products p
   where (p_brand is null or p.brand::text = p_brand)
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.dealer_variants v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;
revoke all on function public.dealer_catalogue_letters(text, text, text, boolean) from public, anon;
grant execute on function public.dealer_catalogue_letters(text, text, text, boolean) to authenticated;

-- Single-pass order status counts (replaces 5 head queries; RLS + 048 own-scope preserved).
create or replace function public.order_status_counts(
  p_customer_id uuid default null,
  p_expiring_from timestamptz default null,
  p_expiring_to timestamptz default null
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'draft', count(*) filter (where o.status::text in ('DRAFT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED')),
    'quotation', count(*) filter (where o.status::text = 'QUOTATION_SENT'),
    'pi', count(*) filter (where o.status::text in ('PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID')),
    'expiring', count(*) filter (
      where o.status::text = 'QUOTATION_SENT'
        and p_expiring_from is not null
        and p_expiring_to is not null
        and o.quoted_at >= p_expiring_from
        and o.quoted_at <= p_expiring_to
    ),
    'cancelled', count(*) filter (where o.status::text = 'CANCELLED')
  )
    from public.orders_quotes o
   where ((select app.sees_all_sales_data()) or o.created_by = (select auth.uid()))
     and (p_customer_id is null or o.customer_id = p_customer_id)
$$;
revoke all on function public.order_status_counts(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.order_status_counts(uuid, timestamptz, timestamptz) to authenticated;

-- Single-pass customer pill counts (replaces 3 head queries). RLS is the gate; the 048 own-customer rule is repeated here, word
-- for word as in the policy customers_sales_select, so a salesperson's figures stay their own whatever happens to the policy.
create or replace function public.customer_pill_counts(p_week_from timestamptz)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'total', count(*),
    'newThisWeek', count(*) filter (where c.created_at >= p_week_from),
    'incomplete', count(*) filter (where not c.profile_complete)
  )
    from public.customers c
   where (select app.sees_all_sales_data())
      or c.created_by = (select auth.uid())
      or c.assigned_salesman_id = (select auth.uid())
      or c.id = any ((select app.my_customer_ids())::uuid[])
$$;
revoke all on function public.customer_pill_counts(timestamptz) from public, anon;
grant execute on function public.customer_pill_counts(timestamptz) to authenticated;

-- Single-pass count of live products missing colour photos, MOQ, packing, or availability (price-free views only). A detail
-- counts under its field name in any capitalisation ("MOQ" as a custom detail too), as readMissingDetails() in the app does.
create or replace function public.count_products_missing_details()
returns bigint
language sql stable security invoker set search_path = '' as $$
  select count(*)
    from public.products_public p
    left join public.product_extras_public e on e.product_id = p.id
   cross join lateral (
     select coalesce(bool_or(lower(btrim(d.key)) = 'moq'), false)          as moq,
            coalesce(bool_or(lower(btrim(d.key)) = 'packing'), false)      as packing,
            coalesce(bool_or(lower(btrim(d.key)) = 'availability'), false) as availability
       from jsonb_each_text(case when jsonb_typeof(p.specs) = 'object' then p.specs else '{}'::jsonb end) as d
      where btrim(coalesce(d.value, '')) <> ''
   ) has
   where exists (
           select 1
             from public.product_variants_public v
            where v.product_id = p.id
              and coalesce(array_length(v.images, 1), 0) = 0
         )
      or (not has.moq and coalesce(e.moq_qty, 0) = 0)
      or (not has.packing and coalesce(e.pack_qty, 0) = 0)
      or not has.availability
$$;
revoke all on function public.count_products_missing_details() from public, anon;
grant execute on function public.count_products_missing_details() to authenticated;
-- <<< 062:rpcs

-- >>> 063:access
-- ---------------------------------------------------------------------
-- 7. Grants. The helpers and trigger functions are not callable from the Data API.
-- ---------------------------------------------------------------------
revoke all on function app.settle_complaint_tasks(uuid) from public, anon, authenticated;
revoke all on function app.resolve_complaint_alerts(uuid) from public, anon, authenticated;
revoke all on function app.complaint_alerts_follow_status() from public, anon, authenticated;
revoke all on function app.complaint_alerts_follow_tasks() from public, anon, authenticated;
revoke all on function app.supersede_notification() from public, anon, authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_recommend_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_recommend_triage(uuid, text, text) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.sales_list_my_pending_dealers() from public, anon;
grant execute on function public.sales_list_my_pending_dealers() to authenticated;
-- <<< 063:access

-- >>> 064:access
-- ---------------------------------------------------------------------
-- Read views. Owner-rights (security_invoker = false): the joined view is the whole access check, as in 057.
-- ---------------------------------------------------------------------
create or replace view public.product_models_public with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.model_glb_path, e.model_usdz_path, e.model_ar_placement
    from public.product_extras e
    join public.products_public p on p.id = e.product_id
   where e.model_glb_path is not null;

create or replace view public.dealer_product_models with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.model_glb_path, e.model_usdz_path, e.model_ar_placement
    from public.product_extras e
    join public.dealer_products p on p.id = e.product_id
   where e.model_glb_path is not null;

revoke all on public.product_models_public, public.dealer_product_models from public, anon, authenticated;
grant select on public.product_models_public, public.dealer_product_models to authenticated;

-- ---------------------------------------------------------------------
-- The 057 functions with the three model fields added. Media rights alone may read and change the model, as they may the
-- video and the guide; MOQ, carton size and made-to-order colours still need manage_products.
-- ---------------------------------------------------------------------
create or replace function public.get_product_extras(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_full boolean;
  v_row  public.product_extras%rowtype;
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  if not v_full then
    return jsonb_build_object(
      'video_path', v_row.video_path,
      'manual_path', v_row.manual_path,
      'model_glb_path', v_row.model_glb_path,
      'model_usdz_path', v_row.model_usdz_path,
      'model_ar_placement', coalesce(v_row.model_ar_placement, 'floor'));
  end if;
  return jsonb_build_object(
    'moq_qty', v_row.moq_qty,
    'pack_qty', v_row.pack_qty,
    'made_to_order', coalesce(v_row.made_to_order, false),
    'video_path', v_row.video_path,
    'manual_path', v_row.manual_path,
    'model_glb_path', v_row.model_glb_path,
    'model_usdz_path', v_row.model_usdz_path,
    'model_ar_placement', coalesce(v_row.model_ar_placement, 'floor'),
    'shade_ids', coalesce((select jsonb_agg(ps.shade_id order by ps.position, ps.shade_id)
                             from public.product_mto_shades ps where ps.product_id = p_product_id), '[]'::jsonb));
end $$;

create or replace function public.save_product_extras(p_product_id uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_full   boolean;
  v_row    public.product_extras%rowtype;
  v_key    text;
  v_num    numeric;
  v_ids    uuid[];
  v_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_folder constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9][a-z0-9-]{0,59}';
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  perform 1 from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  v_row.product_id := p_product_id;
  v_row.made_to_order := coalesce(v_row.made_to_order, false);
  v_row.model_ar_placement := coalesce(v_row.model_ar_placement, 'floor');

  if p_payload ? 'video_path' then
    v_row.video_path := nullif(p_payload ->> 'video_path', '');
    if v_row.video_path is not null and v_row.video_path !~ ('^videos/' || v_folder || '\.(mp4|webm)$') then
      raise exception 'That video file path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'manual_path' then
    v_row.manual_path := nullif(p_payload ->> 'manual_path', '');
    if v_row.manual_path is not null and v_row.manual_path !~ ('^manuals/' || v_folder || '\.pdf$') then
      raise exception 'That assembly guide path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_glb_path' then
    v_row.model_glb_path := nullif(p_payload ->> 'model_glb_path', '');
    if v_row.model_glb_path is not null and v_row.model_glb_path !~ ('^3d/' || v_folder || '\.glb$') then
      raise exception 'That 3D model path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_usdz_path' then
    v_row.model_usdz_path := nullif(p_payload ->> 'model_usdz_path', '');
    if v_row.model_usdz_path is not null and v_row.model_usdz_path !~ ('^3d/' || v_folder || '\.usdz$') then
      raise exception 'That iPhone model path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_ar_placement' then
    if coalesce(p_payload ->> 'model_ar_placement', '') not in ('floor', 'wall') then
      raise exception 'Choose Floor or Wall for the room view.' using errcode = '22023';
    end if;
    v_row.model_ar_placement := p_payload ->> 'model_ar_placement';
  end if;
  -- The iPhone file only ever accompanies the 3D model.
  if v_row.model_glb_path is null then
    v_row.model_usdz_path := null;
  end if;

  if v_full then
    foreach v_key in array array['moq_qty', 'pack_qty'] loop
      continue when not p_payload ? v_key;
      v_num := null;
      if jsonb_typeof(p_payload -> v_key) <> 'null' then
        if jsonb_typeof(p_payload -> v_key) <> 'number' then
          raise exception 'MOQ and pieces per carton must be whole numbers.' using errcode = '22023';
        end if;
        v_num := (p_payload ->> v_key)::numeric;
        if v_num <> trunc(v_num) or v_num < 1 or v_num > 100000 then
          raise exception 'MOQ and pieces per carton must be whole numbers from 1 to 100000.' using errcode = '22023';
        end if;
      end if;
      if v_key = 'moq_qty' then v_row.moq_qty := v_num::integer; else v_row.pack_qty := v_num::integer; end if;
    end loop;

    if p_payload ? 'made_to_order' then
      if jsonb_typeof(p_payload -> 'made_to_order') <> 'boolean' then
        raise exception 'Made to order is on or off.' using errcode = '22023';
      end if;
      v_row.made_to_order := (p_payload ->> 'made_to_order')::boolean;
    end if;

    if p_payload ? 'shade_ids' then
      if jsonb_typeof(p_payload -> 'shade_ids') <> 'array' or jsonb_array_length(p_payload -> 'shade_ids') > 60 then
        raise exception 'Choose up to 60 shades.' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements_text(p_payload -> 'shade_ids') t(v) where t.v is null or lower(t.v) !~ v_uuid) then
        raise exception 'One of the shades is not valid.' using errcode = '22023';
      end if;
      select coalesce(array_agg(t.v::uuid order by t.n), '{}') into v_ids
        from jsonb_array_elements_text(p_payload -> 'shade_ids') with ordinality t(v, n);
      if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
        raise exception 'A shade is listed twice.' using errcode = '22023';
      end if;
      if (select count(*) from public.mto_shades s where s.id = any(v_ids)) <> cardinality(v_ids) then
        raise exception 'One of the shades no longer exists. Reload and try again.' using errcode = '22023';
      end if;
      delete from public.product_mto_shades ps where ps.product_id = p_product_id;
      insert into public.product_mto_shades (product_id, shade_id, position)
      select p_product_id, t.id, (t.n - 1)::integer from unnest(v_ids) with ordinality t(id, n);
    end if;
  end if;

  insert into public.product_extras (product_id, moq_qty, pack_qty, made_to_order, video_path, manual_path,
                                     model_glb_path, model_usdz_path, model_ar_placement, updated_by, updated_at)
  values (p_product_id, v_row.moq_qty, v_row.pack_qty, v_row.made_to_order, v_row.video_path, v_row.manual_path,
          v_row.model_glb_path, v_row.model_usdz_path, v_row.model_ar_placement, (select auth.uid()), now())
  on conflict (product_id) do update
    set moq_qty = excluded.moq_qty, pack_qty = excluded.pack_qty, made_to_order = excluded.made_to_order,
        video_path = excluded.video_path, manual_path = excluded.manual_path,
        model_glb_path = excluded.model_glb_path, model_usdz_path = excluded.model_usdz_path,
        model_ar_placement = excluded.model_ar_placement,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;

create or replace function public.unreferenced_product_files(p_paths text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  return coalesce((select array_agg(t.path)
                     from unnest(p_paths) t(path)
                    where t.path is not null
                      and not exists (select 1 from public.product_extras e
                                       where t.path in (e.video_path, e.manual_path, e.model_glb_path, e.model_usdz_path))),
                  '{}');
end $$;

revoke all on function public.get_product_extras(uuid) from public, anon;
grant execute on function public.get_product_extras(uuid) to authenticated, service_role;
revoke all on function public.save_product_extras(uuid, jsonb) from public, anon;
grant execute on function public.save_product_extras(uuid, jsonb) to authenticated, service_role;
revoke all on function public.unreferenced_product_files(text[]) from public, anon;
grant execute on function public.unreferenced_product_files(text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Storage: the write rules of 057 with the 3d/ folder added. The read rule is unchanged; still no dealer policy of any kind.
-- ---------------------------------------------------------------------
drop policy if exists "product files: media insert" on storage.objects;
create policy "product files: media insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );

drop policy if exists "product files: media update" on storage.objects;
create policy "product files: media update" on storage.objects for update to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  )
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );

drop policy if exists "product files: media delete" on storage.objects;
create policy "product files: media delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );
-- <<< 064:access

-- >>> 065:access
-- The same doors as before (063, 050, 047, 046), said again. Nothing new is opened.
revoke all on function app.resolve_complaint_alerts(uuid) from public, anon, authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_my_assigned_pickups() from public, anon;
grant execute on function public.ops_my_assigned_pickups() to authenticated;
revoke all on function public.ops_list_returns(uuid) from public, anon;
grant execute on function public.ops_list_returns(uuid) to authenticated;
-- <<< 065:access

-- >>> 066:access
-- Same columns and rules as 018, visual_tags appended (CREATE OR REPLACE may only append).
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());
revoke all on public.products_public from public, anon, authenticated;
grant select on public.products_public to authenticated;

-- The owner sees, creates and revokes keys. Nobody reads a hash through the API, nobody deletes a row.
alter table public.mcp_access_tokens enable row level security;
revoke all on public.mcp_access_tokens from public, anon, authenticated, service_role;
grant select (id, label, scope, token_prefix, created_by, created_at, last_used_at, revoked_at, revoked_by)
  on public.mcp_access_tokens to authenticated;
grant insert (label, scope, token_prefix, token_hash, created_by) on public.mcp_access_tokens to authenticated;
grant update (revoked_at, revoked_by) on public.mcp_access_tokens to authenticated;

drop policy if exists mcp_access_tokens_owner_select on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_select on public.mcp_access_tokens for select to authenticated
  using ((select app.role())::text = 'super_admin');
drop policy if exists mcp_access_tokens_owner_insert on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_insert on public.mcp_access_tokens for insert to authenticated
  with check ((select app.role())::text = 'super_admin' and created_by = (select auth.uid()) and revoked_at is null);
-- Revoke only: a live key can be stamped, a revoked one can never be touched again.
drop policy if exists mcp_access_tokens_owner_revoke on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_revoke on public.mcp_access_tokens for update to authenticated
  using ((select app.role())::text = 'super_admin' and revoked_at is null)
  with check ((select app.role())::text = 'super_admin' and revoked_at is not null and revoked_by = (select auth.uid()));

revoke all on function app.mcp_scope(text) from public, anon, authenticated;
revoke all on function app.mcp_require(text, boolean) from public, anon, authenticated;
revoke all on function app.mcp_spec(jsonb, text[]) from public, anon, authenticated;
revoke all on function app.mcp_availability(uuid, jsonb) from public, anon, authenticated;
revoke all on function app.mcp_product(uuid) from public, anon, authenticated;

revoke all on function public.mcp_verify_token(text) from public, anon, authenticated;
revoke all on function public.mcp_touch_token(text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_taxonomy(text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_search(text, text[], text, text, text, text, text, boolean, int, int) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_products(text, uuid[], text) from public, anon, authenticated;
revoke all on function public.mcp_sales_briefing(text, date, date) from public, anon, authenticated;
revoke all on function public.mcp_pending_summary(text) from public, anon, authenticated;
revoke all on function public.mcp_complaints_summary(text) from public, anon, authenticated;
revoke all on function public.mcp_demand_summary(text) from public, anon, authenticated;
grant execute on function public.mcp_verify_token(text) to service_role;
grant execute on function public.mcp_touch_token(text) to service_role;
grant execute on function public.mcp_catalogue_taxonomy(text) to service_role;
grant execute on function public.mcp_catalogue_search(text, text[], text, text, text, text, text, boolean, int, int) to service_role;
grant execute on function public.mcp_catalogue_products(text, uuid[], text) to service_role;
grant execute on function public.mcp_sales_briefing(text, date, date) to service_role;
grant execute on function public.mcp_pending_summary(text) to service_role;
grant execute on function public.mcp_complaints_summary(text) to service_role;
grant execute on function public.mcp_demand_summary(text) to service_role;
-- <<< 066:access

-- >>> 067:access
-- Requests: a person reads and sends their own, the owner reads and decides all. Everything else goes through the functions.
alter table public.ai_access_requests enable row level security;
revoke all on public.ai_access_requests from public, anon, authenticated, service_role;
grant select on public.ai_access_requests to authenticated;
grant insert (requester_id, requested_scope, note) on public.ai_access_requests to authenticated;
grant update (status, decided_by, decided_at, decision_note) on public.ai_access_requests to authenticated;

drop policy if exists ai_access_requests_select on public.ai_access_requests;
create policy ai_access_requests_select on public.ai_access_requests for select to authenticated
  using ((select app.role())::text = 'super_admin'
         or (requester_id = (select auth.uid()) and (select app.can_request_ai_access('catalogue_stock'))));
drop policy if exists ai_access_requests_insert on public.ai_access_requests;
create policy ai_access_requests_insert on public.ai_access_requests for insert to authenticated
  with check (requester_id = (select auth.uid()) and status = 'pending' and decided_by is null and decided_at is null
              and app.can_request_ai_access(requested_scope));
drop policy if exists ai_access_requests_decide on public.ai_access_requests;
create policy ai_access_requests_decide on public.ai_access_requests for update to authenticated
  using ((select app.role())::text = 'super_admin' and status in ('pending','approved'))
  with check ((select app.role())::text = 'super_admin' and status in ('approved','declined','revoked')
              and decided_by = (select auth.uid()) and decided_at is not null);

-- The log: the owner reads. Nobody writes, changes or deletes a row through the API, the server included.
alter table public.ai_activity_logs enable row level security;
revoke all on public.ai_activity_logs from public, anon, authenticated, service_role;
grant select on public.ai_activity_logs to authenticated;
drop policy if exists ai_activity_logs_owner_select on public.ai_activity_logs;
create policy ai_activity_logs_owner_select on public.ai_activity_logs for select to authenticated
  using ((select app.role())::text = 'super_admin');

-- Sign-in codes: no policy and no grant. Only the two functions touch them.
alter table public.ai_oauth_codes enable row level security;
revoke all on public.ai_oauth_codes from public, anon, authenticated, service_role;

-- Keys: the owner's screen shows whose each one is. assigned_to, request_id and client_channel are never written through the API.
grant select (assigned_to, request_id, client_channel) on public.mcp_access_tokens to authenticated;

revoke all on function app.ai_access_allows(uuid, text) from public, anon, authenticated;
revoke all on function app.mcp_scope(text) from public, anon, authenticated;
revoke all on function app.mcp_require(text, boolean) from public, anon, authenticated;
revoke all on function app.mcp_product(uuid) from public, anon, authenticated;
revoke all on function app.log_ai_activity(text, text, text, integer, text) from public, anon, authenticated;
revoke all on function app.guard_ai_access_request() from public, anon, authenticated;
revoke all on function app.ai_request_revoked() from public, anon, authenticated;
revoke all on function app.mcp_token_revoked() from public, anon, authenticated;
revoke all on function app.can_request_ai_access(text) from public, anon;
grant execute on function app.can_request_ai_access(text) to authenticated;

-- For signed-in people. Each checks the caller itself.
revoke all on function public.grant_ai_access(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.claim_approved_ai_request(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.my_ai_access() from public, anon, authenticated, service_role;
revoke all on function public.ai_oauth_issue_code(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.grant_ai_access(uuid, text, text) to authenticated;
grant execute on function public.claim_approved_ai_request(uuid, text, text) to authenticated;
grant execute on function public.my_ai_access() to authenticated;
grant execute on function public.ai_oauth_issue_code(text, text, text, text, text, text) to authenticated;

-- For the server only.
revoke all on function public.ai_oauth_exchange(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.mcp_log_activity(text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_health(text) from public, anon, authenticated;
grant execute on function public.ai_oauth_exchange(text, text, text, text, text, text, text) to service_role;
grant execute on function public.mcp_log_activity(text, text, text, integer, text) to service_role;
grant execute on function public.mcp_catalogue_health(text) to service_role;
-- <<< 067:access

-- >>> 068:access
-- ---------------------------------------------------------------------
-- 7. Catalogue views (append new columns only: CREATE OR REPLACE VIEW safe)
-- ---------------------------------------------------------------------

-- Staff price-free product view (066 columns + is_promo, promo_display_floor).
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags,
         p.is_promo, p.promo_display_floor
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

-- Staff MRP-only product view (036 columns + is_promo, promo_display_floor).
create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price,
         (case when (select app.role()::text) = 'marketing_staff' then null else p.gst_rate end)::numeric(5,2) as gst_rate,
         p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text,
         p.is_promo, p.promo_display_floor
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and p.is_active = true
     and p.publish_status = 'PUBLISHED';

-- Staff price-free variants view (018 columns + promo_stock ONLY when parent product is_promo = true).
create or replace view public.product_variants_public with (security_invoker = false) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images,
         v.is_hero, v.is_active,
         case when p.is_promo then coalesce(v.promo_stock, 0) else null end as promo_stock
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where (select auth.uid()) is not null
     and v.is_active = true
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

-- Dealer product view (055 columns + is_promo).
-- Promo products appear ONLY when promo_catalogue is enabled, dealer_visible = true, within [starts_at, ends_at],
-- AND the product satisfies the firm's existing dealer_orgs brand/visibility/scope rules (055).
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'MRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included,
         p.is_promo
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and (not p.is_promo or (select app.promo_dealer_open()))
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and (not exists (select 1 from public.product_variants v0 where v0.product_id = p.id and v0.is_active)
          or exists (select 1 from public.product_variants v1 where v1.product_id = p.id and v1.is_active
                       and app.dealer_variant_in_scope(v1.id, v1.price_delta, p.mrp_price, p.dp_price,
                             o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis)));

-- Dealer variants view (055 columns + promo_in_stock boolean + promo_stock_visible int ONLY when Owner enabled it).
-- Raw stock counts stay strictly NULL when show_dealer_promo_count is false!
create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'MRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included,
         case when p.is_promo then (coalesce(v.promo_stock, 0) > 0) else null end as promo_in_stock,
         case when p.is_promo and (select app.promo_show_dealer_count()) then coalesce(v.promo_stock, 0) else null end as promo_stock_visible
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and (not p.is_promo or (select app.promo_dealer_open()))
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
           o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis);

revoke all on public.products_public, public.products_mrp, public.product_variants_public, public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.products_public, public.products_mrp, public.product_variants_public, public.dealer_products, public.dealer_variants to authenticated;

-- ---------------------------------------------------------------------
-- 8. Pool-isolated catalogue helper RPCs (regular = not is_promo; promo = is_promo)
-- ---------------------------------------------------------------------

-- Existing signatures updated to exclude promo products so standard brand catalogues stay 100% pure.
create or replace function public.catalogue_categories(p_brands public.brand_pool[] default null)
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.products_public p, unnest(p.categories) as c
   where not p.is_promo
     and (p_brands is null or p.brand = any (p_brands))
   group by c
   order by count(*) desc, c
$$;

create or replace function public.catalogue_colours(
  p_brands text[] default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.products_public p
      join public.product_variants_public v on v.product_id = p.id
     where not p.is_promo
       and (p_brands is null or p.brand::text = any (p_brands))
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (select * from raw_colours where clean_name <> ''),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (select ckey, count(distinct product_id) as products from non_empty group by ckey)
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;

create or replace function public.catalogue_letters(
  p_brands text[] default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.products_public p
   where not p.is_promo
     and (p_brands is null or p.brand::text = any (p_brands))
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.product_variants_public v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;

create or replace function public.dealer_catalogue_categories(p_brand text default null)
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.dealer_products p, unnest(p.categories) as c
   where not p.is_promo
     and (p_brand is null or p.brand::text = p_brand)
   group by c
   order by count(*) desc, c asc
$$;

create or replace function public.dealer_catalogue_colours(
  p_brand text default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.dealer_products p
      join public.dealer_variants v on v.product_id = p.id
     where not p.is_promo
       and (p_brand is null or p.brand::text = p_brand)
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (select * from raw_colours where clean_name <> ''),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (select ckey, count(distinct product_id) as products from non_empty group by ckey)
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;

create or replace function public.dealer_catalogue_letters(
  p_brand text default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.dealer_products p
   where not p.is_promo
     and (p_brand is null or p.brand::text = p_brand)
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.dealer_variants v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;

create or replace function public.dealer_brand_counts()
returns table (brand text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select p.brand::text as brand, count(*) as products
    from public.dealer_products p
   where not p.is_promo
   group by p.brand::text
$$;

-- Dedicated Promotions-only SECURITY INVOKER RPCs (staff + dealer).
create or replace function public.promo_catalogue_categories()
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.products_public p, unnest(p.categories) as c
   where p.is_promo
   group by c
   order by count(*) desc, c
$$;

create or replace function public.promo_catalogue_colours(p_category text default null)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.products_public p
      join public.product_variants_public v on v.product_id = p.id
     where p.is_promo
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (select * from raw_colours where clean_name <> ''),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (select ckey, count(distinct product_id) as products from non_empty group by ckey)
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;

create or replace function public.promo_catalogue_letters(
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.products_public p
   where p.is_promo
     and (p_category is null or p.categories @> array[p_category])
     and (
       not coalesce(p_in_stock, false)
       or (
         not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb)
         and exists (
           select 1 from public.product_variants_public v
            where v.product_id = p.id and coalesce(v.promo_stock, 0) > 0
         )
       )
     )
     and (
       p_colour is null
       or exists (
         select 1 from public.product_variants_public v
          where v.product_id = p.id and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;

create or replace function public.dealer_promo_categories()
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.dealer_products p, unnest(p.categories) as c
   where p.is_promo
     and not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb)
     and exists (
       select 1 from public.dealer_variants dv
        where dv.product_id = p.id and coalesce(dv.promo_in_stock, false)
     )
   group by c
   order by count(*) desc, c asc
$$;

create or replace function public.dealer_promo_colours(p_category text default null)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.dealer_products p
      join public.dealer_variants v on v.product_id = p.id
     where p.is_promo
       and not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb)
       and coalesce(v.promo_in_stock, false)
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (select * from raw_colours where clean_name <> ''),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (select ckey, count(distinct product_id) as products from non_empty group by ckey)
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;

create or replace function public.dealer_promo_letters(
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.dealer_products p
   where p.is_promo
     and not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb)
     and exists (
       select 1 from public.dealer_variants v
        where v.product_id = p.id and coalesce(v.promo_in_stock, false)
     )
     and (p_category is null or p.categories @> array[p_category])
     and (
       p_colour is null
       or exists (
         select 1 from public.dealer_variants v
          where v.product_id = p.id
            and coalesce(v.promo_in_stock, false)
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;

-- Update my_dealer_catalogue_shape (055 + promo availability metadata; counts ONLY in-stock promo models; never exposes piece counts).
create or replace function public.my_dealer_catalogue_shape() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'stamp', left(md5(
      o.id::text || ':' || coalesce(o.catalogue_access_updated_at::text, '') || ':' ||
      array_to_string(o.allowed_brands, ',') || ':' ||
      coalesce((select s.window_open::text || ':' || s.dealer_visible::text || ':' || s.show_dealer_promo_count::text || ':' || coalesce(s.ends_at::text, '') from app.promo_settings() s), '')
    ), 12),
    'brands', coalesce((select jsonb_agg(distinct d.brand order by d.brand) from public.dealer_products d where not d.is_promo), '[]'::jsonb),
    'promo_open', (select app.promo_dealer_open()),
    'promo_count', (
      select count(*)::int
        from public.dealer_products d
       where d.is_promo
         and not (coalesce(d.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb)
         and exists (
           select 1 from public.dealer_variants dv
            where dv.product_id = d.id and coalesce(dv.promo_in_stock, false)
         )
    ),
    'promo_title', coalesce((select s.title from app.promo_settings() s), 'Promotions'),
    'promo_starts_at', (select s.starts_at from app.promo_settings() s),
    'promo_ends_at', (select s.ends_at from app.promo_settings() s),
    'promo_show_count', (select app.promo_show_dealer_count())
  )
    from public.dealer_orgs o
   where o.id = app.dealer_org_id() and app.session_ok() and app.role()::text in ('dealer_owner','dealer_staff')
$$;

-- ---------------------------------------------------------------------
-- 9. RLS & Grants
-- ---------------------------------------------------------------------

-- promo_stock_ledger: read-only for Owner & manage_products managers; zero direct client writes.
alter table public.promo_stock_ledger enable row level security;
revoke all on public.promo_stock_ledger from public, anon, authenticated;
grant select on public.promo_stock_ledger to authenticated;
grant all on public.promo_stock_ledger to service_role;

drop policy if exists promo_stock_ledger_admin_select on public.promo_stock_ledger;
create policy promo_stock_ledger_admin_select on public.promo_stock_ledger for select to authenticated
  using ((select app.can_manage_promotions()));

-- app_settings: internal staff may read promo_catalogue; direct writes restricted (managed via admin_set_promo_settings).
drop policy if exists settings_promo_catalogue_select on public.app_settings;
create policy settings_promo_catalogue_select on public.app_settings for select to authenticated
  using (key = 'promo_catalogue' and (select app.is_internal()));

drop policy if exists settings_promo_catalogue_write_insert on public.app_settings;
create policy settings_promo_catalogue_write_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'promo_catalogue' or (select app.is_admin()));

drop policy if exists settings_promo_catalogue_write_update on public.app_settings;
create policy settings_promo_catalogue_write_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'promo_catalogue' or (select app.is_admin()))
  with check (key <> 'promo_catalogue' or (select app.is_admin()));

drop policy if exists settings_promo_catalogue_write_delete on public.app_settings;
create policy settings_promo_catalogue_write_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'promo_catalogue' or (select app.is_admin()));

-- Private helpers: keep stock mutation engine uncallable directly by authenticated clients.
revoke all on function app.promo_settings() from public, anon, authenticated;
revoke all on function app.promo_dealer_open() from public, anon, authenticated;
revoke all on function app.promo_show_dealer_count() from public, anon, authenticated;
revoke all on function app.can_manage_promotions() from public, anon, authenticated;
revoke all on function app.apply_promo_stock(uuid, integer, uuid, text, text) from public, anon, authenticated;
revoke all on function app.sync_order_item_promo_stock() from public, anon, authenticated;
revoke all on function app.release_order_promo_stock_on_cancel() from public, anon, authenticated;
-- finalize_quotation is SECURITY INVOKER so authenticated needs execute on quote_blockers and reserve_order_promo_stock (both check permissions internally).
revoke all on function app.quote_blockers(uuid) from public, anon;
grant execute on function app.quote_blockers(uuid) to authenticated;
revoke all on function app.reserve_order_promo_stock(uuid) from public, anon;
grant execute on function app.reserve_order_promo_stock(uuid) to authenticated;

-- Public RPCs
revoke all on function public.reserve_promo_stock(uuid, integer, uuid, text) from public, anon;
grant execute on function public.reserve_promo_stock(uuid, integer, uuid, text) to authenticated, service_role;

revoke all on function public.admin_set_promo_product(uuid, boolean, jsonb, text, boolean) from public, anon;
grant execute on function public.admin_set_promo_product(uuid, boolean, jsonb, text, boolean) to authenticated, service_role;

revoke all on function public.admin_set_promo_settings(jsonb) from public, anon;
grant execute on function public.admin_set_promo_settings(jsonb) to authenticated;

revoke all on function public.admin_promo_ledger(integer, uuid) from public, anon;
grant execute on function public.admin_promo_ledger(integer, uuid) to authenticated;

revoke all on function public.promo_in_draft_counts(uuid) from public, anon;
grant execute on function public.promo_in_draft_counts(uuid) to authenticated;

revoke all on function public.finalize_quotation(uuid) from public, anon;
grant execute on function public.finalize_quotation(uuid) to authenticated, service_role;

revoke all on function public.log_dealer_enquiry(jsonb) from public, anon;
grant execute on function public.log_dealer_enquiry(jsonb) to authenticated;

revoke all on function public.my_dealer_catalogue_shape() from public, anon;
grant execute on function public.my_dealer_catalogue_shape() to authenticated;

revoke all on function public.catalogue_categories(public.brand_pool[]) from public, anon;
grant execute on function public.catalogue_categories(public.brand_pool[]) to authenticated;
revoke all on function public.catalogue_colours(text[], text) from public, anon;
grant execute on function public.catalogue_colours(text[], text) to authenticated;
revoke all on function public.catalogue_letters(text[], text, text, boolean) from public, anon;
grant execute on function public.catalogue_letters(text[], text, text, boolean) to authenticated;
revoke all on function public.dealer_catalogue_categories(text) from public, anon;
grant execute on function public.dealer_catalogue_categories(text) to authenticated;
revoke all on function public.dealer_catalogue_colours(text, text) from public, anon;
grant execute on function public.dealer_catalogue_colours(text, text) to authenticated;
revoke all on function public.dealer_catalogue_letters(text, text, text, boolean) from public, anon;
grant execute on function public.dealer_catalogue_letters(text, text, text, boolean) to authenticated;
revoke all on function public.dealer_brand_counts() from public, anon;
grant execute on function public.dealer_brand_counts() to authenticated;

revoke all on function public.promo_catalogue_categories() from public, anon;
grant execute on function public.promo_catalogue_categories() to authenticated;
revoke all on function public.promo_catalogue_colours(text) from public, anon;
grant execute on function public.promo_catalogue_colours(text) to authenticated;
revoke all on function public.promo_catalogue_letters(text, text, boolean) from public, anon;
grant execute on function public.promo_catalogue_letters(text, text, boolean) to authenticated;
revoke all on function public.dealer_promo_categories() from public, anon;
grant execute on function public.dealer_promo_categories() to authenticated;
revoke all on function public.dealer_promo_colours(text) from public, anon;
grant execute on function public.dealer_promo_colours(text) to authenticated;
revoke all on function public.dealer_promo_letters(text, text, boolean) from public, anon;
grant execute on function public.dealer_promo_letters(text, text, boolean) to authenticated;
-- <<< 068:access
