-- =====================================================================
-- INDFURN Smart Catalogue — 008_manager_hierarchy_permissions.sql  (Phase A: Owner → Managers → feature-controlled staff)
-- Idempotent. Safe to re-run after 001-007. 001/002 carry the same blocks (between the `>>> 008:` markers, verbatim)
-- for fresh installs; `npm run local:smoke` checks that the copies match.
--
--   * user_role gains manager, accounts_staff, production_staff (existing values untouched)
--   * profiles.manager_id (→ profiles, set null, indexed) and profiles.permissions (jsonb of booleans)
--   * permission keys: view_catalogue, view_mrp, view_dp, manage_customers, create_orders, verify_stock, log_claims,
--     manage_products, manage_team
--   * hard ceilings, enforced in SQL (trigger clamps what is stored, app.has_permission re-applies them on read):
--       - view_dp needs view_mrp; manage_products needs view_dp; create_orders / verify_stock need view_mrp
--       - warehouse_staff, production_staff and anyone in a Warehouse / Production department: no prices, no customers,
--         no orders (view_mrp = view_dp = manage_customers = create_orders = verify_stock = manage_products = false)
--       - manage_team only for managers; super_admin always has everything
--   * managers insert / update / deactivate ONLY their own staff (manager_id = auth.uid(), operational roles only) and
--     can never grant a flag they do not hold themselves (BEFORE INSERT OR UPDATE trigger)
--   * price reads: base `products` (has dp_price) needs view_dp; new view `products_mrp` (no dp_price) needs view_mrp;
--     `product_variants` needs view_mrp; everyone else reads only products_public / product_variants_public
--
-- New enum values are compared as TEXT everywhere in this file: Postgres refuses to use an enum value in the same
-- transaction that added it, and the Supabase SQL editor (and the local runner) run a file as one transaction.
-- =====================================================================

-- >>> 008:enum
alter type public.user_role add value if not exists 'manager';
alter type public.user_role add value if not exists 'accounts_staff';
alter type public.user_role add value if not exists 'production_staff';
-- <<< 008:enum

-- >>> 008:columns
alter table public.profiles add column if not exists manager_id uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists permissions jsonb not null default '{}'::jsonb;
create index if not exists profiles_manager_idx on public.profiles(manager_id);

alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') or employee_code is not null
);
-- <<< 008:columns

-- >>> 008:functions
-- Pure helpers (immutable, no table access). Mirrored in TypeScript by src/lib/auth/permissions.ts (smoke checks parity).
create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_products','manage_team','manage_media']
$$;

create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

-- Roles a manager may create and manage (never super_admin, manager or dealer roles).
create or replace function app.is_team_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

-- Warehouse / production people never see a price, a customer or an order, whatever their flags say.
create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('warehouse_staff','production_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

-- Flags a role starts with (a new profile with '{}' or a role change that leaves the flags alone gets these).
create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'      then app.permission_keys()
      when 'manager'          then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_team']
      when 'sales_staff'      then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims']
      when 'accounts_staff'   then array['view_catalogue','view_mrp','view_dp','create_orders','verify_stock']
      when 'warehouse_staff'  then array['view_catalogue','log_claims']
      when 'production_staff' then array['view_catalogue','log_claims']
      when 'marketing_staff'  then array['view_catalogue','manage_media']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

-- Applies every ceiling to a set of flags. Always returns all ten keys as booleans.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never dealer price, customers, orders or product pricing; MRP and claims only if switched on.
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp and not mkt;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp and not mkt, false),
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp and not mkt, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    -- 013: product photos and Home banners only. Needs the catalogue, never a price; never warehouse / production.
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- The caller's effective flag (false when signed out, inactive, unapproved or unknown key). Used by RLS and RPCs.
create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions) -> p_permission = 'true'::jsonb
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
  ), false)
$$;

create or replace function app.is_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text = 'manager', false)
$$;

create or replace function app.is_internal() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_internal_role(app.role()::text)
$$;

create or replace function app.can_manage_customers() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('manage_customers')
$$;

-- Orders, quotations, PIs and payments: anyone who creates orders or verifies stock (all of them need view_mrp).
create or replace function app.can_work_orders() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('create_orders') or app.has_permission('verify_stock')
$$;

-- Legacy name kept for the M4/M5 RPCs and policies: "a commercial user" = owner, customer handlers, order handlers.
-- Same answer as before for super_admin / sales_staff / warehouse_staff with their default flags.
create or replace function app.is_sales_or_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text = 'super_admin', false) or app.can_manage_customers() or app.can_work_orders()
$$;

-- RPC for the app: the signed-in person's effective flags (all false when not active + approved).
create or replace function public.my_permissions() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions)
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
  ), app.default_permissions(null))
$$;

-- Guard for every profile write:
--   1. permissions must be an object of known keys with boolean values
--   2. defaults: INSERT with '{}' gets the role defaults; a role change that leaves the flags untouched gets the new role's defaults
--   3. manager_id must point at a manager or the owner (checked when it changes); an owner has no manager; nobody manages themselves
--   4. caller: service role / SQL (no auth.uid()) and the owner may write anything; a manager only their own team, only
--      operational roles, and only flags they hold themselves; any other session is refused
--   5. the ceilings are applied to what is stored (effective_permissions)
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  if new.permissions is null then
    new.permissions := '{}'::jsonb;
  end if;
  if jsonb_typeof(new.permissions) <> 'object' then
    raise exception 'permissions must be a JSON object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(new.permissions) loop
    if not (v_key = any(app.permission_keys())) then
      raise exception 'Unknown permission "%"', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(new.permissions -> v_key) <> 'boolean' then
      raise exception 'Permission "%" must be true or false', v_key using errcode = '22023';
    end if;
  end loop;

  if tg_op = 'INSERT' then
    if new.permissions = '{}'::jsonb then
      new.permissions := app.default_permissions(new.role::text);
    end if;
  elsif new.role is distinct from old.role and new.permissions = old.permissions then
    new.permissions := app.default_permissions(new.role::text);
  end if;

  if new.manager_id is not null and (tg_op = 'INSERT' or new.manager_id is distinct from old.manager_id) then
    if new.manager_id = new.id then
      raise exception 'A person cannot be their own manager' using errcode = '22023';
    end if;
    select p.role::text into v_mgr from public.profiles p where p.id = new.manager_id;
    if v_mgr is null or v_mgr not in ('manager','super_admin') then
      raise exception 'manager_id must point at a manager or the owner' using errcode = '22023';
    end if;
  end if;
  if new.role::text = 'super_admin' and new.manager_id is not null then
    raise exception 'The owner account has no manager' using errcode = '22023';
  end if;

  if v_uid is not null and coalesce(auth.role(), '') <> 'service_role' then
    v_caller := app.role()::text;
    if v_caller = 'super_admin' then
      null; -- the owner may set anything; the ceilings below still apply
    elsif v_caller = 'manager' then
      if not app.is_team_role(new.role::text) then
        raise exception 'Managers can only add sales, warehouse, accounts or production staff' using errcode = '42501';
      end if;
      if new.manager_id is distinct from v_uid then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and (old.manager_id is distinct from v_uid or not app.is_team_role(old.role::text)) then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if new.dealer_org_id is not null then
        raise exception 'Managers cannot attach dealer organisations' using errcode = '42501';
      end if;
      v_prev := case when tg_op = 'UPDATE' then app.effective_permissions(old.role::text, old.department, old.permissions) else '{}'::jsonb end;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key) then
          raise exception 'You cannot grant "%" because you do not have it yourself', v_key using errcode = '42501';
        end if;
      end loop;
    else
      raise exception 'Only the owner or a manager can change staff accounts' using errcode = '42501';
    end if;
  end if;

  new.permissions := app.effective_permissions(new.role::text, new.department, new.permissions);
  return new;
end $$;

drop trigger if exists profiles_guard_write on public.profiles;
create trigger profiles_guard_write before insert or update on public.profiles
  for each row execute function app.guard_profile_write();

-- Backfill: existing rows get their role defaults (the trigger clamps them). Rows that already have flags are re-clamped only.
update public.profiles set permissions = app.default_permissions(role::text) where permissions = '{}'::jsonb;
update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

-- Belt and braces: even with the trigger disabled, stored flags can never break the price ceilings.
alter table public.profiles drop constraint if exists profiles_permissions_object;
alter table public.profiles add constraint profiles_permissions_object check (jsonb_typeof(permissions) = 'object');
alter table public.profiles drop constraint if exists profiles_dp_needs_mrp;
alter table public.profiles add constraint profiles_dp_needs_mrp check (
  permissions -> 'view_dp' is distinct from 'true'::jsonb or permissions -> 'view_mrp' = 'true'::jsonb
);
alter table public.profiles drop constraint if exists profiles_price_ceiling;
alter table public.profiles add constraint profiles_price_ceiling check (
  not app.is_price_blocked(role::text, department)
  or (permissions -> 'view_mrp' is distinct from 'true'::jsonb and permissions -> 'view_dp' is distinct from 'true'::jsonb)
);
-- <<< 008:functions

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
