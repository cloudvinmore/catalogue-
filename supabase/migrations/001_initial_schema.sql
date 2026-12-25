-- =====================================================================
-- INDFURN Smart Catalogue — 001_initial_schema.sql
-- Idempotent: safe to run more than once in the Supabase SQL editor.
-- Creates enums, 14 PRD tables + doc_sequences, indexes, triggers,
-- helper functions (schema `app`), and storage buckets.
-- RLS policies + price-safe views live in 002_rls_policies.sql.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create schema if not exists app;          -- private helpers (NOT exposed via PostgREST)

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
do $$ begin create type public.user_role as enum ('super_admin','sales_staff','warehouse_staff','dealer_owner','dealer_staff'); exception when duplicate_object then null; end $$;
do $$ begin create type public.approval_status as enum ('APPROVED','PENDING','REJECTED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.brand_pool as enum ('WESTLA','WONDERWOOD','GENERAL'); exception when duplicate_object then null; end $$;
do $$ begin create type public.brand_view as enum ('WESTLA','WONDERWOOD','BOTH'); exception when duplicate_object then null; end $$;
do $$ begin create type public.markup_type as enum ('PERCENT','FIXED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.customer_segment as enum ('B2B_REGISTERED','B2B_UNREGISTERED','RETAIL','ARCHITECT_DESIGNER'); exception when duplicate_object then null; end $$;
do $$ begin create type public.gst_health as enum ('HEALTHY','CAUTION','HIGH_RISK','NOT_CHECKED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.doc_type as enum ('DRAFT','QUOTATION','PI'); exception when duplicate_object then null; end $$;
do $$ begin create type public.order_status as enum ('DRAFT','QUOTATION_SENT','PENDING_STOCK_CHECK','STOCK_VERIFIED','PI_LOCKED','ADVANCE_PAID','FULLY_PAID','CANCELLED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.pricing_tier as enum ('DP','MRP'); exception when duplicate_object then null; end $$;
do $$ begin create type public.payment_mode as enum ('PAYMENT_LINK','CASH','BANK_TRANSFER'); exception when duplicate_object then null; end $$;
do $$ begin create type public.gst_type as enum ('INTRA_STATE','INTER_STATE'); exception when duplicate_object then null; end $$;
do $$ begin create type public.discount_type as enum ('PERCENT','FIXED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.payment_gateway as enum ('RAZORPAY','CASHFREE','MOCK'); exception when duplicate_object then null; end $$;
do $$ begin create type public.link_status as enum ('ACTIVE','PAID','EXPIRED','CANCELLED'); exception when duplicate_object then null; end $$;
do $$ begin create type public.claim_type as enum ('MANUFACTURING_DEFECT','TRANSIT_DAMAGE','MISSING_PART','CUSTOMER_RETURN'); exception when duplicate_object then null; end $$;
do $$ begin create type public.claim_status as enum ('OPEN','UNDER_REVIEW','RESOLVED','REJECTED'); exception when duplicate_object then null; end $$;
-- Phase A roles (also in 008; added with ALTER so existing databases gain them too)
-- >>> 008:enum
alter type public.user_role add value if not exists 'manager';
alter type public.user_role add value if not exists 'accounts_staff';
alter type public.user_role add value if not exists 'production_staff';
-- <<< 008:enum
-- >>> 013:enum
alter type public.user_role add value if not exists 'marketing_staff';
-- <<< 013:enum

-- >>> 021:enum
alter type public.user_role add value if not exists 'security_staff';
-- <<< 021:enum
-- >>> 035:enum
alter type public.brand_view add value if not exists 'GENERAL';
-- <<< 035:enum
-- >>> 045:enum
alter type public.user_role add value if not exists 'ops_staff';
-- <<< 045:enum

-- ---------------------------------------------------------------------
-- Generic triggers
-- ---------------------------------------------------------------------
create or replace function app.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 2. dealer_orgs (Phase 2) — created before profiles (FK)
-- ---------------------------------------------------------------------
create table if not exists public.dealer_orgs (
  id                    uuid primary key default gen_random_uuid(),
  shop_name             text not null,
  gstin                 text,
  assigned_brand        public.brand_view not null default 'BOTH',
  default_markup_type   public.markup_type not null default 'PERCENT',
  default_markup_value  numeric(10,2) not null default 0 check (default_markup_value >= 0),
  created_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 1. profiles
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id                    uuid primary key references auth.users(id) on delete cascade,
  employee_code         text unique check (employee_code is null or employee_code = upper(employee_code)),
  username              text unique,
  full_name             text not null,
  phone                 text,
  designation           text,
  department            text,
  organisation          text default 'Indfurn',   -- ID card details (004 adds the same columns to existing databases)
  doj                   date,
  blood_group           text,
  emergency_phone       text,
  role                  public.user_role not null,
  dealer_org_id         uuid references public.dealer_orgs(id) on delete set null,
  approval_status       public.approval_status not null default 'APPROVED',
  assigned_salesman_id  uuid references public.profiles(id) on delete set null,
  can_share             boolean not null default false,
  is_active             boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint profiles_internal_has_code check (
    role not in ('super_admin','sales_staff','warehouse_staff') or employee_code is not null
  )
);
create index if not exists profiles_role_idx on public.profiles(role) where is_active;
create index if not exists profiles_dealer_org_idx on public.profiles(dealer_org_id);
create index if not exists profiles_salesman_idx on public.profiles(assigned_salesman_id);
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();

-- Phase A: reporting line + feature flags (also in 008)
-- >>> 008:columns
alter table public.profiles add column if not exists manager_id uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists permissions jsonb not null default '{}'::jsonb;
create index if not exists profiles_manager_idx on public.profiles(manager_id);

alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') or employee_code is not null
);
-- <<< 008:columns

-- ---------------------------------------------------------------------
-- Role helpers (security definer, read profiles bypassing RLS).
-- A user only "has" a role when active and approved.
-- ---------------------------------------------------------------------
create or replace function app.role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
$$;

create or replace function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role() = 'super_admin', false)
$$;

create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and p.role in ('dealer_owner','dealer_staff')
$$;

-- Phase A permission helpers, is_internal / is_sales_or_admin (permission-aware), profile write guard (also in 008)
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

-- ---------------------------------------------------------------------
-- 3. products
-- ---------------------------------------------------------------------
create table if not exists public.products (
  id                 uuid primary key default gen_random_uuid(),
  sku_code           text not null unique check (sku_code = upper(sku_code) and length(sku_code) between 2 and 40),
  name               text not null check (length(name) between 1 and 200),
  brand              public.brand_pool not null,
  sub_brand          text,
  categories         text[] not null default '{}',
  description        text,
  specs              jsonb not null default '{}'::jsonb,
  manufacturer_info  text,
  dp_price           numeric(10,2) not null check (dp_price >= 0),
  mrp_price          numeric(10,2) not null check (mrp_price >= 0),
  gst_rate           numeric(5,2) not null default 18.00 check (gst_rate >= 0 and gst_rate <= 28),
  pieces_per_set     int not null default 1 check (pieces_per_set >= 1),
  tags               text[] not null default '{}',
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists products_categories_gin on public.products using gin (categories);
create index if not exists products_tags_gin on public.products using gin (tags);
create index if not exists products_brand_idx on public.products(brand) where is_active;
create index if not exists products_name_trgm on public.products using gin (name extensions.gin_trgm_ops);

-- Lowercase searchable text (SKU, name, sub-brand, categories, tags); kept fresh by the
-- normalize trigger, exposed in products_public. Added in M3 (see 003 for the backfill).
alter table public.products add column if not exists search_text text not null default '';
create index if not exists products_search_trgm on public.products using gin (search_text extensions.gin_trgm_ops);

create or replace function app.product_search_text(
  p_sku text, p_name text, p_sub_brand text, p_categories text[], p_tags text[]
) returns text
language sql immutable set search_path = '' as $$
  select lower(concat_ws(' ', p_sku, p_name, p_sub_brand,
                         array_to_string(p_categories, ' '), array_to_string(p_tags, ' ')))
$$;

create or replace function app.normalize_product() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.sku_code := upper(btrim(new.sku_code));
  new.categories := coalesce(array(select distinct btrim(c) from unnest(new.categories) c where btrim(c) <> ''), '{}');
  new.tags := coalesce(array(select distinct lower(btrim(t)) from unnest(new.tags) t where btrim(t) <> ''), '{}');
  new.search_text := app.product_search_text(new.sku_code, new.name, new.sub_brand, new.categories, new.tags);
  return new;
end $$;
drop trigger if exists products_normalize on public.products;
create trigger products_normalize before insert or update on public.products
  for each row execute function app.normalize_product();
drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at before update on public.products
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 4. product_variants
-- ---------------------------------------------------------------------
create table if not exists public.product_variants (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.products(id) on delete cascade,
  variant_sku  text not null unique check (variant_sku = upper(variant_sku) and length(variant_sku) between 2 and 50),
  color_name   text not null,
  color_hex    text check (color_hex is null or color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  price_delta  numeric(10,2) not null default 0,
  images       text[] not null default '{}',     -- storage object paths in bucket product-images
  is_hero      boolean not null default false,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists product_variants_product_idx on public.product_variants(product_id);
create unique index if not exists product_variants_one_hero on public.product_variants(product_id) where is_hero;

create or replace function app.normalize_variant() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.variant_sku := upper(btrim(new.variant_sku));
  if new.color_hex is not null then new.color_hex := upper(new.color_hex); end if;
  return new;
end $$;
drop trigger if exists product_variants_normalize on public.product_variants;
create trigger product_variants_normalize before insert or update on public.product_variants
  for each row execute function app.normalize_variant();
drop trigger if exists product_variants_updated_at on public.product_variants;
create trigger product_variants_updated_at before update on public.product_variants
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 5. dealer_catalogue_rules (Phase 2)
-- ---------------------------------------------------------------------
create table if not exists public.dealer_catalogue_rules (
  id                      uuid primary key default gen_random_uuid(),
  dealer_org_id           uuid not null references public.dealer_orgs(id) on delete cascade,
  product_id              uuid not null references public.products(id) on delete cascade,
  is_visible              boolean not null default true,
  custom_markup_override  numeric(10,2) check (custom_markup_override is null or custom_markup_override >= 0),
  unique (dealer_org_id, product_id)
);
create index if not exists dealer_rules_product_idx on public.dealer_catalogue_rules(product_id);

-- ---------------------------------------------------------------------
-- 6. customers
-- ---------------------------------------------------------------------
create table if not exists public.customers (
  id                    uuid primary key default gen_random_uuid(),
  full_name             text not null,
  mobile_number         text not null check (mobile_number ~ '^[6-9][0-9]{9}$'),
  whatsapp_number       text check (whatsapp_number is null or whatsapp_number ~ '^[6-9][0-9]{9}$'),
  business_name         text,
  segment               public.customer_segment not null,
  gstin                 text unique check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  gst_health_status     public.gst_health not null default 'NOT_CHECKED',
  billing_address       text,
  shipping_address      text,
  assigned_salesman_id  uuid references public.profiles(id) on delete set null,
  default_brand_view    public.brand_view not null default 'BOTH',
  card_front_url        text,
  card_back_url         text,
  visit_count           int not null default 1 check (visit_count >= 0),
  last_visited_at       timestamptz not null default now(),
  notes                 text,
  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now()
);
create index if not exists customers_mobile_idx on public.customers(mobile_number);
create index if not exists customers_salesman_idx on public.customers(assigned_salesman_id);
create index if not exists customers_created_by_idx on public.customers(created_by);

create or replace function app.normalize_customer() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.gstin is not null then new.gstin := nullif(upper(btrim(new.gstin)), ''); end if;
  return new;
end $$;
drop trigger if exists customers_normalize on public.customers;
create trigger customers_normalize before insert or update on public.customers
  for each row execute function app.normalize_customer();

-- ---------------------------------------------------------------------
-- 7. customer_visits
-- ---------------------------------------------------------------------
create table if not exists public.customer_visits (
  id                      uuid primary key default gen_random_uuid(),
  customer_id             uuid not null references public.customers(id) on delete cascade,
  handled_by              uuid references public.profiles(id) on delete set null,
  event_tag               text not null default 'DEC_2026_EXPO',
  brand_presented         public.brand_view,
  interested_categories   text[] not null default '{}',
  interested_product_ids  uuid[] not null default '{}',
  visit_notes             text,
  visited_at              timestamptz not null default now()
);
create index if not exists customer_visits_customer_idx on public.customer_visits(customer_id, visited_at desc);
create index if not exists customer_visits_handled_by_idx on public.customer_visits(handled_by);
create index if not exists customer_visits_event_idx on public.customer_visits(event_tag);

-- ---------------------------------------------------------------------
-- 8. gst_cache (server-only)
-- ---------------------------------------------------------------------
create table if not exists public.gst_cache (
  gstin           text primary key,
  legal_name      text,
  trade_name      text,
  status          text,
  address         text,
  filing_history  jsonb not null default '[]'::jsonb,
  health_rating   public.gst_health,
  raw_response    jsonb,
  fetched_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '30 days')
);

-- ---------------------------------------------------------------------
-- 9. orders_quotes
-- ---------------------------------------------------------------------
create table if not exists public.orders_quotes (
  id                       uuid primary key default gen_random_uuid(),
  doc_type                 public.doc_type not null default 'DRAFT',
  doc_number               text unique,
  customer_id              uuid not null references public.customers(id) on delete restrict,
  visit_id                 uuid references public.customer_visits(id) on delete set null,
  created_by               uuid references public.profiles(id) on delete set null,
  status                   public.order_status not null default 'DRAFT',
  pricing_tier             public.pricing_tier not null default 'MRP',
  subtotal                 numeric(12,2) not null default 0,
  item_discount_total      numeric(12,2) not null default 0,
  advance_paid             numeric(12,2) not null default 0 check (advance_paid >= 0),
  advance_discount_rate    numeric(5,2) not null default 10 check (advance_discount_rate between 0 and 100),
  advance_discount_amount  numeric(12,2) not null default 0,
  advance_payment_mode     public.payment_mode,
  gst_type                 public.gst_type not null default 'INTRA_STATE',
  gst_amount               numeric(12,2) not null default 0,
  grand_total              numeric(12,2) not null default 0,
  balance_payable          numeric(12,2) not null default 0,
  verified_by              uuid references public.profiles(id) on delete set null,
  verified_at              timestamptz,
  locked_at                timestamptz,
  notes                    text,
  revision_of_id           uuid references public.orders_quotes(id) on delete set null,
  stock_notes              text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
alter table public.orders_quotes add column if not exists revision_of_id uuid references public.orders_quotes(id) on delete set null;
alter table public.orders_quotes add column if not exists stock_notes text;
create index if not exists orders_revision_idx on public.orders_quotes(revision_of_id);
create index if not exists orders_customer_idx on public.orders_quotes(customer_id, created_at desc);
create index if not exists orders_visit_idx on public.orders_quotes(visit_id);
create index if not exists orders_created_by_idx on public.orders_quotes(created_by);
create index if not exists orders_verified_by_idx on public.orders_quotes(verified_by);
create index if not exists orders_status_idx on public.orders_quotes(status);
drop trigger if exists orders_updated_at on public.orders_quotes;
create trigger orders_updated_at before update on public.orders_quotes
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 10. order_items
-- ---------------------------------------------------------------------
create table if not exists public.order_items (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.orders_quotes(id) on delete cascade,
  product_id       uuid references public.products(id) on delete set null,
  variant_id       uuid references public.product_variants(id) on delete set null,
  sku_snapshot     text not null,
  name_snapshot    text not null,
  color_snapshot   text,
  image_snapshot   text,
  requested_qty    int not null check (requested_qty > 0),
  verified_qty     int check (verified_qty is null or verified_qty >= 0),
  base_unit_price  numeric(10,2) not null check (base_unit_price >= 0),
  discount_type    public.discount_type,
  discount_value   numeric(10,2) not null default 0 check (discount_value >= 0),
  net_unit_price   numeric(10,2) not null check (net_unit_price >= 0),
  gst_rate         numeric(5,2) not null default 18.00,
  line_total       numeric(12,2) not null,
  created_at       timestamptz not null default now()
);
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists order_items_product_idx on public.order_items(product_id);
create index if not exists order_items_variant_idx on public.order_items(variant_id);

-- ---------------------------------------------------------------------
-- PI immutability (PRD §9.4). Locked statuses: PI_LOCKED, ADVANCE_PAID, FULLY_PAID.
-- After lock only payment fields, status progression and notes may change.
-- ---------------------------------------------------------------------
create or replace function app.is_locked_status(s public.order_status) returns boolean
language sql immutable set search_path = '' as $$
  select s in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID')
$$;

create or replace function app.guard_locked_order() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if app.is_locked_status(old.status) then
      raise exception 'PI % is locked and cannot be deleted', coalesce(old.doc_number, old.id::text) using errcode = 'P0001';
    end if;
    return old;
  end if;

  if app.is_locked_status(old.status) then
    if new.status not in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID','CANCELLED') then
      raise exception 'Locked PI cannot move back to status %', new.status using errcode = 'P0001';
    end if;
    if (new.doc_type, new.doc_number, new.customer_id, new.pricing_tier, new.subtotal, new.item_discount_total,
        new.gst_type, new.gst_amount, new.grand_total, new.locked_at, new.verified_by, new.verified_at, new.created_by,
        new.revision_of_id, new.stock_notes)
       is distinct from
       (old.doc_type, old.doc_number, old.customer_id, old.pricing_tier, old.subtotal, old.item_discount_total,
        old.gst_type, old.gst_amount, old.grand_total, old.locked_at, old.verified_by, old.verified_at, old.created_by,
        old.revision_of_id, old.stock_notes) then
      raise exception 'PI % is locked; create a new revision instead of editing', coalesce(old.doc_number, old.id::text) using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_locked on public.orders_quotes;
create trigger orders_guard_locked before update or delete on public.orders_quotes
  for each row execute function app.guard_locked_order();

create or replace function app.guard_order_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if not (
       (old.status = 'DRAFT'               and new.status in ('QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'CANCELLED'))
    or (old.status = 'PENDING_STOCK_CHECK' and new.status in ('STOCK_VERIFIED', 'DRAFT', 'CANCELLED'))
    or (old.status = 'STOCK_VERIFIED'      and new.status in ('PI_LOCKED', 'DRAFT', 'CANCELLED'))
    or (old.status = 'QUOTATION_SENT'      and new.status = 'CANCELLED')
    or (old.status = 'PI_LOCKED'           and new.status in ('ADVANCE_PAID', 'FULLY_PAID', 'CANCELLED'))
    or (old.status = 'ADVANCE_PAID'        and new.status = 'FULLY_PAID')
  ) then
    raise exception 'An order cannot move from % to %', old.status, new.status using errcode = 'P0001';
  end if;
  if new.status = 'STOCK_VERIFIED' and (new.verified_by is null or new.verified_at is null) then
    raise exception 'Stock verification must record who verified it and when' using errcode = 'P0001';
  end if;
  if new.status = 'PI_LOCKED' and (new.verified_by is null or new.verified_at is null or new.doc_number is null or new.doc_number not like 'PI-%') then
    raise exception 'A PI can only be locked after stock verification, with a PI number' using errcode = 'P0001';
  end if;
  if new.status = 'QUOTATION_SENT' and (new.doc_number is null or new.doc_number not like 'QT-%') then
    raise exception 'A quotation needs a QT number' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_status on public.orders_quotes;
create trigger orders_guard_status before update on public.orders_quotes
  for each row execute function app.guard_order_status();

create or replace function app.guard_locked_items() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_status public.order_status;
  v_old_status public.order_status;
begin
  select o.status into v_status from public.orders_quotes o
   where o.id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if tg_op = 'UPDATE' and old.order_id <> new.order_id then
    select o.status into v_old_status from public.orders_quotes o where o.id = old.order_id;
    if v_old_status is not null and v_old_status <> 'DRAFT' then
      raise exception 'Items cannot be moved out of an order that is no longer a draft' using errcode = 'P0001';
    end if;
  end if;
  if v_status is null or v_status = 'DRAFT' then   -- no parent row = cascade from deleting a draft
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_status = 'PENDING_STOCK_CHECK' and tg_op = 'UPDATE' and old.order_id = new.order_id
     and (to_jsonb(new) - 'verified_qty' - 'line_total') = (to_jsonb(old) - 'verified_qty' - 'line_total') then
    return new;
  end if;
  if app.is_locked_status(v_status) then
    raise exception 'Order items of a locked PI cannot be changed' using errcode = 'P0001';
  end if;
  raise exception 'Items can only be changed while the order is a draft' using errcode = 'P0001';
end $$;
drop trigger if exists order_items_guard_locked on public.order_items;
create trigger order_items_guard_locked before insert or update or delete on public.order_items
  for each row execute function app.guard_locked_items();

-- ---------------------------------------------------------------------
-- 11. payment_links
-- ---------------------------------------------------------------------
create table if not exists public.payment_links (
  id                     uuid primary key default gen_random_uuid(),
  order_id               uuid not null references public.orders_quotes(id) on delete restrict,
  gateway                public.payment_gateway not null,
  gateway_link_id        text not null unique,
  short_url              text,
  qr_image_url           text,
  amount                 numeric(12,2) not null check (amount > 0),
  advance_discount_rate  numeric(5,2) not null default 10,
  status                 public.link_status not null default 'ACTIVE',
  expires_at             timestamptz not null,
  utr_number             text,
  payment_method         text,
  paid_at                timestamptz,
  raw_webhook            jsonb,
  created_at             timestamptz not null default now()
);
create index if not exists payment_links_order_idx on public.payment_links(order_id);

-- ---------------------------------------------------------------------
-- 12. damage_claims
-- ---------------------------------------------------------------------
create table if not exists public.damage_claims (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid references public.products(id) on delete set null,
  variant_id   uuid references public.product_variants(id) on delete set null,
  sku_scanned  text,
  customer_id  uuid references public.customers(id) on delete set null,
  claim_type   public.claim_type not null,
  photos       text[] not null default '{}' check (cardinality(photos) <= 4),
  notes        text,
  status       public.claim_status not null default 'OPEN',
  logged_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists damage_claims_status_idx on public.damage_claims(status, created_at desc);
create index if not exists damage_claims_product_idx on public.damage_claims(product_id);
create index if not exists damage_claims_variant_idx on public.damage_claims(variant_id);
create index if not exists damage_claims_customer_idx on public.damage_claims(customer_id);
create index if not exists damage_claims_logged_by_idx on public.damage_claims(logged_by);
drop trigger if exists damage_claims_updated_at on public.damage_claims;
create trigger damage_claims_updated_at before update on public.damage_claims
  for each row execute function app.set_updated_at();

-- Update 3: optional claim video + evidence folder check (also in 009)
-- >>> 009:claims
-- Optional short video evidence (storage path in the claim-videos bucket).
alter table public.damage_claims add column if not exists video_path text;
alter table public.damage_claims drop constraint if exists damage_claims_video_path_format;
alter table public.damage_claims add constraint damage_claims_video_path_format check (
  video_path is null or video_path ~ '^claims/[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp4|webm|mov)$'
);

-- Evidence must sit in the folder of the person who logged the claim. Uploads are only allowed into your own folder
-- (storage policies), so nobody can attach another person's photo or clip to their claim.
create or replace function app.guard_claim_evidence() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_path text;
begin
  if new.video_path is not null
     and (new.logged_by is null or split_part(new.video_path, '/', 2) <> new.logged_by::text) then
    raise exception 'The claim video must be uploaded by the person logging the claim' using errcode = '42501';
  end if;
  foreach v_path in array coalesce(new.photos, '{}'::text[]) loop
    if new.logged_by is null or split_part(v_path, '/', 1) <> 'claims' or split_part(v_path, '/', 2) <> new.logged_by::text then
      raise exception 'Claim photos must be uploaded by the person logging the claim' using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists damage_claims_guard_evidence on public.damage_claims;
create trigger damage_claims_guard_evidence before insert or update of photos, video_path on public.damage_claims
  for each row execute function app.guard_claim_evidence();
-- <<< 009:claims

-- ---------------------------------------------------------------------
-- 13. share_logs (Phase 2)
-- ---------------------------------------------------------------------
create table if not exists public.share_logs (
  id               uuid primary key default gen_random_uuid(),
  dealer_user_id   uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  product_id       uuid references public.products(id) on delete set null,
  recipient_name   text not null,
  recipient_phone  text not null,
  shared_at        timestamptz not null default now()
);
create index if not exists share_logs_dealer_idx on public.share_logs(dealer_user_id);
create index if not exists share_logs_product_idx on public.share_logs(product_id);

-- ---------------------------------------------------------------------
-- 14. app_settings
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);
drop trigger if exists app_settings_updated_at on public.app_settings;
create trigger app_settings_updated_at before update on public.app_settings
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------
-- 15. doc_sequences (internal) + next_doc_number('QT'|'PI') -> 'PI-2026-0001'
-- ---------------------------------------------------------------------
create table if not exists public.doc_sequences (
  prefix      text not null check (prefix in ('QT','PI')),
  year        int  not null,
  last_value  int  not null default 0,
  primary key (prefix, year)
);

create or replace function public.next_doc_number(p_prefix text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_next int;
begin
  if not app.is_sales_or_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.doc_sequences as s (prefix, year, last_value)
  values (upper(p_prefix), v_year, 1)
  on conflict (prefix, year) do update set last_value = s.last_value + 1
  returning s.last_value into v_next;
  return upper(p_prefix) || '-' || v_year || '-' || lpad(v_next::text, 4, '0');
end $$;

-- Update 3: product writes for catalogue editors (manage_products), also in 009
-- >>> 009:upsert
-- ---------------------------------------------------------------------
-- Atomic product + variant upsert used by the product form and bulk import.
-- security invoker: RLS still applies (products / variants writes need manage_products) + explicit check.
-- The owner holds manage_products; so does a catalogue editor the owner switched it on for (it needs view_dp).
-- Payload: [{ id?, sku_code, name, brand, sub_brand, categories[], description,
--            specs{}, manufacturer_info, dp_price, mrp_price, gst_rate,
--            pieces_per_set, tags[], is_active,
--            variants: [{ id?, variant_sku, color_name, color_hex, price_delta,
--                         images[], is_hero, is_active }] }]
-- p_prune_variants=true deletes variants of the product missing from payload.
-- ---------------------------------------------------------------------
create or replace function public.admin_upsert_products(p_products jsonb, p_prune_variants boolean default false)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_prod      jsonb;
  v_var       jsonb;
  v_pid       uuid;
  v_vid       uuid;
  v_keep      uuid[];
  v_ids       uuid[] := '{}';
  v_vcount    int := 0;
  v_has_hero  boolean;
begin
  if not app.has_permission('manage_products') then
    raise exception 'Only the owner or a catalogue editor can change products' using errcode = '42501';
  end if;
  if jsonb_typeof(p_products) <> 'array' then
    raise exception 'payload must be an array';
  end if;

  for v_prod in select * from jsonb_array_elements(p_products) loop
    v_pid := nullif(v_prod->>'id', '')::uuid;

    if v_pid is not null then
      update public.products set
        sku_code = v_prod->>'sku_code',
        name = v_prod->>'name',
        brand = (v_prod->>'brand')::public.brand_pool,
        sub_brand = nullif(v_prod->>'sub_brand', ''),
        categories = coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        description = nullif(v_prod->>'description', ''),
        specs = coalesce(v_prod->'specs', '{}'::jsonb),
        manufacturer_info = nullif(v_prod->>'manufacturer_info', ''),
        dp_price = (v_prod->>'dp_price')::numeric,
        mrp_price = (v_prod->>'mrp_price')::numeric,
        gst_rate = coalesce((v_prod->>'gst_rate')::numeric, 18),
        pieces_per_set = coalesce((v_prod->>'pieces_per_set')::int, 1),
        tags = coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        is_active = coalesce((v_prod->>'is_active')::boolean, true)
      where id = v_pid
      returning id into v_pid;
      if v_pid is null then
        raise exception 'Product % not found', v_prod->>'id';
      end if;
    else
      insert into public.products as p (sku_code, name, brand, sub_brand, categories, description, specs,
        manufacturer_info, dp_price, mrp_price, gst_rate, pieces_per_set, tags, is_active)
      values (
        v_prod->>'sku_code', v_prod->>'name', (v_prod->>'brand')::public.brand_pool,
        nullif(v_prod->>'sub_brand', ''),
        coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        nullif(v_prod->>'description', ''), coalesce(v_prod->'specs', '{}'::jsonb),
        nullif(v_prod->>'manufacturer_info', ''),
        (v_prod->>'dp_price')::numeric, (v_prod->>'mrp_price')::numeric,
        coalesce((v_prod->>'gst_rate')::numeric, 18), coalesce((v_prod->>'pieces_per_set')::int, 1),
        coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        coalesce((v_prod->>'is_active')::boolean, true))
      on conflict (sku_code) do update set
        name = excluded.name, brand = excluded.brand, sub_brand = excluded.sub_brand,
        categories = excluded.categories, description = excluded.description, specs = excluded.specs,
        manufacturer_info = excluded.manufacturer_info, dp_price = excluded.dp_price,
        mrp_price = excluded.mrp_price, gst_rate = excluded.gst_rate,
        pieces_per_set = excluded.pieces_per_set, tags = excluded.tags, is_active = excluded.is_active
      returning p.id into v_pid;
    end if;
    v_ids := v_ids || v_pid;

    v_keep := '{}';
    v_has_hero := exists (select 1 from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) x
                          where coalesce((x->>'is_hero')::boolean, false));
    if v_has_hero then
      update public.product_variants set is_hero = false where product_id = v_pid and is_hero;
    end if;

    for v_var in select * from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) loop
      v_vid := nullif(v_var->>'id', '')::uuid;
      if v_vid is not null then
        update public.product_variants set
          variant_sku = v_var->>'variant_sku',
          color_name = v_var->>'color_name',
          color_hex = nullif(v_var->>'color_hex', ''),
          price_delta = coalesce((v_var->>'price_delta')::numeric, 0),
          images = coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          is_hero = coalesce((v_var->>'is_hero')::boolean, false),
          is_active = coalesce((v_var->>'is_active')::boolean, true)
        where id = v_vid and product_id = v_pid
        returning id into v_vid;
        if v_vid is null then
          raise exception 'Variant % does not belong to product %', v_var->>'id', v_prod->>'sku_code';
        end if;
      else
        insert into public.product_variants as pv (product_id, variant_sku, color_name, color_hex,
          price_delta, images, is_hero, is_active)
        values (v_pid, v_var->>'variant_sku', v_var->>'color_name', nullif(v_var->>'color_hex', ''),
          coalesce((v_var->>'price_delta')::numeric, 0),
          coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          coalesce((v_var->>'is_hero')::boolean, false), coalesce((v_var->>'is_active')::boolean, true))
        on conflict (variant_sku) do update set
          color_name = excluded.color_name, color_hex = excluded.color_hex,
          price_delta = excluded.price_delta,
          -- bulk import sends no images: keep the existing photos
          images = case when cardinality(excluded.images) > 0 then excluded.images else pv.images end,
          is_hero = excluded.is_hero, is_active = excluded.is_active
          where pv.product_id = excluded.product_id
        returning pv.id into v_vid;
        if v_vid is null then
          raise exception 'Variant SKU % already belongs to another product', upper(v_var->>'variant_sku');
        end if;
      end if;
      v_keep := v_keep || v_vid;
      v_vcount := v_vcount + 1;
    end loop;

    if p_prune_variants then
      delete from public.product_variants where product_id = v_pid and not (id = any (v_keep));
    end if;

    -- guarantee exactly one hero when the product has variants
    if not exists (select 1 from public.product_variants where product_id = v_pid and is_hero) then
      update public.product_variants set is_hero = true
       where id = (select id from public.product_variants where product_id = v_pid
                   order by is_active desc, created_at limit 1);
    end if;
  end loop;

  return jsonb_build_object('products', cardinality(v_ids), 'variants', v_vcount, 'ids', to_jsonb(v_ids));
end $$;
-- <<< 009:upsert

-- ---------------------------------------------------------------------
-- Milestone 4: customer visit RPCs + directory indexes (006 adds the same to existing databases)
-- ---------------------------------------------------------------------
create index if not exists customers_segment_idx   on public.customers(segment);
create index if not exists customers_health_idx    on public.customers(gst_health_status);
create index if not exists customers_last_visit_idx on public.customers(last_visited_at desc);
create index if not exists customer_visits_visited_idx on public.customer_visits(visited_at desc);

-- ---------------------------------------------------------------------
-- New customer + their first visit in one transaction.
-- p_customer keys: full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
--                  billing_address, shipping_address, assigned_salesman_id, card_front_url, card_back_url, notes
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(p_customer jsonb, p_brand public.brand_view default 'BOTH')
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    (p_customer->>'segment')::public.customer_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    p_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid())
  returning id into v_customer;

  insert into public.customer_visits (customer_id, handled_by, brand_presented)
  values (v_customer, auth.uid(), p_brand)
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

-- ---------------------------------------------------------------------
-- Returning visitor: new visit row, visit_count + 1, last_visited_at = now(), remember the brand shown.
-- ---------------------------------------------------------------------
create or replace function public.start_customer_visit(p_customer uuid, p_brand public.brand_view default 'BOTH')
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id    uuid;
  v_visit uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = p_brand
   where id = p_customer
  returning id into v_id;
  if v_id is null then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_visits (customer_id, handled_by, brand_presented)
  values (p_customer, auth.uid(), p_brand)
  returning id into v_visit;
  return v_visit;
end $$;

-- ---------------------------------------------------------------------
-- Interest tracking: add a viewed product and its categories to a visit, de-duplicated.
-- ---------------------------------------------------------------------
create or replace function public.record_visit_interest(p_visit uuid, p_product uuid, p_categories text[] default '{}')
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can record interest' using errcode = '42501';
  end if;

  update public.customer_visits v
     set interested_product_ids =
           case when p_product = any (v.interested_product_ids) then v.interested_product_ids
                else (v.interested_product_ids || p_product) end,
         interested_categories =
           (select coalesce(array_agg(distinct c order by c), '{}')
              from unnest(v.interested_categories || coalesce(p_categories, '{}')) c
             where btrim(c) <> '')
   where v.id = p_visit;
end $$;

-- ---------------------------------------------------------------------
-- Milestone 5: order_payments ledger + order workflow RPCs (also in 007 for existing databases)
-- ---------------------------------------------------------------------
create table if not exists public.order_payments (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders_quotes(id) on delete restrict,
  mode               public.payment_mode not null,
  amount             numeric(12,2) not null check (amount > 0),
  reference          text,
  utr_number         text,
  payment_method     text,
  payment_link_id    uuid references public.payment_links(id) on delete set null,
  gateway_event_id   text unique,
  recorded_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists order_payments_order_idx on public.order_payments(order_id, created_at);
create index if not exists order_payments_link_idx on public.order_payments(payment_link_id);
create index if not exists order_payments_recorded_by_idx on public.order_payments(recorded_by);

-- Draft -> Quotation. No stock check. Assigns QT-YYYY-NNNN.
create or replace function public.finalize_quotation(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can become a quotation' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  n := public.next_doc_number('QT');
  update public.orders_quotes set doc_type = 'QUOTATION', doc_number = n, status = 'QUOTATION_SENT' where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- Draft -> Pending stock check (the PI path). Items freeze except verified_qty.
create or replace function public.request_stock_check(p_order uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare o public.orders_quotes;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can request a stock check' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can go for stock verification' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  update public.order_items set verified_qty = null where order_id = p_order;
  update public.orders_quotes
     set doc_type = 'PI', status = 'PENDING_STOCK_CHECK', verified_by = null, verified_at = null, stock_notes = null
   where id = p_order;
end $$;

-- Pending stock check -> Draft again (staff want to change items). Clears verification.
create or replace function public.reopen_draft(p_order uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare o public.orders_quotes;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can edit orders' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status not in ('PENDING_STOCK_CHECK', 'STOCK_VERIFIED') then
    raise exception 'Only an order waiting on stock verification can go back to draft' using errcode = 'P0001';
  end if;
  update public.orders_quotes
     set doc_type = 'DRAFT', status = 'DRAFT', verified_by = null, verified_at = null, stock_notes = null
   where id = p_order;
  update public.order_items set verified_qty = null where order_id = p_order;
end $$;

-- Staff confirm physical stock. p_items = [{id, verified_qty, line_total}] for EVERY item, p_totals = {subtotal, item_discount_total, gst_amount, grand_total}
-- (computed server-side from the verified quantities). Sets STOCK_VERIFIED + verified_by/at.
create or replace function public.confirm_stock_verified(p_order uuid, p_items jsonb, p_totals jsonb, p_notes text default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  it jsonb;
  v_item public.order_items;
  v_qty int;
  v_sum numeric := 0;
  v_count int := 0;
  v_any boolean := false;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can verify stock' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'PENDING_STOCK_CHECK' then
    raise exception 'Request a stock check first' using errcode = 'P0001';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    select * into v_item from public.order_items where id = (it->>'id')::uuid and order_id = p_order;
    if not found then raise exception 'Unknown item in the stock check' using errcode = 'P0001'; end if;
    v_qty := (it->>'verified_qty')::int;
    if v_qty is null or v_qty < 0 or v_qty > v_item.requested_qty then
      raise exception 'Verified quantity for % must be between 0 and %', v_item.sku_snapshot, v_item.requested_qty using errcode = 'P0001';
    end if;
    update public.order_items set verified_qty = v_qty, line_total = (it->>'line_total')::numeric where id = v_item.id;
    v_sum := v_sum + (it->>'line_total')::numeric;
    v_count := v_count + 1;
    if v_qty > 0 then v_any := true; end if;
  end loop;

  if v_count <> (select count(*) from public.order_items where order_id = p_order) then
    raise exception 'Every item must be checked' using errcode = 'P0001';
  end if;
  if not v_any then raise exception 'At least one item must be in stock' using errcode = 'P0001'; end if;
  if abs(v_sum - ((p_totals->>'subtotal')::numeric - (p_totals->>'item_discount_total')::numeric)) > 0.01
     or abs((v_sum + (p_totals->>'gst_amount')::numeric) - (p_totals->>'grand_total')::numeric) > 0.01 then
    raise exception 'Totals do not add up' using errcode = 'P0001';
  end if;

  update public.orders_quotes
     set subtotal = (p_totals->>'subtotal')::numeric,
         item_discount_total = (p_totals->>'item_discount_total')::numeric,
         gst_amount = (p_totals->>'gst_amount')::numeric,
         grand_total = (p_totals->>'grand_total')::numeric,
         balance_payable = (p_totals->>'grand_total')::numeric,
         stock_notes = nullif(btrim(p_notes), ''),
         status = 'STOCK_VERIFIED', verified_by = auth.uid(), verified_at = now()
   where id = p_order;
end $$;

-- Lock & generate the PI: only from STOCK_VERIFIED. Assigns PI-YYYY-NNNN, snapshots the advance rate from settings.
create or replace function public.lock_pi(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
  v_rate numeric := 10;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can lock a PI' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'STOCK_VERIFIED' then
    raise exception 'Confirm stock verification before locking the PI' using errcode = 'P0001';
  end if;
  begin
    select least(100, greatest(0, (s.value #>> '{}')::numeric)) into v_rate from public.app_settings s where s.key = 'default_advance_discount_rate';
  exception when others then v_rate := 10;
  end;
  v_rate := coalesce(v_rate, 10);
  n := public.next_doc_number('PI');
  update public.orders_quotes
     set doc_number = n, doc_type = 'PI', status = 'PI_LOCKED', locked_at = now(),
         advance_discount_rate = v_rate, balance_payable = grand_total
   where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- Revision = a NEW draft cloned from a quotation or an unpaid locked PI (quantities as verified). The source is never touched.
create or replace function public.create_order_revision(p_order uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  v_new uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create revisions' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status not in ('QUOTATION_SENT', 'PI_LOCKED') then
    raise exception 'Only a quotation or a locked PI with no advance can be revised' using errcode = 'P0001';
  end if;
  insert into public.orders_quotes (doc_type, customer_id, visit_id, created_by, status, pricing_tier, gst_type, notes, revision_of_id)
  values ('DRAFT', o.customer_id, o.visit_id, auth.uid(), 'DRAFT', o.pricing_tier, o.gst_type, o.notes, o.id)
  returning id into v_new;
  insert into public.order_items (order_id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot,
                                  requested_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total)
  select v_new, i.product_id, i.variant_id, i.sku_snapshot, i.name_snapshot, i.color_snapshot, i.image_snapshot,
         coalesce(i.verified_qty, i.requested_qty), i.base_unit_price, i.discount_type, i.discount_value, i.net_unit_price, i.gst_rate,
         round(i.net_unit_price * coalesce(i.verified_qty, i.requested_qty), 2)
    from public.order_items i
   where i.order_id = p_order and coalesce(i.verified_qty, i.requested_qty) > 0;
  return v_new;
end $$;

-- Record an advance (payment link webhook, cash or bank transfer). Atomic and idempotent per p_event.
--   advance_discount_amount = round2(advance_paid * rate / 100)      (rate snapshotted on the PI at lock time)
--   balance_payable         = max(0, round2(grand_total - advance_paid - advance_discount_amount))
-- Rejects an advance that would push the balance below zero (more than one paisa of overpayment).
create or replace function public.apply_advance(
  p_order uuid, p_amount numeric, p_mode public.payment_mode,
  p_reference text default null, p_utr text default null, p_method text default null,
  p_link uuid default null, p_event text default null, p_raw jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes;
  v_paid numeric;
  v_disc numeric;
  v_bal numeric;
  v_status public.order_status;
  v_pid uuid;
begin
  if not app.is_sales_or_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an advance amount above zero' using errcode = 'P0001';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;

  if p_event is not null and exists (select 1 from public.order_payments where gateway_event_id = p_event) then
    return jsonb_build_object('duplicate', true, 'advance_paid', o.advance_paid, 'advance_discount_amount', o.advance_discount_amount,
                              'balance_payable', o.balance_payable, 'status', o.status);
  end if;
  if o.status not in ('PI_LOCKED', 'ADVANCE_PAID') then
    raise exception 'Advances can be recorded on a locked PI only' using errcode = 'P0001';
  end if;

  v_paid := round(o.advance_paid + p_amount, 2);
  v_disc := round(v_paid * o.advance_discount_rate / 100, 2);
  if o.grand_total - v_paid - v_disc < -0.01 then
    raise exception 'That advance is more than this order needs. Reduce the amount.' using errcode = 'P0001';
  end if;
  v_bal := greatest(0, round(o.grand_total - v_paid - v_disc, 2));
  if v_bal <= 0.01 then v_bal := 0; end if;
  v_status := case when v_bal = 0 then 'FULLY_PAID' else 'ADVANCE_PAID' end;

  insert into public.order_payments (order_id, mode, amount, reference, utr_number, payment_method, payment_link_id, gateway_event_id, recorded_by)
  values (p_order, p_mode, round(p_amount, 2), nullif(btrim(p_reference), ''), nullif(btrim(p_utr), ''), nullif(btrim(p_method), ''), p_link, p_event, auth.uid())
  returning id into v_pid;

  update public.orders_quotes
     set advance_paid = v_paid, advance_discount_amount = v_disc, balance_payable = v_bal,
         advance_payment_mode = p_mode, status = v_status
   where id = p_order;

  if p_link is not null then
    update public.payment_links
       set status = 'PAID', paid_at = now(), utr_number = coalesce(nullif(btrim(p_utr), ''), utr_number),
           payment_method = coalesce(nullif(btrim(p_method), ''), payment_method), raw_webhook = coalesce(p_raw, raw_webhook)
     where id = p_link;
  end if;

  return jsonb_build_object('duplicate', false, 'payment_id', v_pid, 'advance_paid', v_paid, 'advance_discount_amount', v_disc,
                            'balance_payable', v_bal, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- WebAuthn passkeys (Face ID / fingerprint). RLS in 002; 005 adds the same objects to existing databases.
-- ---------------------------------------------------------------------
create table if not exists public.user_passkeys (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  credential_id text not null unique,                 -- base64url
  public_key    text not null,                        -- base64url COSE public key
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  device_name   text,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists user_passkeys_user_idx on public.user_passkeys(user_id);

create table if not exists public.webauthn_challenges (
  id          uuid primary key default gen_random_uuid(),
  challenge   text not null,
  purpose     text not null check (purpose in ('register', 'authenticate')),
  user_id     uuid references public.profiles(id) on delete cascade,
  rp_id       text not null,
  origin      text not null,
  expires_at  timestamptz not null default now() + interval '5 minutes',
  created_at  timestamptz not null default now()
);
create index if not exists webauthn_challenges_expires_idx on public.webauthn_challenges(expires_at);

-- ---------------------------------------------------------------------
-- Storage buckets (private). Policies in 002.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-images', 'product-images', false, 1048576, array['image/webp','image/jpeg','image/png']),
  ('visiting-cards', 'visiting-cards', false, 1048576, array['image/webp','image/jpeg','image/png']),
  ('claim-photos',   'claim-photos',   false, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

-- Update 3: claim videos bucket (also in 009; policies in 002)
-- >>> 009:bucket
-- Claim videos: private, one short clip per claim. Photos stay in claim-photos (1 MB WebP).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('claim-videos', 'claim-videos', false, 15728640, array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 009:bucket

-- Delivered-order claims & delivery confirmation (also in 010; policies/grants in 002)
-- >>> 010:claims
-- ---------------------------------------------------------------------
-- Delivery confirmation on orders_quotes
-- ---------------------------------------------------------------------
alter table public.orders_quotes add column if not exists delivered_at timestamptz;
alter table public.orders_quotes add column if not exists delivered_by uuid references public.profiles(id) on delete set null;
create index if not exists orders_delivered_idx on public.orders_quotes(delivered_at) where delivered_at is not null;
create index if not exists orders_delivered_by_idx on public.orders_quotes(delivered_by);

create or replace function app.guard_order_delivery() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.delivered_at is not null and not app.is_locked_status(new.status) then
    if tg_op = 'UPDATE' and old.delivered_at is not null then
      raise exception 'A delivered order cannot be cancelled or unlocked' using errcode = 'P0001';
    end if;
    raise exception 'Only a locked PI order can be marked delivered' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' and old.delivered_at is not null then
    if new.delivered_at is distinct from old.delivered_at
       or new.delivered_by is distinct from old.delivered_by then
      raise exception 'Delivery confirmation cannot be modified once recorded' using errcode = 'P0001';
    end if;
  end if;

  return new;
end $$;
drop trigger if exists orders_guard_delivery on public.orders_quotes;
create trigger orders_guard_delivery before insert or update on public.orders_quotes
  for each row execute function app.guard_order_delivery();

create or replace function public.mark_order_delivered(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes%rowtype;
  v_at timestamptz;
  v_by uuid;
begin
  if (select auth.uid()) is null or not (select app.can_work_orders()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select * into o from public.orders_quotes where id = p_order for update;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if not app.is_locked_status(o.status) then
    raise exception 'Only a locked PI order can be marked delivered' using errcode = 'P0001';
  end if;
  if o.delivered_at is not null then
    return jsonb_build_object(
      'delivered_at', o.delivered_at,
      'delivered_by', o.delivered_by,
      'already_delivered', true
    );
  end if;

  update public.orders_quotes
     set delivered_at = now(),
         delivered_by = auth.uid()
   where id = p_order
   returning delivered_at, delivered_by into v_at, v_by;

  return jsonb_build_object(
    'delivered_at', v_at,
    'delivered_by', v_by,
    'already_delivered', false
  );
end $$;

-- ---------------------------------------------------------------------
-- Delivered-order linking and strict item validation on damage_claims
-- ---------------------------------------------------------------------
alter table public.damage_claims add column if not exists order_id uuid references public.orders_quotes(id) on delete set null;
alter table public.damage_claims add column if not exists order_item_id uuid references public.order_items(id) on delete set null;
alter table public.damage_claims add column if not exists quantity int not null default 1;
alter table public.damage_claims drop constraint if exists damage_claims_quantity_check;
alter table public.damage_claims add constraint damage_claims_quantity_check check (quantity > 0);
create index if not exists damage_claims_order_idx on public.damage_claims(order_id);
create index if not exists damage_claims_order_item_idx on public.damage_claims(order_item_id);

-- Security-definer helper for RLS so warehouse callers can satisfy insert WITH CHECK
-- without direct SELECT access on orders_quotes.
create or replace function app.is_delivered_order_customer(p_order_id uuid, p_customer_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.orders_quotes o
     where o.id = p_order_id
       and o.delivered_at is not null
       and app.is_locked_status(o.status)
       and o.customer_id = p_customer_id
  )
$$;

create or replace function app.guard_claim_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_order record;
  v_item record;
begin
  -- Allow pure review/evidence updates on existing claims (including legacy pre-010 rows)
  -- when none of the order/item/customer/quantity/product/sku link fields are modified.
  if tg_op = 'UPDATE'
     and new.order_id is not distinct from old.order_id
     and new.order_item_id is not distinct from old.order_item_id
     and new.customer_id is not distinct from old.customer_id
     and new.product_id is not distinct from old.product_id
     and new.variant_id is not distinct from old.variant_id
     and new.sku_scanned is not distinct from old.sku_scanned
     and new.quantity is not distinct from old.quantity then
    return new;
  end if;

  if new.order_id is null or new.order_item_id is null then
    raise exception 'Claims can only be logged against a delivered order and its ordered items' using errcode = 'P0001';
  end if;

  select o.id, o.customer_id, o.status, o.delivered_at
    into v_order
    from public.orders_quotes o
   where o.id = new.order_id;
  if not found then
    raise exception 'Delivered order not found' using errcode = 'P0002';
  end if;
  if v_order.delivered_at is null or not app.is_locked_status(v_order.status) then
    raise exception 'Claims can only be logged for a delivered PI order' using errcode = 'P0001';
  end if;

  if new.customer_id is null then
    new.customer_id := v_order.customer_id;
  elsif new.customer_id is distinct from v_order.customer_id then
    raise exception 'Claim customer does not match the delivered order customer' using errcode = 'P0001';
  end if;

  select oi.id,
         oi.order_id,
         oi.product_id,
         oi.variant_id,
         oi.sku_snapshot,
         coalesce(oi.verified_qty, oi.requested_qty) as delivered_qty
    into v_item
    from public.order_items oi
   where oi.id = new.order_item_id
     and oi.order_id = new.order_id;
  if not found or coalesce(v_item.delivered_qty, 0) <= 0 then
    raise exception 'The selected item does not belong to that delivered order' using errcode = 'P0001';
  end if;

  if new.product_id is null then
    new.product_id := v_item.product_id;
  elsif v_item.product_id is not null and new.product_id is distinct from v_item.product_id then
    raise exception 'Claim product does not match the delivered order item' using errcode = 'P0001';
  end if;

  if new.variant_id is null then
    new.variant_id := v_item.variant_id;
  elsif v_item.variant_id is not null and new.variant_id is distinct from v_item.variant_id then
    raise exception 'Claim colour variant does not match the delivered order item' using errcode = 'P0001';
  end if;

  if nullif(btrim(new.sku_scanned), '') is null then
    new.sku_scanned := upper(btrim(v_item.sku_snapshot));
  elsif upper(btrim(new.sku_scanned)) <> upper(btrim(v_item.sku_snapshot)) then
    raise exception 'Claim SKU % does not match delivered order item SKU %', upper(btrim(new.sku_scanned)), upper(btrim(v_item.sku_snapshot)) using errcode = 'P0001';
  else
    new.sku_scanned := upper(btrim(new.sku_scanned));
  end if;

  if new.quantity is null or new.quantity < 1 or new.quantity > v_item.delivered_qty then
    raise exception 'Claim quantity (%) exceeds delivered quantity (%)', coalesce(new.quantity, 0), v_item.delivered_qty using errcode = 'P0001';
  end if;

  return new;
end $$;
drop trigger if exists damage_claims_guard_order on public.damage_claims;
create trigger damage_claims_guard_order before insert or update on public.damage_claims
  for each row execute function app.guard_claim_order();

-- ---------------------------------------------------------------------
-- Price-free delivered orders lookup for claims (returns ZERO prices)
-- ---------------------------------------------------------------------
create or replace function public.list_claimable_orders(
  p_customer_id uuid default null,
  p_search text default null,
  p_sku text default null
)
returns table (
  order_id uuid,
  doc_number text,
  delivered_at timestamptz,
  customer_id uuid,
  customer_name text,
  business_name text,
  items jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text := nullif(replace(replace(replace(lower(btrim(coalesce(p_search, ''))), '\', '\\'), '%', '\%'), '_', '\_'), '');
  v_sku_raw text := nullif(upper(btrim(coalesce(p_sku, ''))), '');
  v_sku_esc text := case when v_sku_raw is null then null else replace(replace(replace(v_sku_raw, '\', '\\'), '%', '\%'), '_', '\_') end;
begin
  if (select auth.uid()) is null or not (select app.has_permission('log_claims')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
    select
      o.id as order_id,
      o.doc_number,
      o.delivered_at,
      o.customer_id,
      c.full_name as customer_name,
      c.business_name,
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'order_item_id', oi.id,
            'product_id', oi.product_id,
            'variant_id', oi.variant_id,
            'product_name', oi.name_snapshot,
            'variant_sku', oi.sku_snapshot,
            'color_name', oi.color_snapshot,
            'quantity', coalesce(oi.verified_qty, oi.requested_qty),
            'image_path', oi.image_snapshot
          )
          order by oi.created_at, oi.id
        )
        from public.order_items oi
        where oi.order_id = o.id
          and coalesce(oi.verified_qty, oi.requested_qty) > 0
          and (
            v_sku_raw is null
            or upper(oi.sku_snapshot) = v_sku_raw
            or upper(oi.sku_snapshot) like (v_sku_esc || '-%') escape '\'
            or exists (
              select 1 from public.products p
               where p.id = oi.product_id and upper(p.sku_code) = v_sku_raw
            )
          )
      ), '[]'::jsonb) as items
    from public.orders_quotes o
    join public.customers c on c.id = o.customer_id
   where o.delivered_at is not null
     and app.is_locked_status(o.status)
     and (p_customer_id is null or o.customer_id = p_customer_id)
     and exists (
       select 1
         from public.order_items oi
        where oi.order_id = o.id
          and coalesce(oi.verified_qty, oi.requested_qty) > 0
          and (
            v_sku_raw is null
            or upper(oi.sku_snapshot) = v_sku_raw
            or upper(oi.sku_snapshot) like (v_sku_esc || '-%') escape '\'
            or exists (
              select 1 from public.products p
               where p.id = oi.product_id and upper(p.sku_code) = v_sku_raw
            )
          )
     )
     and (
       v_term is null
       or lower(coalesce(o.doc_number, '')) like ('%' || v_term || '%') escape '\'
       or lower(c.full_name) like ('%' || v_term || '%') escape '\'
       or lower(coalesce(c.business_name, '')) like ('%' || v_term || '%') escape '\'
       or exists (
         select 1
           from public.order_items oi
          where oi.order_id = o.id
            and coalesce(oi.verified_qty, oi.requested_qty) > 0
            and (
              lower(oi.name_snapshot) like ('%' || v_term || '%') escape '\'
              or lower(oi.sku_snapshot) like ('%' || v_term || '%') escape '\'
              or lower(coalesce(oi.color_snapshot, '')) like ('%' || v_term || '%') escape '\'
            )
       )
     )
   order by o.delivered_at desc nulls last, o.created_at desc, o.id desc
   limit 100;
end $$;
-- <<< 010:claims

-- >>> 011:schema
-- ---------------------------------------------------------------------
-- Enum and columns
-- ---------------------------------------------------------------------
do $$ begin create type public.visit_channel as enum ('SHOWROOM','PHONE','EXPO','FIELD'); exception when duplicate_object then null; end $$;
alter table public.customer_visits add column if not exists channel public.visit_channel not null default 'SHOWROOM';
alter table public.customer_visits add column if not exists handed_over_from uuid references public.profiles(id) on delete set null;
alter table public.customer_visits add column if not exists handed_over_at timestamptz;
alter table public.customers       add column if not exists profile_complete boolean not null default true;
alter table public.profiles        add column if not exists must_change_password boolean not null default false;
create index if not exists customer_visits_handover_idx on public.customer_visits(handled_by, handed_over_at desc) where handed_over_at is not null;
create index if not exists customer_visits_handed_from_idx on public.customer_visits(handed_over_from) where handed_over_from is not null;
create index if not exists customers_incomplete_idx on public.customers(created_at desc) where profile_complete = false;

-- ---------------------------------------------------------------------
-- Visit RPCs with channel (bodies as in 006). Retail and architects always see BOTH brands.
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(
  p_customer jsonb,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
  v_segment  public.customer_segment;
  v_brand    public.brand_view := p_brand;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  v_segment := (p_customer->>'segment')::public.customer_segment;
  if v_segment in ('RETAIL', 'ARCHITECT_DESIGNER') then
    v_brand := 'BOTH';
  end if;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by, profile_complete)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    v_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    v_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid(),
    coalesce((p_customer->>'profile_complete')::boolean, true))
  returning id into v_customer;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (v_customer, auth.uid(), v_brand, p_channel)
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

create or replace function public.start_customer_visit(
  p_customer uuid,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_segment public.customer_segment;
  v_brand   public.brand_view := p_brand;
  v_visit   uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  select c.segment into v_segment from public.customers c where c.id = p_customer;
  if v_segment in ('RETAIL', 'ARCHITECT_DESIGNER') then
    v_brand := 'BOTH';
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = v_brand
   where id = p_customer;
  if not found then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (p_customer, auth.uid(), v_brand, p_channel)
  returning id into v_visit;
  return v_visit;
end $$;

-- ---------------------------------------------------------------------
-- Visit handover to a colleague who can attend customers
-- ---------------------------------------------------------------------
create or replace function public.handover_customer_visit(p_visit uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_visit public.customer_visits%rowtype;
begin
  if v_uid is null or not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select * into v_visit from public.customer_visits v where v.id = p_visit for update;
  if not found then
    raise exception 'Visit not found' using errcode = 'P0002';
  end if;
  if (v_visit.handled_by is distinct from v_uid and not app.is_admin()) or p_to is not distinct from v_uid then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p
     where p.id = p_to
       and p.is_active and p.approval_status = 'APPROVED'
       and app.is_internal_role(p.role::text)
       and app.effective_permissions(p.role::text, p.department, p.permissions) ->> 'manage_customers' = 'true'
  ) then
    raise exception 'That colleague cannot attend customers' using errcode = 'P0001';
  end if;
  if v_visit.visited_at <= now() - interval '12 hours' then
    raise exception 'This visit has ended' using errcode = 'P0001';
  end if;

  update public.customer_visits
     set handled_by = p_to, handed_over_from = v_uid, handed_over_at = now()
   where id = p_visit;
end $$;

create or replace function public.handover_targets()
returns table (id uuid, full_name text, designation text, can_quote boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
    select p.id, p.full_name, p.designation,
           coalesce(app.effective_permissions(p.role::text, p.department, p.permissions) ->> 'create_orders' = 'true', false)
      from public.profiles p
     where p.id <> auth.uid()
       and p.is_active and p.approval_status = 'APPROVED'
       and app.is_internal_role(p.role::text)
       and app.effective_permissions(p.role::text, p.department, p.permissions) ->> 'manage_customers' = 'true'
     order by 4 desc, 2;
end $$;

-- ---------------------------------------------------------------------
-- Price-free claim order search (replaces list_claimable_orders).
-- Search mode (any filter): every log_claims caller may match any delivered order.
-- Recent mode (no filter): owner all; commercial managers their team; sales / accounts their own;
-- everyone else (warehouse and production, their managers included) the last 14 days.
-- Never returns contact details, addresses or any money figure.
-- ---------------------------------------------------------------------
create or replace function public.search_claimable_orders(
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
)
returns table (
  order_id uuid,
  doc_number text,
  delivered_at timestamptz,
  customer_id uuid,
  customer_name text,
  business_name text,
  items jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_limit      int := least(greatest(coalesce(p_limit, 15), 1), 31);
  v_raw        text := lower(btrim(coalesce(p_query, '')));
  v_term       text;
  v_sku_raw    text := nullif(upper(btrim(coalesce(p_sku, ''))), '');
  v_sku_esc    text;
  v_mobile     text := case when p_mobile ~ '^[6-9][0-9]{9}$' then p_mobile end;
  v_from       timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_until      timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_search     boolean;
  v_admin      boolean;
  v_manager    boolean;
  v_commercial boolean;
begin
  if v_uid is null or not app.has_permission('log_claims') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if char_length(v_raw) >= 2 then
    v_term := replace(replace(replace(v_raw, '\', '\\'), '%', '\%'), '_', '\_');
  end if;
  v_sku_esc := replace(replace(replace(v_sku_raw, '\', '\\'), '%', '\%'), '_', '\_');
  v_search := p_order_id is not null or p_customer_id is not null or v_term is not null or v_sku_raw is not null or v_mobile is not null;
  v_admin := app.is_admin();
  v_manager := app.is_manager();
  v_commercial := app.can_manage_customers() or app.can_work_orders();

  return query
    select o.id, o.doc_number, o.delivered_at, o.customer_id, c.full_name, c.business_name,
           (select jsonb_agg(
                     jsonb_build_object(
                       'order_item_id', oi.id,
                       'product_id', oi.product_id,
                       'variant_id', oi.variant_id,
                       'product_name', oi.name_snapshot,
                       'variant_sku', oi.sku_snapshot,
                       'color_name', oi.color_snapshot,
                       'quantity', coalesce(oi.verified_qty, oi.requested_qty),
                       'image_path', oi.image_snapshot
                     )
                     order by oi.created_at, oi.id)
              from public.order_items oi
             where oi.order_id = o.id
               and coalesce(oi.verified_qty, oi.requested_qty) > 0
               and (
                 v_sku_raw is null
                 or upper(oi.sku_snapshot) = v_sku_raw
                 or upper(oi.sku_snapshot) like (v_sku_esc || '-%') escape '\'
                 or exists (select 1 from public.products p where p.id = oi.product_id and upper(p.sku_code) = v_sku_raw)
               ))
      from public.orders_quotes o
      join public.customers c on c.id = o.customer_id
     where o.delivered_at is not null
       and app.is_locked_status(o.status)
       and exists (
         select 1
           from public.order_items oi
          where oi.order_id = o.id
            and coalesce(oi.verified_qty, oi.requested_qty) > 0
            and (
              v_sku_raw is null
              or upper(oi.sku_snapshot) = v_sku_raw
              or upper(oi.sku_snapshot) like (v_sku_esc || '-%') escape '\'
              or exists (select 1 from public.products p where p.id = oi.product_id and upper(p.sku_code) = v_sku_raw)
            ))
       and (p_order_id is null or o.id = p_order_id)
       and (p_customer_id is null or o.customer_id = p_customer_id)
       and (
         v_term is null
         or lower(o.doc_number) like (v_term || '%') escape '\'
         or lower(c.full_name) like ('%' || v_term || '%') escape '\'
         or lower(coalesce(c.business_name, '')) like ('%' || v_term || '%') escape '\'
         or exists (
           select 1
             from public.order_items oi
            where oi.order_id = o.id
              and coalesce(oi.verified_qty, oi.requested_qty) > 0
              and (
                lower(oi.name_snapshot) like ('%' || v_term || '%') escape '\'
                or lower(oi.sku_snapshot) like ('%' || v_term || '%') escape '\'
              )))
       and (v_mobile is null or c.mobile_number = v_mobile or c.whatsapp_number = v_mobile)
       and (
         v_search
         or case
              when v_admin then true
              when v_manager and v_commercial then exists (
                select 1 from public.profiles t
                 where t.id in (o.created_by, o.delivered_by, o.verified_by)
                   and (t.id = v_uid or t.manager_id = v_uid))
              when v_commercial then coalesce(v_uid in (o.created_by, o.delivered_by, o.verified_by), false)
              else o.delivered_at >= now() - interval '14 days'
            end)
       and (v_from is null or o.delivered_at >= v_from)
       and (v_until is null or o.delivered_at < v_until)
       and (p_before_at is null or (o.delivered_at, o.id) < (p_before_at, p_before_id))
     order by o.delivered_at desc, o.id desc
     limit v_limit;
end $$;

create index if not exists orders_delivered_recent_idx on public.orders_quotes (delivered_at desc, id desc) where delivered_at is not null;
create index if not exists orders_doc_number_lower_idx on public.orders_quotes (lower(doc_number) text_pattern_ops);
create index if not exists customers_full_name_trgm on public.customers using gin (lower(full_name) extensions.gin_trgm_ops);
create index if not exists customers_business_name_trgm on public.customers using gin (lower(coalesce(business_name,'')) extensions.gin_trgm_ops);
create index if not exists customers_whatsapp_idx on public.customers (whatsapp_number);
create index if not exists order_items_sku_upper_idx on public.order_items (upper(sku_snapshot));

-- ---------------------------------------------------------------------
-- Display labels for claims the caller can already see (same predicate as claims_select)
-- ---------------------------------------------------------------------
create or replace function public.claim_link_labels(p_claim_ids uuid[])
returns table (claim_id uuid, doc_number text, customer_label text, product_name text)
language sql stable security definer set search_path = '' as $$
  select d.id, o.doc_number, coalesce(nullif(c.business_name, ''), c.full_name), p.name
    from public.damage_claims d
    left join public.orders_quotes o on o.id = d.order_id
    left join public.customers c on c.id = d.customer_id
    left join public.products p on p.id = d.product_id
   where (select auth.uid()) is not null
     and d.id = any (p_claim_ids[1:200])
     and (
       (select app.is_admin())
       or ((select app.is_internal()) and d.logged_by = (select auth.uid()))
       or ((select app.can_work_orders()) and d.order_id is not null)
       or ((select app.can_manage_customers()) and d.customer_id is not null)
     )
$$;

-- ---------------------------------------------------------------------
-- Dealer price is never used for retail buyers or architects
-- ---------------------------------------------------------------------
create or replace function app.guard_order_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.pricing_tier = 'DP' and exists (
    select 1 from public.customers c where c.id = new.customer_id and c.segment in ('RETAIL', 'ARCHITECT_DESIGNER')
  ) then
    raise exception 'Dealer price is never used for retail buyers or architects' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_tier on public.orders_quotes;
create trigger orders_guard_tier before insert or update of pricing_tier, customer_id on public.orders_quotes
  for each row execute function app.guard_order_tier();

-- An MRP-only customer's line must carry today's MRP + colour delta. Two cases keep an already accepted price:
--   * the foreign key clearing variant_id when a colour is deleted (price and product unchanged);
--   * a revision copying a line from the same customer's earlier MRP document (MRP may have changed since).
create or replace function app.guard_item_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
  v_revision uuid;
  v_expected numeric;
begin
  if new.product_id is null then
    return new;
  end if;

  select o.customer_id, o.revision_of_id into v_customer, v_revision
    from public.orders_quotes o
    join public.customers c on c.id = o.customer_id
   where o.id = new.order_id and c.segment in ('RETAIL', 'ARCHITECT_DESIGNER');
  if not found then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.variant_id is not null and new.variant_id is null
       and new.product_id is not distinct from old.product_id
       and new.base_unit_price = old.base_unit_price then
      return new;
    end if;
  elsif v_revision is not null and exists (
    select 1
      from public.orders_quotes src
      join public.order_items i on i.order_id = src.id
     where src.id = v_revision
       and src.customer_id = v_customer
       and src.pricing_tier = 'MRP'
       and i.product_id = new.product_id
       and i.variant_id is not distinct from new.variant_id
       and i.base_unit_price = new.base_unit_price
  ) then
    return new;
  end if;

  select round(p.mrp_price + coalesce(v.price_delta, 0), 2) into v_expected
    from public.products p
    left join public.product_variants v on v.id = new.variant_id and v.product_id = p.id
   where p.id = new.product_id;
  if new.base_unit_price is distinct from v_expected then
    raise exception 'Retail buyers and architects are priced at MRP only' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists order_items_guard_tier on public.order_items;
create trigger order_items_guard_tier before insert or update of base_unit_price, product_id, variant_id on public.order_items
  for each row execute function app.guard_item_tier();

-- ---------------------------------------------------------------------
-- Per-account sign-in limiter (service role only)
-- ---------------------------------------------------------------------
create table if not exists public.auth_attempts (
  id bigserial primary key,
  key text not null check (char_length(key) between 3 and 120),   -- 'signin:<CODE>', 'passkey:<credential-id>', 'lookup:<ip>'
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists auth_attempts_key_time_idx on public.auth_attempts (key, created_at desc);
alter table public.auth_attempts enable row level security;   -- no policies: service role only

create or replace function public.auth_fail(p_key text, p_ip text) returns int
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auth_attempts (key, ip) values (p_key, p_ip);
  delete from public.auth_attempts a where a.key = p_key and a.created_at < now() - interval '1 day';
  return (select count(*)::int from public.auth_attempts a where a.key = p_key and a.created_at > now() - interval '15 minutes');
end $$;

create or replace function public.auth_fail_count(p_key text, p_window_seconds int default 900) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.auth_attempts a
   where a.key = p_key and a.created_at > now() - make_interval(secs => p_window_seconds)
$$;

create or replace function public.auth_fail_clear(p_key text) returns void
language sql security definer set search_path = '' as $$
  delete from public.auth_attempts a where a.key = p_key
$$;

-- ---------------------------------------------------------------------
-- Profile write guard (008 body) + must_change_password is service-role only
-- ---------------------------------------------------------------------
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
-- <<< 011:schema

-- >>> 013:schema
-- Role marketing_staff ("Digital Marketing") and the tenth flag, manage_media. 008 carries the same definitions; repeated
-- here so an existing project only needs 013. The new enum value is only ever compared as text in this file.
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') or employee_code is not null
);

create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_products','manage_team','manage_media']
$$;

create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

create or replace function app.is_team_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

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

-- Media rights: manage_media, or manage_products (which includes them). Used by RLS, storage and the media RPCs.
create or replace function app.can_manage_media() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('manage_media') or app.has_permission('manage_products')
$$;

-- Profile write guard (011 body + the manage_media grant rule)
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- Existing rows gain the new key (false). Rows already complete are left alone.
update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

-- ---------------------------------------------------------------------
-- Media RPCs. A media-only person has NO write policy on products / product_variants (those stay manage_products), so
-- these security definer functions are their only way in, and they touch description, specs, images and is_hero only.
-- ---------------------------------------------------------------------
create or replace function public.update_product_media(p_product_id uuid, p_description text, p_specs jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  if length(coalesce(p_description, '')) > 4000 then
    raise exception 'Description is too long' using errcode = '22023';
  end if;
  if p_specs is null or jsonb_typeof(p_specs) <> 'object' then
    raise exception 'Specifications must be an object' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_specs)) > 26
     or exists (select 1 from jsonb_each(p_specs) e
                 where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                    or e.key like '%₹%' or (e.value #>> '{}') like '%₹%') then
    raise exception 'Specifications must be short text values without prices' using errcode = '22023';
  end if;
  update public.products set description = nullif(btrim(p_description), ''), specs = p_specs where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

-- Sets one colour's photos (first = main angle) and optionally makes it the main colour. New paths must sit in this
-- colour's own folder. Returns the photos that no colour references any more, for the caller to delete from storage.
create or replace function public.update_variant_media(p_variant_id uuid, p_images text[], p_is_hero boolean default false)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  v_old     text[];
  v_prefix  text;
  v_images  text[] := coalesce(p_images, '{}'::text[]);
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  select v.product_id, v.images, 'products/' || p.sku_code || '/' || v.variant_sku || '/'
    into v_product, v_old, v_prefix
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.id = p_variant_id;
  if v_product is null then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
  -- one main-colour switch at a time per product (unique partial index)
  perform 1 from public.products where id = v_product for update;
  if cardinality(v_images) > 10
     or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
     or exists (select 1 from unnest(v_images) i
                 where i is null or length(i) > 300
                    or (not (i = any (v_old)) and (not starts_with(i, v_prefix) or position('..' in i) > 0))) then
    raise exception 'Photos must be this colour''s own uploads, at most 10' using errcode = '22023';
  end if;
  if coalesce(p_is_hero, false) then
    update public.product_variants set is_hero = false where product_id = v_product and is_hero and id <> p_variant_id;
  end if;
  update public.product_variants set images = v_images, is_hero = is_hero or coalesce(p_is_hero, false) where id = p_variant_id;
  return array(select o from unnest(v_old) o
                where not exists (select 1 from public.product_variants x where o = any (x.images)));
end $$;

-- Which of these uploads does no colour use (hidden ones included)? Lets an abandoned edit be cleaned up safely.
create or replace function public.unreferenced_product_images(p_paths text[])
returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  return array(select u from unnest(coalesce(p_paths, '{}'::text[])) u
                where not exists (select 1 from public.product_variants x where u = any (x.images)));
end $$;
-- <<< 013:schema

-- >>> 014:schema
alter table public.profiles add column if not exists id_card_token text not null default encode(extensions.gen_random_bytes(24), 'hex');
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists show_phone_on_card boolean not null default false;
create unique index if not exists profiles_id_card_token_key on public.profiles (id_card_token);
alter table public.profiles drop constraint if exists profiles_id_card_token_format;
alter table public.profiles add constraint profiles_id_card_token_format check (id_card_token ~ '^([0-9a-f]{24}){1,2}$');  -- 015 tightens this to 48

-- The token is chosen by the database only (a signed-in caller can neither pick nor change it), and a portrait must sit in
-- that person's own folder, so a card can never be pointed at another object.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Direct writes by a signed-in caller. rotate_id_card_token (015) runs as its definer and may replace the token.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_card_fields on public.profiles;
create trigger profiles_guard_card_fields before insert or update on public.profiles
  for each row execute function app.guard_card_fields();
-- <<< 014:schema

-- >>> 015:schema
-- 192-bit card links. Shorter tokens (an early 014) are replaced, which retires those cards' QR codes.
update public.profiles set id_card_token = encode(extensions.gen_random_bytes(24), 'hex') where length(id_card_token) < 48;
alter table public.profiles alter column id_card_token set default encode(extensions.gen_random_bytes(24), 'hex');
alter table public.profiles drop constraint if exists profiles_id_card_token_format;
alter table public.profiles add constraint profiles_id_card_token_format check (id_card_token ~ '^[0-9a-f]{48}$');

-- Profile write guard (013 body + the own-card-details exception)
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  if tg_op = 'UPDATE' and old.id = v_uid
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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
-- <<< 015:schema

-- >>> 016:schema
-- Profile write guard (015 body + the staff media exception)
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  if tg_op = 'UPDATE' and old.id = v_uid
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- Directory for the Staff photos & IDs studio: every internal person except the owner, card fields only.
-- Dropped first: 022 adds a column, and `create or replace` cannot change a return type (re-runs, cloud_setup/03).
drop function if exists public.list_staff_for_media();
create or replace function public.list_staff_for_media()
returns table (id uuid, employee_code text, full_name text, designation text, department text, organisation text, role text,
               is_active boolean, phone text, show_phone_on_card boolean, avatar_path text, id_card_token text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.can_manage_media() or coalesce(app.role()::text = 'super_admin', false))
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.employee_code, p.full_name, p.designation, p.department, p.organisation, p.role::text,
           p.is_active, p.phone, p.show_phone_on_card, p.avatar_path, p.id_card_token
      from public.profiles p
     where p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
     order by p.employee_code;
end $$;

-- The ONLY way media people change somebody else's row: six display columns of one non-owner. Returns the previous
-- photo path so the caller can delete that file.
create or replace function public.update_staff_media_profile(
  p_target_id uuid, p_full_name text, p_designation text, p_organisation text, p_phone text,
  p_show_phone_on_card boolean, p_avatar_path text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old   public.profiles%rowtype;
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
  v_org   text := nullif(btrim(coalesce(p_organisation, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null or not (app.can_manage_media() or coalesce(app.role()::text = 'super_admin', false))
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot change staff photos' using errcode = '42501';
  end if;
  select * into v_old from public.profiles p where p.id = p_target_id for update;
  if not found or v_old.role::text = 'super_admin' or not app.is_internal_role(v_old.role::text) then
    raise exception 'That person cannot be changed here' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if length(coalesce(v_desig, '')) > 60 then
    raise exception 'Designation is too long' using errcode = '22023';
  end if;
  -- an older value already on the row may stay as it is; a new one must be valid
  if v_org is distinct from v_old.organisation and v_org is not null and v_org not in ('Indfurn', 'Vinmore') then
    raise exception 'Organisation must be Indfurn or Vinmore' using errcode = '22023';
  end if;
  if v_phone is distinct from v_old.phone and v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_avatar_path is not null and p_avatar_path is distinct from v_old.avatar_path
     and p_avatar_path !~ ('^' || p_target_id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;

  perform set_config('app.staff_media_target', p_target_id::text, true);
  update public.profiles p set
    full_name          = v_name,
    designation        = v_desig,
    organisation       = v_org,
    phone              = v_phone,
    show_phone_on_card = coalesce(p_show_phone_on_card, false),
    avatar_path        = p_avatar_path
   where p.id = p_target_id;
  perform set_config('app.staff_media_target', '', true);
  return v_old.avatar_path;
end $$;
-- <<< 016:schema

-- >>> 017:schema
-- Who may add, replace or remove the portrait of the person whose folder this is:
--   the owner (any); media rights (anyone but the owner, themselves included);
--   an active manager for themselves, and (with manage_team) for a direct report.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or exists (
    select 1 from public.profiles p
     where p.id::text = p_folder
       and (
         (app.can_manage_media() and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
         or (app.is_manager() and (
               p.id = (select auth.uid())
               or (p.manager_id = (select auth.uid()) and app.has_permission('manage_team') and app.is_team_role(p.role::text))
         ))
       )
  )
$$;
revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;

-- 014 body + the photo rule. A trigger covers every way in: update_own_card, update_staff_media_profile and direct updates.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Direct writes by a signed-in caller. rotate_id_card_token (015) runs as its definer and may replace the token.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;
  -- 017: checked by the signed-in person (auth.uid survives SECURITY DEFINER); SQL editor and service role pass.
  if tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path
     and auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role'
     and not app.can_edit_avatar(new.id::text) then
    raise exception 'Profile photos are updated by your manager or the digital marketing team' using errcode = '42501';
  end if;
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;
-- <<< 017:schema

-- >>> 018:schema
-- Graphics / Digital Marketing: media rights without product pricing; never the owner or a manager.
create or replace function app.is_graphics() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text not in ('super_admin','manager'), false)
     and app.has_permission('manage_media')
     and not app.has_permission('manage_products')
$$;

-- 013 body + one line: Digital Marketing never sees MRP either.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never any price, customers, orders or product pricing; claims only if switched on.
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    -- product photos and Home banners only. Needs the catalogue, never a price; never warehouse / production.
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

-- ---------------------------------------------------------------------
-- Staff ID photos
-- ---------------------------------------------------------------------
-- Folder of staff-avatars the caller may write: the owner any; Graphics a non-owner staff folder or requests/.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or (app.is_graphics() and (
    p_folder = 'requests'
    or exists (select 1 from public.profiles p
                where p.id::text = p_folder and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
  ))
$$;

-- 017 body; the photo rule now covers inserts too. A trigger covers every way in.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;
  -- 018: checked by the signed-in person (auth.uid survives SECURITY DEFINER); SQL editor and service role pass.
  -- A new account gets no photo from anyone but the owner; Graphics adds it afterwards.
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role'
     and ((tg_op = 'INSERT' and new.avatar_path is not null and not app.is_admin())
       or (tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path and not app.can_edit_avatar(new.id::text))) then
    raise exception 'ID photos are managed by the Graphics and Digital Marketing team' using errcode = '42501';
  end if;
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;

-- 015 body without the photo: your own phone number and card choice only.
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
     or (p_change - array['phone','show_phone_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choice can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone              = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card
    show_phone_on_card = case when p.role::text = 'super_admin' then false
                              when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                              else p.show_phone_on_card end
   where p.id = v_uid;
end $$;

-- 016 bodies, now for Graphics and the owner only.
-- Dropped first: 022 adds a column, and `create or replace` cannot change a return type (re-runs, cloud_setup/03).
drop function if exists public.list_staff_for_media();
create or replace function public.list_staff_for_media()
returns table (id uuid, employee_code text, full_name text, designation text, department text, organisation text, role text,
               is_active boolean, phone text, show_phone_on_card boolean, avatar_path text, id_card_token text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.employee_code, p.full_name, p.designation, p.department, p.organisation, p.role::text,
           p.is_active, p.phone, p.show_phone_on_card, p.avatar_path, p.id_card_token
      from public.profiles p
     where p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
     order by p.employee_code;
end $$;

create or replace function public.update_staff_media_profile(
  p_target_id uuid, p_full_name text, p_designation text, p_organisation text, p_phone text,
  p_show_phone_on_card boolean, p_avatar_path text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old   public.profiles%rowtype;
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
  v_org   text := nullif(btrim(coalesce(p_organisation, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot change staff photos' using errcode = '42501';
  end if;
  select * into v_old from public.profiles p where p.id = p_target_id for update;
  if not found or v_old.role::text = 'super_admin' or not app.is_internal_role(v_old.role::text) then
    raise exception 'That person cannot be changed here' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if length(coalesce(v_desig, '')) > 60 then
    raise exception 'Designation is too long' using errcode = '22023';
  end if;
  -- an older value already on the row may stay as it is; a new one must be valid
  if v_org is distinct from v_old.organisation and v_org is not null and v_org not in ('Indfurn', 'Vinmore') then
    raise exception 'Organisation must be Indfurn or Vinmore' using errcode = '22023';
  end if;
  if v_phone is distinct from v_old.phone and v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_avatar_path is not null and p_avatar_path is distinct from v_old.avatar_path
     and p_avatar_path !~ ('^' || p_target_id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;

  perform set_config('app.staff_media_target', p_target_id::text, true);
  update public.profiles p set
    full_name          = v_name,
    designation        = v_desig,
    organisation       = v_org,
    phone              = v_phone,
    show_phone_on_card = coalesce(p_show_phone_on_card, false),
    avatar_path        = p_avatar_path
   where p.id = p_target_id;
  perform set_config('app.staff_media_target', '', true);
  return v_old.avatar_path;
end $$;

-- ---------------------------------------------------------------------
-- Products: publish status
-- ---------------------------------------------------------------------
alter table public.products add column if not exists publish_status text not null default 'PUBLISHED';
alter table public.products add column if not exists submitted_by uuid references public.profiles(id) on delete set null;
alter table public.products add column if not exists review_note text;

alter table public.products drop constraint if exists products_publish_status_check;
alter table public.products add constraint products_publish_status_check
  check (publish_status in ('PUBLISHED','PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED','PENDING_APPROVAL','REJECTED'));
alter table public.products drop constraint if exists products_review_note_length;
alter table public.products add constraint products_review_note_length
  check (review_note is null or length(review_note) <= 500);

-- A product that already has no price cannot stay live: it moves to "waiting for pricing" and is hidden.
update public.products set publish_status = 'PENDING_PRICING', is_active = false
 where publish_status in ('PUBLISHED','PENDING_MEDIA') and (mrp_price <= 0 or dp_price <= 0);
update public.products set is_active = false where publish_status <> 'PUBLISHED' and is_active;

alter table public.products drop constraint if exists products_prices_vs_status;
alter table public.products add constraint products_prices_vs_status check (
  (mrp_price > 0 and dp_price > 0)
  or (publish_status in ('PENDING_PRICING','CHANGES_REQUESTED') and not is_active)
);
-- Anything still waiting is never active, so every existing is_active filter stays safe.
alter table public.products drop constraint if exists products_pending_is_hidden;
alter table public.products add constraint products_pending_is_hidden check (publish_status = 'PUBLISHED' or not is_active);

create index if not exists products_pending_idx on public.products (publish_status) where publish_status <> 'PUBLISHED';
create index if not exists products_submitted_by_idx on public.products (submitted_by) where submitted_by is not null;

-- 009 body + publish_status. A payload without publish_status keeps the stored one (new rows: PUBLISHED); the form
-- may only ask for PUBLISHED or PENDING_MEDIA; anything not published is saved inactive.
create or replace function public.admin_upsert_products(p_products jsonb, p_prune_variants boolean default false)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_prod      jsonb;
  v_var       jsonb;
  v_pid       uuid;
  v_vid       uuid;
  v_keep      uuid[];
  v_ids       uuid[] := '{}';
  v_vcount    int := 0;
  v_has_hero  boolean;
  v_status    text;
begin
  if not app.has_permission('manage_products') then
    raise exception 'Only the owner or a catalogue editor can change products' using errcode = '42501';
  end if;
  if jsonb_typeof(p_products) <> 'array' then
    raise exception 'payload must be an array';
  end if;

  for v_prod in select * from jsonb_array_elements(p_products) loop
    v_pid := nullif(v_prod->>'id', '')::uuid;
    v_status := nullif(v_prod->>'publish_status', '');
    if v_status is not null and v_status not in ('PUBLISHED','PENDING_MEDIA') then
      raise exception 'A product can be saved as published or sent for photos' using errcode = '22023';
    end if;

    if v_pid is not null then
      update public.products set
        sku_code = v_prod->>'sku_code',
        name = v_prod->>'name',
        brand = (v_prod->>'brand')::public.brand_pool,
        sub_brand = nullif(v_prod->>'sub_brand', ''),
        categories = coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        description = nullif(v_prod->>'description', ''),
        specs = coalesce(v_prod->'specs', '{}'::jsonb),
        manufacturer_info = nullif(v_prod->>'manufacturer_info', ''),
        dp_price = (v_prod->>'dp_price')::numeric,
        mrp_price = (v_prod->>'mrp_price')::numeric,
        gst_rate = coalesce((v_prod->>'gst_rate')::numeric, 18),
        pieces_per_set = coalesce((v_prod->>'pieces_per_set')::int, 1),
        tags = coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        publish_status = coalesce(v_status, publish_status),
        is_active = coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, publish_status) = 'PUBLISHED',
        review_note = case when coalesce(v_status, publish_status) = 'CHANGES_REQUESTED' then review_note end,
        submitted_by = case when v_status = 'PENDING_MEDIA' and publish_status <> 'PENDING_MEDIA' then auth.uid() else submitted_by end
      where id = v_pid
      returning id into v_pid;
      if v_pid is null then
        raise exception 'Product % not found', v_prod->>'id';
      end if;
    else
      insert into public.products as p (sku_code, name, brand, sub_brand, categories, description, specs,
        manufacturer_info, dp_price, mrp_price, gst_rate, pieces_per_set, tags, publish_status, is_active, submitted_by)
      values (
        v_prod->>'sku_code', v_prod->>'name', (v_prod->>'brand')::public.brand_pool,
        nullif(v_prod->>'sub_brand', ''),
        coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        nullif(v_prod->>'description', ''), coalesce(v_prod->'specs', '{}'::jsonb),
        nullif(v_prod->>'manufacturer_info', ''),
        (v_prod->>'dp_price')::numeric, (v_prod->>'mrp_price')::numeric,
        coalesce((v_prod->>'gst_rate')::numeric, 18), coalesce((v_prod->>'pieces_per_set')::int, 1),
        coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        coalesce(v_status, 'PUBLISHED'),
        coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, 'PUBLISHED') = 'PUBLISHED',
        case when v_status = 'PENDING_MEDIA' then auth.uid() end)
      on conflict (sku_code) do update set
        name = excluded.name, brand = excluded.brand, sub_brand = excluded.sub_brand,
        categories = excluded.categories, description = excluded.description, specs = excluded.specs,
        manufacturer_info = excluded.manufacturer_info, dp_price = excluded.dp_price,
        mrp_price = excluded.mrp_price, gst_rate = excluded.gst_rate,
        pieces_per_set = excluded.pieces_per_set, tags = excluded.tags,
        publish_status = coalesce(v_status, p.publish_status),
        is_active = coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, p.publish_status) = 'PUBLISHED'
      returning p.id into v_pid;
    end if;
    v_ids := v_ids || v_pid;

    v_keep := '{}';
    v_has_hero := exists (select 1 from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) x
                          where coalesce((x->>'is_hero')::boolean, false));
    if v_has_hero then
      update public.product_variants set is_hero = false where product_id = v_pid and is_hero;
    end if;

    for v_var in select * from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) loop
      v_vid := nullif(v_var->>'id', '')::uuid;
      if v_vid is not null then
        update public.product_variants set
          variant_sku = v_var->>'variant_sku',
          color_name = v_var->>'color_name',
          color_hex = nullif(v_var->>'color_hex', ''),
          price_delta = coalesce((v_var->>'price_delta')::numeric, 0),
          images = coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          is_hero = coalesce((v_var->>'is_hero')::boolean, false),
          is_active = coalesce((v_var->>'is_active')::boolean, true)
        where id = v_vid and product_id = v_pid
        returning id into v_vid;
        if v_vid is null then
          raise exception 'Variant % does not belong to product %', v_var->>'id', v_prod->>'sku_code';
        end if;
      else
        insert into public.product_variants as pv (product_id, variant_sku, color_name, color_hex,
          price_delta, images, is_hero, is_active)
        values (v_pid, v_var->>'variant_sku', v_var->>'color_name', nullif(v_var->>'color_hex', ''),
          coalesce((v_var->>'price_delta')::numeric, 0),
          coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          coalesce((v_var->>'is_hero')::boolean, false), coalesce((v_var->>'is_active')::boolean, true))
        on conflict (variant_sku) do update set
          color_name = excluded.color_name, color_hex = excluded.color_hex,
          price_delta = excluded.price_delta,
          -- bulk import sends no images: keep the existing photos
          images = case when cardinality(excluded.images) > 0 then excluded.images else pv.images end,
          is_hero = excluded.is_hero, is_active = excluded.is_active
          where pv.product_id = excluded.product_id
        returning pv.id into v_vid;
        if v_vid is null then
          raise exception 'Variant SKU % already belongs to another product', upper(v_var->>'variant_sku');
        end if;
      end if;
      v_keep := v_keep || v_vid;
      v_vcount := v_vcount + 1;
    end loop;

    if p_prune_variants then
      delete from public.product_variants where product_id = v_pid and not (id = any (v_keep));
    end if;

    -- guarantee exactly one hero when the product has variants
    if not exists (select 1 from public.product_variants where product_id = v_pid and is_hero) then
      update public.product_variants set is_hero = true
       where id = (select id from public.product_variants where product_id = v_pid
                   order by is_active desc, created_at limit 1);
    end if;
  end loop;

  return jsonb_build_object('products', cardinality(v_ids), 'variants', v_vcount, 'ids', to_jsonb(v_ids));
end $$;

-- ---------------------------------------------------------------------
-- Price-free product work for Graphics. None of these reads out or accepts a price.
-- ---------------------------------------------------------------------
create or replace function app.valid_product_specs(p_specs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_specs is null or jsonb_typeof(p_specs) <> 'object' then false
    else (select count(*) from jsonb_object_keys(p_specs)) <= 26
     and not exists (select 1 from jsonb_each(p_specs) e
                      where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                         or e.key like '%₹%' or (e.value #>> '{}') like '%₹%')
  end
$$;

create or replace function app.assert_product_details(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Product details are missing' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p->>'name', ''))) not between 1 and 200 then
    raise exception 'Enter the product name' using errcode = '22023';
  end if;
  if coalesce(p->>'brand', '') not in ('WESTLA','WONDERWOOD','GENERAL') then
    raise exception 'Choose a brand' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p->'categories'), '') <> 'array' then
    raise exception 'Add at least one category' using errcode = '22023';
  end if;
  if jsonb_array_length(p->'categories') not between 1 and 12
     or exists (select 1 from jsonb_array_elements(p->'categories') c
                 where jsonb_typeof(c) <> 'string' or length(btrim(c #>> '{}')) not between 1 and 60) then
    raise exception 'Add 1 to 12 categories' using errcode = '22023';
  end if;
  if length(coalesce(p->>'description', '')) > 4000 then
    raise exception 'Description is too long' using errcode = '22023';
  end if;
  if not app.valid_product_specs(coalesce(p->'specs', '{}'::jsonb)) then
    raise exception 'Specifications must be short text values without prices' using errcode = '22023';
  end if;
end $$;

-- Who may do price-free product work: media rights (manage_media or manage_products) and the owner.
create or replace function app.can_work_product_media() returns boolean
language sql stable security definer set search_path = '' as $$
  select (app.can_manage_media() or app.is_admin())
     and not exists (select 1 from public.profiles me where me.id = (select auth.uid()) and me.must_change_password)
$$;

-- Graphics creates a product from photos and details. Prices are 0, it is hidden, and it waits for pricing.
create or replace function public.create_product_draft(p_product jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := auth.uid();
  v_sku       text;
  v_id        uuid;
  v_variants  jsonb;
  v_var       jsonb;
  v_ord       bigint;
  v_vsku      text;
  v_images    text[];
  v_photos    int := 0;
  v_has_hero  boolean;
  v_hero_done boolean := false;
  v_is_hero   boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot add product drafts' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_product);
  v_sku := upper(btrim(coalesce(p_product->>'sku_code', '')));
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
    raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  v_variants := p_product->'variants';
  if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
    raise exception 'Add at least one colour' using errcode = '22023';
  end if;
  if jsonb_array_length(v_variants) not between 1 and 30 then
    raise exception 'Add 1 to 30 colours' using errcode = '22023';
  end if;
  if exists (select 1 from public.products p where p.sku_code = v_sku) then
    raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
  end if;

  insert into public.products (sku_code, name, brand, categories, description, specs, dp_price, mrp_price, is_active,
                               publish_status, submitted_by)
  values (v_sku, btrim(p_product->>'name'), (p_product->>'brand')::public.brand_pool,
          array(select jsonb_array_elements_text(p_product->'categories')),
          nullif(btrim(coalesce(p_product->>'description', '')), ''), coalesce(p_product->'specs', '{}'::jsonb),
          0, 0, false, 'PENDING_PRICING', v_uid)
  returning id into v_id;

  v_has_hero := exists (select 1 from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb);

  for v_var, v_ord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
    v_vsku := upper(btrim(coalesce(v_var->>'variant_sku', '')));
    if v_vsku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
      raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
    end if;
    if length(btrim(coalesce(v_var->>'color_name', ''))) not between 1 and 60 then
      raise exception 'Enter each colour name' using errcode = '22023';
    end if;
    if coalesce(v_var->>'color_hex', '') !~ '^(#[0-9A-Fa-f]{6})?$' then
      raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(v_var->'images'), 'array') <> 'array' then
      raise exception 'Photos are not in the expected form' using errcode = '22023';
    end if;
    v_images := array(select jsonb_array_elements_text(coalesce(v_var->'images', '[]'::jsonb)));
    -- only fresh uploads: a path another colour already uses is refused (deleting this draft would delete that photo)
    if cardinality(v_images) > 10
       or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
       or exists (select 1 from unnest(v_images) i
                   where i is null or length(i) > 300 or position('..' in i) > 0
                      or i !~ '^products/[A-Z0-9._-]+/[A-Z0-9._-]+/[A-Za-z0-9-]+[.]webp$'
                      or exists (select 1 from public.product_variants x where i = any (x.images))) then
      raise exception 'Photos must be new uploads, at most 10 per colour' using errcode = '22023';
    end if;
    if exists (select 1 from public.product_variants pv where pv.variant_sku = v_vsku) then
      raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
    end if;
    v_photos := v_photos + cardinality(v_images);
    if v_has_hero then
      v_is_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) and not v_hero_done;
      v_hero_done := v_hero_done or v_is_hero;
    else
      v_is_hero := v_ord = 1;
    end if;
    insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
    values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), 0, v_images, v_is_hero, true);
  end loop;

  if v_photos = 0 then
    raise exception 'Add at least one photo' using errcode = '22023';
  end if;
  return v_id;
end $$;

-- Name, brand, categories, description and specifications of any product. Never SKU, price or status.
create or replace function public.update_product_details(p_product_id uuid, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit product details' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_details);
  if (p_details - array['name','brand','categories','description','specs']) <> '{}'::jsonb then
    raise exception 'Only name, brand, categories, description and specifications can be changed here' using errcode = '42501';
  end if;
  update public.products set
    name        = btrim(p_details->>'name'),
    brand       = (p_details->>'brand')::public.brand_pool,
    categories  = array(select jsonb_array_elements_text(p_details->'categories')),
    description = nullif(btrim(coalesce(p_details->>'description', '')), ''),
    specs       = coalesce(p_details->'specs', '{}'::jsonb)
   where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

-- Price-free product list for people who do media work, waiting and hidden products included.
create or replace function public.list_products_for_media(p_pending_only boolean default false)
returns table (id uuid, sku_code text, name text, brand text, categories text[], publish_status text, is_active boolean,
               review_note text, submitted_by uuid, submitted_by_name text, colours int, photos int, hero_path text,
               updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.sku_code::text, p.name::text, p.brand::text, p.categories, p.publish_status, p.is_active, p.review_note,
           p.submitted_by, s.full_name::text,
           coalesce(v.colours, 0)::int, coalesce(v.photos, 0)::int, v.hero_path, p.updated_at
      from public.products p
      left join public.profiles s on s.id = p.submitted_by
      left join lateral (
        select count(*) as colours, sum(cardinality(x.images)) as photos,
               (array_agg(x.images[1] order by x.is_hero desc, x.variant_sku) filter (where cardinality(x.images) > 0))[1] as hero_path
          from public.product_variants x where x.product_id = p.id and x.is_active
      ) v on true
     where not coalesce(p_pending_only, false) or p.publish_status <> 'PUBLISHED'
     order by p.updated_at desc
     limit 1000;
end $$;

-- One product with its colours, price-free.
create or replace function public.get_product_for_media(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'description', p.description, 'specs', p.specs,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p where p.id = p_product_id
  );
end $$;

-- Manager priced it first: once a photo is on it, it goes live.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price into v_status, v_mrp, v_dp
    from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PENDING_MEDIA' then
    raise exception 'This product is not waiting for photos' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  if not (v_mrp > 0 and v_dp > 0) then
    raise exception 'This product has no price yet. Ask a manager to set it.' using errcode = '22023';
  end if;
  update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
end $$;

-- A draft that was sent back goes to pricing again.
create or replace function public.resubmit_product_draft(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to resubmit products' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set publish_status = 'PENDING_PRICING', review_note = null, submitted_by = auth.uid()
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED';
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Staff requests (Graphics submits, the chosen manager or the owner approves)
-- ---------------------------------------------------------------------
create table if not exists public.staff_requests (
  id                 uuid primary key default gen_random_uuid(),
  employee_code      text not null check (employee_code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  full_name          text not null check (length(full_name) between 2 and 100),
  designation        text check (designation is null or length(designation) <= 60),
  department         text check (department is null or length(department) <= 60),
  organisation       text check (organisation is null or organisation in ('Indfurn','Vinmore')),
  target_role        text not null check (target_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff')),
  target_manager_id  uuid not null references public.profiles(id) on delete cascade,
  phone              text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  show_phone_on_card boolean not null default false,
  avatar_path        text check (avatar_path is null or avatar_path = 'requests/' || id::text || '.webp'),
  status             text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  submitted_by       uuid references public.profiles(id) on delete set null,
  reviewed_by        uuid references public.profiles(id) on delete set null,
  review_note        text check (review_note is null or length(review_note) <= 500),
  created_at         timestamptz not null default now(),
  reviewed_at        timestamptz
);
create unique index if not exists staff_requests_one_pending_code on public.staff_requests (employee_code) where status = 'PENDING';
create index if not exists staff_requests_pending_manager_idx on public.staff_requests (target_manager_id) where status = 'PENDING';
create index if not exists staff_requests_manager_idx on public.staff_requests (target_manager_id);
create index if not exists staff_requests_submitted_by_idx on public.staff_requests (submitted_by, created_at desc);
create index if not exists staff_requests_reviewed_by_idx on public.staff_requests (reviewed_by) where reviewed_by is not null;

-- The owner, or the manager the request names (while they may manage a team).
create or replace function app.can_review_staff_request(p_manager uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.is_manager() and app.has_permission('manage_team') and p_manager = (select auth.uid()))
$$;

-- Names for the "reporting manager" picker: nothing but id, name and department.
create or replace function public.list_active_managers()
returns table (id uuid, full_name text, department text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin()) then
    raise exception 'You cannot list managers' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name::text, p.department::text from public.profiles p
     where p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb
     order by p.full_name;
end $$;

-- No account is created here: the request waits for its manager. The portrait is already at requests/<id>.webp.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or v_manager is null then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  select p.department into v_mdept from public.profiles p
   where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
  if not found then
    raise exception 'Choose an active manager' using errcode = '22023';
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept),
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- Returns the portrait path so the server can delete the file.
create or replace function public.reject_staff_request(p_id uuid, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'REJECTED', reviewed_by = auth.uid(), reviewed_at = now(),
         review_note = nullif(btrim(left(coalesce(p_note, ''), 500)), '')
   where id = p_id;
  return v_req.avatar_path;
end $$;

-- Marks a request approved once its account exists, under the right manager.
create or replace function public.complete_staff_request(p_id uuid, p_profile_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile_id and upper(p.employee_code) = v_req.employee_code
                    and p.manager_id = v_req.target_manager_id) then
    raise exception 'The new account does not match this request' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Badge numbers. Each count is 0 unless the caller is the one who acts on it.
-- ---------------------------------------------------------------------
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_media   int := 0;
  v_pricing int := 0;
  v_photo   int := 0;
  v_verify  int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    if app.is_admin() or app.is_graphics() then
      -- sent-back drafts are Graphics work too
      select count(*) into v_media from public.products p where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text);
    end if;
    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
    end if;
    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING' and r.target_manager_id = v_uid;
    end if;
  end if;
  return jsonb_build_object('productsNeedMedia', v_media, 'productsNeedPricing', v_pricing, 'staffNeedPhoto', v_photo,
                            'staffToVerify', v_verify, 'total', v_media + v_pricing + v_photo + v_verify);
end $$;
-- <<< 018:schema

-- >>> 019:schema
-- Publishing a waiting product always switches it on. Its stored switch is off only because it was waiting, and a save that
-- carried that old "off" along left a published product that neither /pending nor the catalogue showed.
create or replace function app.publish_turns_product_on() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.publish_status <> 'PUBLISHED' and new.publish_status = 'PUBLISHED' then
    new.is_active := true;
    new.review_note := null;
  end if;
  return new;
end $$;

drop trigger if exists products_publish_turns_on on public.products;
create trigger products_publish_turns_on before update on public.products
  for each row execute function app.publish_turns_product_on();

revoke all on function app.publish_turns_product_on() from public, anon;
grant execute on function app.publish_turns_product_on() to authenticated, service_role;
-- <<< 019:schema

-- >>> 020:schema
create table if not exists public.customer_followups (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers(id) on delete cascade,
  visit_id     uuid references public.customer_visits(id) on delete set null,
  assigned_to  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  due_date     date not null,
  note         text check (note is null or char_length(note) <= 500),
  status       text not null default 'OPEN' check (status in ('OPEN', 'DONE', 'DISMISSED')),
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists customer_followups_due_idx on public.customer_followups (assigned_to, status, due_date);
create index if not exists customer_followups_customer_idx on public.customer_followups (customer_id, created_at desc);

-- Access predicate for customer follow-ups:
-- Owner: all; Managers (with manage_customers): self + direct reports; Sales: self only;
-- Warehouse / Production / Graphics / Security / Dealers: false (zero access).
create or replace function app.can_access_followup(p_assigned_to uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and (
       app.is_admin()
       or (
         app.can_manage_customers()
         and (
           p_assigned_to = auth.uid()
           or (
             app.is_manager()
             and exists (
               select 1 from public.profiles t
                where t.id = p_assigned_to and t.manager_id = auth.uid()
             )
           )
         )
       )
     )
$$;

create or replace function app.guard_followup_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_svc boolean := v_uid is null or coalesce(auth.role(), '') = 'service_role';
begin
  if new.note is not null then
    new.note := nullif(btrim(left(new.note, 500)), '');
  end if;

  if tg_op = 'INSERT' then
    if not v_svc then
      new.created_by := v_uid;
      if not app.is_admin() and not app.is_manager() then
        new.assigned_to := v_uid;
      end if;
    end if;
    if new.assigned_to is null then
      new.assigned_to := coalesce(new.created_by, v_uid);
    end if;
  else
    if new.customer_id is distinct from old.customer_id
       or new.visit_id is distinct from old.visit_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'Customer and creation details of a follow-up cannot be changed' using errcode = '42501';
    end if;
    if not v_svc and new.assigned_to is distinct from old.assigned_to and not app.is_admin() and not app.is_manager() then
      raise exception 'Only managers or the owner may reassign a follow-up' using errcode = '42501';
    end if;
  end if;

  if new.status = 'OPEN' then
    new.completed_at := null;
  elsif new.completed_at is null then
    new.completed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists customer_followups_guard_write on public.customer_followups;
create trigger customer_followups_guard_write before insert or update on public.customer_followups
  for each row execute function app.guard_followup_write();

-- Daily Pulse for Owner (all) and Managers (own + direct team).
-- Zero rupee figures unless caller holds view_mrp; idle drafts only with create_orders.
create or replace function public.get_daily_pulse() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid           uuid := auth.uid();
  v_admin         boolean := coalesce(app.is_admin(), false);
  v_manager       boolean := coalesce(app.is_manager(), false);
  v_can_cust      boolean := v_admin or coalesce(app.can_manage_customers(), false);
  v_can_mrp       boolean := v_admin or coalesce(app.has_permission('view_mrp'), false);
  v_can_orders    boolean := v_admin or coalesce(app.has_permission('create_orders'), false);
  v_today_date    date := (timezone('Asia/Kolkata', now()))::date;
  v_today_start   timestamptz := v_today_date::timestamp at time zone 'Asia/Kolkata';
  v_today_end     timestamptz := v_today_start + interval '1 day';
  v_week_start    timestamptz := (date_trunc('week', timezone('Asia/Kolkata', now()))::timestamp at time zone 'Asia/Kolkata');
  v_visits_total  int := 0;
  v_showroom      int := 0;
  v_phone         int := 0;
  v_expo          int := 0;
  v_field         int := 0;
  v_conv_count    int := 0;
  v_conv_total    numeric := 0;
  v_conv_json     jsonb;
  v_idle          jsonb := '[]'::jsonb;
  v_top           jsonb := '[]'::jsonb;
begin
  if v_uid is null or not (v_admin or v_manager) then
    return jsonb_build_object(
      'allowed', false,
      'scope', 'none',
      'visitsToday', jsonb_build_object('total', 0, 'showroom', 0, 'phone', 0, 'expo', 0, 'field', 0),
      'conversionsWeek', jsonb_build_object('count', 0),
      'idleDrafts', '[]'::jsonb,
      'topProducts', '[]'::jsonb
    );
  end if;

  if v_can_cust then
    select count(*)::int,
           count(*) filter (where cv.channel::text = 'SHOWROOM')::int,
           count(*) filter (where cv.channel::text = 'PHONE')::int,
           count(*) filter (where cv.channel::text = 'EXPO')::int,
           count(*) filter (where cv.channel::text = 'FIELD')::int
      into v_visits_total, v_showroom, v_phone, v_expo, v_field
      from public.customer_visits cv
     where cv.visited_at >= v_today_start
       and cv.visited_at < v_today_end
       and (
         v_admin
         or exists (
           select 1 from public.profiles t
            where t.id = cv.handled_by and (t.id = v_uid or t.manager_id = v_uid)
         )
       );
  end if;

  if v_can_orders or v_can_mrp or v_can_cust then
    select count(*)::int,
           coalesce(sum(o.grand_total), 0)
      into v_conv_count, v_conv_total
      from public.orders_quotes o
     where o.locked_at >= v_week_start
       and app.is_locked_status(o.status)
       and o.status::text <> 'CANCELLED'
       and (
         v_admin
         or exists (
           select 1 from public.profiles t
            where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
         )
       );
  end if;
  v_conv_json := jsonb_build_object('count', v_conv_count);
  if v_can_mrp then
    v_conv_json := v_conv_json || jsonb_build_object('totalAmount', round(v_conv_total, 2));
  end if;

  if v_can_orders then
    select coalesce(jsonb_agg(sub.row_obj order by sub.updated_at asc), '[]'::jsonb)
      into v_idle
      from (
        select o.updated_at,
               jsonb_build_object(
                 'id', o.id,
                 'customerId', o.customer_id,
                 'customerName', coalesce(nullif(c.business_name, ''), c.full_name),
                 'whatsappNumber', coalesce(c.whatsapp_number, c.mobile_number),
                 'daysIdle', greatest(3, floor(extract(epoch from (now() - o.updated_at)) / 86400)::int),
                 'updatedAt', o.updated_at
               ) as row_obj
          from public.orders_quotes o
          join public.customers c on c.id = o.customer_id
         where o.status::text = 'DRAFT'
           and o.updated_at < now() - interval '3 days'
           and (
             v_admin
             or exists (
               select 1 from public.profiles t
                where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
             )
           )
         order by o.updated_at asc
         limit 5
      ) sub;
  end if;

  if v_can_cust or v_can_orders or v_can_mrp then
    with quoted as (
      select oi.product_id, count(*)::int as quote_hits
        from public.order_items oi
        join public.orders_quotes o on o.id = oi.order_id
       where oi.product_id is not null
         and o.created_at >= v_week_start
         and o.status::text <> 'CANCELLED'
         and (
           v_admin
           or exists (
             select 1 from public.profiles t
              where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
           )
         )
       group by oi.product_id
    ),
    visited as (
      select pid as product_id, count(*)::int as visit_hits
        from public.customer_visits cv
        cross join lateral unnest(cv.interested_product_ids) as pid
       where cv.visited_at >= v_week_start
         and (
           v_admin
           or exists (
             select 1 from public.profiles t
              where t.id = cv.handled_by and (t.id = v_uid or t.manager_id = v_uid)
           )
         )
       group by pid
    ),
    combined as (
      select coalesce(q.product_id, v.product_id) as product_id,
             coalesce(q.quote_hits, 0) as quote_hits,
             coalesce(v.visit_hits, 0) as visit_hits,
             (coalesce(q.quote_hits, 0) * 2 + coalesce(v.visit_hits, 0)) as score
        from quoted q
        full join visited v on v.product_id = q.product_id
    )
    select coalesce(jsonb_agg(sub.prod_obj order by sub.score desc, sub.quote_hits desc, sub.name asc), '[]'::jsonb)
      into v_top
      from (
        select c.score, c.quote_hits, p.name,
               jsonb_build_object(
                 'id', p.id,
                 'skuCode', p.sku_code,
                 'name', p.name,
                 'brand', p.brand,
                 'quoteHits', c.quote_hits,
                 'visitHits', c.visit_hits
               ) as prod_obj
          from combined c
          join public.products p on p.id = c.product_id
         where p.is_active = true
           and p.publish_status = 'PUBLISHED'
         order by c.score desc, c.quote_hits desc, p.name asc
         limit 5
      ) sub;
  end if;

  return jsonb_build_object(
    'allowed', true,
    'scope', case when v_admin then 'all' else 'team' end,
    'visitsToday', jsonb_build_object('total', v_visits_total, 'showroom', v_showroom, 'phone', v_phone, 'expo', v_expo, 'field', v_field),
    'conversionsWeek', v_conv_json,
    'idleDrafts', v_idle,
    'topProducts', v_top
  );
end $$;
-- <<< 020:schema

-- >>> 021:schema
-- ---------------------------------------------------------------------
-- 1. Roles & permissions: add security_staff + verify_payments, manage_despatch, gate_security
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff')
  or employee_code is not null
);

create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock',
    'log_claims','manage_products','manage_team','manage_media',
    'verify_payments','manage_despatch','gate_security'
  ]
$$;

create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_role in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff'),
    false
  )
$$;

create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('warehouse_staff','production_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'      then app.permission_keys()
      when 'manager'          then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_team']
      when 'sales_staff'      then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims']
      when 'accounts_staff'   then array['view_catalogue','view_mrp','view_dp','create_orders','verify_stock','verify_payments']
      when 'warehouse_staff'  then array['view_catalogue','log_claims','manage_despatch']
      when 'production_staff' then array['view_catalogue','log_claims']
      when 'marketing_staff'  then array['view_catalogue','manage_media']
      when 'security_staff'   then array['gate_security']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  if p_role = 'security_staff' then
    return jsonb_build_object(
      'view_catalogue',   false,
      'view_mrp',         false,
      'view_dp',          false,
      'manage_customers', false,
      'create_orders',    false,
      'verify_stock',     false,
      'log_claims',       false,
      'manage_products',  false,
      'manage_team',      false,
      'manage_media',     false,
      'verify_payments',  false,
      'manage_despatch',  false,
      'gate_security',    coalesce(f->'gate_security' = 'true'::jsonb, false)
    );
  end if;

  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false),
    'verify_payments',  coalesce(f->'verify_payments' = 'true'::jsonb and v_mrp, false),
    'manage_despatch',  coalesce(f->'manage_despatch' = 'true'::jsonb and not mkt, false),
    'gate_security',    coalesce(f->'gate_security' = 'true'::jsonb and not mkt, false)
  );
end $$;

-- Re-clamp existing profiles and seed Batch 2 defaults for Accounts and Warehouse accounts safely.
update public.profiles
   set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{verify_payments}', 'true'::jsonb)
 where is_active
   and (role::text = 'accounts_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'account') or upper(coalesce(employee_code, '')) = 'IN1037')
   and coalesce(permissions->'verify_payments', 'false'::jsonb) <> 'true'::jsonb;

update public.profiles
   set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{manage_despatch}', 'true'::jsonb)
 where is_active
   and (role::text = 'warehouse_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'warehouse') or upper(coalesce(employee_code, '')) = 'IN1026')
   and coalesce(permissions->'manage_despatch', 'false'::jsonb) <> 'true'::jsonb;

update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

alter table public.profiles drop constraint if exists profiles_security_ceiling;
alter table public.profiles add constraint profiles_security_ceiling check (
  role::text <> 'security_staff'
  or (
    coalesce(permissions->'view_catalogue', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'view_mrp', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'view_dp', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_customers', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'create_orders', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'verify_stock', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_products', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_media', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'verify_payments', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_despatch', 'false'::jsonb) = 'false'::jsonb
  )
);

-- Allow GP prefix in doc_sequences for Gate Pass numbering (GP-YYYY-NNNN).
alter table public.doc_sequences drop constraint if exists doc_sequences_prefix_check;
alter table public.doc_sequences add constraint doc_sequences_prefix_check check (prefix in ('QT', 'PI', 'GP', 'DL', 'CMP', 'LB'));  -- 030 prefixes kept so a re-run never fails

create or replace function app.next_gate_pass_number() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_next int;
begin
  insert into public.doc_sequences as s (prefix, year, last_value)
  values ('GP', v_year, 1)
  on conflict (prefix, year) do update set last_value = s.last_value + 1
  returning s.last_value into v_next;
  return 'GP-' || v_year || '-' || lpad(v_next::text, 4, '0');
end $$;

-- ---------------------------------------------------------------------
-- 2. Accountant Payment Verification on public.order_payments
-- ---------------------------------------------------------------------
alter table public.order_payments add column if not exists verified_status text not null default 'PENDING' check (verified_status in ('PENDING', 'VERIFIED', 'REJECTED'));
alter table public.order_payments add column if not exists verified_by uuid references public.profiles(id) on delete set null;
alter table public.order_payments add column if not exists verified_at timestamptz;
alter table public.order_payments add column if not exists verification_note text check (verification_note is null or char_length(verification_note) <= 500);
create index if not exists order_payments_verified_status_idx on public.order_payments (verified_status, created_at desc);

-- Existing online link payments count as verified; offline advances start PENDING verification.
update public.order_payments
   set verified_status = 'VERIFIED',
       verified_at = coalesce(verified_at, created_at)
 where mode::text = 'PAYMENT_LINK'
   and verified_status = 'PENDING'
   and verified_by is null;

-- ---------------------------------------------------------------------
-- 3. Warehouse Despatch & Gate Pass QR (public.despatch_passes)
-- ---------------------------------------------------------------------
create table if not exists public.despatch_passes (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null unique references public.orders_quotes(id) on delete restrict,
  pass_number    text not null unique,
  gate_token     text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  status         text not null default 'READY_FOR_PACKING' check (status in ('READY_FOR_PACKING','PACKING','LOADED_GATE_PASS_ISSUED','EXITED_GATE')),
  packed_items   jsonb not null default '{}'::jsonb check (jsonb_typeof(packed_items) = 'object'),
  vehicle_number text check (vehicle_number is null or char_length(vehicle_number) <= 24),
  driver_name    text check (driver_name is null or char_length(driver_name) <= 100),
  driver_phone   text check (driver_phone is null or char_length(driver_phone) <= 20),
  warehouse_note text check (warehouse_note is null or char_length(warehouse_note) <= 500),
  issued_by      uuid references public.profiles(id) on delete set null,
  issued_at      timestamptz,
  exited_by      uuid references public.profiles(id) on delete set null,
  exited_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists despatch_passes_status_idx on public.despatch_passes (status, updated_at desc);

drop trigger if exists despatch_passes_updated_at on public.despatch_passes;
create trigger despatch_passes_updated_at before update on public.despatch_passes
  for each row execute function app.set_updated_at();

create or replace function app.ensure_despatch_pass(p_order_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes%rowtype;
  v_id uuid;
begin
  select id into v_id from public.despatch_passes where order_id = p_order_id;
  if v_id is not null then
    return v_id;
  end if;
  select * into o from public.orders_quotes where id = p_order_id;
  if not found or not app.is_locked_status(o.status) or o.status::text = 'CANCELLED' then
    return null;
  end if;
  if not exists (
    select 1 from public.order_payments op
     where op.order_id = p_order_id and op.verified_status = 'VERIFIED'
  ) then
    return null;
  end if;

  insert into public.despatch_passes (order_id, pass_number, status, exited_by, exited_at)
  values (
    p_order_id,
    app.next_gate_pass_number(),
    case when o.delivered_at is not null then 'EXITED_GATE' else 'READY_FOR_PACKING' end,
    o.delivered_by,
    o.delivered_at
  )
  on conflict (order_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.despatch_passes where order_id = p_order_id;
  end if;
  return v_id;
end $$;

create or replace function app.unlock_despatch_on_verify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.verified_status = 'VERIFIED' then
    perform app.ensure_despatch_pass(new.order_id);
  end if;
  return new;
end $$;

drop trigger if exists order_payments_unlock_despatch on public.order_payments;
create trigger order_payments_unlock_despatch after insert or update of verified_status on public.order_payments
  for each row execute function app.unlock_despatch_on_verify();

-- Backfill despatch passes for locked PIs that already have at least one VERIFIED payment.
do $$
declare
  r record;
begin
  for r in
    select distinct o.id
      from public.orders_quotes o
      join public.order_payments p on p.order_id = o.id and p.verified_status = 'VERIFIED'
     where app.is_locked_status(o.status) and o.status::text <> 'CANCELLED'
  loop
    perform app.ensure_despatch_pass(r.id);
  end loop;
end $$;

-- Update apply_advance so PAYMENT_LINK entries default to VERIFIED and CASH/BANK_TRANSFER start PENDING.
create or replace function public.apply_advance(
  p_order uuid, p_amount numeric, p_mode public.payment_mode,
  p_reference text default null, p_utr text default null, p_method text default null,
  p_link uuid default null, p_event text default null, p_raw jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes;
  v_paid numeric;
  v_disc numeric;
  v_bal numeric;
  v_status public.order_status;
  v_pid uuid;
  v_ver text;
begin
  if not app.is_sales_or_admin() and not app.has_permission('verify_payments') and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an advance amount above zero' using errcode = 'P0001';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;

  if p_event is not null and exists (select 1 from public.order_payments where gateway_event_id = p_event) then
    return jsonb_build_object('duplicate', true, 'advance_paid', o.advance_paid, 'advance_discount_amount', o.advance_discount_amount,
                              'balance_payable', o.balance_payable, 'status', o.status);
  end if;
  if o.status not in ('PI_LOCKED', 'ADVANCE_PAID') then
    raise exception 'Advances can be recorded on a locked PI only' using errcode = 'P0001';
  end if;

  v_paid := round(o.advance_paid + p_amount, 2);
  v_disc := round(v_paid * o.advance_discount_rate / 100, 2);
  if o.grand_total - v_paid - v_disc < -0.01 then
    raise exception 'That advance is more than this order needs. Reduce the amount.' using errcode = 'P0001';
  end if;
  v_bal := greatest(0, round(o.grand_total - v_paid - v_disc, 2));
  if v_bal <= 0.01 then v_bal := 0; end if;
  v_status := case when v_bal = 0 then 'FULLY_PAID' else 'ADVANCE_PAID' end;
  v_ver := case when p_mode::text = 'PAYMENT_LINK' then 'VERIFIED' else 'PENDING' end;

  insert into public.order_payments (
    order_id, mode, amount, reference, utr_number, payment_method, payment_link_id, gateway_event_id,
    recorded_by, verified_status, verified_at
  )
  values (
    p_order, p_mode, round(p_amount, 2), nullif(btrim(p_reference), ''), nullif(btrim(p_utr), ''),
    nullif(btrim(p_method), ''), p_link, p_event, auth.uid(),
    v_ver, case when v_ver = 'VERIFIED' then now() else null end
  )
  returning id into v_pid;

  update public.orders_quotes
     set advance_paid = v_paid, advance_discount_amount = v_disc, balance_payable = v_bal,
         advance_payment_mode = p_mode, status = v_status
   where id = p_order;

  if p_link is not null then
    update public.payment_links
       set status = 'PAID', paid_at = now(), utr_number = coalesce(nullif(btrim(p_utr), ''), utr_number),
           payment_method = coalesce(nullif(btrim(p_method), ''), payment_method), raw_webhook = coalesce(p_raw, raw_webhook)
     where id = p_link;
  end if;

  return jsonb_build_object('duplicate', false, 'payment_id', v_pid, 'advance_paid', v_paid, 'advance_discount_amount', v_disc,
                            'balance_payable', v_bal, 'status', v_status, 'verified_status', v_ver);
end $$;

create or replace function public.verify_order_payment(p_payment_id uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.order_payments%rowtype;
  v_note text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_pass_id uuid;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('verify_payments')) then
    raise exception 'Only accounts staff or the owner may verify payments' using errcode = '42501';
  end if;
  if p_status not in ('VERIFIED', 'REJECTED') then
    raise exception 'Verification status must be VERIFIED or REJECTED' using errcode = '22023';
  end if;

  select * into v_pay from public.order_payments where id = p_payment_id for update;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;

  update public.order_payments
     set verified_status = p_status,
         verified_by = v_uid,
         verified_at = now(),
         verification_note = v_note
   where id = p_payment_id;

  if p_status = 'VERIFIED' then
    v_pass_id := app.ensure_despatch_pass(v_pay.order_id);
  end if;

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'order_id', v_pay.order_id,
    'verified_status', p_status,
    'despatch_pass_id', v_pass_id
  );
end $$;

-- Extract business/party name + short non-numeric city hint; NEVER returns mobile, whatsapp, or GSTIN.
create or replace function app.despatch_customer_label(p_name text, p_business text, p_shipping text, p_billing text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_party text := coalesce(nullif(btrim(p_business), ''), nullif(btrim(p_name), ''), 'Customer');
  v_addr  text := regexp_replace(coalesce(nullif(btrim(p_shipping), ''), nullif(btrim(p_billing), ''), ''), '\s+', ' ', 'g');
  v_parts text[];
  v_part  text;
  v_city  text := null;
  v_i     int;
begin
  if v_addr <> '' then
    v_parts := regexp_split_to_array(v_addr, '[,\n]+');
    if coalesce(array_length(v_parts, 1), 0) >= 1 then
      for v_i in reverse array_length(v_parts, 1) .. 1 loop
        v_part := btrim(v_parts[v_i]);
        v_part := btrim(regexp_replace(v_part, '[0-9]{5,}', '', 'g'));
        v_part := btrim(regexp_replace(v_part, '[-–\s]+$', ''));
        if v_part <> '' and v_part !~ '[0-9]{5,}' and lower(v_part) !~ '^(india|kerala)$' and char_length(v_part) between 2 and 36 then
          v_city := v_part;
          exit;
        end if;
      end loop;
    end if;
  end if;
  if v_city is not null and position(lower(v_city) in lower(v_party)) = 0 then
    return left(v_party || ' · ' || v_city, 120);
  end if;
  return left(v_party, 120);
end $$;

create or replace function app.despatch_pass_payload(p_pass public.despatch_passes) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders_quotes%rowtype;
  c public.customers%rowtype;
  v_items jsonb;
begin
  select * into o from public.orders_quotes where id = p_pass.order_id;
  select * into c from public.customers where id = o.customer_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'item_id', oi.id,
        'product_name', oi.name_snapshot,
        'color_name', oi.color_snapshot,
        'sku', oi.sku_snapshot,
        'qty', coalesce(oi.verified_qty, oi.requested_qty),
        'image_path', coalesce(
          oi.image_snapshot,
          (select pv.images[1] from public.product_variants pv where pv.id = oi.variant_id and array_length(pv.images, 1) > 0),
          (select pv.images[1] from public.product_variants pv where pv.product_id = oi.product_id and array_length(pv.images, 1) > 0 order by pv.is_hero desc limit 1)
        )
      )
      order by oi.created_at, oi.id
    ),
    '[]'::jsonb
  )
    into v_items
    from public.order_items oi
   where oi.order_id = p_pass.order_id
     and coalesce(oi.verified_qty, oi.requested_qty) > 0;

  return jsonb_build_object(
    'pass_id', p_pass.id,
    'pass_number', p_pass.pass_number,
    'gate_token', p_pass.gate_token,
    'status', p_pass.status,
    'doc_number', coalesce(o.doc_number, 'PI'),
    'customer_label', app.despatch_customer_label(c.full_name, c.business_name, c.shipping_address, c.billing_address),
    'items', v_items,
    'packed_items', p_pass.packed_items,
    'vehicle_number', p_pass.vehicle_number,
    'driver_name', p_pass.driver_name,
    'driver_phone', p_pass.driver_phone,
    'warehouse_note', p_pass.warehouse_note,
    'issued_at', p_pass.issued_at,
    'exited_at', p_pass.exited_at,
    'created_at', p_pass.created_at,
    'updated_at', p_pass.updated_at
  );
end $$;

-- Strictly price-free despatch list for Warehouse / Owner.
create or replace function public.list_warehouse_despatches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('manage_despatch')) then
    raise exception 'Warehouse despatch access is required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(app.despatch_pass_payload(dp) order by dp.updated_at desc, dp.created_at desc), '[]'::jsonb)
    into v_out
    from public.despatch_passes dp;

  return v_out;
end $$;

create or replace function public.update_warehouse_despatch(
  p_pass_id        uuid,
  p_packed_items   jsonb default null,
  p_vehicle_number text default null,
  p_driver_name    text default null,
  p_driver_phone   text default null,
  p_warehouse_note text default null,
  p_issue_pass     boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_pass public.despatch_passes%rowtype;
  v_veh  text;
  v_drv  text;
  v_ph   text;
  v_note text;
  v_next text;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('manage_despatch')) then
    raise exception 'Warehouse despatch access is required' using errcode = '42501';
  end if;

  select * into v_pass from public.despatch_passes where id = p_pass_id for update;
  if not found then
    raise exception 'Despatch pass not found' using errcode = 'P0002';
  end if;
  if v_pass.status = 'EXITED_GATE' then
    raise exception 'This gate pass has already exited the gate' using errcode = 'P0001';
  end if;
  if p_packed_items is not null and jsonb_typeof(p_packed_items) <> 'object' then
    raise exception 'Packed item list must be an object' using errcode = '22023';
  end if;

  v_veh  := case when p_vehicle_number is null then v_pass.vehicle_number else nullif(upper(btrim(regexp_replace(left(p_vehicle_number, 24), '\s+', ' ', 'g'))), '') end;
  v_drv  := case when p_driver_name is null then v_pass.driver_name else nullif(btrim(left(p_driver_name, 100)), '') end;
  v_ph   := case when p_driver_phone is null then v_pass.driver_phone else nullif(regexp_replace(left(p_driver_phone, 20), '[^0-9+ -]', '', 'g'), '') end;
  v_note := case when p_warehouse_note is null then v_pass.warehouse_note else nullif(btrim(left(p_warehouse_note, 500)), '') end;

  if p_issue_pass then
    v_next := 'LOADED_GATE_PASS_ISSUED';
  elsif v_pass.status = 'LOADED_GATE_PASS_ISSUED' then
    v_next := 'LOADED_GATE_PASS_ISSUED';
  elsif p_packed_items is not null and p_packed_items <> '{}'::jsonb then
    v_next := 'PACKING';
  else
    v_next := v_pass.status;
  end if;

  update public.despatch_passes
     set packed_items   = coalesce(p_packed_items, packed_items),
         vehicle_number = v_veh,
         driver_name    = v_drv,
         driver_phone   = v_ph,
         warehouse_note = v_note,
         status         = v_next,
         issued_by      = case when p_issue_pass then coalesce(issued_by, v_uid) else issued_by end,
         issued_at      = case when p_issue_pass then coalesce(issued_at, now()) else issued_at end
   where id = p_pass_id
   returning * into v_pass;

  return app.despatch_pass_payload(v_pass);
end $$;

-- Price-free lookup for Security / Warehouse / Owner using either `INDFURN-GP:<token>` or `<token>`.
create or replace function public.lookup_gate_pass_by_token(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_clean text := lower(btrim(regexp_replace(coalesce(p_token, ''), '^indfurn-gp:', '', 'i')));
  v_pass  public.despatch_passes%rowtype;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('gate_security') and not app.has_permission('manage_despatch')) then
    raise exception 'Gate or despatch access is required' using errcode = '42501';
  end if;
  if v_clean !~ '^[0-9a-f]{16,64}$' then
    return null;
  end if;
  select * into v_pass from public.despatch_passes where gate_token = v_clean;
  if not found then
    return null;
  end if;
  return app.despatch_pass_payload(v_pass);
end $$;

-- ---------------------------------------------------------------------
-- 4. Security Vehicle & Number Plate Photo Log (gate_vehicle_logs + gate-photos bucket)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('gate-photos', 'gate-photos', false, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.gate_vehicle_logs (
  id               uuid primary key default gen_random_uuid(),
  direction        text not null check (direction in ('IN', 'OUT')),
  vehicle_number   text not null check (vehicle_number = upper(vehicle_number) and length(vehicle_number) between 4 and 24),
  plate_photo_path text not null check (plate_photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|jpg|jpeg|png)$'),
  despatch_pass_id uuid references public.despatch_passes(id) on delete set null,
  driver_name      text check (driver_name is null or char_length(driver_name) <= 100),
  purpose          text check (purpose is null or char_length(purpose) <= 200),
  notes            text check (notes is null or char_length(notes) <= 500),
  logged_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  logged_at        timestamptz not null default now()
);
create index if not exists gate_vehicle_logs_logged_at_idx on public.gate_vehicle_logs (logged_at desc);
create index if not exists gate_vehicle_logs_vehicle_idx on public.gate_vehicle_logs (vehicle_number, logged_at desc);
create index if not exists gate_vehicle_logs_pass_idx on public.gate_vehicle_logs (despatch_pass_id);

create or replace function app.guard_gate_vehicle_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_svc boolean := v_uid is null or coalesce(auth.role(), '') = 'service_role';
begin
  new.vehicle_number := upper(btrim(regexp_replace(coalesce(new.vehicle_number, ''), '\s+', ' ', 'g')));
  if new.driver_name is not null then new.driver_name := nullif(btrim(left(new.driver_name, 100)), ''); end if;
  if new.purpose is not null then new.purpose := nullif(btrim(left(new.purpose, 200)), ''); end if;
  if new.notes is not null then new.notes := nullif(btrim(left(new.notes, 500)), ''); end if;

  if not v_svc and tg_op = 'INSERT' then
    new.logged_by := v_uid;
  end if;
  if new.logged_by is not null and split_part(new.plate_photo_path, '/', 1) <> new.logged_by::text then
    raise exception 'Gate number plate photos must be uploaded to your own folder' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists gate_vehicle_logs_guard on public.gate_vehicle_logs;
create trigger gate_vehicle_logs_guard before insert or update on public.gate_vehicle_logs
  for each row execute function app.guard_gate_vehicle_log();

create or replace function public.confirm_gate_despatch_exit(
  p_gate_token       text,
  p_vehicle_number   text,
  p_plate_photo_path text,
  p_notes            text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_clean text := lower(btrim(regexp_replace(coalesce(p_gate_token, ''), '^indfurn-gp:', '', 'i')));
  v_veh   text := upper(btrim(regexp_replace(left(coalesce(p_vehicle_number, ''), 24), '\s+', ' ', 'g')));
  v_note  text := nullif(btrim(left(coalesce(p_notes, ''), 500)), '');
  v_pass  public.despatch_passes%rowtype;
  v_log   uuid;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('gate_security')) then
    raise exception 'Security gate access is required' using errcode = '42501';
  end if;
  if v_clean !~ '^[0-9a-f]{16,64}$' then
    raise exception 'Invalid Gate Pass QR code' using errcode = 'P0001';
  end if;
  if char_length(v_veh) < 4 then
    raise exception 'Enter the vehicle registration number' using errcode = '22023';
  end if;
  if p_plate_photo_path is null or split_part(p_plate_photo_path, '/', 1) <> v_uid::text
     or p_plate_photo_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|jpg|jpeg|png)$' then
    raise exception 'Take a clear number plate photo first' using errcode = '22023';
  end if;

  select * into v_pass from public.despatch_passes where gate_token = v_clean for update;
  if not found then
    raise exception 'Gate Pass QR not found' using errcode = 'P0002';
  end if;
  if v_pass.status = 'EXITED_GATE' then
    raise exception 'Gate Pass % has already exited the gate', v_pass.pass_number using errcode = 'P0001';
  end if;
  if v_pass.status <> 'LOADED_GATE_PASS_ISSUED' then
    raise exception 'Warehouse has not issued Gate Pass % yet', v_pass.pass_number using errcode = 'P0001';
  end if;

  update public.despatch_passes
     set status = 'EXITED_GATE',
         vehicle_number = v_veh,
         exited_by = v_uid,
         exited_at = now()
   where id = v_pass.id
   returning * into v_pass;

  update public.orders_quotes
     set delivered_at = now(),
         delivered_by = v_uid
   where id = v_pass.order_id
     and delivered_at is null;

  insert into public.gate_vehicle_logs (direction, vehicle_number, plate_photo_path, despatch_pass_id, driver_name, purpose, notes, logged_by)
  values ('OUT', v_veh, p_plate_photo_path, v_pass.id, v_pass.driver_name, 'Despatch ' || v_pass.pass_number, v_note, v_uid)
  returning id into v_log;

  return jsonb_build_object(
    'pass_id', v_pass.id,
    'pass_number', v_pass.pass_number,
    'vehicle_number', v_veh,
    'log_id', v_log,
    'exited_at', v_pass.exited_at
  );
end $$;
-- <<< 021:schema

-- >>> 022:schema
-- Folder of staff-avatars a caller may write:
--   1. Owner (super_admin): any folder
--   2. Graphics / Digital Marketing (app.is_graphics()): any non-owner internal profile folder or requests/
--   3. Active Manager: direct reports ONLY (manager_id = auth.uid(), never Owner, never self/other teams)
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.is_graphics() and (
        p_folder = 'requests'
        or exists (
          select 1 from public.profiles p
           where p.id::text = p_folder
             and p.role::text <> 'super_admin'
             and app.is_internal_role(p.role::text)
        )
      ))
      or (app.is_manager() and app.has_permission('manage_team') and exists (
        select 1 from public.profiles p
         where p.id::text = p_folder
           and p.manager_id = (select auth.uid())
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text)
      ))
$$;

-- Card field guard: managers may set avatar_path for direct reports on INSERT or UPDATE; regular staff remain blocked.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;

  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' and new.avatar_path is not null then
      if not (
        app.is_admin()
        or (
          app.is_manager()
          and app.has_permission('manage_team')
          and new.manager_id = auth.uid()
          and app.is_team_role(new.role::text)
        )
      ) then
        raise exception 'ID photos can only be added by your manager, the owner, or the Graphics team' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path then
      if not app.can_edit_avatar(new.id::text) then
        raise exception 'ID photos can only be changed by your manager, the owner, or the Graphics team' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;

-- Recreate list_staff_for_media with reporting manager name for Graphics Staff Photo Queue & Studio.
drop function if exists public.list_staff_for_media();
create function public.list_staff_for_media()
returns table (
  id uuid,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  role text,
  is_active boolean,
  phone text,
  show_phone_on_card boolean,
  avatar_path text,
  id_card_token text,
  manager_name text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id,
           p.employee_code,
           p.full_name,
           p.designation,
           p.department,
           p.organisation,
           p.role::text,
           p.is_active,
           p.phone,
           p.show_phone_on_card,
           p.avatar_path,
           p.id_card_token,
           mgr.full_name::text as manager_name
      from public.profiles p
      left join public.profiles mgr on mgr.id = p.manager_id
     where p.role::text <> 'super_admin'
       and app.is_internal_role(p.role::text)
     order by p.created_at desc, p.employee_code;
end $$;

-- Pending counts: include teamStaffNeedPhoto so Managers immediately see missing ID photo requests on Home, /team, & Dock.
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    if app.is_admin() or app.is_graphics() then
      select count(*) into v_media
        from public.products p
       where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing
        from public.products p
       where p.publish_status = 'PENDING_PRICING';
    end if;

    if app.is_admin() then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      select count(*) into v_team_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.manager_id = v_uid
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo
  );
end $$;
-- <<< 022:schema

-- >>> 023:schema
-- May see who is waiting for an ID photo and add it: the owner, or anyone with media rights.
create or replace function app.can_work_staff_photos() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_admin() or app.can_manage_media(), false)
$$;

-- 022 body; the Graphics branch now follows media rights.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.can_work_staff_photos() and (
        p_folder = 'requests'
        or exists (
          select 1 from public.profiles p
           where p.id::text = p_folder
             and p.role::text <> 'super_admin'
             and app.is_internal_role(p.role::text)
        )
      ))
      or (app.is_manager() and app.has_permission('manage_team') and exists (
        select 1 from public.profiles p
         where p.id::text = p_folder
           and p.manager_id = (select auth.uid())
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text)
      ))
$$;

-- 022 body with the new gate. Dropped first so this file also runs over the 018 return type.
drop function if exists public.list_staff_for_media();
create function public.list_staff_for_media()
returns table (
  id uuid,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  role text,
  is_active boolean,
  phone text,
  show_phone_on_card boolean,
  avatar_path text,
  id_card_token text,
  manager_name text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id,
           p.employee_code,
           p.full_name,
           p.designation,
           p.department,
           p.organisation,
           p.role::text,
           p.is_active,
           p.phone,
           p.show_phone_on_card,
           p.avatar_path,
           p.id_card_token,
           mgr.full_name::text as manager_name
      from public.profiles p
      left join public.profiles mgr on mgr.id = p.manager_id
     where p.role::text <> 'super_admin'
       and app.is_internal_role(p.role::text)
     order by p.created_at desc, p.employee_code;
end $$;

-- 018 body with the new gate: six card columns of a non-owner person, nothing else.
create or replace function public.update_staff_media_profile(
  p_target_id uuid, p_full_name text, p_designation text, p_organisation text, p_phone text,
  p_show_phone_on_card boolean, p_avatar_path text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old   public.profiles%rowtype;
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
  v_org   text := nullif(btrim(coalesce(p_organisation, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot change staff photos' using errcode = '42501';
  end if;
  select * into v_old from public.profiles p where p.id = p_target_id for update;
  if not found or v_old.role::text = 'super_admin' or not app.is_internal_role(v_old.role::text) then
    raise exception 'That person cannot be changed here' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if length(coalesce(v_desig, '')) > 60 then
    raise exception 'Designation is too long' using errcode = '22023';
  end if;
  -- an older value already on the row may stay as it is; a new one must be valid
  if v_org is distinct from v_old.organisation and v_org is not null and v_org not in ('Indfurn', 'Vinmore') then
    raise exception 'Organisation must be Indfurn or Vinmore' using errcode = '22023';
  end if;
  if v_phone is distinct from v_old.phone and v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_avatar_path is not null and p_avatar_path is distinct from v_old.avatar_path
     and p_avatar_path !~ ('^' || p_target_id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;

  perform set_config('app.staff_media_target', p_target_id::text, true);
  update public.profiles p set
    full_name          = v_name,
    designation        = v_desig,
    organisation       = v_org,
    phone              = v_phone,
    show_phone_on_card = coalesce(p_show_phone_on_card, false),
    avatar_path        = p_avatar_path
   where p.id = p_target_id;
  perform set_config('app.staff_media_target', '', true);
  return v_old.avatar_path;
end $$;

-- 022 body: media and staff-photo numbers for everyone with media rights. A manager who has them counts the team's
-- missing photos inside staffNeedPhoto, so teamStaffNeedPhoto stays 0 for them (nothing is counted twice).
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();
    if v_photos then
      -- sent-back drafts are photo work too
      select count(*) into v_media
        from public.products p
       where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing
        from public.products p
       where p.publish_status = 'PENDING_PRICING';
    end if;

    if app.is_admin() then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo
          from public.profiles p
         where p.is_active
           and p.avatar_path is null
           and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo
  );
end $$;
-- <<< 023:schema

-- >>> 024:schema
alter table public.staff_requests alter column target_manager_id drop not null;

alter table public.staff_requests drop constraint if exists staff_requests_target_role_check;
alter table public.staff_requests add constraint staff_requests_target_role_check
  check (target_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff'));

-- Security goes to the owner (no manager); every other role names the manager who approves it.
alter table public.staff_requests drop constraint if exists staff_requests_reviewer_check;
alter table public.staff_requests add constraint staff_requests_reviewer_check
  check ((target_role = 'security_staff') = (target_manager_id is null));

-- The owner, or the manager the request names (while they may manage a team). coalesce: with no manager the comparison is
-- NULL, and `not NULL` would let the guards below fall through.
create or replace function app.can_review_staff_request(p_manager uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.is_admin()
      or (app.is_manager() and app.has_permission('manage_team') and p_manager = (select auth.uid())),
    false)
$$;

-- No account is created here: the request waits for its manager (Security: the owner). The portrait is already at requests/<id>.webp.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or (v_manager is null and v_role <> 'security_staff') then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  if v_role = 'security_staff' then
    v_manager := null;
  else
    select p.department into v_mdept from public.profiles p
     where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
    if not found then
      raise exception 'Choose an active manager' using errcode = '22023';
    end if;
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          case when v_role = 'security_staff' then 'Security' else coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept) end,
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- Marks a request approved once its account exists, under the right manager (Security: no manager, and a gate account).
create or replace function public.complete_staff_request(p_id uuid, p_profile_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile_id and upper(p.employee_code) = v_req.employee_code
                    and p.manager_id is not distinct from v_req.target_manager_id
                    and (p.role::text = 'security_staff') = (v_req.target_role = 'security_staff')) then
    raise exception 'The new account does not match this request' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
end $$;
-- <<< 024:schema

-- >>> 025:schema
-- ---------------------------------------------------------------------
-- 1. Limits and approval columns
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value)
values ('discount_caps', '{"sales_max_pct": 5, "manager_max_pct": 10}'::jsonb)
on conflict (key) do nothing;

alter table public.orders_quotes add column if not exists discount_approval_status text not null default 'NONE';
alter table public.orders_quotes drop constraint if exists orders_discount_approval_status_check;
alter table public.orders_quotes add constraint orders_discount_approval_status_check
  check (discount_approval_status in ('NONE', 'PENDING', 'APPROVED', 'REJECTED'));
alter table public.orders_quotes add column if not exists discount_approval_requested_by uuid references public.profiles(id) on delete set null;
alter table public.orders_quotes add column if not exists discount_approval_requested_at timestamptz;
-- who reviewed it: approved or rejected
alter table public.orders_quotes add column if not exists discount_approved_by uuid references public.profiles(id) on delete set null;
alter table public.orders_quotes add column if not exists discount_approved_at timestamptz;
-- while PENDING the requester's reason; after a review the reviewer's note
alter table public.orders_quotes add column if not exists discount_approval_note text;
-- the highest line discount (%) the request or approval covers
alter table public.orders_quotes add column if not exists discount_max_pct_snapshot numeric(5,2);

create index if not exists orders_discount_pending_idx on public.orders_quotes (discount_approval_requested_at)
  where discount_approval_status = 'PENDING';
create index if not exists orders_discount_requested_by_idx on public.orders_quotes (discount_approval_requested_by)
  where discount_approval_requested_by is not null;
create index if not exists orders_discount_approved_by_idx on public.orders_quotes (discount_approved_by)
  where discount_approved_by is not null;

-- ---------------------------------------------------------------------
-- 2. Who may discount how much (mirrored by src/lib/discounts.ts)
-- ---------------------------------------------------------------------
create or replace function app.discount_limit(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select least(100, greatest(0, (s.value ->> p_key)::numeric))
      from public.app_settings s
     where s.key = 'discount_caps' and jsonb_typeof(s.value -> p_key) = 'number'
  ), p_default)
$$;

create or replace function app.sales_discount_cap() returns numeric
language sql stable security definer set search_path = '' as $$
  select app.discount_limit('sales_max_pct', 5)
$$;

-- never below the staff limit, whatever was typed into the setting
create or replace function app.manager_discount_cap() returns numeric
language sql stable security definer set search_path = '' as $$
  select greatest(app.discount_limit('manager_max_pct', 10), app.sales_discount_cap())
$$;

-- The owner: no limit (100). A manager who creates orders: the manager limit. Everyone else active: the staff limit.
create or replace function app.discount_cap_of(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
             when p.role::text = 'super_admin' then 100::numeric
             when p.role::text = 'manager'
                  and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'create_orders' = 'true'::jsonb
               then app.manager_discount_cap()
             else app.sales_discount_cap()
           end
      from public.profiles p
     where p.id = p_user and p.is_active and p.approval_status = 'APPROVED'
  ), 0)
$$;

-- A line's discount as a percentage of its rate: what was typed (a rupee amount converted), or what the net price really
-- gives away, whichever is larger. One paisa of rounding slack on the net price.
create or replace function app.line_discount_pct(p_base numeric, p_net numeric, p_type text, p_value numeric) returns numeric
language sql immutable set search_path = '' as $$
  select case when coalesce(p_base, 0) <= 0 then 0::numeric else
    least(100::numeric, round(greatest(
      0::numeric,
      case p_type
        when 'PERCENT' then coalesce(p_value, 0)
        when 'FIXED' then coalesce(p_value, 0) * 100 / p_base
        else 0::numeric
      end,
      (p_base - coalesce(p_net, p_base) - 0.01) * 100 / p_base
    ), 2))
  end
$$;

create or replace function app.order_discount_pct(p_order uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(max(app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value)), 0::numeric)
    from public.order_items i
   where i.order_id = p_order
$$;

create or replace function app.can_review_discounts() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.is_admin()
      or (app.is_manager() and app.has_permission('view_mrp') and app.has_permission('create_orders')),
    false)
$$;

-- The requests this person can decide now: the owner every one; a manager their direct team's, up to the manager limit.
create or replace function app.pending_discount_orders() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select q.id
    from public.orders_quotes q
   where app.can_review_discounts()
     and q.discount_approval_status = 'PENDING'
     and q.status::text in ('DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED')
     and (
       app.is_admin()
       or (
         exists (select 1 from public.profiles p where p.id = q.created_by and p.manager_id = (select auth.uid()))
         and app.order_discount_pct(q.id) <= app.manager_discount_cap()
       )
     )
$$;

-- ---------------------------------------------------------------------
-- 3. Guards
-- ---------------------------------------------------------------------
-- Order handlers may update orders (RLS), so the approval columns are closed to direct writes: they change only inside the
-- security definer functions below (which run as their owner), by the service role, or in the SQL editor.
create or replace function app.guard_discount_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.discount_approval_status := 'NONE';
    new.discount_approval_requested_by := null;
    new.discount_approval_requested_at := null;
    new.discount_approved_by := null;
    new.discount_approved_at := null;
    new.discount_approval_note := null;
    new.discount_max_pct_snapshot := null;
    return new;
  end if;
  if (new.discount_approval_status, new.discount_approval_requested_by, new.discount_approval_requested_at,
      new.discount_approved_by, new.discount_approved_at, new.discount_approval_note, new.discount_max_pct_snapshot)
     is distinct from
     (old.discount_approval_status, old.discount_approval_requested_by, old.discount_approval_requested_at,
      old.discount_approved_by, old.discount_approved_at, old.discount_approval_note, old.discount_max_pct_snapshot) then
    raise exception 'A discount approval changes only through a request or a review' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_discount_fields on public.orders_quotes;
create trigger orders_guard_discount_fields before insert or update on public.orders_quotes
  for each row execute function app.guard_discount_fields();

-- The hard stop: no PI above the caller's limit without an approval that still covers the discount, and the totals being
-- locked must be the ones the lines add up to (so nothing is given away through the totals either).
create or replace function app.guard_discount_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_pct   numeric;
  v_total numeric;
begin
  if new.status::text <> 'PI_LOCKED' or old.status::text = 'PI_LOCKED' or v_uid is null then
    return new;
  end if;

  v_pct := app.order_discount_pct(new.id);
  if v_pct > app.discount_cap_of(v_uid)
     and not (new.discount_approval_status = 'APPROVED' and v_pct <= coalesce(new.discount_max_pct_snapshot, -1)) then
    raise exception 'A discount of % percent is above your limit. Request discount approval before locking the PI.', trim_scale(v_pct)
      using errcode = 'P0001';
  end if;

  select coalesce(sum(x.line + round(x.line * x.rate / 100, 2)), 0) into v_total
    from (
      select round(i.net_unit_price * coalesce(i.verified_qty, i.requested_qty), 2) as line, i.gst_rate as rate
        from public.order_items i
       where i.order_id = new.id
    ) x;
  if abs(new.grand_total - v_total) > 1 then
    raise exception 'The order total does not match its items. Go back to draft and check the stock again.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_discount_lock on public.orders_quotes;
create trigger orders_guard_discount_lock before update of status on public.orders_quotes
  for each row execute function app.guard_discount_lock();

-- Keeps a request or approval honest while the lines change.
create or replace function app.sync_discount_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_order uuid;
  v_uid   uuid := auth.uid();
  o       public.orders_quotes%rowtype;
  v_pct   numeric;
begin
  if tg_op = 'DELETE' then v_order := old.order_id; else v_order := new.order_id; end if;
  select * into o from public.orders_quotes q where q.id = v_order;
  if not found or o.discount_approval_status not in ('PENDING', 'APPROVED') or app.is_locked_status(o.status) then
    return null;
  end if;
  v_pct := app.order_discount_pct(v_order);

  if o.discount_approval_status = 'APPROVED' then
    if v_pct > coalesce(o.discount_max_pct_snapshot, -1) then
      -- raised after approval: it goes back to the approver, unless the person raising it may give that much themselves
      if v_uid is not null and v_pct <= app.discount_cap_of(v_uid) then
        update public.orders_quotes
           set discount_approval_status = 'NONE', discount_approval_requested_by = null, discount_approval_requested_at = null,
               discount_approved_by = null, discount_approved_at = null, discount_approval_note = null, discount_max_pct_snapshot = null
         where id = v_order;
      else
        update public.orders_quotes
           set discount_approval_status = 'PENDING', discount_approval_requested_by = coalesce(v_uid, discount_approval_requested_by),
               discount_approval_requested_at = now(), discount_approved_by = null, discount_approved_at = null,
               discount_approval_note = null, discount_max_pct_snapshot = v_pct
         where id = v_order;
      end if;
    end if;
  elsif v_pct <= app.discount_cap_of(o.discount_approval_requested_by) then
    -- the request is no longer needed
    update public.orders_quotes
       set discount_approval_status = 'NONE', discount_approval_requested_by = null, discount_approval_requested_at = null,
           discount_approval_note = null, discount_max_pct_snapshot = null
     where id = v_order;
  elsif v_pct is distinct from o.discount_max_pct_snapshot then
    update public.orders_quotes set discount_max_pct_snapshot = v_pct where id = v_order;
  end if;
  return null;
end $$;
drop trigger if exists order_items_discount_sync on public.order_items;
create trigger order_items_discount_sync
  after insert or delete or update of base_unit_price, net_unit_price, discount_type, discount_value on public.order_items
  for each row execute function app.sync_discount_approval();

-- 011 body, extended from MRP-only customers to every order: a line's rate is today's catalogue rate when written
-- (MRP + colour delta, or dealer price + delta for a customer who may have it). The same two cases keep an already
-- accepted price: a deleted colour clearing variant_id, and a revision copying a line from the same customer's earlier
-- document on the same price list.
create or replace function app.guard_item_tier() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
  v_revision uuid;
  v_tier     text;
  v_mrp_only boolean;
  v_mrp      numeric;
  v_dp       numeric;
begin
  if new.product_id is null then
    return new;
  end if;

  select o.customer_id, o.revision_of_id, o.pricing_tier::text, c.segment::text in ('RETAIL', 'ARCHITECT_DESIGNER')
    into v_customer, v_revision, v_tier, v_mrp_only
    from public.orders_quotes o
    join public.customers c on c.id = o.customer_id
   where o.id = new.order_id;
  if not found then
    return new;
  end if;
  if v_mrp_only then
    v_tier := 'MRP';
  end if;

  if tg_op = 'UPDATE' then
    if old.variant_id is not null and new.variant_id is null
       and new.product_id is not distinct from old.product_id
       and new.base_unit_price = old.base_unit_price then
      return new;
    end if;
  elsif v_revision is not null and exists (
    select 1
      from public.orders_quotes src
      join public.order_items i on i.order_id = src.id
     where src.id = v_revision
       and src.customer_id = v_customer
       and src.pricing_tier::text = v_tier
       and i.product_id = new.product_id
       and i.variant_id is not distinct from new.variant_id
       and i.base_unit_price = new.base_unit_price
  ) then
    return new;
  end if;

  select round(p.mrp_price + coalesce(v.price_delta, 0), 2), round(p.dp_price + coalesce(v.price_delta, 0), 2)
    into v_mrp, v_dp
    from public.products p
    left join public.product_variants v on v.id = new.variant_id and v.product_id = p.id
   where p.id = new.product_id;
  if new.base_unit_price is not distinct from v_mrp then
    return new;
  end if;
  if v_mrp_only then
    raise exception 'Retail buyers and architects are priced at MRP only' using errcode = 'P0001';
  end if;
  if new.base_unit_price is distinct from v_dp then
    raise exception 'The rate does not match the current catalogue price. Add the item again.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4. A revision of an approved document keeps the approval (same customer, no higher discount)
-- ---------------------------------------------------------------------
create or replace function app.carry_discount_approval(p_new uuid, p_source uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.orders_quotes n
     set discount_approval_status = 'APPROVED',
         discount_approval_requested_by = s.discount_approval_requested_by,
         discount_approval_requested_at = s.discount_approval_requested_at,
         discount_approved_by = s.discount_approved_by,
         discount_approved_at = s.discount_approved_at,
         discount_approval_note = s.discount_approval_note,
         discount_max_pct_snapshot = s.discount_max_pct_snapshot
    from public.orders_quotes s
   where n.id = p_new and s.id = p_source
     and n.revision_of_id = s.id and n.customer_id = s.customer_id
     and n.status::text = 'DRAFT' and n.discount_approval_status = 'NONE'
     and s.discount_approval_status = 'APPROVED'
     and app.order_discount_pct(n.id) <= s.discount_max_pct_snapshot;
end $$;

-- 007 body plus the approval carry-over.
create or replace function public.create_order_revision(p_order uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  v_new uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create revisions' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status::text not in ('QUOTATION_SENT', 'PI_LOCKED') then
    raise exception 'Only a quotation or a locked PI with no advance can be revised' using errcode = 'P0001';
  end if;
  insert into public.orders_quotes (doc_type, customer_id, visit_id, created_by, status, pricing_tier, gst_type, notes, revision_of_id)
  values ('DRAFT', o.customer_id, o.visit_id, auth.uid(), 'DRAFT', o.pricing_tier, o.gst_type, o.notes, o.id)
  returning id into v_new;
  insert into public.order_items (order_id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot,
                                  requested_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total)
  select v_new, i.product_id, i.variant_id, i.sku_snapshot, i.name_snapshot, i.color_snapshot, i.image_snapshot,
         coalesce(i.verified_qty, i.requested_qty), i.base_unit_price, i.discount_type, i.discount_value, i.net_unit_price, i.gst_rate,
         round(i.net_unit_price * coalesce(i.verified_qty, i.requested_qty), 2)
    from public.order_items i
   where i.order_id = p_order and coalesce(i.verified_qty, i.requested_qty) > 0;
  perform app.carry_discount_approval(v_new, o.id);
  return v_new;
end $$;

-- ---------------------------------------------------------------------
-- 5. Request, review, list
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
  if not found then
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

-- p_seen_pct (optional): the discount the approver was looking at. An approval never covers more than that.
create or replace function public.review_discount_approval(p_order_id uuid, p_decision text, p_note text default null, p_seen_pct numeric default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  o     public.orders_quotes%rowtype;
  v_pct numeric;
begin
  if v_uid is null or not app.can_review_discounts()
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot review discounts' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('APPROVED', 'REJECTED') then
    raise exception 'Choose approve or reject' using errcode = '22023';
  end if;
  select * into o from public.orders_quotes q where q.id = p_order_id for update;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if not app.is_admin()
     and not exists (select 1 from public.profiles p where p.id = o.created_by and p.manager_id = v_uid) then
    raise exception 'You can review discounts for your own team only' using errcode = '42501';
  end if;
  if o.status::text not in ('DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED')
     or o.discount_approval_status <> 'PENDING' then
    raise exception 'This request is no longer waiting' using errcode = 'P0001';
  end if;
  v_pct := app.order_discount_pct(p_order_id);
  if not app.is_admin() and v_pct > app.manager_discount_cap() then
    raise exception 'Requires Owner approval' using errcode = '42501';
  end if;
  if p_decision = 'APPROVED' and p_seen_pct is not null and v_pct > p_seen_pct then
    raise exception 'The discount changed since you opened it. Check it again.' using errcode = 'P0001';
  end if;
  update public.orders_quotes
     set discount_approval_status = p_decision,
         discount_approved_by = v_uid,
         discount_approved_at = now(),
         discount_approval_note = nullif(btrim(left(coalesce(p_note, ''), 500)), ''),
         discount_max_pct_snapshot = v_pct
   where id = p_order_id;
  return jsonb_build_object('status', p_decision, 'discount_pct', v_pct);
end $$;

-- The /pending Discounts list: money, so only the owner and eligible managers, and only what they can decide.
create or replace function public.list_discount_approvals()
returns table (
  order_id uuid,
  doc_number text,
  status text,
  customer_name text,
  business_name text,
  segment text,
  salesperson_name text,
  requested_at timestamptz,
  note text,
  discount_pct numeric,
  discount_amount numeric,
  grand_total numeric,
  item_count int
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.can_review_discounts()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open discount approvals' using errcode = '42501';
  end if;
  return query
    select q.id,
           q.doc_number::text,
           q.status::text,
           c.full_name::text,
           c.business_name::text,
           c.segment::text,
           coalesce(r.full_name, s.full_name)::text,
           q.discount_approval_requested_at,
           q.discount_approval_note::text,
           app.order_discount_pct(q.id),
           coalesce(l.saved, 0)::numeric,
           (coalesce(l.net, 0) + coalesce(l.gst, 0))::numeric,
           coalesce(l.lines, 0)::int
      from app.pending_discount_orders() as w(id)
      join public.orders_quotes q on q.id = w.id
      join public.customers c on c.id = q.customer_id
      left join public.profiles s on s.id = q.created_by
      left join public.profiles r on r.id = q.discount_approval_requested_by
      left join lateral (
        select sum((x.base_unit_price - x.net_unit_price) * x.qty) as saved,
               sum(round(x.net_unit_price * x.qty, 2)) as net,
               sum(round(round(x.net_unit_price * x.qty, 2) * x.gst_rate / 100, 2)) as gst,
               count(*) as lines
          from (
            select i.base_unit_price, i.net_unit_price, i.gst_rate,
                   case when q.status::text = 'STOCK_VERIFIED' then coalesce(i.verified_qty, i.requested_qty) else i.requested_qty end as qty
              from public.order_items i
             where i.order_id = q.id
          ) x
      ) l on true
     order by q.discount_approval_requested_at;
end $$;

-- 023 body plus discount_approvals: 0 for everyone except the owner and eligible managers.
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_discounts  int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();
    if v_photos then
      -- sent-back drafts are photo work too
      select count(*) into v_media
        from public.products p
       where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing
        from public.products p
       where p.publish_status = 'PENDING_PRICING';
    end if;

    if app.is_admin() then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo
          from public.profiles p
         where p.is_active
           and p.avatar_path is null
           and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;

    if app.can_review_discounts() then
      select count(*) into v_discounts from app.pending_discount_orders();
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'discount_approvals', v_discounts,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_discounts
  );
end $$;
-- <<< 025:schema

-- >>> 026:schema
-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
create table if not exists public.stock_checks (
  id                    uuid primary key default gen_random_uuid(),
  product_id            uuid not null references public.products(id) on delete cascade,
  variant_id            uuid references public.product_variants(id) on delete set null,
  product_name_snapshot text not null,
  color_name_snapshot   text,
  sku_snapshot          text not null,
  requested_qty         int not null check (requested_qty between 1 and 9999),
  customer_label        text check (customer_label is null or char_length(customer_label) <= 120), -- a name only, never a mobile or GSTIN
  sales_note            text check (sales_note is null or char_length(sales_note) <= 300),
  status                text not null default 'PENDING' check (status in ('PENDING', 'AVAILABLE', 'PARTIAL', 'OUT_OF_STOCK')),
  available_qty         int check (available_qty is null or available_qty between 0 and 9999),
  warehouse_note        text check (warehouse_note is null or char_length(warehouse_note) <= 300),
  requested_by          uuid not null references public.profiles(id) on delete cascade,
  responded_by          uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  responded_at          timestamptz
);
create index if not exists stock_checks_created_idx on public.stock_checks (created_at desc);
create index if not exists stock_checks_pending_idx on public.stock_checks (created_at) where status = 'PENDING';
create index if not exists stock_checks_requester_idx on public.stock_checks (requested_by, created_at desc);
create index if not exists stock_checks_responder_idx on public.stock_checks (responded_by) where responded_by is not null;
create index if not exists stock_checks_product_idx on public.stock_checks (product_id);
create index if not exists stock_checks_variant_idx on public.stock_checks (variant_id) where variant_id is not null;

create table if not exists public.price_audit_logs (
  id            bigserial primary key,
  actor_id      uuid not null references public.profiles(id) on delete cascade,
  actor_code    text not null,
  actor_name    text not null,
  action        text not null check (action in ('SWITCH_B2B_MODE', 'VIEW_DP_PRODUCT')),
  customer_id   uuid references public.customers(id) on delete set null,
  customer_name text,
  product_id    uuid references public.products(id) on delete set null,
  product_sku   text,
  created_at    timestamptz not null default now()
);
create index if not exists price_audit_logs_created_idx on public.price_audit_logs (created_at desc, id desc);
create index if not exists price_audit_logs_dedupe_idx on public.price_audit_logs (actor_id, action, product_id, created_at desc);
create index if not exists price_audit_logs_customer_idx on public.price_audit_logs (customer_id) where customer_id is not null;
create index if not exists price_audit_logs_product_idx on public.price_audit_logs (product_id) where product_id is not null;

-- When a quotation was issued (a later cancel moves updated_at, not this).
alter table public.orders_quotes add column if not exists quoted_at timestamptz;
create index if not exists orders_quoted_at_idx on public.orders_quotes (quoted_at) where quoted_at is not null;
create index if not exists orders_locked_at_idx on public.orders_quotes (locked_at) where locked_at is not null;
create index if not exists customer_visits_visited_idx on public.customer_visits (visited_at);

create or replace function app.stamp_quoted_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status::text = 'QUOTATION_SENT' and old.status::text <> 'QUOTATION_SENT' then
    new.quoted_at := now();
  end if;
  return new;
end $$;
drop trigger if exists orders_stamp_quoted_at on public.orders_quotes;
create trigger orders_stamp_quoted_at before update on public.orders_quotes
  for each row execute function app.stamp_quoted_at();

-- ---------------------------------------------------------------------
-- 2. Stock pings (mirrored by src/lib/stock-checks-shared.ts)
-- ---------------------------------------------------------------------
create or replace function app.can_request_stock_check() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_admin(), false)
      or coalesce(app.has_permission('create_orders'), false)
      or coalesce(app.has_permission('manage_customers'), false)
$$;

create or replace function app.can_answer_stock_checks() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_admin(), false)
      or coalesce(app.has_permission('manage_despatch'), false)
      or coalesce(app.role()::text = 'warehouse_staff', false)
$$;

-- Warehouse and the owner see every ping; a manager their own and their direct team's; everyone else their own.
create or replace function app.can_see_stock_check(p_requester uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_internal(), false) and (
    app.can_answer_stock_checks()
    or coalesce(p_requester = auth.uid(), false)
    or (coalesce(app.is_manager(), false)
        and exists (select 1 from public.profiles p where p.id = p_requester and p.manager_id = auth.uid()))
  )
$$;

-- A phone number or a GSTIN typed into free text.
create or replace function app.has_contact_text(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_text ~* '[0-9]{2}[a-z]{5}[0-9]{4}[a-z][0-9a-z]z[0-9a-z]' or p_text ~ '([0-9][ .()-]?){9}[0-9]',
    false)
$$;

-- A price typed into free text: Warehouse reads these notes.
create or replace function app.has_price_text(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_text ~* '(₹|\mrs\.? *[0-9]|\minr\M|\mrupees?\M|[0-9] */-|\m(mrp|dp|price|discount)\M)', false)
$$;

-- Everything a ping card shows. No price is read.
create or replace function app.stock_check_json(s public.stock_checks) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id,
    'productId', s.product_id,
    'variantId', s.variant_id,
    'productName', s.product_name_snapshot,
    'colorName', s.color_name_snapshot,
    'sku', s.sku_snapshot,
    'requestedQty', s.requested_qty,
    'customerLabel', s.customer_label,
    'salesNote', s.sales_note,
    'status', s.status,
    'availableQty', s.available_qty,
    'warehouseNote', s.warehouse_note,
    'createdAt', s.created_at,
    'respondedAt', s.responded_at,
    'requestedByName', (select p.full_name from public.profiles p where p.id = s.requested_by),
    'requestedByCode', (select p.employee_code from public.profiles p where p.id = s.requested_by),
    'respondedByName', (select p.full_name from public.profiles p where p.id = s.responded_by),
    'mine', coalesce(s.requested_by = auth.uid(), false),
    'imagePath', coalesce(
      (select v.images[1] from public.product_variants v where v.id = s.variant_id),
      (select v.images[1] from public.product_variants v
        where v.product_id = s.product_id and cardinality(v.images) > 0
        order by v.is_hero desc, v.variant_sku limit 1))
  )
$$;

create or replace function public.request_stock_check(
  p_product_id     uuid,
  p_variant_id     uuid,
  p_qty            int,
  p_customer_label text,
  p_note           text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_label text := nullif(btrim(left(regexp_replace(coalesce(p_customer_label, ''), '\s+', ' ', 'g'), 120)), '');
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_name  text;
  v_sku   text;
  v_color text;
  v_row   public.stock_checks%rowtype;
begin
  if v_uid is null or not coalesce(app.is_internal(), false) or not app.can_request_stock_check() then
    raise exception 'Only sales staff, managers and the owner can ask Warehouse for stock' using errcode = '42501';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 9999 then
    raise exception 'Quantity must be between 1 and 9999' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 300 then
    raise exception 'Keep the note under 300 characters' using errcode = 'P0001';
  end if;
  if app.has_contact_text(v_note) then
    raise exception 'Leave phone numbers and GSTINs out of the note' using errcode = 'P0001';
  end if;
  if app.has_price_text(v_note) then
    raise exception 'Leave prices out of the note. Warehouse never sees them' using errcode = 'P0001';
  end if;
  if app.has_contact_text(v_label) then
    v_label := null;
  end if;

  select p.name, p.sku_code into v_name, v_sku
    from public.products p
   where p.id = p_product_id and p.is_active and p.publish_status = 'PUBLISHED';
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if p_variant_id is not null then
    select v.variant_sku, v.color_name into v_sku, v_color
      from public.product_variants v
     where v.id = p_variant_id and v.product_id = p_product_id and v.is_active;
    if not found then
      raise exception 'That colour is not available' using errcode = 'P0002';
    end if;
  end if;

  -- A double tap or a retried request gives back the ping already waiting.
  perform pg_advisory_xact_lock(hashtextextended('stock_check:' || v_uid::text || ':' || coalesce(p_variant_id, p_product_id)::text, 0));
  select * into v_row from public.stock_checks s
   where s.requested_by = v_uid and s.status = 'PENDING' and s.product_id = p_product_id
     and s.variant_id is not distinct from p_variant_id and s.requested_qty = p_qty
     and s.customer_label is not distinct from v_label and s.sales_note is not distinct from v_note
     and s.created_at > now() - interval '2 minutes'
   order by s.created_at desc limit 1;
  if not found then
    insert into public.stock_checks (product_id, variant_id, product_name_snapshot, color_name_snapshot, sku_snapshot,
                                     requested_qty, customer_label, sales_note, requested_by)
    values (p_product_id, p_variant_id, v_name, v_color, v_sku, p_qty, v_label, v_note, v_uid)
    returning * into v_row;
  end if;
  return app.stock_check_json(v_row);
end $$;

-- The last 48 hours the caller may see: waiting pings first (oldest first), then answers (newest first).
create or replace function public.list_stock_checks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
begin
  if auth.uid() is null or not coalesce(app.is_internal(), false)
     or not (app.can_request_stock_check() or app.can_answer_stock_checks() or coalesce(app.is_manager(), false)) then
    raise exception 'Stock pings are not part of your account' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(app.stock_check_json(s)
           order by (s.status = 'PENDING') desc,
                    case when s.status = 'PENDING' then s.created_at end asc,
                    s.responded_at desc nulls last), '[]'::jsonb)
    into v_out
    from public.stock_checks s
   where s.id in (
     select c.id from public.stock_checks c
      where c.created_at >= now() - interval '48 hours' and app.can_see_stock_check(c.requested_by)
      order by (c.status = 'PENDING') desc, c.created_at desc
      limit 200
   );
  return v_out;
end $$;

create or replace function public.get_stock_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.stock_checks%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in again' using errcode = '42501';
  end if;
  select * into v_row from public.stock_checks s where s.id = p_id;
  if not found or not app.can_see_stock_check(v_row.requested_by) then
    raise exception 'Stock ping not found' using errcode = 'P0002';
  end if;
  return app.stock_check_json(v_row);
end $$;

create or replace function public.respond_stock_check(p_id uuid, p_status text, p_available_qty int, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row  public.stock_checks%rowtype;
begin
  if v_uid is null or not coalesce(app.is_internal(), false) or not app.can_answer_stock_checks() then
    raise exception 'Only Warehouse and the owner can answer stock pings' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('AVAILABLE', 'PARTIAL', 'OUT_OF_STOCK') then
    raise exception 'Choose in stock, partial or out of stock' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 300 then
    raise exception 'Keep the note under 300 characters' using errcode = 'P0001';
  end if;
  if app.has_contact_text(v_note) then
    raise exception 'Leave phone numbers and GSTINs out of the note' using errcode = 'P0001';
  end if;
  if app.has_price_text(v_note) then
    raise exception 'Leave prices out of the note' using errcode = 'P0001';
  end if;

  select * into v_row from public.stock_checks where id = p_id for update;
  if not found then
    raise exception 'Stock ping not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'PENDING' then
    raise exception 'Someone already answered this ping' using errcode = 'P0001';
  end if;
  if p_status = 'PARTIAL' and (p_available_qty is null or p_available_qty < 1 or p_available_qty >= v_row.requested_qty) then
    raise exception 'For partial stock, enter at least 1 and fewer than % pieces', v_row.requested_qty using errcode = 'P0001';
  end if;

  update public.stock_checks
     set status         = p_status,
         available_qty  = case p_status when 'AVAILABLE' then v_row.requested_qty when 'PARTIAL' then p_available_qty else 0 end,
         warehouse_note = v_note,
         responded_by   = v_uid,
         responded_at   = now()
   where id = p_id
   returning * into v_row;
  return app.stock_check_json(v_row);
end $$;

-- 025 plus stock_checks_pending: waiting pings of the last 48 hours, for Warehouse and the owner.
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_discounts  int := 0;
  v_stock      int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();

    if v_photos then
      select count(*) into v_media from public.products p
       where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
    end if;

    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo from public.profiles p
         where p.is_active and p.avatar_path is null and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;

    if app.can_review_discounts() then
      select count(*) into v_discounts from app.pending_discount_orders();
    end if;

    if app.can_answer_stock_checks() then
      select count(*) into v_stock from public.stock_checks s
       where s.status = 'PENDING' and s.created_at >= now() - interval '48 hours';
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'discount_approvals', v_discounts,
    'stock_checks_pending', v_stock,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_discounts + v_stock
  );
end $$;

-- ---------------------------------------------------------------------
-- 3. Dealer price audit
-- ---------------------------------------------------------------------
-- Records the caller. Nothing for the owner or anyone without dealer price. The same action on the same product within
-- five minutes is one row.
create or replace function public.log_price_audit(
  p_action        text,
  p_customer_id   uuid,
  p_customer_name text,
  p_product_id    uuid,
  p_product_sku   text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_code     text;
  v_name     text;
  v_customer uuid;
  v_cname    text;
  v_product  uuid;
  v_sku      text;
begin
  if v_uid is null or app.role() is null or app.role()::text = 'super_admin' or not coalesce(app.has_permission('view_dp'), false) then
    return;
  end if;
  if p_action is null or p_action not in ('SWITCH_B2B_MODE', 'VIEW_DP_PRODUCT') then
    raise exception 'Unknown audit action' using errcode = '22023';
  end if;

  select coalesce(p.employee_code, ''), p.full_name into v_code, v_name from public.profiles p where p.id = v_uid;
  select c.id, coalesce(nullif(btrim(c.business_name), ''), c.full_name) into v_customer, v_cname
    from public.customers c where c.id = p_customer_id;
  select p.id, p.sku_code into v_product, v_sku from public.products p where p.id = p_product_id;
  v_cname := coalesce(v_cname, nullif(btrim(left(p_customer_name, 120)), ''));
  v_sku := coalesce(v_sku, nullif(btrim(left(p_product_sku, 64)), ''));

  perform pg_advisory_xact_lock(hashtextextended('price_audit:' || v_uid::text || ':' || p_action || ':' || coalesce(v_product::text, ''), 0));
  if exists (
    select 1 from public.price_audit_logs l
     where l.actor_id = v_uid and l.action = p_action and l.product_id is not distinct from v_product
       and l.created_at > now() - interval '5 minutes'
  ) then
    return;
  end if;

  insert into public.price_audit_logs (actor_id, actor_code, actor_name, action, customer_id, customer_name, product_id, product_sku)
  values (v_uid, v_code, v_name, p_action, v_customer, v_cname, v_product, v_sku);
end $$;

-- ---------------------------------------------------------------------
-- 4. Owner's expo scoreboard for one IST day
-- ---------------------------------------------------------------------
-- A locked PI that a later locked revision replaced is counted once, as the revision.
create or replace function public.get_expo_scoreboard(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_date date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
  v_from timestamptz;
  v_to   timestamptz;
  v_out  jsonb;
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can see the scoreboard' using errcode = '42501';
  end if;
  v_from := v_date::timestamp at time zone 'Asia/Kolkata';
  v_to := (v_date + 1)::timestamp at time zone 'Asia/Kolkata';

  with visits as (
    select cv.handled_by, cv.channel::text as channel, cv.interested_product_ids
      from public.customer_visits cv
     where cv.visited_at >= v_from and cv.visited_at < v_to
  ),
  quotes as (
    select o.id, o.created_by
      from public.orders_quotes o
     where o.doc_type::text = 'QUOTATION' and o.status::text <> 'CANCELLED'
       and coalesce(o.quoted_at, o.updated_at) >= v_from and coalesce(o.quoted_at, o.updated_at) < v_to
  ),
  pis as (
    select o.id, o.created_by, o.grand_total
      from public.orders_quotes o
     where o.locked_at >= v_from and o.locked_at < v_to and app.is_locked_status(o.status)
       and not exists (select 1 from public.orders_quotes r where r.revision_of_id = o.id and app.is_locked_status(r.status))
  ),
  board as (
    select p.id, p.employee_code, p.full_name,
           (select count(*) from visits v where v.handled_by = p.id) as visits,
           (select count(*) from quotes q where q.created_by = p.id) as quotations,
           (select count(*) from pis x where x.created_by = p.id) as pi_count,
           (select coalesce(sum(x.grand_total), 0) from pis x where x.created_by = p.id) as pi_value
      from public.profiles p
     where p.is_active and p.approval_status::text = 'APPROVED' and p.role::text in ('sales_staff', 'manager')
       and (app.effective_permissions(p.role::text, p.department, p.permissions) -> 'create_orders' = 'true'::jsonb
            or app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb)
  ),
  viewed as (
    select pid as product_id, count(*) as views
      from visits v cross join lateral unnest(v.interested_product_ids) as pid
     group by pid
  ),
  quoted as (
    select i.product_id, sum(coalesce(i.verified_qty, i.requested_qty)) as qty
      from public.order_items i
     where i.product_id is not null and i.order_id in (select q.id from quotes q union select x.id from pis x)
     group by i.product_id
  ),
  top as (
    select p.id, p.name, p.sku_code, p.brand::text as brand,
           coalesce(vw.views, 0) as views, coalesce(qt.qty, 0) as qty
      from public.products p
      left join viewed vw on vw.product_id = p.id
      left join quoted qt on qt.product_id = p.id
     where vw.product_id is not null or qt.product_id is not null
     order by coalesce(qt.qty, 0) desc, coalesce(vw.views, 0) desc, p.name
     limit 8
  )
  select jsonb_build_object(
    'date', v_date,
    'summary', jsonb_build_object(
      'totalVisits', (select count(*) from visits),
      'showroomVisits', (select count(*) from visits where channel = 'SHOWROOM'),
      'phoneVisits', (select count(*) from visits where channel = 'PHONE'),
      'expoVisits', (select count(*) from visits where channel = 'EXPO'),
      'fieldVisits', (select count(*) from visits where channel = 'FIELD'),
      'quotationsCount', (select count(*) from quotes),
      'lockedPiCount', (select count(*) from pis),
      'lockedPiValue', (select coalesce(sum(grand_total), 0) from pis),
      'pendingStockPings', (select count(*) from public.stock_checks s where s.status = 'PENDING' and s.created_at >= now() - interval '48 hours')
    ),
    'leaderboard', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'staffId', b.id, 'employeeCode', b.employee_code, 'fullName', b.full_name,
               'visitsCount', b.visits, 'quotationsCount', b.quotations,
               'lockedPiCount', b.pi_count, 'lockedPiValue', b.pi_value)
             order by b.pi_value desc, b.visits desc, b.quotations desc, b.full_name), '[]'::jsonb)
        from board b
    ),
    'topProducts', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'productId', t.id, 'name', t.name, 'sku', t.sku_code, 'brand', t.brand,
               'viewsCount', t.views, 'quotedQty', t.qty)
             order by t.qty desc, t.views desc, t.name), '[]'::jsonb)
        from top t
    )
  ) into v_out;
  return v_out;
end $$;
-- <<< 026:schema

-- >>> 027:schema
update public.profiles
   set permissions = coalesce(permissions, '{}'::jsonb) || jsonb_build_object('verify_payments', true)
 where is_active
   and approval_status::text = 'APPROVED'
   and (role::text = 'accounts_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'account'))
   and coalesce(permissions->'verify_payments', 'false'::jsonb) <> 'true'::jsonb;

alter table public.despatch_passes add column if not exists sent_by uuid references public.profiles(id) on delete set null;
alter table public.despatch_passes add column if not exists sent_at timestamptz;

create or replace function public.send_order_to_warehouse(p_order_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  o      public.orders_quotes%rowtype;
  v_note text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_pass public.despatch_passes%rowtype;
  v_new  boolean := false;
begin
  if v_uid is null
     or not (app.is_admin()
             or (app.role()::text = 'manager' and (app.has_permission('create_orders') or app.has_permission('verify_payments')))) then
    raise exception 'Only the owner or a manager can send a PI to the warehouse' using errcode = '42501';
  end if;
  if v_note is not null and (
       v_note ~* '(₹|\mrs\.?\s*\d|\minr\M|\mrupees?\M)'
    or v_note ~ '\d[\d,. ]{4,}\d'
    or v_note ~* '\d{2}[a-z]{5}\d{4}[a-z][0-9a-z]z[0-9a-z]'
  ) then
    raise exception 'Keep the note free of prices, phone numbers and GSTIN' using errcode = 'P0001';
  end if;

  select * into o from public.orders_quotes where id = p_order_id;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if o.doc_type::text <> 'PI' or not app.is_locked_status(o.status) or o.status::text = 'CANCELLED' then
    raise exception 'Only a locked PI can be sent to the warehouse' using errcode = 'P0001';
  end if;

  select * into v_pass from public.despatch_passes where order_id = p_order_id;
  if not found then
    insert into public.despatch_passes (order_id, pass_number, status, exited_by, exited_at, warehouse_note, sent_by, sent_at)
    values (
      p_order_id,
      app.next_gate_pass_number(),
      case when o.delivered_at is not null then 'EXITED_GATE' else 'READY_FOR_PACKING' end,
      o.delivered_by,
      o.delivered_at,
      case when v_note is null then null else left('From the office: ' || v_note, 500) end,
      v_uid,
      now()
    )
    on conflict (order_id) do nothing
    returning * into v_pass;
    v_new := found;
    if not v_new then
      select * into v_pass from public.despatch_passes where order_id = p_order_id;
    end if;
  end if;

  return jsonb_build_object('order_id', p_order_id, 'pass_number', v_pass.pass_number, 'status', v_pass.status, 'created', v_new);
end $$;

create or replace function public.get_order_despatch_status(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pass public.despatch_passes%rowtype;
begin
  if auth.uid() is null
     or not (app.is_admin() or app.can_work_orders() or app.has_permission('verify_payments')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_pass from public.despatch_passes where order_id = p_order_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object('pass_number', v_pass.pass_number, 'status', v_pass.status, 'sent_by_office', v_pass.sent_by is not null);
end $$;
-- <<< 027:schema

-- >>> 028:schema
-- ---------------------------------------------------------------------
-- 1. Roles and permissions (021 bodies without the stock / payment / claims / despatch / gate branches)
-- ---------------------------------------------------------------------
create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_products','manage_team','manage_media']
$$;

-- Retired and dealer roles are not internal: they hold nothing and pass no internal policy.
create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','marketing_staff'), false)
$$;

create or replace function app.is_team_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('sales_staff','marketing_staff'), false)
$$;

-- Defence in depth: the retired roles stay price-blocked even if one is ever switched back on by hand.
create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('warehouse_staff','production_staff','accounts_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'     then app.permission_keys()
      when 'manager'         then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_team']
      when 'sales_staff'     then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders']
      when 'marketing_staff' then array['view_catalogue','manage_media']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

-- Applies every ceiling to a set of flags. Always returns all eight keys as booleans.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never any price, customers, orders, product pricing or team.
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

create or replace function app.can_work_orders() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('create_orders')
$$;

-- ---------------------------------------------------------------------
-- 2. Retire the accounts. One update per row set, so the profile guard sees only known keys.
--    (In the SQL Editor auth.uid() is null, so app.guard_profile_write allows the write and applies the ceilings.)
-- ---------------------------------------------------------------------
update public.profiles
   set is_active = false,
       permissions = coalesce(permissions, '{}'::jsonb) - array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']
 where (role::text in ('warehouse_staff','production_staff','accounts_staff','security_staff')
        or (role::text = 'manager' and coalesce(department, '') ~* '(warehouse|production|account|security)'))
   and (is_active or coalesce(permissions, '{}'::jsonb) ?| array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']);

-- Everyone else: strip the retired flags from what is stored.
update public.profiles
   set permissions = permissions - array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']
 where permissions ?| array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims'];

-- A retired role can never be switched back on.
alter table public.profiles drop constraint if exists profiles_retired_roles_inactive;
alter table public.profiles add constraint profiles_retired_roles_inactive check (
  not is_active or role::text not in ('warehouse_staff','production_staff','accounts_staff','security_staff')
) not valid;
alter table public.profiles validate constraint profiles_retired_roles_inactive;

-- ---------------------------------------------------------------------
-- 3. Staff requests: close the waiting ones for retired roles, accept only the remaining roles from now on.
--    Both checks are NOT VALID so historic rows stay as they were.
-- ---------------------------------------------------------------------
update public.staff_requests
   set status = 'REJECTED', reviewed_at = now(), review_note = 'Closed automatically: this role has been retired.'
 where status = 'PENDING' and target_role in ('warehouse_staff','production_staff','accounts_staff','security_staff');

alter table public.staff_requests drop constraint if exists staff_requests_target_role_check;
alter table public.staff_requests add constraint staff_requests_target_role_check
  check (target_role in ('sales_staff','marketing_staff')) not valid;
alter table public.staff_requests drop constraint if exists staff_requests_reviewer_check;
alter table public.staff_requests add constraint staff_requests_reviewer_check
  check (target_manager_id is not null) not valid;

-- 024 body for the two remaining roles. Every request names the manager who approves it.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or v_manager is null then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','marketing_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  select p.department into v_mdept from public.profiles p
   where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
  if not found then
    raise exception 'Choose an active manager' using errcode = '22023';
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept),
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 4. Product specs: 40 keys instead of 26 (018 body, only the number changes).
-- ---------------------------------------------------------------------
create or replace function app.valid_product_specs(p_specs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_specs is null or jsonb_typeof(p_specs) <> 'object' then false
    else (select count(*) from jsonb_object_keys(p_specs)) <= 40
     and not exists (select 1 from jsonb_each(p_specs) e
                      where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                         or e.key like '%₹%' or (e.value #>> '{}') like '%₹%')
  end
$$;
-- <<< 028:schema

-- >>> 029:schema
-- ---------------------------------------------------------------------
-- 1. Tables. RLS on and NO policies: only the service role and the SECURITY DEFINER functions below touch them.
-- ---------------------------------------------------------------------
create table if not exists public.staff_devices (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,
  profile_id   uuid references public.profiles(id) on delete cascade,
  key_hash     text not null unique,          -- SHA-256 of the device cookie; the key itself is never stored
  label        text,
  ua_summary   text,
  bound_at     timestamptz not null default now(),
  last_seen_at timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  revoked_at   timestamptz
);
-- 'dealer' (030) is listed here too, so a re-run never fails on a dealer's phone.
alter table public.staff_devices drop constraint if exists staff_devices_kind_check;
alter table public.staff_devices add constraint staff_devices_kind_check check (kind in ('personal','shared','dealer'));
alter table public.staff_devices drop constraint if exists staff_devices_owner_check;
alter table public.staff_devices add constraint staff_devices_owner_check
  check ((kind <> 'personal' or profile_id is not null) and (kind <> 'shared' or profile_id is null));
-- One live personal device per person, structurally.
create unique index if not exists staff_devices_one_personal on public.staff_devices(profile_id)
  where kind = 'personal' and revoked_at is null;
create index if not exists staff_devices_profile_idx on public.staff_devices(profile_id);
create index if not exists staff_devices_created_by_idx on public.staff_devices(created_by);

-- No row = the lock is on for that person.
create table if not exists public.staff_device_settings (
  profile_id   uuid primary key references public.profiles(id) on delete cascade,
  lock_enabled boolean not null default true
);

create table if not exists public.auth_device_sessions (
  session_id   uuid primary key,              -- the session_id claim of the Supabase access token
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  device_id    uuid references public.staff_devices(id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists auth_device_sessions_profile_idx on public.auth_device_sessions(profile_id);
create index if not exists auth_device_sessions_device_idx on public.auth_device_sessions(device_id);

create table if not exists public.device_block_events (
  id            bigserial primary key,
  profile_id    uuid references public.profiles(id) on delete set null,
  employee_code text,
  reason        text not null check (reason in ('other_device','no_key','unregistered_session','shared_not_allowed')),
  portal        text,
  ua_summary    text,
  ip_hint       text,
  created_at    timestamptz not null default now()
);
create index if not exists device_block_events_created_idx on public.device_block_events(created_at desc);
create index if not exists device_block_events_profile_idx on public.device_block_events(profile_id);

create table if not exists public.device_pairing_codes (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique,
  label      text not null,
  created_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null,
  used_at    timestamptz
);
create index if not exists device_pairing_codes_created_by_idx on public.device_pairing_codes(created_by);

insert into public.app_settings (key, value) values ('device_lock', '{"mode":"off"}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. The session check
-- ---------------------------------------------------------------------
create or replace function app.device_lock_mode() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when s.value ->> 'mode' in ('audit','enforce') then s.value ->> 'mode' end
       from public.app_settings s where s.key = 'device_lock'),
    'off')
$$;

create or replace function app.current_session_id() returns uuid
language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid
$$;

-- off / audit: every session passes. enforce: only a session the app's sign-in registered for this very person.
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.device_lock_mode() <> 'enforce'
      or exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
$$;

-- Registered AND sitting on a device that person may use (their own or a shared tablet), or their lock is switched off.
create or replace function app.session_bound(p_session uuid, p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.auth_device_sessions s
      left join public.staff_devices d on d.id = s.device_id
     where s.session_id = p_session and s.profile_id = p_profile
       and (
         exists (select 1 from public.staff_device_settings t where t.profile_id = p_profile and not t.lock_enabled)
         or (d.id is not null and d.revoked_at is null and (d.kind = 'shared' or d.profile_id = p_profile))
       )
  )
$$;

-- ---------------------------------------------------------------------
-- 3. The RLS roots, now behind the session check (001 / 008 bodies plus app.session_ok()).
-- ---------------------------------------------------------------------
create or replace function app.role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and app.session_ok()
$$;

create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions) -> p_permission = 'true'::jsonb
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and app.session_ok()
  ), false)
$$;

create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and p.role in ('dealer_owner','dealer_staff')
    and app.session_ok()
$$;

create or replace function public.my_permissions() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions)
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and app.session_ok()
  ), app.default_permissions(null))
$$;

-- ---------------------------------------------------------------------
-- 4. Each request: is this session on an allowed device? 'ok' | 'blocked' | 'off'
-- ---------------------------------------------------------------------
create or replace function public.my_device_status(p_key_hash text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_session uuid := app.current_session_id();
  v_mode    text := app.device_lock_mode();
  v_found   boolean;
  v_row     record;
begin
  if v_uid is null then
    return 'blocked';
  end if;

  select s.last_seen_at, s.device_id, d.key_hash, d.kind, d.profile_id as owner_id, d.revoked_at
    into v_row
    from public.auth_device_sessions s
    left join public.staff_devices d on d.id = s.device_id
   where s.session_id = v_session and s.profile_id = v_uid;
  v_found := found;

  -- "Last seen" is written at most every 5 minutes.
  if v_found and v_row.last_seen_at < now() - interval '5 minutes' then
    update public.auth_device_sessions set last_seen_at = now() where session_id = v_session;
    update public.staff_devices set last_seen_at = now() where id = v_row.device_id and key_hash = p_key_hash;
  end if;

  if v_mode = 'off' then
    return 'off';
  end if;
  if v_mode = 'audit' then
    return 'ok';
  end if;
  if not v_found then
    return 'blocked';
  end if;
  if exists (select 1 from public.staff_device_settings t where t.profile_id = v_uid and not t.lock_enabled) then
    return 'ok';
  end if;
  if v_row.device_id is not null and v_row.revoked_at is null and v_row.key_hash = p_key_hash
     and (v_row.kind = 'shared' or v_row.owner_id = v_uid) then
    return 'ok';
  end if;
  return 'blocked';
end $$;

-- ---------------------------------------------------------------------
-- 5. Owner controls. Every one starts with app.is_admin() (which itself needs a trusted session in enforce mode).
-- ---------------------------------------------------------------------
create or replace function public.admin_list_staff_devices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', app.device_lock_mode(),
    'devices', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'kind', d.kind, 'profile_id', d.profile_id, 'label', d.label,
               'ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at
             ) order by d.bound_at desc), '[]'::jsonb)
        from public.staff_devices d where d.revoked_at is null),
    'unlocked', (
      select coalesce(jsonb_agg(t.profile_id), '[]'::jsonb)
        from public.staff_device_settings t where not t.lock_enabled)
  );
end $$;

create or replace function public.admin_list_device_blocks(p_days int default 30)
returns table (id bigint, profile_id uuid, employee_code text, full_name text, reason text, portal text,
               ua_summary text, ip_hint text, created_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.device_block_events e where e.created_at < now() - interval '90 days';
  return query
    select e.id, e.profile_id, e.employee_code, p.full_name::text, e.reason, e.portal, e.ua_summary, e.ip_hint, e.created_at
      from public.device_block_events e
      left join public.profiles p on p.id = e.profile_id
     where e.created_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90))
     order by e.created_at desc
     limit 200;
end $$;

-- Unbinds the personal device and drops its sessions (and any session that is on no device at all).
create or replace function public.admin_reset_staff_device(p_profile uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s
   where s.profile_id = p_profile
     and (s.device_id is null
          or s.device_id in (select d.id from public.staff_devices d where d.profile_id = p_profile and d.kind = 'personal'));
  update public.staff_devices set revoked_at = now()
   where profile_id = p_profile and kind = 'personal' and revoked_at is null;
end $$;

create or replace function public.admin_set_device_lock(p_profile uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if p_enabled is null or not exists (select 1 from public.profiles p where p.id = p_profile) then
    raise exception 'Unknown staff member' using errcode = '22023';
  end if;
  insert into public.staff_device_settings (profile_id, lock_enabled) values (p_profile, p_enabled)
  on conflict (profile_id) do update set lock_enabled = excluded.lock_enabled;

  if p_enabled and app.device_lock_mode() = 'enforce' then
    -- Switching your own lock on from a browser that is not your device would lock you out: refuse (rolls back).
    if p_profile = auth.uid() and not app.session_bound(v_session, p_profile) then
      raise exception 'This browser is not your registered device, so your own lock stays off' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s
     where s.profile_id = p_profile and s.session_id is distinct from v_session
       and not app.session_bound(s.session_id, s.profile_id);
  end if;
end $$;

create or replace function public.admin_create_pairing_code(p_label text, p_code_hash text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_label   text := btrim(coalesce(p_label, ''));
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if length(v_label) not between 2 and 60 then
    raise exception 'Name the tablet (2 to 60 characters)' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad pairing code' using errcode = '22023';
  end if;
  delete from public.device_pairing_codes c where c.expires_at < now() - interval '1 day';
  insert into public.device_pairing_codes (code_hash, label, created_by, expires_at)
  values (p_code_hash, v_label, auth.uid(), v_expires);
  return v_expires;
end $$;

create or replace function public.admin_revoke_shared_device(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  update public.staff_devices set revoked_at = now() where id = p_id and kind = 'shared' and revoked_at is null;
  if not found then
    raise exception 'That tablet is not registered' using errcode = '22023';
  end if;
  delete from public.auth_device_sessions s where s.device_id = p_id;
end $$;

-- Self-lockout guard: enforce is refused unless the owner's CURRENT session is registered on a device they may use.
create or replace function public.admin_set_device_lock_mode(p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_session uuid := app.current_session_id();
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off','audit','enforce') then
    raise exception 'Unknown lock mode' using errcode = '22023';
  end if;
  if p_mode = 'enforce' then
    if v_session is null or not exists (select 1 from public.auth_device_sessions s
                                         where s.session_id = v_session and s.profile_id = v_uid) then
      raise exception 'Sign out and sign in again first, then switch to Enforce' using errcode = 'P0001';
    end if;
    if not app.session_bound(v_session, v_uid) then
      raise exception 'This browser is not your registered device. Reset your device, sign in again, then switch to Enforce' using errcode = 'P0001';
    end if;
    -- Sessions let in while the lock was off or auditing, on a device that is not allowed, end now.
    delete from public.auth_device_sessions s
     where s.session_id <> v_session and not app.session_bound(s.session_id, s.profile_id);
  end if;
  insert into public.app_settings (key, value) values ('device_lock', jsonb_build_object('mode', p_mode))
  on conflict (key) do update set value = excluded.value;
end $$;

-- The kill switch keeps the caller signed in. It signs people out only while the mode is enforce.
create or replace function public.admin_sign_out_everyone() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
  v_count   int;
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s where s.session_id is distinct from v_session;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
-- <<< 029:schema

-- >>> 030:schema
-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
-- dealer_orgs: shop_name = firm name. assigned_brand and default_markup_* stay from 001, unused.
alter table public.dealer_orgs add column if not exists dealer_code       text;
alter table public.dealer_orgs add column if not exists status            text not null default 'PENDING';
alter table public.dealer_orgs add column if not exists contact_name      text;
alter table public.dealer_orgs add column if not exists mobile            text;
alter table public.dealer_orgs add column if not exists allowed_brands    public.brand_pool[] not null default '{}';
alter table public.dealer_orgs add column if not exists salesperson_id    uuid references public.profiles(id) on delete set null;
alter table public.dealer_orgs add column if not exists customer_id       uuid references public.customers(id) on delete set null;
alter table public.dealer_orgs add column if not exists max_sub_users     int not null default 2;
alter table public.dealer_orgs add column if not exists seats_requested   int;
alter table public.dealer_orgs add column if not exists seats_requested_at timestamptz;
alter table public.dealer_orgs add column if not exists approved_by       uuid references public.profiles(id) on delete set null;
alter table public.dealer_orgs add column if not exists approved_at       timestamptz;
alter table public.dealer_orgs add column if not exists status_changed_at timestamptz;
alter table public.dealer_orgs add column if not exists created_by        uuid references public.profiles(id) on delete set null;

alter table public.dealer_orgs drop constraint if exists dealer_orgs_status_check;
alter table public.dealer_orgs add constraint dealer_orgs_status_check check (status in ('PENDING','ACTIVE','SUSPENDED','REVOKED'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_code_check;
alter table public.dealer_orgs add constraint dealer_orgs_code_check check (dealer_code is null or dealer_code ~ '^DL[0-9]{4,6}$');
alter table public.dealer_orgs drop constraint if exists dealer_orgs_mobile_check;
alter table public.dealer_orgs add constraint dealer_orgs_mobile_check check (mobile is null or mobile ~ '^[6-9][0-9]{9}$');
alter table public.dealer_orgs drop constraint if exists dealer_orgs_seats_check;
alter table public.dealer_orgs add constraint dealer_orgs_seats_check check (max_sub_users between 0 and 20);

create unique index if not exists dealer_orgs_code_key on public.dealer_orgs(dealer_code);
create index if not exists dealer_orgs_salesperson_idx on public.dealer_orgs(salesperson_id);
create index if not exists dealer_orgs_customer_idx on public.dealer_orgs(customer_id);
create index if not exists dealer_orgs_approved_by_idx on public.dealer_orgs(approved_by);
create index if not exists dealer_orgs_created_by_idx on public.dealer_orgs(created_by);

alter table public.profiles add column if not exists terms_version     int;
alter table public.profiles add column if not exists terms_accepted_at timestamptz;
alter table public.profiles add column if not exists activated_at      timestamptz;

-- ---------------------------------------------------------------------
-- 2. Invites. RLS on and NO policies: only the service role and the SECURITY DEFINER functions below touch them.
--    Only HMAC hashes of the invite code and the registration token are stored.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_invites (
  id               uuid primary key default gen_random_uuid(),
  code_hash        text not null unique,
  token_hash       text not null,
  kind             text not null check (kind in ('OWNER','STAFF','REINSTALL')),
  dealer_org_id    uuid references public.dealer_orgs(id) on delete cascade,
  profile_id       uuid references public.profiles(id) on delete cascade,
  firm_name        text,
  contact_name     text,
  mobile           text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  suggested_brands public.brand_pool[] not null default '{}',
  customer_id      uuid references public.customers(id) on delete set null,
  failed_attempts  int not null default 0,
  expires_at       timestamptz not null,
  used_at          timestamptz,
  revoked_at       timestamptz,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index if not exists dealer_invites_mobile_idx on public.dealer_invites(mobile) where used_at is null and revoked_at is null;
create index if not exists dealer_invites_org_idx on public.dealer_invites(dealer_org_id);
create index if not exists dealer_invites_profile_idx on public.dealer_invites(profile_id);
create index if not exists dealer_invites_customer_idx on public.dealer_invites(customer_id);
create index if not exists dealer_invites_created_by_idx on public.dealer_invites(created_by);

-- ---------------------------------------------------------------------
-- 3. Numbering and devices
-- ---------------------------------------------------------------------
alter table public.doc_sequences drop constraint if exists doc_sequences_prefix_check;
alter table public.doc_sequences add constraint doc_sequences_prefix_check check (prefix in ('QT','PI','GP','DL','CMP','LB'));

-- Numbering for definer functions that run for dealers or the service role (public.next_doc_number is staff only).
create or replace function app.next_internal_number(p_prefix text, p_year int) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_next int;
begin
  insert into public.doc_sequences as s (prefix, year, last_value)
  values (p_prefix, p_year, 1)
  on conflict (prefix, year) do update set last_value = s.last_value + 1
  returning s.last_value into v_next;
  return v_next;
end $$;

alter table public.staff_devices drop constraint if exists staff_devices_kind_check;
alter table public.staff_devices add constraint staff_devices_kind_check check (kind in ('personal','shared','dealer'));
alter table public.staff_devices drop constraint if exists staff_devices_dealer_owner_check;
alter table public.staff_devices add constraint staff_devices_dealer_owner_check check (kind <> 'dealer' or profile_id is not null);
-- One live dealer device per dealer login, structurally.
create unique index if not exists staff_devices_one_dealer on public.staff_devices(profile_id)
  where kind = 'dealer' and revoked_at is null;

-- ---------------------------------------------------------------------
-- 4. The device lock for dealers: always on
-- ---------------------------------------------------------------------
create or replace function app.is_dealer_uid() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role::text in ('dealer_owner','dealer_staff'))
$$;

-- A registered session passes. An unregistered one passes only for a non-dealer while the staff lock is not enforced.
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
      or (app.device_lock_mode() <> 'enforce' and not app.is_dealer_uid())
$$;

-- Staff: their own device, a shared tablet, or the lock switched off for them. Dealers: their own dealer device only.
create or replace function app.session_bound(p_session uuid, p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.auth_device_sessions s
      left join public.staff_devices d on d.id = s.device_id
     where s.session_id = p_session and s.profile_id = p_profile
       and case
             when exists (select 1 from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff'))
               then coalesce(d.kind = 'dealer' and d.revoked_at is null and d.profile_id = p_profile, false)
             else
               exists (select 1 from public.staff_device_settings t where t.profile_id = p_profile and not t.lock_enabled)
               or coalesce(d.id is not null and d.revoked_at is null and (d.kind = 'shared' or d.profile_id = p_profile), false)
           end
  )
$$;

-- 029 body plus the dealer branch: whatever the staff mode, no per-person switch, never a shared tablet.
create or replace function public.my_device_status(p_key_hash text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_session uuid := app.current_session_id();
  v_mode    text := app.device_lock_mode();
  v_found   boolean;
  v_row     record;
begin
  if v_uid is null then
    return 'blocked';
  end if;

  select s.last_seen_at, s.device_id, d.key_hash, d.kind, d.profile_id as owner_id, d.revoked_at
    into v_row
    from public.auth_device_sessions s
    left join public.staff_devices d on d.id = s.device_id
   where s.session_id = v_session and s.profile_id = v_uid;
  v_found := found;

  -- "Last seen" is written at most every 5 minutes.
  if v_found and v_row.last_seen_at < now() - interval '5 minutes' then
    update public.auth_device_sessions set last_seen_at = now() where session_id = v_session;
    update public.staff_devices set last_seen_at = now() where id = v_row.device_id and key_hash = p_key_hash;
  end if;

  if app.is_dealer_uid() then
    if v_found and v_row.device_id is not null and v_row.revoked_at is null and v_row.key_hash = p_key_hash
       and v_row.kind = 'dealer' and v_row.owner_id = v_uid then
      return 'ok';
    end if;
    return 'blocked';
  end if;

  if v_mode = 'off' then
    return 'off';
  end if;
  if v_mode = 'audit' then
    return 'ok';
  end if;
  if not v_found then
    return 'blocked';
  end if;
  if exists (select 1 from public.staff_device_settings t where t.profile_id = v_uid and not t.lock_enabled) then
    return 'ok';
  end if;
  if v_row.device_id is not null and v_row.revoked_at is null and v_row.key_hash = p_key_hash
     and (v_row.kind = 'shared' or v_row.owner_id = v_uid) then
    return 'ok';
  end if;
  return 'blocked';
end $$;

-- 029 body plus: the organisation itself must be ACTIVE.
create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
     and p.role::text in ('dealer_owner','dealer_staff')
     and o.status = 'ACTIVE'
     and app.session_ok()
$$;

-- ---------------------------------------------------------------------
-- 5. Who may approve dealers, and who may be a dealer's INDFURN salesperson
-- ---------------------------------------------------------------------
create or replace function app.can_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.role()::text = 'super_admin'
    or (app.role()::text = 'manager' and app.has_permission('manage_customers')),
    false)
$$;

create or replace function app.is_dealer_salesperson(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and p.role::text in ('super_admin','manager','sales_staff')
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb
  )
$$;

-- ---------------------------------------------------------------------
-- 6. Profile write guard: the 016 body plus two narrow dealer paths. Both work only while a function below has named
--    its one target in app.dealer_target (a client cannot set it, and no policy lets a dealer or a manager update a
--    dealer's row directly).
-- ---------------------------------------------------------------------
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  if tg_op = 'UPDATE' and old.id = v_uid
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030: a dealer approval (admin_decide_dealer) or a dealer accepting the terms (dealer_accept_terms).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    if (to_jsonb(new) - array['approval_status','updated_at']) = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- ---------------------------------------------------------------------
-- 7. Invites and registration
-- ---------------------------------------------------------------------
-- OWNER = a new firm (anyone with manage_customers). REINSTALL = the same login on a new or re-installed phone
-- (approvers). STAFF (a dealer's own team) arrives in Batch 2. The server mints the code and token and passes hashes.
create or replace function public.create_dealer_invite(
  p_kind text, p_code_hash text, p_token_hash text,
  p_firm text default null, p_name text default null, p_mobile text default null,
  p_brands text[] default null, p_customer uuid default null, p_profile uuid default null, p_hours int default 4
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_firm    text := btrim(coalesce(p_firm, ''));
  v_name    text := btrim(coalesce(p_name, ''));
  v_mobile  text := btrim(coalesce(p_mobile, ''));
  v_brands  public.brand_pool[] := '{}';
  v_org     uuid;
  v_profile uuid;
  v_expires timestamptz;
begin
  if v_uid is null or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot invite dealers' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 48 then
    raise exception 'An invite lasts 1 to 48 hours' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Bad invite' using errcode = '22023';
  end if;

  if p_kind = 'OWNER' then
    if not coalesce(app.has_permission('manage_customers'), false) then
      raise exception 'You cannot invite dealers' using errcode = '42501';
    end if;
    if length(v_firm) not between 2 and 120 then
      raise exception 'Enter the firm name' using errcode = '22023';
    end if;
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter the contact name' using errcode = '22023';
    end if;
    if v_mobile !~ '^[6-9][0-9]{9}$' then
      raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
    end if;
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if p_customer is not null and not exists (
         select 1 from public.customers c where c.id = p_customer and c.segment::text in ('B2B_REGISTERED','B2B_UNREGISTERED')) then
      raise exception 'Only B2B customers can be invited as dealers' using errcode = '22023';
    end if;
    if exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                where p.phone = v_mobile and p.role::text in ('dealer_owner','dealer_staff') and o.status <> 'REVOKED') then
      raise exception 'This mobile number already has a dealer account' using errcode = '23505';
    end if;
  elsif p_kind = 'REINSTALL' then
    if not app.can_approve_dealers() then
      raise exception 'Only the owner or a manager with customers can issue a re-install code' using errcode = '42501';
    end if;
    select p.id, p.dealer_org_id, p.full_name, p.phone, o.shop_name
      into v_profile, v_org, v_name, v_mobile, v_firm
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That dealer login is not open for a re-install code' using errcode = '22023';
    end if;
  else
    raise exception 'Unknown invite type' using errcode = '22023';
  end if;

  -- One live invite per mobile number: a new one replaces the old.
  update public.dealer_invites set revoked_at = now()
   where mobile = v_mobile and kind = p_kind and used_at is null and revoked_at is null;

  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, profile_id, firm_name, contact_name, mobile,
                                     suggested_brands, customer_id, expires_at, created_by)
  values (p_code_hash, p_token_hash, p_kind, v_org, v_profile, v_firm, v_name, v_mobile,
          v_brands, case when p_kind = 'OWNER' then p_customer end, now() + make_interval(hours => p_hours), v_uid)
  returning expires_at into v_expires;
  return v_expires;
end $$;

-- Service role only. Checks the token and mobile under a row lock and counts a wrong try; five burn the invite.
-- Never raises for a wrong try (that would roll the count back).
create or replace function public.dealer_invite_check(p_code_hash text, p_token_hash text, p_mobile text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.dealer_invites%rowtype;
begin
  select * into v from public.dealer_invites i where i.code_hash = p_code_hash for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v.failed_attempts >= 5 then
    return jsonb_build_object('status', 'locked');
  end if;
  if v.used_at is not null or v.revoked_at is not null then
    return jsonb_build_object('status', 'used');
  end if;
  if v.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if v.token_hash is distinct from p_token_hash or v.mobile is distinct from p_mobile then
    update public.dealer_invites set failed_attempts = failed_attempts + 1 where id = v.id;
    return jsonb_build_object('status', case when v.failed_attempts + 1 >= 5 then 'locked' else 'wrong' end,
                              'left', greatest(4 - v.failed_attempts, 0));
  end if;
  return jsonb_build_object('status', 'ok', 'id', v.id, 'kind', v.kind, 'profile_id', v.profile_id,
                            'firm_name', v.firm_name, 'contact_name', v.contact_name);
end $$;

-- Service role only. Reserved before the Auth user is made (its sign-in address carries the code). Gaps are fine.
create or replace function public.dealer_reserve_code() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  loop
    v_code := 'DL' || (1000 + app.next_internal_number('DL', 0))::text;
    exit when not exists (select 1 from public.profiles p where p.employee_code = v_code)
          and not exists (select 1 from public.dealer_orgs o where o.dealer_code = v_code);
  end loop;
  return v_code;
end $$;

-- Service role only (public, not app: the Data API cannot call the app schema). Burns the invite, creates or re-opens
-- the login and binds the registering phone, in one transaction.
create or replace function public.register_dealer_from_invite(
  p_invite uuid, p_token_hash text, p_user uuid, p_dealer_code text, p_firm text, p_name text, p_key_hash text, p_ua text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v           public.dealer_invites%rowtype;
  v_org       uuid;
  v_profile   uuid;
  v_code      text;
  v_status    text;
  v_firm      text := btrim(coalesce(p_firm, ''));
  v_name      text := btrim(coalesce(p_name, ''));
  v_sales     uuid;
  v_device    uuid;
begin
  select * into v from public.dealer_invites i where i.id = p_invite for update;
  if not found or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or v.failed_attempts >= 5 or v.token_hash is distinct from p_token_hash then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad device' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_devices d
              where d.key_hash = p_key_hash and d.revoked_at is null
                and not (d.kind = 'dealer' and d.profile_id is not distinct from v.profile_id)) then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  if v.kind = 'OWNER' then
    if length(v_firm) not between 2 and 120 or length(v_name) not between 2 and 100 then
      raise exception 'Enter the firm name and your name' using errcode = '22023';
    end if;
    if exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                where p.phone = v.mobile and p.role::text in ('dealer_owner','dealer_staff') and o.status <> 'REVOKED') then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    select c.assigned_salesman_id into v_sales from public.customers c where c.id = v.customer_id;
    if not app.is_dealer_salesperson(v_sales) then
      v_sales := case when app.is_dealer_salesperson(v.created_by) then v.created_by end;
    end if;

    insert into public.dealer_orgs (shop_name, dealer_code, status, contact_name, mobile, allowed_brands, salesperson_id,
                                    customer_id, created_by, status_changed_at)
    values (v_firm, p_dealer_code, 'PENDING', v_name, v.mobile, v.suggested_brands, v_sales, v.customer_id, v.created_by, now())
    returning id into v_org;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_owner', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'REINSTALL' then
    select p.id, p.dealer_org_id, p.employee_code, o.status
      into v_profile, v_org, v_code, v_status
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = v.profile_id and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s where s.profile_id = v_profile;
    update public.staff_devices set revoked_at = now() where profile_id = v_profile and kind = 'dealer' and revoked_at is null;
    -- The new phone sets a new password on the activation screen (this also covers a forgotten one).
    update public.profiles set activated_at = null where id = v_profile;
  else
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;

  insert into public.staff_devices as d (kind, profile_id, key_hash, ua_summary, last_seen_at, created_by)
  values ('dealer', v_profile, p_key_hash, left(p_ua, 120), now(), v_profile)
  on conflict (key_hash) do update
     set revoked_at = null, bound_at = now(), last_seen_at = now(), ua_summary = excluded.ua_summary
   where d.kind = 'dealer' and d.profile_id = excluded.profile_id
  returning d.id into v_device;
  if v_device is null then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  update public.dealer_invites set used_at = now(), profile_id = v_profile, dealer_org_id = v_org where id = v.id;
  return jsonb_build_object('dealer_code', v_code, 'org_status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- 8. Approver controls (owner, or a manager with customers)
-- ---------------------------------------------------------------------
create or replace function public.admin_list_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dealers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'status', o.status,
               'contact_name', o.contact_name, 'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1)
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
       where o.dealer_code is not null),
    'salespeople', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
        from public.profiles p
       where app.is_dealer_salesperson(p.id)),
    'blocks', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]'::jsonb)
        from (
          select e.id, e.employee_code, p.full_name, o.shop_name as firm, e.reason, e.ua_summary, e.ip_hint, e.created_at
            from public.device_block_events e
            join public.profiles p on p.id = e.profile_id
            left join public.dealer_orgs o on o.id = p.dealer_org_id
           where p.role::text in ('dealer_owner','dealer_staff') and e.created_at >= now() - interval '30 days'
           order by e.created_at desc
           limit 100
        ) b)
  );
end $$;

-- Approve or reject a PENDING registration. Rejection ends access at once.
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_brands public.brand_pool[];
  v_person uuid;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status into v_status from public.dealer_orgs o where o.id = p_org for update;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if not app.is_dealer_salesperson(p_salesperson) then
      raise exception 'Choose an INDFURN salesperson' using errcode = '22023';
    end if;
    if p_seats is null or p_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = p_salesperson, max_sub_users = p_seats,
           approved_by = auth.uid(), approved_at = now(), status_changed_at = now()
     where id = p_org;
  else
    update public.dealer_orgs set status = 'REVOKED', status_changed_at = now() where id = p_org;
  end if;

  for v_person in select p.id from public.profiles p
                   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.approval_status = 'PENDING' loop
    perform set_config('app.dealer_target', v_person::text, true);
    if p_approve then
      update public.profiles set approval_status = 'APPROVED' where id = v_person;
    else
      update public.profiles set approval_status = 'REJECTED' where id = v_person;
    end if;
  end loop;
  perform set_config('app.dealer_target', '', true);

  if not p_approve then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
  end if;
end $$;

-- Suspend, resume or revoke. Suspending or revoking deletes EVERY session of the firm's logins (owner and staff), so the
-- next request of each of them reads nothing.
create or replace function public.admin_set_dealer_status(p_org uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  select o.status into v_status from public.dealer_orgs o where o.id = p_org for update;
  if p_status is null or not (
       (v_status = 'ACTIVE' and p_status in ('SUSPENDED','REVOKED'))
    or (v_status = 'SUSPENDED' and p_status in ('ACTIVE','REVOKED'))) then
    raise exception 'That change is not possible for this dealer' using errcode = 'P0001';
  end if;
  update public.dealer_orgs set status = p_status, status_changed_at = now() where id = p_org;

  if p_status <> 'ACTIVE' then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
  end if;
  if p_status = 'REVOKED' then
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
    update public.dealer_invites set revoked_at = now()
     where dealer_org_id = p_org and used_at is null and revoked_at is null;
  end if;
end $$;

-- Unbinds the phone and ends its sessions. The dealer then needs a re-install code.
create or replace function public.admin_reset_dealer_device(p_profile uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff')) then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  update public.staff_devices set revoked_at = now()
   where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
end $$;

-- ---------------------------------------------------------------------
-- 9. The signed-in dealer
-- ---------------------------------------------------------------------
create or replace function public.dealer_accept_terms(p_version int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or app.dealer_org_id() is null then
    raise exception 'Sign in again' using errcode = '42501';
  end if;
  if p_version is null or p_version not between 1 and 1000 then
    raise exception 'Unknown terms' using errcode = '22023';
  end if;
  perform set_config('app.dealer_target', v_uid::text, true);
  update public.profiles
     set terms_version = p_version, terms_accepted_at = now(), activated_at = coalesce(activated_at, now())
   where id = v_uid;
  perform set_config('app.dealer_target', '', true);
end $$;

-- The only thing a dealer reads about their own firm: no markup, no internal ids. Null unless the firm is ACTIVE.
create or replace function public.my_dealer_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'me', jsonb_build_object('code', me.employee_code, 'full_name', me.full_name, 'mobile', me.phone, 'role', me.role,
                                    'terms_version', me.terms_version, 'terms_accepted_at', me.terms_accepted_at,
                                    'activated_at', me.activated_at),
           'org', jsonb_build_object('dealer_code', o.dealer_code, 'firm', o.shop_name,
                                     'allowed_brands', to_jsonb(o.allowed_brands), 'max_sub_users', o.max_sub_users),
           'salesperson', (select jsonb_build_object('name', s.full_name, 'phone', s.phone)
                             from public.profiles s where s.id = o.salesperson_id and s.is_active))
    from public.profiles me
    join public.dealer_orgs o on o.id = me.dealer_org_id
   where me.id = auth.uid() and o.id = app.dealer_org_id()
$$;
-- <<< 030:schema

-- >>> 031:schema
-- ---------------------------------------------------------------------
-- 1. Pricing: one row for the firm (profile_id null) and one per team login. RLS on and NO policies.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_pricing (
  id            uuid primary key default gen_random_uuid(),
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  profile_id    uuid references public.profiles(id) on delete cascade,
  policy        text not null default 'NO_PRICE' check (policy in ('NO_PRICE','SRP','DP','MARKUP')),
  markup_pct    numeric(6,2) check (markup_pct is null or markup_pct between 1 and 500),
  updated_by    uuid references public.profiles(id) on delete set null,
  updated_at    timestamptz not null default now(),
  constraint dealer_pricing_markup_check check ((policy = 'MARKUP') = (markup_pct is not null))
);
create unique index if not exists dealer_pricing_one_firm on public.dealer_pricing(dealer_org_id) where profile_id is null;
create unique index if not exists dealer_pricing_one_person on public.dealer_pricing(profile_id) where profile_id is not null;
create index if not exists dealer_pricing_org_idx on public.dealer_pricing(dealer_org_id);
create index if not exists dealer_pricing_updated_by_idx on public.dealer_pricing(updated_by);

-- Set only by INDFURN: a login it switched off cannot be switched on again by the dealer.
alter table public.profiles add column if not exists dealer_blocked boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. The price rule
-- ---------------------------------------------------------------------
-- A team login is never shown more than the firm's own login.
create or replace function app.dealer_staff_options(p_firm text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_firm
    when 'SRP'    then array['NO_PRICE','SRP']
    when 'DP'     then array['NO_PRICE','SRP','DP','MARKUP']
    when 'MARKUP' then array['NO_PRICE','SRP','MARKUP']
    else array['NO_PRICE']
  end
$$;

-- No row unless the caller is a usable dealer login of an ACTIVE firm on a registered session. Read only by the two
-- views below (the app schema is not exposed by the Data API). factor multiplies the dealer price for MARKUP.
create or replace function app.dealer_price_rule()
returns table (org_id uuid, brands public.brand_pool[], policy text, factor numeric)
language sql stable security definer set search_path = '' as $$
  select o.id, o.allowed_brands, x.policy,
         case when x.policy = 'MARKUP' then
           (case when f.policy = 'MARKUP' then 1 + f.markup_pct / 100 else 1 end)
           * (case when p.role::text = 'dealer_staff' then 1 + s.markup_pct / 100 else 1 end)
         else 1 end
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
    left join public.dealer_pricing f on f.dealer_org_id = o.id and f.profile_id is null
    left join public.dealer_pricing s on s.dealer_org_id = o.id and s.profile_id = p.id
   cross join lateral (
     select case
       when p.role::text = 'dealer_owner' then coalesce(f.policy, 'NO_PRICE')
       when coalesce(s.policy, 'NO_PRICE') = any(app.dealer_staff_options(coalesce(f.policy, 'NO_PRICE')))
         then coalesce(s.policy, 'NO_PRICE')
       else 'NO_PRICE'
     end as policy
   ) x
   where p.id = auth.uid() and o.id = app.dealer_org_id() and app.session_ok()
$$;

-- ---------------------------------------------------------------------
-- 3. Seats and the firm's own login
-- ---------------------------------------------------------------------
-- The firm a signed-in dealer OWNER may manage, else null.
create or replace function app.owned_dealer_org() returns uuid
language sql stable security definer set search_path = '' as $$
  select app.dealer_org_id() where app.role()::text = 'dealer_owner'
$$;

-- Team logins that hold a seat: switched on and approved or waiting.
create or replace function app.dealer_seats_used(p_org uuid, p_except uuid default null) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.profiles p
   where p.dealer_org_id = p_org and p.role::text = 'dealer_staff' and p.is_active
     and p.approval_status::text in ('APPROVED','PENDING') and p.id is distinct from p_except
$$;

create or replace function app.dealer_mobile_taken(p_mobile text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                  where p.phone = p_mobile and p.role::text in ('dealer_owner','dealer_staff')
                    and p.approval_status::text <> 'REJECTED' and o.status <> 'REVOKED')
$$;

-- ---------------------------------------------------------------------
-- 4. Profile write guard: the 030 body with the dealer path widened to switching a login on and off.
-- ---------------------------------------------------------------------
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- ---------------------------------------------------------------------
-- 5. Registration: the 030 body plus the STAFF invite (a dealer's team login, approved by the dealer).
-- ---------------------------------------------------------------------
-- Service role only. DL1001-S1, -S2 …, reserved before the Auth user is made.
create or replace function public.dealer_reserve_staff_code(p_invite uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_firm text;
  v_next int;
begin
  select o.dealer_code into v_firm
    from public.dealer_invites i
    join public.dealer_orgs o on o.id = i.dealer_org_id
   where i.id = p_invite and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null;
  if v_firm is null then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  select coalesce(max((substring(p.employee_code from '-S([0-9]+)$'))::int), 0) + 1 into v_next
    from public.profiles p where p.employee_code like v_firm || '-S%';
  if v_next > 99 then
    raise exception 'Your firm has used every team login number. Contact INDFURN' using errcode = 'P0001';
  end if;
  return v_firm || '-S' || v_next::text;
end $$;

create or replace function public.register_dealer_from_invite(
  p_invite uuid, p_token_hash text, p_user uuid, p_dealer_code text, p_firm text, p_name text, p_key_hash text, p_ua text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v           public.dealer_invites%rowtype;
  v_org       uuid;
  v_profile   uuid;
  v_code      text;
  v_status    text;
  v_firm      text := btrim(coalesce(p_firm, ''));
  v_name      text := btrim(coalesce(p_name, ''));
  v_sales     uuid;
  v_device    uuid;
  v_seats     int;
  v_firm_code text;
begin
  select * into v from public.dealer_invites i where i.id = p_invite for update;
  if not found or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or v.failed_attempts >= 5 or v.token_hash is distinct from p_token_hash then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad device' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_devices d
              where d.key_hash = p_key_hash and d.revoked_at is null
                and not (d.kind = 'dealer' and d.profile_id is not distinct from v.profile_id)) then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  if v.kind = 'OWNER' then
    if length(v_firm) not between 2 and 120 or length(v_name) not between 2 and 100 then
      raise exception 'Enter the firm name and your name' using errcode = '22023';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    select c.assigned_salesman_id into v_sales from public.customers c where c.id = v.customer_id;
    if not app.is_dealer_salesperson(v_sales) then
      v_sales := case when app.is_dealer_salesperson(v.created_by) then v.created_by end;
    end if;

    insert into public.dealer_orgs (shop_name, dealer_code, status, contact_name, mobile, allowed_brands, salesperson_id,
                                    customer_id, created_by, status_changed_at)
    values (v_firm, p_dealer_code, 'PENDING', v_name, v.mobile, v.suggested_brands, v_sales, v.customer_id, v.created_by, now())
    returning id into v_org;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_owner', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'STAFF' then
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter your name' using errcode = '22023';
    end if;
    select o.id, o.status, o.max_sub_users, o.dealer_code into v_org, v_status, v_seats, v_firm_code
      from public.dealer_orgs o where o.id = v.dealer_org_id for update;
    if v_status is distinct from 'ACTIVE' or coalesce(p_dealer_code, '') !~ ('^' || v_firm_code || '-S[0-9]{1,2}$') then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    if app.dealer_seats_used(v_org) >= v_seats then
      raise exception 'Your firm has no free team login' using errcode = 'P0001';
    end if;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_staff', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'REINSTALL' then
    select p.id, p.dealer_org_id, p.employee_code, case when p.approval_status::text = 'APPROVED' then o.status else 'PENDING' end
      into v_profile, v_org, v_code, v_status
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = v.profile_id and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s where s.profile_id = v_profile;
    update public.staff_devices set revoked_at = now() where profile_id = v_profile and kind = 'dealer' and revoked_at is null;
    -- The new phone sets a new password on the activation screen (this also covers a forgotten one).
    update public.profiles set activated_at = null where id = v_profile;
  else
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;

  insert into public.staff_devices as d (kind, profile_id, key_hash, ua_summary, last_seen_at, created_by)
  values ('dealer', v_profile, p_key_hash, left(p_ua, 120), now(), v_profile)
  on conflict (key_hash) do update
     set revoked_at = null, bound_at = now(), last_seen_at = now(), ua_summary = excluded.ua_summary
   where d.kind = 'dealer' and d.profile_id = excluded.profile_id
  returning d.id into v_device;
  if v_device is null then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  update public.dealer_invites set used_at = now(), profile_id = v_profile, dealer_org_id = v_org where id = v.id;
  return jsonb_build_object('dealer_code', v_code, 'org_status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- 6. INDFURN controls
-- ---------------------------------------------------------------------
-- The firm's price policy. Approvers (owner, or a manager with customers); dealer price is granted by the owner only.
create or replace function public.admin_set_dealer_pricing(p_org uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_policy is null or p_policy not in ('NO_PRICE','SRP','DP','MARKUP') then
    raise exception 'Choose a price option' using errcode = '22023';
  end if;
  if p_policy = 'DP' and not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can give a dealer the dealer price' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  if not exists (select 1 from public.dealer_orgs o where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED') then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (p_org, null, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (dealer_org_id) where profile_id is null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.admin_decide_seat_request(p_org uuid, p_approve boolean, p_seats int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_requested int;
  v_seats     int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or decline' using errcode = '22023';
  end if;
  select o.seats_requested into v_requested from public.dealer_orgs o where o.id = p_org for update;
  if v_requested is null then
    raise exception 'There is no open seat request for this dealer' using errcode = 'P0001';
  end if;
  v_seats := coalesce(p_seats, v_requested);
  if p_approve and v_seats not between 0 and 20 then
    raise exception 'Team seats are 0 to 20' using errcode = '22023';
  end if;
  update public.dealer_orgs
     set max_sub_users = case when p_approve then v_seats else max_sub_users end,
         seats_requested = null, seats_requested_at = null
   where id = p_org;
end $$;

-- Switch any dealer login off (its sessions end at once) or on again.
create or replace function public.admin_set_dealer_person_active(p_profile uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid;
  v_role  text;
  v_seats int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  select p.dealer_org_id, p.role::text into v_org, v_role
    from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff');
  if v_org is null or p_active is null then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  if p_active and v_role = 'dealer_staff' and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'This dealer has no free team login' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  update public.profiles set is_active = p_active, dealer_blocked = not p_active where id = p_profile;
  perform set_config('app.dealer_target', '', true);
  if not p_active then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
  end if;
end $$;

-- 030 body plus pricing, seat requests and the firm's team.
create or replace function public.admin_list_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dealers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'status', o.status,
               'contact_name', o.contact_name, 'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'seats_requested', o.seats_requested,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'pricing', (select jsonb_build_object('policy', r.policy, 'markup_pct', r.markup_pct)
                             from public.dealer_pricing r where r.dealer_org_id = o.id and r.profile_id is null),
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'is_active', p.is_active,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1),
               'staff', (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
                          'approval_status', p.approval_status, 'is_active', p.is_active, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null)
                        ) order by p.created_at), '[]'::jsonb)
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED')
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
       where o.dealer_code is not null),
    'salespeople', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
        from public.profiles p
       where app.is_dealer_salesperson(p.id)),
    'blocks', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]'::jsonb)
        from (
          select e.id, e.employee_code, p.full_name, o.shop_name as firm, e.reason, e.ua_summary, e.ip_hint, e.created_at
            from public.device_block_events e
            join public.profiles p on p.id = e.profile_id
            left join public.dealer_orgs o on o.id = p.dealer_org_id
           where p.role::text in ('dealer_owner','dealer_staff') and e.created_at >= now() - interval '30 days'
           order by e.created_at desc
           limit 100
        ) b)
  );
end $$;

-- ---------------------------------------------------------------------
-- 7. The dealer's own team (the firm's login only)
-- ---------------------------------------------------------------------
create or replace function public.dealer_list_team() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_options text[];
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  -- Which options may be given, never the firm's own policy row or its markup.
  v_options := app.dealer_staff_options(coalesce(
    (select r.policy from public.dealer_pricing r where r.dealer_org_id = v_org and r.profile_id is null), 'NO_PRICE'));
  return jsonb_build_object(
    'options', to_jsonb(v_options),
    'max_sub_users', (select o.max_sub_users from public.dealer_orgs o where o.id = v_org),
    'seats_used', app.dealer_seats_used(v_org),
    'seats_requested', (select o.seats_requested from public.dealer_orgs o where o.id = v_org),
    'staff', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
               'approval_status', p.approval_status, 'is_active', p.is_active, 'blocked', p.dealer_blocked,
               'activated_at', p.activated_at,
               'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at)
                            from public.staff_devices d
                           where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null),
               'policy', case when s.policy = any(v_options) then s.policy else 'NO_PRICE' end,
               'markup_pct', case when s.policy = any(v_options) then s.markup_pct end
             ) order by p.created_at), '[]'::jsonb)
        from public.profiles p
        left join public.dealer_pricing s on s.profile_id = p.id
       where p.dealer_org_id = v_org and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED'),
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object('name', i.contact_name, 'mobile', i.mobile, 'expires_at', i.expires_at)
                                order by i.created_at desc), '[]'::jsonb)
        from public.dealer_invites i
       where i.dealer_org_id = v_org and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null
         and i.expires_at > now() and i.failed_attempts < 5)
  );
end $$;

-- Invite one team member. Logins that hold a seat plus open invites must stay below max_sub_users.
create or replace function public.dealer_invite_staff(
  p_code_hash text, p_token_hash text, p_name text, p_mobile text, p_hours int default 4
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_firm    text;
  v_seats   int;
  v_open    int;
  v_name    text := btrim(coalesce(p_name, ''));
  v_mobile  text := btrim(coalesce(p_mobile, ''));
  v_expires timestamptz;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 48 then
    raise exception 'An invite lasts 1 to 48 hours' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Bad invite' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 80 then
    raise exception 'Enter their name' using errcode = '22023';
  end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  select o.shop_name, o.max_sub_users into v_firm, v_seats from public.dealer_orgs o where o.id = v_org for update;
  if app.dealer_mobile_taken(v_mobile) then
    raise exception 'This mobile number already has a dealer account' using errcode = '23505';
  end if;

  -- A new invite for the same number replaces the earlier one.
  update public.dealer_invites set revoked_at = now()
   where dealer_org_id = v_org and kind = 'STAFF' and mobile = v_mobile and used_at is null and revoked_at is null;

  select count(*) into v_open from public.dealer_invites i
   where i.dealer_org_id = v_org and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null
     and i.expires_at > now() and i.failed_attempts < 5;
  if app.dealer_seats_used(v_org) + v_open >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;

  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, firm_name, contact_name, mobile, expires_at, created_by)
  values (p_code_hash, p_token_hash, 'STAFF', v_org, v_firm, v_name, v_mobile, now() + make_interval(hours => p_hours), auth.uid())
  returning expires_at into v_expires;
  return v_expires;
end $$;

create or replace function public.dealer_decide_staff(p_profile uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.owned_dealer_org();
  v_seats int;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
                    and p.approval_status::text = 'PENDING' and not p.dealer_blocked) then
    raise exception 'That request has already been decided' using errcode = 'P0001';
  end if;
  if p_approve and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  if p_approve then
    update public.profiles set approval_status = 'APPROVED' where id = p_profile;
  else
    update public.profiles set approval_status = 'REJECTED', is_active = false where id = p_profile;
  end if;
  perform set_config('app.dealer_target', '', true);
  if not p_approve then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
    update public.staff_devices set revoked_at = now() where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
  end if;
end $$;

-- The price option for one team login. Nothing more revealing than the firm's own can be stored.
create or replace function public.dealer_set_staff_pricing(p_profile uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org  uuid := app.owned_dealer_org();
  v_firm text;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
                    and p.approval_status::text <> 'REJECTED') then
    raise exception 'That is not one of your team logins' using errcode = '42501';
  end if;
  select r.policy into v_firm from public.dealer_pricing r where r.dealer_org_id = v_org and r.profile_id is null;
  if p_policy is null or not (p_policy = any(app.dealer_staff_options(coalesce(v_firm, 'NO_PRICE')))) then
    raise exception 'That price option is not open to your team' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (v_org, p_profile, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (profile_id) where profile_id is not null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Switching a team login off deletes its sessions, so its next request reads nothing.
create or replace function public.dealer_set_staff_active(p_profile uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_seats   int;
  v_blocked boolean;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  select p.dealer_blocked into v_blocked from public.profiles p
   where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff' and p.approval_status::text = 'APPROVED';
  if v_blocked is null or p_active is null then
    raise exception 'That is not one of your team logins' using errcode = '42501';
  end if;
  if v_blocked then
    raise exception 'INDFURN has switched this login off. Contact your salesperson' using errcode = 'P0001';
  end if;
  if p_active and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  update public.profiles set is_active = p_active where id = p_profile;
  perform set_config('app.dealer_target', '', true);
  if not p_active then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
  end if;
end $$;

-- Unbinds a team member's phone. With the two hashes it also opens a re-install invite for that same login.
create or replace function public.dealer_reset_staff_device(
  p_profile uuid, p_code_hash text default null, p_token_hash text default null, p_hours int default 4
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_name    text;
  v_mobile  text;
  v_firm    text;
  v_expires timestamptz;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select p.full_name, p.phone, o.shop_name into v_name, v_mobile, v_firm
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
     and p.approval_status::text <> 'REJECTED' and p.is_active;
  if v_mobile is null then
    raise exception 'That is not one of your active team logins' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  update public.staff_devices set revoked_at = now() where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
  if p_code_hash is null then
    return null;
  end if;
  if p_code_hash !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$'
     or p_hours is null or p_hours not between 1 and 48 then
    raise exception 'Bad invite' using errcode = '22023';
  end if;
  update public.dealer_invites set revoked_at = now()
   where mobile = v_mobile and kind = 'REINSTALL' and used_at is null and revoked_at is null;
  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, profile_id, firm_name, contact_name, mobile, expires_at, created_by)
  values (p_code_hash, p_token_hash, 'REINSTALL', v_org, p_profile, v_firm, v_name, v_mobile, now() + make_interval(hours => p_hours), auth.uid())
  returning expires_at into v_expires;
  return v_expires;
end $$;

create or replace function public.dealer_request_seats(p_seats int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.owned_dealer_org();
  v_max int;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select o.max_sub_users into v_max from public.dealer_orgs o where o.id = v_org for update;
  if p_seats is null or p_seats <= v_max or p_seats > 20 then
    raise exception 'Ask for more than you have now, up to 20' using errcode = '22023';
  end if;
  update public.dealer_orgs set seats_requested = p_seats, seats_requested_at = now() where id = v_org;
end $$;
-- <<< 031:schema

-- >>> 032:schema
-- ---------------------------------------------------------------------
-- 1. Dealer enquiries. Items are price-free: product, colour, SKU, quantity.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_enquiries (
  id            uuid primary key default gen_random_uuid(),
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  sent_by       uuid not null references public.profiles(id) on delete cascade,
  target        text not null check (target in ('SALESPERSON','DEALER_OWNER')),
  recipient_id  uuid references public.profiles(id) on delete set null,
  items         jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  item_count    int not null check (item_count between 1 and 20),
  created_at    timestamptz not null default now()
);
create index if not exists dealer_enquiries_org_idx on public.dealer_enquiries(dealer_org_id, created_at desc);
create index if not exists dealer_enquiries_sent_by_idx on public.dealer_enquiries(sent_by);
create index if not exists dealer_enquiries_recipient_idx on public.dealer_enquiries(recipient_id);

-- ---------------------------------------------------------------------
-- 2. Lookbook shares. One row per PDF handed out; ref LB-YYYY-NNNN.
-- ---------------------------------------------------------------------
create table if not exists public.lookbook_shares (
  id             uuid primary key default gen_random_uuid(),
  ref            text not null unique,
  prepared_by    uuid not null references public.profiles(id) on delete cascade,
  dealer_org_id  uuid references public.dealer_orgs(id) on delete set null,
  customer_name  text check (customer_name is null or char_length(customer_name) <= 100),
  note           text check (note is null or char_length(note) <= 300),
  product_ids    uuid[] not null check (cardinality(product_ids) between 1 and 12),
  created_at     timestamptz not null default now()
);
create index if not exists lookbook_shares_prepared_by_idx on public.lookbook_shares(prepared_by, created_at desc);
create index if not exists lookbook_shares_org_idx on public.lookbook_shares(dealer_org_id);

-- ---------------------------------------------------------------------
-- 3. log_dealer_enquiry(items): validates every line against the dealer's own catalogue, stores it and returns who to
--    message. p_items = [{"product_id": uuid, "variant_id": uuid|null, "qty": 1..999}] (anything else is ignored).
--    dealer_owner -> the firm's assigned salesperson; dealer_staff -> the firm's own login.
-- ---------------------------------------------------------------------
create or replace function public.log_dealer_enquiry(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.dealer_org_id();
  v_role    text := app.role()::text;
  v_target  text;
  v_to      uuid;
  v_name    text;
  v_phone   text;
  v_clean   jsonb := '[]'::jsonb;
  v_el      jsonb;
  v_prod    uuid;
  v_var     uuid;
  v_qty     int;
  v_sku     text;
  v_pname   text;
  v_colour  text;
  v_id      uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Add 1 to 20 products to the enquiry' using errcode = '22023';
  end if;

  for v_el in select value from jsonb_array_elements(p_items) loop
    begin
      v_prod := (v_el ->> 'product_id')::uuid;
      v_var  := nullif(v_el ->> 'variant_id', '')::uuid;
      v_qty  := (v_el ->> 'qty')::int;
    exception when others then
      raise exception 'An enquiry line is not valid' using errcode = '22023';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 999 then
      raise exception 'Quantity must be 1 to 999' using errcode = '22023';
    end if;

    v_sku := null;
    select p.sku_code, p.name into v_sku, v_pname from public.dealer_products p where p.id = v_prod;
    if v_sku is null then
      raise exception 'A product is not in your catalogue' using errcode = '22023';
    end if;
    v_colour := null;
    if v_var is not null then
      select v.color_name into v_colour from public.dealer_variants v where v.id = v_var and v.product_id = v_prod;
      if not found then
        raise exception 'A colour is not in your catalogue' using errcode = '22023';
      end if;
    end if;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'product_id', v_prod, 'variant_id', v_var, 'sku', v_sku, 'name', v_pname, 'colour', v_colour, 'qty', v_qty));
  end loop;

  if v_role = 'dealer_owner' then
    v_target := 'SALESPERSON';
    select s.id, s.full_name, s.phone into v_to, v_name, v_phone
      from public.dealer_orgs o
      join public.profiles s on s.id = o.salesperson_id and s.is_active
     where o.id = v_org;
    if v_to is null or v_phone is null then
      raise exception 'No salesperson with a phone number is assigned to your firm yet' using errcode = '22023';
    end if;
  else
    v_target := 'DEALER_OWNER';
    select p.id, p.full_name, p.phone into v_to, v_name, v_phone
      from public.profiles p
     where p.dealer_org_id = v_org and p.role::text = 'dealer_owner' and p.is_active and p.approval_status::text = 'APPROVED'
     order by p.created_at
     limit 1;
    if v_to is null or v_phone is null then
      raise exception 'Your firm''s owner has no phone number on file' using errcode = '22023';
    end if;
  end if;

  insert into public.dealer_enquiries (dealer_org_id, sent_by, target, recipient_id, items, item_count)
  values (v_org, auth.uid(), v_target, v_to, v_clean, jsonb_array_length(v_clean))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'target', v_target, 'name', v_name, 'phone', v_phone, 'items', v_clean);
end $$;

-- ---------------------------------------------------------------------
-- 4. log_lookbook_share(product ids, customer, note): numbers the PDF. Staff with view_catalogue, or a dealer login.
-- ---------------------------------------------------------------------
create or replace function public.log_lookbook_share(p_product_ids uuid[], p_customer text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.dealer_org_id();
  v_role  text := app.role()::text;
  v_year  int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_n     int;
  v_ref   text;
begin
  if v_role is null or (v_org is null and not coalesce(app.has_permission('view_catalogue'), false)) then
    raise exception 'You cannot prepare a lookbook' using errcode = '42501';
  end if;
  if v_role in ('dealer_owner','dealer_staff') and v_org is null then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if p_product_ids is null or cardinality(p_product_ids) not between 1 and 12 then
    raise exception 'Pick 1 to 12 products' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('LB', v_year);
  v_ref := 'LB-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.lookbook_shares (ref, prepared_by, dealer_org_id, customer_name, note, product_ids)
  values (v_ref, auth.uid(), v_org, nullif(left(trim(coalesce(p_customer, '')), 100), ''),
          nullif(left(trim(coalesce(p_note, '')), 300), ''), p_product_ids);

  return jsonb_build_object('ref', v_ref);
end $$;
-- <<< 032:schema

-- >>> 033:schema
-- ---------------------------------------------------------------------
-- 1. Complaints. Only what the dealer may see lives here.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_complaints (
  id               uuid primary key default gen_random_uuid(),
  token_no         text not null unique,
  dealer_org_id    uuid not null references public.dealer_orgs(id) on delete cascade,
  raised_by        uuid not null references public.profiles(id) on delete cascade,
  product_id       uuid references public.products(id) on delete set null,
  variant_id       uuid references public.product_variants(id) on delete set null,
  product_text     text check (product_text is null or char_length(product_text) <= 200),
  description      text check (description is null or char_length(description) <= 2000),
  voice_path       text check (voice_path is null or char_length(voice_path) <= 300),
  photos           text[] not null default '{}' check (cardinality(photos) <= 3),
  status           text not null default 'REGISTERED'
                   check (status in ('REGISTERED','AWAITING_INSPECTION','INSPECTED','APPROVED','REJECTED','PICKED_UP','CLOSED')),
  decision         text check (decision is null or decision in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE')),
  dealer_message   text check (dealer_message is null or char_length(dealer_message) <= 500),
  pickup_token     text unique check (pickup_token is null or pickup_token ~ '^[0-9a-f]{48}$'),
  picked_up_at     timestamptz,
  picked_up_by     uuid references public.profiles(id) on delete set null,
  collector_name   text,
  pickup_photo_path text check (pickup_photo_path is null or char_length(pickup_photo_path) <= 300),
  acknowledged_at  timestamptz,
  decided_at       timestamptz,
  closed_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (description is not null or voice_path is not null)
);
create index if not exists dealer_complaints_org_idx on public.dealer_complaints(dealer_org_id, created_at desc);
create index if not exists dealer_complaints_raised_by_idx on public.dealer_complaints(raised_by);
create index if not exists dealer_complaints_status_idx on public.dealer_complaints(status);
create index if not exists dealer_complaints_product_idx on public.dealer_complaints(product_id);
create index if not exists dealer_complaints_variant_idx on public.dealer_complaints(variant_id);
create index if not exists dealer_complaints_picked_up_by_idx on public.dealer_complaints(picked_up_by);

-- ---------------------------------------------------------------------
-- 2. Inspection reports: internal only.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_inspections (
  id             uuid primary key default gen_random_uuid(),
  complaint_id   uuid not null unique references public.dealer_complaints(id) on delete cascade,
  inspector_id   uuid not null references public.profiles(id) on delete cascade,
  recommendation text not null check (recommendation in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE','REJECT')),
  notes          text check (notes is null or char_length(notes) <= 2000),
  photos         text[] not null default '{}' check (cardinality(photos) <= 3),
  created_at     timestamptz not null default now()
);
create index if not exists complaint_inspections_inspector_idx on public.complaint_inspections(inspector_id);

-- ---------------------------------------------------------------------
-- 3. Who may work a complaint: approvers, or the firm's own salesperson.
-- ---------------------------------------------------------------------
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;

-- Media access: the uploader's own folder; a complaint's files for the firm's owner (or the raiser), the salesperson and
-- approvers; an inspection's photos for the salesperson and approvers only (never a dealer).
create or replace function app.can_read_complaint_media(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.session_ok() and (
      (storage.foldername(p_name))[2] = auth.uid()::text
      or exists (
        select 1 from public.dealer_complaints c
         where (c.voice_path = p_name or p_name = any (c.photos) or c.pickup_photo_path = p_name)
           and (
             (c.dealer_org_id = app.dealer_org_id()
                and (app.role()::text = 'dealer_owner' or c.raised_by = auth.uid()))
             or app.can_work_complaint(c.dealer_org_id)
           ))
      or exists (
        select 1 from public.complaint_inspections i
          join public.dealer_complaints c on c.id = i.complaint_id
         where p_name = any (i.photos) and app.can_work_complaint(c.dealer_org_id))
    ), false)
$$;

-- ---------------------------------------------------------------------
-- 4. Dealer: register a complaint.
-- ---------------------------------------------------------------------
create or replace function public.dealer_submit_complaint(
  p_product_id uuid, p_variant_id uuid, p_product_text text, p_description text, p_voice_path text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.dealer_org_id();
  v_role  text := app.role()::text;
  v_uid   uuid := auth.uid();
  v_year  int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_desc  text := nullif(left(trim(coalesce(p_description, '')), 2000), '');
  v_text  text := nullif(left(trim(coalesce(p_product_text, '')), 200), '');
  v_photos text[] := coalesce(p_photos, '{}');
  v_path  text;
  v_n     int;
  v_no    text;
  v_id    uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if v_desc is null and p_voice_path is null then
    raise exception 'Describe the problem in words or record a voice note' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  if p_voice_path is not null and p_voice_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.(m4a|webm)$') then
    raise exception 'The voice note is not valid' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from public.dealer_complaints
       where dealer_org_id = v_org and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many complaints today. Call your INDFURN salesperson.' using errcode = '22023';
  end if;

  if p_product_id is not null then
    if not exists (select 1 from public.dealer_products p where p.id = p_product_id) then
      raise exception 'That product is not in your catalogue. Type its name instead.' using errcode = '22023';
    end if;
    if p_variant_id is not null and not exists (
         select 1 from public.dealer_variants v where v.id = p_variant_id and v.product_id = p_product_id) then
      raise exception 'That colour is not in your catalogue' using errcode = '22023';
    end if;
  elsif p_variant_id is not null then
    raise exception 'Pick the product first' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('CMP', v_year);
  v_no := 'CMP-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.dealer_complaints (token_no, dealer_org_id, raised_by, product_id, variant_id, product_text,
                                        description, voice_path, photos)
  values (v_no, v_org, v_uid, p_product_id, p_variant_id, v_text, v_desc, p_voice_path, v_photos)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token_no', v_no);
end $$;

-- ---------------------------------------------------------------------
-- 5. Salesperson / approver: acknowledge, then inspect.
-- ---------------------------------------------------------------------
create or replace function public.sales_acknowledge_complaint(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'AWAITING_INSPECTION', acknowledged_at = now(), updated_at = now()
   where id = p_id and status = 'REGISTERED';
  if not found then
    raise exception 'This complaint is already being worked' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'AWAITING_INSPECTION');
end $$;

create or replace function public.sales_submit_inspection(
  p_id uuid, p_recommendation text, p_notes text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_uid    uuid := auth.uid();
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  if p_recommendation is null or p_recommendation not in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE','REJECT') then
    raise exception 'Pick a recommendation' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^inspections/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;

  update public.dealer_complaints
     set status = 'INSPECTED', updated_at = now(), acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and status in ('REGISTERED','AWAITING_INSPECTION');
  if not found then
    raise exception 'This complaint was already inspected' using errcode = '22023';
  end if;

  insert into public.complaint_inspections (complaint_id, inspector_id, recommendation, notes, photos)
  values (p_id, v_uid, p_recommendation, nullif(left(trim(coalesce(p_notes, '')), 2000), ''), v_photos)
  on conflict (complaint_id) do update
    set inspector_id = excluded.inspector_id, recommendation = excluded.recommendation,
        notes = excluded.notes, photos = excluded.photos;

  return jsonb_build_object('id', p_id, 'status', 'INSPECTED');
end $$;

-- ---------------------------------------------------------------------
-- 6. Office (approvers): decide, then close. p_outcome = 'APPROVE' | 'REJECT'.
--    RETURN / REPLACEMENT / SERVICE mint a single-use 48-hex pickup token. CREDIT_NOTE has no pickup.
-- ---------------------------------------------------------------------
create or replace function public.office_decide_complaint(p_id uuid, p_outcome text, p_decision text, p_message text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_msg   text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_token text;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can decide' using errcode = '42501';
  end if;
  if p_outcome = 'REJECT' then
    update public.dealer_complaints
       set status = 'REJECTED', decision = null, dealer_message = v_msg, pickup_token = null,
           decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  elsif p_outcome = 'APPROVE' then
    if p_decision is null or p_decision not in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE') then
      raise exception 'Pick a decision' using errcode = '22023';
    end if;
    if p_decision <> 'CREDIT_NOTE' then
      v_token := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48);
    end if;
    update public.dealer_complaints
       set status = 'APPROVED', decision = p_decision, dealer_message = v_msg, pickup_token = v_token,
           decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  else
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  if not found then
    raise exception 'Only an inspected complaint can be decided' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', case when p_outcome = 'REJECT' then 'REJECTED' else 'APPROVED' end);
end $$;

create or replace function public.office_close_complaint(p_id uuid, p_message text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can close' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null,
         dealer_message = coalesce(nullif(left(trim(coalesce(p_message, '')), 500), ''), dealer_message)
   where id = p_id
     and (status in ('REJECTED','PICKED_UP') or (status = 'APPROVED' and decision = 'CREDIT_NOTE'));
  if not found then
    raise exception 'This complaint cannot be closed yet' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'CLOSED');
end $$;

-- ---------------------------------------------------------------------
-- 7. Pickup: any active internal session, even a driver account with every switch off. Price-free by construction.
-- ---------------------------------------------------------------------
create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  select c.token_no, c.decision, c.status, c.picked_up_at, o.shop_name,
         coalesce(p.name, c.product_text) as item
    into v_row
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.pickup_token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object('token_no', v_row.token_no, 'firm', v_row.shop_name, 'decision', v_row.decision,
                            'item', v_row.item, 'status', v_row.status, 'picked_up_at', v_row.picked_up_at);
end $$;

create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_no   text;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where pickup_token = p_token and status = 'APPROVED' and picked_up_at is null
  returning token_no into v_no;
  if v_no is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;
  return jsonb_build_object('token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- ---------------------------------------------------------------------
-- 8. Internal reads (the join to the firm and the inspection lives here; no dealer policy can reach it).
--    p_scope: 'open' (not CLOSED) | 'closed'. Salesperson: own dealers. Approvers: all.
-- ---------------------------------------------------------------------
create or replace function public.list_complaints_internal(p_scope text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.dealer_org_id, o.shop_name as firm, o.dealer_code,
           coalesce(p.name, c.product_text) as item
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.products p on p.id = c.product_id
     where app.can_work_complaint(c.dealer_org_id)
       and ((p_scope = 'closed' and c.status = 'CLOSED') or (p_scope <> 'closed' and c.status <> 'CLOSED'))
     order by c.created_at desc
     limit 200
  ) t;
  return v_rows;
end $$;

create or replace function public.get_complaint_internal(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_org  uuid;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    return null;
  end if;
  select to_jsonb(t) into v_row from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.description, c.voice_path, c.photos,
           c.product_id, c.variant_id, c.product_text, c.dealer_message, c.picked_up_at, c.collector_name,
           c.pickup_photo_path, c.dealer_org_id, o.shop_name as firm, o.dealer_code, o.mobile as firm_mobile,
           pr.full_name as raised_by_name, p.name as product_name, p.sku_code as product_sku,
           (select to_jsonb(i) from (
               select ci.recommendation, ci.notes, ci.photos, ci.created_at, ip.full_name as inspector_name
                 from public.complaint_inspections ci
                 left join public.profiles ip on ip.id = ci.inspector_id
                where ci.complaint_id = c.id) i) as inspection
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.profiles pr on pr.id = c.raised_by
      left join public.products p on p.id = c.product_id
     where c.id = p_id
  ) t;
  return v_row;
end $$;

-- Queue numbers for the Pending tab and the Home badge.
create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP') or (c.status = 'APPROVED' and c.decision = 'CREDIT_NOTE')) else 0 end);
end $$;
-- <<< 033:schema

-- >>> 034:schema
-- ---------------------------------------------------------------------
-- SEC-01. Only sessions the app admitted count, in every mode. (The device comparison itself still happens only
-- while the lock is enforced: my_device_status.)
-- ---------------------------------------------------------------------
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
$$;

-- 029 body plus: an account that still has to replace a temporary password holds no role yet.
create or replace function app.role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and not p.must_change_password
    and app.session_ok()
$$;

-- 029 body plus the same rule.
create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions) -> p_permission = 'true'::jsonb
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and not p.must_change_password
       and app.session_ok()
  ), false)
$$;

-- ---------------------------------------------------------------------
-- SEC-02. The ways to the private profile columns. Each returns whole profile rows (PostgREST can then select,
-- filter and order them), and each decides the rows itself.
-- ---------------------------------------------------------------------
-- The signed-in person's own row, whatever its state (the app decides what an inactive or flagged account may do).
create or replace function public.my_profile() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.id = (select auth.uid()) and (select app.session_ok())
$$;

-- Full rows for the people a caller manages: their own, the owner's view of everyone, a manager's direct team.
create or replace function public.staff_profiles() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where (select app.session_ok())
     and (
       p.id = (select auth.uid())
       or (select app.is_admin())
       or ((select app.is_manager()) and (select app.has_permission('manage_team'))
           and p.manager_id = (select auth.uid()) and app.is_team_role(p.role::text))
     )
$$;

-- Who can be a customer's salesperson: active sales staff, and managers who handle customers. Names only.
create or replace function public.list_sales_executives() returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name
    from public.profiles p
   where (select app.is_internal())
     and p.is_active and p.approval_status = 'APPROVED'
     and (p.role::text = 'sales_staff'
          or (p.role::text = 'manager'
              and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb))
   order by p.full_name
$$;

-- ---------------------------------------------------------------------
-- SEC-03. Is this complaint-media file part of a registered complaint or inspection?
-- ---------------------------------------------------------------------
create or replace function app.complaint_media_referenced(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_complaints c
                  where c.voice_path = p_name or c.pickup_photo_path = p_name or p_name = any (c.photos))
      or exists (select 1 from public.complaint_inspections i where p_name = any (i.photos))
$$;

-- ---------------------------------------------------------------------
-- SEC-04. Failures of one account from one address (service role only, like auth_fail_count).
-- ---------------------------------------------------------------------
create or replace function public.auth_fail_count_ip(p_key text, p_ip text, p_window_seconds int default 900) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.auth_attempts a
   where a.key = p_key and a.ip is not distinct from p_ip
     and a.created_at > now() - make_interval(secs => p_window_seconds)
$$;
-- <<< 034:schema

-- >>> 035:schema
-- ---------------------------------------------------------------------
-- Visit RPCs: the brand chosen for the visit is the brand stored, for every segment.
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(
  p_customer jsonb,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
  v_segment  public.customer_segment;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  v_segment := (p_customer->>'segment')::public.customer_segment;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by, profile_complete)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    v_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    p_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid(),
    coalesce((p_customer->>'profile_complete')::boolean, true))
  returning id into v_customer;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (v_customer, auth.uid(), p_brand, p_channel)
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

create or replace function public.start_customer_visit(
  p_customer uuid,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_visit uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = p_brand
   where id = p_customer;
  if not found then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (p_customer, auth.uid(), p_brand, p_channel)
  returning id into v_visit;
  return v_visit;
end $$;
-- <<< 035:schema

-- >>> 036:schema
-- ---------------------------------------------------------------------
-- 1. Ceilings. Digital Marketing may now hold view_mrp (off by default, the owner's switch), and still never dealer
--    price, customers, orders, product pricing or team. TS twin: effectivePermissions() in src/lib/auth/permissions.ts.
-- ---------------------------------------------------------------------
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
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
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- A Digital Marketing login: marketing_staff with at least one switch on. With every switch off it is the driver account
-- (return pickup only), which keeps pickup. TS twin: isDigitalMarketing().
create or replace function app.is_digital_marketing() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.role::text = 'marketing_staff'
       and exists (select 1 from jsonb_each(app.effective_permissions(p.role::text, p.department, p.permissions)) e
                    where e.value = 'true'::jsonb)
      from public.profiles p
     where p.id = (select auth.uid())
  ), false)
$$;

-- ---------------------------------------------------------------------
-- 2. Profile write guard: the 031 body plus the owner-only "Show MRP" rule.
-- ---------------------------------------------------------------------
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- ---------------------------------------------------------------------
-- 3. Dealer complaints and return pickup: closed to Digital Marketing (a former salesperson included).
-- ---------------------------------------------------------------------
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and not app.is_digital_marketing() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;

create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  select c.token_no, c.decision, c.status, c.picked_up_at, o.shop_name,
         coalesce(p.name, c.product_text) as item
    into v_row
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.pickup_token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object('token_no', v_row.token_no, 'firm', v_row.shop_name, 'decision', v_row.decision,
                            'item', v_row.item, 'status', v_row.status, 'picked_up_at', v_row.picked_up_at);
end $$;

create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_no   text;
begin
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where pickup_token = p_token and status = 'APPROVED' and picked_up_at is null
  returning token_no into v_no;
  if v_no is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;
  return jsonb_build_object('token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- ---------------------------------------------------------------------
-- 4. Media editing: search tags and colour names, still without any write policy on the product tables and without a
--    single price in or out.
-- ---------------------------------------------------------------------
create or replace function public.update_product_details(p_product_id uuid, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit product details' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_details);
  if (p_details - array['name','brand','categories','description','specs','tags']) <> '{}'::jsonb then
    raise exception 'Only name, brand, categories, tags, description and specifications can be changed here' using errcode = '42501';
  end if;
  if p_details ? 'tags' then
    if coalesce(jsonb_typeof(p_details->'tags'), '') <> 'array' then
      raise exception 'Tags are not in the expected form' using errcode = '22023';
    end if;
    if jsonb_array_length(p_details->'tags') > 20
       or exists (select 1 from jsonb_array_elements(p_details->'tags') t
                   where jsonb_typeof(t) <> 'string' or length(btrim(t #>> '{}')) not between 1 and 40
                      or (t #>> '{}') like '%₹%') then
      raise exception 'Use at most 20 short tags, without prices' using errcode = '22023';
    end if;
  end if;
  update public.products set
    name        = btrim(p_details->>'name'),
    brand       = (p_details->>'brand')::public.brand_pool,
    categories  = array(select jsonb_array_elements_text(p_details->'categories')),
    description = nullif(btrim(coalesce(p_details->>'description', '')), ''),
    specs       = coalesce(p_details->'specs', '{}'::jsonb),
    tags        = case when p_details ? 'tags' then array(select jsonb_array_elements_text(p_details->'tags')) else tags end
   where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.get_product_for_media(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'pieces_per_set', p.pieces_per_set,
             'description', p.description, 'specs', p.specs,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p where p.id = p_product_id
  );
end $$;

create or replace function public.update_variant_details(p_variant_id uuid, p_color_name text, p_color_hex text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit colours' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_color_name, ''))) not between 1 and 60 then
    raise exception 'Enter each colour name' using errcode = '22023';
  end if;
  if coalesce(p_color_hex, '') !~ '^(#[0-9A-Fa-f]{6})?$' then
    raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
  end if;
  update public.product_variants
     set color_name = btrim(p_color_name), color_hex = nullif(p_color_hex, '')
   where id = p_variant_id;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
end $$;

-- A new colour starts at the product's own price (delta 0); whoever manages prices can change that.
create or replace function public.add_product_colour(p_product_id uuid, p_variant_sku text, p_color_name text, p_color_hex text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sku text := upper(btrim(coalesce(p_variant_sku, '')));
  v_id  uuid;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to add colours' using errcode = '42501';
  end if;
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
    raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_color_name, ''))) not between 1 and 60 then
    raise exception 'Enter each colour name' using errcode = '22023';
  end if;
  if coalesce(p_color_hex, '') !~ '^(#[0-9A-Fa-f]{6})?$' then
    raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
  end if;
  -- one colour change at a time per product (count and main-colour checks below)
  perform 1 from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.product_variants x where x.product_id = p_product_id) >= 30 then
    raise exception 'A product holds at most 30 colours' using errcode = '22023';
  end if;
  if exists (select 1 from public.product_variants x where x.variant_sku = v_sku) then
    raise exception 'Colour SKU % is already used', v_sku using errcode = '23505';
  end if;
  insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
  values (p_product_id, v_sku, btrim(p_color_name), nullif(p_color_hex, ''), 0, '{}',
          not exists (select 1 from public.product_variants x where x.product_id = p_product_id and x.is_hero), true)
  returning id into v_id;
  return v_id;
end $$;
-- <<< 036:schema

-- >>> 037:schema
-- ---------------------------------------------------------------------
-- 1. Columns, one-time cleanup of older rows, then the rule itself: one open visit per customer.
-- ---------------------------------------------------------------------
alter table public.customer_visits add column if not exists ended_at timestamptz;
alter table public.customer_visits add column if not exists active_session_id uuid;

-- Before this file nothing ever ended a visit. Older than 12 hours, or not the newest open one for its customer: ended.
update public.customer_visits v
   set ended_at = least(now(), v.visited_at + interval '12 hours')
 where v.ended_at is null
   and (v.visited_at <= now() - interval '12 hours'
        or exists (select 1 from public.customer_visits n
                    where n.customer_id = v.customer_id and n.ended_at is null
                      and (n.visited_at, n.id) > (v.visited_at, v.id)));

create unique index if not exists customer_visits_one_open_per_customer
  on public.customer_visits (customer_id) where ended_at is null;
create index if not exists customer_visits_open_session_idx
  on public.customer_visits (active_session_id) where ended_at is null;

-- ---------------------------------------------------------------------
-- 2. Does this visit still hold its customer? active_session_id is null between a handover and the receiver's "Continue"
--    (and on rows opened before this file): the handler may claim it from any one device.
-- ---------------------------------------------------------------------
create or replace function app.visit_is_live(p_visit public.customer_visits) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_visit.ended_at is null
     and p_visit.visited_at > now() - interval '12 hours'
     and exists (select 1 from public.profiles p where p.id = p_visit.handled_by and p.is_active)
     and (p_visit.active_session_id is null
          or exists (select 1 from public.auth_device_sessions s
                      where s.session_id = p_visit.active_session_id and s.profile_id = p_visit.handled_by
                        -- Signed in again on the same device without signing out: the older session is gone for good.
                        and not exists (select 1 from public.auth_device_sessions n
                                         where n.profile_id = s.profile_id and n.device_id = s.device_id
                                           and n.created_at > s.created_at)))
$$;

-- A device attends one customer at a time: end this session's other open visits (all of them when p_keep_customer is null).
create or replace function app.end_session_visits(p_keep_customer uuid) returns void
language sql security definer set search_path = '' as $$
  update public.customer_visits v
     set ended_at = now()
   where v.ended_at is null
     and v.handled_by = auth.uid()
     and v.active_session_id = app.current_session_id()
     and v.customer_id is distinct from p_keep_customer
$$;

-- Refuses when someone else, or the caller's other device, holds this customer's visit. No signed-in user (SQL editor,
-- service role) is never blocked.
create or replace function app.assert_customer_free(p_customer uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_own  boolean;
begin
  if auth.uid() is null or p_customer is null then
    return;
  end if;
  select p.full_name, v.handled_by = auth.uid() into v_name, v_own
    from public.customer_visits v
    join public.profiles p on p.id = v.handled_by
   where v.customer_id = p_customer and v.ended_at is null and app.visit_is_live(v)
     and (v.handled_by is distinct from auth.uid()
          or (v.active_session_id is not null and v.active_session_id is distinct from app.current_session_id()));
  if not found then
    return;
  end if;
  if v_own then
    raise exception 'You already have this customer open on another device. Close it there first.' using errcode = 'P0001';
  end if;
  raise exception 'This customer is currently with %. Ask them to hand over first.', v_name using errcode = 'P0001';
end $$;

-- ---------------------------------------------------------------------
-- 3. Drafts and quotations follow the lock, whatever route the write takes.
-- ---------------------------------------------------------------------
create or replace function app.guard_order_visit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.assert_customer_free(new.customer_id);
  return new;
end $$;

create or replace function app.guard_item_visit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_order    uuid;
  v_customer uuid;
begin
  if tg_op = 'DELETE' then
    v_order := old.order_id;
  else
    v_order := new.order_id;
  end if;
  select o.customer_id into v_customer from public.orders_quotes o where o.id = v_order;
  perform app.assert_customer_free(v_customer);
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists orders_visit_lock on public.orders_quotes;
create trigger orders_visit_lock
  before insert or update of status, notes, gst_type, pricing_tier, subtotal, item_discount_total, gst_amount, grand_total
  on public.orders_quotes for each row execute function app.guard_order_visit();

-- Column-scoped on purpose: deleting a colour clears order_items.variant_id by foreign key, which must not be refused.
drop trigger if exists order_items_visit_lock on public.order_items;
create trigger order_items_visit_lock
  before insert or delete or update of requested_qty, discount_type, discount_value, base_unit_price, net_unit_price, line_total
  on public.order_items for each row execute function app.guard_item_visit();

-- ---------------------------------------------------------------------
-- 4. Visit functions. 035 bodies plus the lock; SECURITY DEFINER because sessions no longer write these columns, so each
--    one checks the caller itself (app.can_manage_customers includes app.session_ok).
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(
  p_customer jsonb,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
  v_segment  public.customer_segment;
begin
  if not app.can_manage_customers() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  v_segment := (p_customer->>'segment')::public.customer_segment;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by, profile_complete)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    v_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    p_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid(),
    coalesce((p_customer->>'profile_complete')::boolean, true))
  returning id into v_customer;

  perform app.end_session_visits(v_customer);

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel, active_session_id)
  values (v_customer, auth.uid(), p_brand, p_channel, app.current_session_id())
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

-- Returns the new visit, or the caller's own open one on this session (no second row, no extra visit count).
create or replace function public.start_customer_visit(
  p_customer uuid,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
  v_open    public.customer_visits%rowtype;
  v_visit   uuid;
begin
  if not app.can_manage_customers() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  -- One start at a time per customer: a second one waits here, then sees the first one's visit.
  perform 1 from public.customers c where c.id = p_customer for no key update;
  if not found then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  update public.customer_visits v
     set ended_at = now()
   where v.customer_id = p_customer and v.ended_at is null and not app.visit_is_live(v);

  select * into v_open from public.customer_visits v where v.customer_id = p_customer and v.ended_at is null for update;
  if found then
    if v_open.handled_by is distinct from auth.uid() then
      raise exception 'CUSTOMER_LOCKED:%', (select p.full_name from public.profiles p where p.id = v_open.handled_by)
        using errcode = 'P0001';
    end if;
    if v_open.active_session_id is not null and v_open.active_session_id is distinct from v_session then
      raise exception 'CUSTOMER_LOCKED_OTHER_DEVICE:You already have this customer open on another device. Close it there first.'
        using errcode = 'P0001';
    end if;
    perform app.end_session_visits(p_customer);
    update public.customer_visits set active_session_id = v_session where id = v_open.id;
    return v_open.id;
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = p_brand
   where id = p_customer;

  perform app.end_session_visits(p_customer);

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel, active_session_id)
  values (p_customer, auth.uid(), p_brand, p_channel, v_session)
  returning id into v_visit;
  return v_visit;
end $$;

-- 011 checks, plus: the visit must still be live, and the giver's device lets go at once (active_session_id = null).
create or replace function public.handover_customer_visit(p_visit uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_visit public.customer_visits%rowtype;
begin
  if v_uid is null or not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select * into v_visit from public.customer_visits v where v.id = p_visit for update;
  if not found then
    raise exception 'Visit not found' using errcode = 'P0002';
  end if;
  if (v_visit.handled_by is distinct from v_uid and not app.is_admin()) or p_to is not distinct from v_uid then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p
     where p.id = p_to
       and p.is_active and p.approval_status = 'APPROVED'
       and app.is_internal_role(p.role::text)
       and app.effective_permissions(p.role::text, p.department, p.permissions) ->> 'manage_customers' = 'true'
  ) then
    raise exception 'That colleague cannot attend customers' using errcode = 'P0001';
  end if;
  if not app.visit_is_live(v_visit) then
    raise exception 'This visit has ended' using errcode = 'P0001';
  end if;

  update public.customer_visits
     set handled_by = p_to, handed_over_from = v_uid, handed_over_at = now(), active_session_id = null
   where id = p_visit;
end $$;

-- The receiver's "Continue": claims the visit for this session.
create or replace function public.resume_handed_visit(p_visit uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
  v_visit   public.customer_visits%rowtype;
begin
  if not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select * into v_visit from public.customer_visits v where v.id = p_visit for update;
  if not found or v_visit.handled_by is distinct from auth.uid() then
    raise exception 'That visit is no longer yours' using errcode = 'P0001';
  end if;
  if not app.visit_is_live(v_visit) then
    raise exception 'This visit has ended' using errcode = 'P0001';
  end if;
  if v_visit.active_session_id is not null and v_visit.active_session_id is distinct from v_session then
    raise exception 'CUSTOMER_LOCKED_OTHER_DEVICE:You already have this customer open on another device. Close it there first.'
      using errcode = 'P0001';
  end if;

  perform app.end_session_visits(v_visit.customer_id);
  update public.customer_visits set active_session_id = v_session where id = p_visit;
end $$;

-- Close session. The handler from any of their devices; the owner, or a manager who runs a team and attends customers,
-- as the emergency release. Closing a closed visit does nothing.
create or replace function public.close_customer_visit(p_visit uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_handler uuid;
begin
  if auth.uid() is null or not app.session_ok() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select v.handled_by into v_handler from public.customer_visits v where v.id = p_visit for update;
  if not found then
    raise exception 'Visit not found' using errcode = 'P0002';
  end if;
  if v_handler is distinct from auth.uid()
     and not app.is_admin()
     and not (app.is_manager() and app.has_permission('manage_team') and app.can_manage_customers()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  update public.customer_visits set ended_at = now() where id = p_visit and ended_at is null;
end $$;

-- Sign out and lock: whatever this session still holds is released.
create or replace function public.release_session_visits() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.session_ok() then
    return;
  end if;
  perform app.end_session_visits(null);
end $$;

-- For the screens: only the visits that would block THIS caller on this device. own = their own, on another device.
create or replace function public.customer_visit_locks(p_customers uuid[])
returns table (customer_id uuid, visit_id uuid, handler_name text, own boolean)
language sql stable security definer set search_path = '' as $$
  select v.customer_id, v.id, p.full_name, v.handled_by = auth.uid()
    from public.customer_visits v
    join public.profiles p on p.id = v.handled_by
   where v.customer_id = any (p_customers[1:200])
     and v.ended_at is null
     and (app.can_manage_customers() or app.can_work_orders())
     and app.visit_is_live(v)
     and (v.handled_by is distinct from auth.uid()
          or (v.active_session_id is not null and v.active_session_id is distinct from app.current_session_id()))
$$;
-- <<< 037:schema

-- >>> 038:schema
-- ---------------------------------------------------------------------
-- 1. Firm branding, and the team photos table (RLS on and NO policies: only the functions below read or write it).
-- ---------------------------------------------------------------------
alter table public.dealer_orgs add column if not exists logo_path text;
alter table public.dealer_orgs add column if not exists city      text;
alter table public.dealer_orgs add column if not exists address   text;

alter table public.dealer_orgs drop constraint if exists dealer_orgs_branding_check;
alter table public.dealer_orgs add constraint dealer_orgs_branding_check check (
  (logo_path is null or starts_with(logo_path, 'dealer-logos/' || id::text || '/'))
  and (city is null or length(city) <= 80)
  and (address is null or length(address) <= 300)
);

create table if not exists public.dealer_staff_photos (
  profile_id    uuid primary key references public.profiles(id) on delete cascade,
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  avatar_path   text,
  updated_at    timestamptz not null default now()
);
create index if not exists dealer_staff_photos_org_idx on public.dealer_staff_photos(dealer_org_id);

-- ---------------------------------------------------------------------
-- 2. Who may do what with these files
-- ---------------------------------------------------------------------
-- Media rights (which manage_products includes) or the owner. Never a dealer.
create or replace function app.can_brand_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_internal() and (app.is_admin() or app.can_manage_media()), false)
$$;

-- The second folder of a logo path must be a firm that is open for branding.
create or replace function app.dealer_logo_folder(p_org text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_orgs o
                  where o.id::text = p_org and o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED'))
$$;

-- A team photo: the signed-in firm's own folder, for one of its team logins, by the firm's login or that person.
-- app.dealer_org_id() is null without a registered session, an approved login and an ACTIVE firm.
create or replace function app.can_edit_dealer_photo(p_org text, p_profile text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_org = app.dealer_org_id()::text
    and (app.role()::text = 'dealer_owner' or p_profile = (select auth.uid())::text)
    and exists (select 1 from public.profiles p
                 where p.id::text = p_profile and p.dealer_org_id::text = p_org
                   and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED'),
    false)
$$;

-- ---------------------------------------------------------------------
-- 3. Dealer logos for INDFURN media people
-- ---------------------------------------------------------------------
-- Branding fields only. Add nothing here without checking that Digital Marketing may see it.
create or replace function public.marketing_list_dealer_firms() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_brand_dealers() then
    raise exception 'You cannot manage dealer logos' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'dealer_code', o.dealer_code, 'name', o.shop_name, 'city', o.city, 'address', o.address,
             'logo_path', o.logo_path, 'status', o.status, 'allowed_brands', to_jsonb(o.allowed_brands),
             'created_at', o.created_at) order by o.shop_name), '[]'::jsonb)
      from public.dealer_orgs o
     where o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED'));
end $$;

-- Writes logo_path, city and address, nothing else. Returns the logo it replaced, so the app can delete that file.
create or replace function public.marketing_update_dealer_branding(
  p_org_id uuid, p_logo_path text, p_city text, p_address text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old     text;
  v_city    text := nullif(btrim(coalesce(p_city, '')), '');
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
begin
  if not app.can_brand_dealers() then
    raise exception 'You cannot manage dealer logos' using errcode = '42501';
  end if;
  select o.logo_path into v_old from public.dealer_orgs o
   where o.id = p_org_id and o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED') for update;
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  if p_logo_path is not null and p_logo_path !~ ('^dealer-logos/' || p_org_id::text || '/[0-9A-Za-z_-]+\.(webp|jpg|png)$') then
    raise exception 'That logo file is not valid' using errcode = '22023';
  end if;
  if length(v_city) > 80 or length(v_address) > 300 then
    raise exception 'Use at most 80 characters for the city and 300 for the address' using errcode = '22023';
  end if;
  update public.dealer_orgs set logo_path = p_logo_path, city = v_city, address = v_address where id = p_org_id;
  return v_old;
end $$;

-- ---------------------------------------------------------------------
-- 4. Team photos, by the firm itself. Returns the photo it replaced.
-- ---------------------------------------------------------------------
create or replace function public.dealer_update_staff_avatar(p_profile_id uuid, p_avatar_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.dealer_org_id();
  v_old text;
begin
  if v_org is null or not app.can_edit_dealer_photo(v_org::text, p_profile_id::text) then
    raise exception 'You cannot change that photo' using errcode = '42501';
  end if;
  if p_avatar_path is not null and p_avatar_path !~
       ('^dealer-staff-avatars/' || v_org::text || '/' || p_profile_id::text || '/[0-9A-Za-z_-]+\.(webp|jpg|png)$') then
    raise exception 'That photo is not valid' using errcode = '22023';
  end if;
  select s.avatar_path into v_old from public.dealer_staff_photos s where s.profile_id = p_profile_id for update;
  insert into public.dealer_staff_photos (profile_id, dealer_org_id, avatar_path, updated_at)
  values (p_profile_id, v_org, p_avatar_path, now())
  on conflict (profile_id) do update
     set avatar_path = excluded.avatar_path, dealer_org_id = excluded.dealer_org_id, updated_at = now();
  return v_old;
end $$;

-- ---------------------------------------------------------------------
-- 5. Team logins are approved by INDFURN
-- ---------------------------------------------------------------------
-- Kept so an older app gets words, not "function not found". Nobody can approve through it.
create or replace function public.dealer_decide_staff(p_profile uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Dealer staff approvals are handled by INDFURN' using errcode = '42501';
end $$;

create or replace function public.admin_decide_dealer_staff(p_profile_id uuid, p_decision text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_status text;
  v_seats  int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('APPROVE','REJECT') then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select p.dealer_org_id into v_org from public.profiles p
   where p.id = p_profile_id and p.role::text = 'dealer_staff';
  if v_org is null then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  -- The firm row is the lock the other seat checks take, so two approvals cannot both use the last seat.
  select o.status, o.max_sub_users into v_status, v_seats from public.dealer_orgs o where o.id = v_org for update;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id and p.approval_status::text = 'PENDING') then
    raise exception 'That request has already been decided' using errcode = 'P0001';
  end if;
  if p_decision = 'APPROVE' then
    if v_status is distinct from 'ACTIVE' then
      raise exception 'Resume this firm before approving its team' using errcode = 'P0001';
    end if;
    if app.dealer_seats_used(v_org, p_profile_id) >= v_seats then
      raise exception 'This dealer has no free team login' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('app.dealer_target', p_profile_id::text, true);
  if p_decision = 'APPROVE' then
    update public.profiles set approval_status = 'APPROVED', is_active = true, dealer_blocked = false where id = p_profile_id;
  else
    update public.profiles set approval_status = 'REJECTED', is_active = false where id = p_profile_id;
  end if;
  perform set_config('app.dealer_target', '', true);

  if p_decision = 'APPROVE' then
    -- No prices until the firm's login chooses otherwise; a choice it already made stays (still capped by the firm's own).
    insert into public.dealer_pricing (dealer_org_id, profile_id, policy, updated_by)
    values (v_org, p_profile_id, 'NO_PRICE', auth.uid())
    on conflict (profile_id) where profile_id is not null do nothing;
  else
    delete from public.auth_device_sessions s where s.profile_id = p_profile_id;
    update public.staff_devices set revoked_at = now()
     where profile_id = p_profile_id and kind = 'dealer' and revoked_at is null;
    update public.dealer_invites set revoked_at = now()
     where profile_id = p_profile_id and used_at is null and revoked_at is null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. The two dealer reads, now with the logo and photos. Bodies as in 030 / 031 otherwise.
-- ---------------------------------------------------------------------
-- avatar_url, firm_logo_path and avatar_path are Storage paths, signed by the app with the dealer's own session.
-- photo_folder is where that person's photo goes.
create or replace function public.my_dealer_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'me', jsonb_build_object('code', me.employee_code, 'full_name', me.full_name, 'mobile', me.phone, 'role', me.role,
                                    'terms_version', me.terms_version, 'terms_accepted_at', me.terms_accepted_at,
                                    'activated_at', me.activated_at,
                                    'avatar_url', (select s.avatar_path from public.dealer_staff_photos s where s.profile_id = me.id),
                                    'photo_folder', 'dealer-staff-avatars/' || o.id::text || '/' || me.id::text),
           'org', jsonb_build_object('dealer_code', o.dealer_code, 'firm', o.shop_name,
                                     'allowed_brands', to_jsonb(o.allowed_brands), 'max_sub_users', o.max_sub_users,
                                     'firm_logo_path', o.logo_path, 'firm_city', o.city, 'firm_address', o.address),
           'salesperson', (select jsonb_build_object('name', s.full_name, 'phone', s.phone)
                             from public.profiles s where s.id = o.salesperson_id and s.is_active))
    from public.profiles me
    join public.dealer_orgs o on o.id = me.dealer_org_id
   where me.id = auth.uid() and o.id = app.dealer_org_id()
$$;

create or replace function public.dealer_list_team() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_options text[];
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  -- Which options may be given, never the firm's own policy row or its markup.
  v_options := app.dealer_staff_options(coalesce(
    (select r.policy from public.dealer_pricing r where r.dealer_org_id = v_org and r.profile_id is null), 'NO_PRICE'));
  return jsonb_build_object(
    'options', to_jsonb(v_options),
    'max_sub_users', (select o.max_sub_users from public.dealer_orgs o where o.id = v_org),
    'seats_used', app.dealer_seats_used(v_org),
    'seats_requested', (select o.seats_requested from public.dealer_orgs o where o.id = v_org),
    'staff', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
               'approval_status', p.approval_status, 'is_active', p.is_active, 'blocked', p.dealer_blocked,
               'activated_at', p.activated_at,
               'avatar_path', (select f.avatar_path from public.dealer_staff_photos f where f.profile_id = p.id),
               'photo_folder', 'dealer-staff-avatars/' || v_org::text || '/' || p.id::text,
               'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at)
                            from public.staff_devices d
                           where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null),
               'policy', case when s.policy = any(v_options) then s.policy else 'NO_PRICE' end,
               'markup_pct', case when s.policy = any(v_options) then s.markup_pct end
             ) order by p.created_at), '[]'::jsonb)
        from public.profiles p
        left join public.dealer_pricing s on s.profile_id = p.id
       where p.dealer_org_id = v_org and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED'),
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object('name', i.contact_name, 'mobile', i.mobile, 'expires_at', i.expires_at)
                                order by i.created_at desc), '[]'::jsonb)
        from public.dealer_invites i
       where i.dealer_org_id = v_org and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null
         and i.expires_at > now() and i.failed_attempts < 5)
  );
end $$;
-- <<< 038:schema

-- >>> 039:schema
-- ---------------------------------------------------------------------
-- 1. Statuses
-- ---------------------------------------------------------------------
alter table public.products drop constraint if exists products_publish_status_check;
alter table public.products add constraint products_publish_status_check
  check (publish_status in ('PUBLISHED','PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED','PENDING_APPROVAL','REJECTED'));

-- ---------------------------------------------------------------------
-- 2. The hard lock
-- ---------------------------------------------------------------------
-- True for a signed-in caller who may not publish or price by themselves. Migrations and the service role (no user) are
-- not gated.
create or replace function app.needs_product_approval() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
     and not app.is_admin()
     and not app.has_permission('manage_products')
$$;

-- Runs last among the BEFORE triggers (the name sorts after them), so it judges the row as it will be stored.
create or replace function app.guard_product_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_skip text[] := array['updated_at','search_text','categories','tags'];
begin
  if not app.needs_product_approval() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.publish_status = 'PUBLISHED' then
      raise exception 'A live product can only be deleted by a Manager' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.publish_status = 'PUBLISHED' or new.is_active then
      raise exception 'A Manager has to approve this product before it goes live' using errcode = '42501';
    end if;
    return new;
  end if;

  if (new.publish_status = 'PUBLISHED' and old.publish_status <> 'PUBLISHED') or (new.is_active and not old.is_active) then
    raise exception 'A Manager has to approve this product before it goes live' using errcode = '42501';
  end if;

  if old.publish_status = 'PUBLISHED' then
    -- categories and tags are compared as sets: the normalise trigger may return them in another order
    if (to_jsonb(new) - v_skip) is distinct from (to_jsonb(old) - v_skip)
       or array(select u from unnest(new.categories) u order by u) is distinct from array(select u from unnest(old.categories) u order by u)
       or array(select u from unnest(new.tags) u order by u) is distinct from array(select u from unnest(old.tags) u order by u) then
      raise exception 'Changes to a live product need Manager approval. Send a change request.' using errcode = '42501';
    end if;
  elsif old.publish_status in ('PENDING_APPROVAL','REJECTED') then
    -- only submit_product_for_approval sets this flag, for the one product it is writing
    if coalesce(current_setting('app.product_submission', true), '') <> old.id::text then
      raise exception 'This product is waiting for a Manager. Edit and resubmit it instead.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists products_zz_approval_guard on public.products;
create trigger products_zz_approval_guard before insert or update or delete on public.products
  for each row execute function app.guard_product_approval();

create or replace function app.guard_variant_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  v_status  text;
begin
  if not app.needs_product_approval() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    v_product := old.product_id;
  else
    v_product := new.product_id;
  end if;
  if tg_op = 'UPDATE' then
    if new.product_id is distinct from old.product_id then
      raise exception 'A colour cannot move to another product' using errcode = '42501';
    end if;
  end if;
  select p.publish_status into v_status from public.products p where p.id = v_product;

  if v_status = 'PUBLISHED' then
    if tg_op = 'DELETE' then
      raise exception 'A colour of a live product can only be removed by a Manager' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      if new.price_delta <> 0 then
        raise exception 'A new colour starts at the product price. Ask a Manager to change it.' using errcode = '42501';
      end if;
    elsif new.price_delta is distinct from old.price_delta
          or new.variant_sku is distinct from old.variant_sku
          or new.is_active is distinct from old.is_active then
      raise exception 'Changes to a live product need Manager approval. Send a change request.' using errcode = '42501';
    end if;
  elsif v_status in ('PENDING_APPROVAL','REJECTED') then
    if coalesce(current_setting('app.product_submission', true), '') <> v_product::text then
      raise exception 'This product is waiting for a Manager. Edit and resubmit it instead.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists product_variants_zz_approval_guard on public.product_variants;
create trigger product_variants_zz_approval_guard before insert or update or delete on public.product_variants
  for each row execute function app.guard_variant_approval();

-- ---------------------------------------------------------------------
-- 3. Change requests for live products (writes only through the functions below)
-- ---------------------------------------------------------------------
create table if not exists public.product_update_requests (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references public.products(id) on delete cascade,
  proposed_changes jsonb not null check (jsonb_typeof(proposed_changes) = 'object'),
  note             text check (note is null or length(note) <= 500),
  status           text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  submitted_by     uuid references public.profiles(id) on delete set null,
  reviewed_by      uuid references public.profiles(id) on delete set null,
  review_note      text check (review_note is null or length(review_note) <= 500),
  created_at       timestamptz not null default now(),
  reviewed_at      timestamptz
);
create unique index if not exists product_update_requests_one_pending
  on public.product_update_requests (product_id) where status = 'PENDING';
create index if not exists product_update_requests_product_idx on public.product_update_requests (product_id);
create index if not exists product_update_requests_submitted_by_idx
  on public.product_update_requests (submitted_by, created_at desc);
create index if not exists product_update_requests_reviewed_by_idx
  on public.product_update_requests (reviewed_by) where reviewed_by is not null;
alter table public.product_update_requests enable row level security;

-- ---------------------------------------------------------------------
-- 4. Shared checks (called only by the functions below)
-- ---------------------------------------------------------------------
create or replace function app.assert_product_tags(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if not (p ? 'tags') then
    return;
  end if;
  if coalesce(jsonb_typeof(p->'tags'), '') <> 'array' then
    raise exception 'Tags are not in the expected form' using errcode = '22023';
  end if;
  if jsonb_array_length(p->'tags') > 20
     or exists (select 1 from jsonb_array_elements(p->'tags') t
                 where jsonb_typeof(t) <> 'string' or length(btrim(t #>> '{}')) not between 1 and 40
                    or (t #>> '{}') like '%₹%') then
    raise exception 'Use at most 20 short tags, without prices' using errcode = '22023';
  end if;
end $$;

-- MRP and DP above zero, DP not above MRP, GST between 0 and 28.
create or replace function app.assert_product_prices(p_mrp numeric, p_dp numeric, p_gst numeric) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_mrp is null or p_dp is null or p_mrp <= 0 or p_dp <= 0 or p_mrp > 9999999 or p_dp > 9999999 then
    raise exception 'Enter an MRP and a DP above zero' using errcode = '22023';
  end if;
  if p_dp > p_mrp then
    raise exception 'DP cannot be above MRP' using errcode = '22023';
  end if;
  if p_gst is null or p_gst < 0 or p_gst > 28 then
    raise exception 'Choose a GST rate' using errcode = '22023';
  end if;
end $$;

-- A jsonb number, or an error. Text such as "1200" is refused.
create or replace function app.json_amount(p jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p), '') <> 'number' then
    raise exception 'Enter an amount' using errcode = '22023';
  end if;
  return (p #>> '{}')::numeric;
end $$;

-- The keys a change (request or Manager edit) may carry, checked against the product as it is now.
create or replace function app.check_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_row  public.products%rowtype;
  v_item jsonb;
  v_mrp  numeric;
  v_dp   numeric;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'The changes are not in the expected form' using errcode = '22023';
  end if;
  if (p_changes - array['name','brand','categories','tags','description','specs','mrp_price','dp_price','gst_rate','variant_deltas']) <> '{}'::jsonb then
    raise exception 'Only details and prices can be changed here' using errcode = '42501';
  end if;
  select * into v_row from public.products p where p.id = p_product_id;
  if v_row.id is null then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  -- only what is changing is checked: older catalogue rows need not meet every rule to take a new price
  perform app.assert_product_details(
    jsonb_build_object('name', 'x', 'brand', v_row.brand, 'categories', jsonb_build_array('x'))
    || (p_changes - array['tags','mrp_price','dp_price','gst_rate','variant_deltas']));
  perform app.assert_product_tags(p_changes);
  if not (p_changes ?| array['mrp_price','dp_price','gst_rate','variant_deltas']) then
    return;
  end if;

  v_mrp := case when p_changes ? 'mrp_price' then app.json_amount(p_changes->'mrp_price') else v_row.mrp_price end;
  v_dp  := case when p_changes ? 'dp_price'  then app.json_amount(p_changes->'dp_price')  else v_row.dp_price end;
  perform app.assert_product_prices(v_mrp, v_dp,
    case when p_changes ? 'gst_rate' then app.json_amount(p_changes->'gst_rate') else v_row.gst_rate end);

  if p_changes ? 'variant_deltas' then
    if coalesce(jsonb_typeof(p_changes->'variant_deltas'), '') <> 'array' or jsonb_array_length(p_changes->'variant_deltas') > 60 then
      raise exception 'The colour prices are not in the expected form' using errcode = '22023';
    end if;
    for v_item in select * from jsonb_array_elements(p_changes->'variant_deltas') loop
      if not exists (select 1 from public.product_variants x
                      where x.id = (v_item->>'variant_id')::uuid and x.product_id = p_product_id) then
        raise exception 'That colour is not part of this product' using errcode = '22023';
      end if;
      if abs(app.json_amount(v_item->'price_delta')) > 9999999 then
        raise exception 'A colour price change is too large' using errcode = '22023';
      end if;
    end loop;
  end if;

  if exists (
    select 1
      from public.product_variants x
      left join jsonb_array_elements(coalesce(p_changes->'variant_deltas', '[]'::jsonb)) d
        on (d->>'variant_id')::uuid = x.id
     where x.product_id = p_product_id and x.is_active
       and least(v_mrp, v_dp) + coalesce((d->>'price_delta')::numeric, x.price_delta) <= 0
  ) then
    raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
  end if;
end $$;

create or replace function app.apply_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  perform app.check_product_changes(p_product_id, p_changes);
  update public.products p set
    name        = case when p_changes ? 'name' then btrim(p_changes->>'name') else p.name end,
    brand       = case when p_changes ? 'brand' then (p_changes->>'brand')::public.brand_pool else p.brand end,
    categories  = case when p_changes ? 'categories' then array(select jsonb_array_elements_text(p_changes->'categories')) else p.categories end,
    tags        = case when p_changes ? 'tags' then array(select jsonb_array_elements_text(p_changes->'tags')) else p.tags end,
    description = case when p_changes ? 'description' then nullif(btrim(coalesce(p_changes->>'description', '')), '') else p.description end,
    specs       = case when p_changes ? 'specs' then coalesce(p_changes->'specs', '{}'::jsonb) else p.specs end,
    mrp_price   = case when p_changes ? 'mrp_price' then (p_changes->>'mrp_price')::numeric else p.mrp_price end,
    dp_price    = case when p_changes ? 'dp_price' then (p_changes->>'dp_price')::numeric else p.dp_price end,
    gst_rate    = case when p_changes ? 'gst_rate' then (p_changes->>'gst_rate')::numeric else p.gst_rate end
   where p.id = p_product_id;
  update public.product_variants x set price_delta = (d->>'price_delta')::numeric
    from jsonb_array_elements(coalesce(p_changes->'variant_deltas', '[]'::jsonb)) d
   where x.product_id = p_product_id and x.id = (d->>'variant_id')::uuid
     and x.price_delta is distinct from (d->>'price_delta')::numeric;
end $$;

-- ---------------------------------------------------------------------
-- 5. Submit, resubmit and read a product under preparation
-- ---------------------------------------------------------------------
-- A new product (no id) or an edit of one that is not live yet. It always ends hidden and PENDING_APPROVAL.
-- Returns {id, orphans}: photos no colour uses any more, for the caller to delete from storage.
create or replace function public.submit_product_for_approval(p_product jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_id       uuid;
  v_row      public.products%rowtype;
  v_sku      text;
  v_mrp      numeric;
  v_dp       numeric;
  v_gst      numeric;
  v_pieces   int;
  v_variants jsonb;
  v_var      jsonb;
  v_vid      uuid;
  v_vsku     text;
  v_images   text[];
  v_delta    numeric;
  v_photos   int := 0;
  v_heroes   int;
  v_hero     boolean;
  v_ord      bigint;
  v_keep     uuid[] := '{}';
  v_own      text[] := '{}';
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot submit products' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_product);
  perform app.assert_product_tags(p_product);
  v_sku := upper(btrim(coalesce(p_product->>'sku_code', '')));
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
    raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  v_mrp := app.json_amount(p_product->'mrp_price');
  v_dp  := app.json_amount(p_product->'dp_price');
  v_gst := case when p_product ? 'gst_rate' then app.json_amount(p_product->'gst_rate') else 18 end;
  perform app.assert_product_prices(v_mrp, v_dp, v_gst);
  v_pieces := coalesce((p_product->>'pieces_per_set')::int, 1);
  if v_pieces not between 1 and 500 or length(coalesce(p_product->>'sub_brand', '')) > 60
     or length(coalesce(p_product->>'manufacturer_info', '')) > 1000 then
    raise exception 'Check pieces per set, sub-brand and manufacturer' using errcode = '22023';
  end if;
  v_variants := p_product->'variants';
  if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
    raise exception 'Add at least one colour' using errcode = '22023';
  end if;
  if jsonb_array_length(v_variants) not between 1 and 30 then
    raise exception 'Add 1 to 30 colours' using errcode = '22023';
  end if;
  select count(*) into v_heroes from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb;
  if v_heroes > 1 then
    raise exception 'Only one colour can be the main colour' using errcode = '22023';
  end if;

  v_id := nullif(p_product->>'id', '')::uuid;
  if v_id is not null then
    select * into v_row from public.products p where p.id = v_id for update;
    if v_row.id is null then
      raise exception 'Product not found' using errcode = 'P0002';
    end if;
    if v_row.publish_status not in ('PENDING_APPROVAL','CHANGES_REQUESTED','PENDING_PRICING') then
      raise exception 'This product can no longer be edited here' using errcode = '22023';
    end if;
    -- someone else's submission is theirs (or a Manager's) to edit
    if app.needs_product_approval() and v_row.submitted_by is not null and v_row.submitted_by <> v_uid then
      raise exception 'This product was submitted by someone else' using errcode = '42501';
    end if;
    select coalesce(array_agg(i), '{}') into v_own
      from public.product_variants x cross join lateral unnest(x.images) i where x.product_id = v_id;
  end if;
  if exists (select 1 from public.products p where p.sku_code = v_sku and p.id is distinct from v_id) then
    raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.products (sku_code, name, brand, sub_brand, categories, tags, description, specs, manufacturer_info,
                                 mrp_price, dp_price, gst_rate, pieces_per_set, is_active, publish_status, submitted_by)
    values (v_sku, btrim(p_product->>'name'), (p_product->>'brand')::public.brand_pool,
            nullif(btrim(coalesce(p_product->>'sub_brand', '')), ''),
            array(select jsonb_array_elements_text(p_product->'categories')),
            array(select jsonb_array_elements_text(coalesce(p_product->'tags', '[]'::jsonb))),
            nullif(btrim(coalesce(p_product->>'description', '')), ''), coalesce(p_product->'specs', '{}'::jsonb),
            nullif(btrim(coalesce(p_product->>'manufacturer_info', '')), ''),
            v_mrp, v_dp, v_gst, v_pieces, false, 'PENDING_APPROVAL', v_uid)
    returning id into v_id;
    perform set_config('app.product_submission', v_id::text, true);
  else
    perform set_config('app.product_submission', v_id::text, true);
    update public.products p set
      sku_code = v_sku,
      name = btrim(p_product->>'name'),
      brand = (p_product->>'brand')::public.brand_pool,
      sub_brand = case when p_product ? 'sub_brand' then nullif(btrim(coalesce(p_product->>'sub_brand', '')), '') else p.sub_brand end,
      categories = array(select jsonb_array_elements_text(p_product->'categories')),
      tags = case when p_product ? 'tags' then array(select jsonb_array_elements_text(p_product->'tags')) else p.tags end,
      description = nullif(btrim(coalesce(p_product->>'description', '')), ''),
      specs = coalesce(p_product->'specs', '{}'::jsonb),
      manufacturer_info = case when p_product ? 'manufacturer_info'
                               then nullif(btrim(coalesce(p_product->>'manufacturer_info', '')), '') else p.manufacturer_info end,
      mrp_price = v_mrp, dp_price = v_dp, gst_rate = v_gst, pieces_per_set = v_pieces,
      is_active = false, publish_status = 'PENDING_APPROVAL', review_note = null, submitted_by = v_uid
     where p.id = v_id;
  end if;

  -- colours not in the payload are removed (the product was never live); then the main colour is set afresh
  select coalesce(array_agg(x.id), '{}') into v_keep
    from public.product_variants x
   where x.product_id = v_id
     and x.id in (select nullif(e->>'id', '')::uuid from jsonb_array_elements(v_variants) e);
  delete from public.product_variants x where x.product_id = v_id and not (x.id = any (v_keep));
  update public.product_variants set is_hero = false where product_id = v_id and is_hero;

  for v_var, v_ord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
    v_vid  := nullif(v_var->>'id', '')::uuid;
    v_vsku := upper(btrim(coalesce(v_var->>'variant_sku', '')));
    if v_vsku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
      raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
    end if;
    if length(btrim(coalesce(v_var->>'color_name', ''))) not between 1 and 60 then
      raise exception 'Enter each colour name' using errcode = '22023';
    end if;
    if coalesce(v_var->>'color_hex', '') !~ '^(#[0-9A-Fa-f]{6})?$' then
      raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
    end if;
    v_delta := case when v_var ? 'price_delta' then app.json_amount(v_var->'price_delta') else 0 end;
    if abs(v_delta) > 9999999 or least(v_mrp, v_dp) + v_delta <= 0 then
      raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(v_var->'images'), 'array') <> 'array' then
      raise exception 'Photos are not in the expected form' using errcode = '22023';
    end if;
    v_images := array(select jsonb_array_elements_text(coalesce(v_var->'images', '[]'::jsonb)));
    -- this product's own photos, or new uploads nobody else uses
    if cardinality(v_images) > 10
       or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
       or exists (select 1 from unnest(v_images) i
                   where i is null or length(i) > 300 or position('..' in i) > 0
                      or (not (i = any (v_own))
                          and (i !~ '^products/[A-Z0-9._-]+/[A-Z0-9._-]+/[A-Za-z0-9-]+[.]webp$'
                               or exists (select 1 from public.product_variants x where x.product_id <> v_id and i = any (x.images))))) then
      raise exception 'Photos must be this product''s own uploads, at most 10 per colour' using errcode = '22023';
    end if;
    if exists (select 1 from public.product_variants x where x.variant_sku = v_vsku and x.id is distinct from v_vid) then
      raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
    end if;
    v_photos := v_photos + cardinality(v_images);
    v_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) or (v_heroes = 0 and v_ord = 1);

    if v_vid is not null and v_vid = any (v_keep) then
      update public.product_variants set
        variant_sku = v_vsku, color_name = btrim(v_var->>'color_name'), color_hex = nullif(v_var->>'color_hex', ''),
        price_delta = v_delta, images = v_images, is_hero = v_hero,
        is_active = coalesce((v_var->>'is_active')::boolean, true)
       where id = v_vid;
    else
      insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
      values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), v_delta, v_images, v_hero,
              coalesce((v_var->>'is_active')::boolean, true));
    end if;
  end loop;

  if v_photos = 0 then
    raise exception 'Add at least one photo' using errcode = '22023';
  end if;
  perform set_config('app.product_submission', '', true);

  return jsonb_build_object('id', v_id, 'orphans', to_jsonb(array(
    select o from unnest(v_own) o
     where not exists (select 1 from public.product_variants x where o = any (x.images)))));
end $$;

-- Everything about one product, prices included, for the submission and change-request forms. Without manage_products
-- that is: a live product (to ask for a change), or an unpublished one that is the caller's own or nobody's.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', p.mrp_price, 'dp_price', p.dp_price, 'gst_rate', p.gst_rate,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', v.price_delta, 'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     where p.id = p_product_id
       and (not app.needs_product_approval()
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 018 body; without manage_products the photos now send the product to a Manager instead of publishing it.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price into v_status, v_mrp, v_dp
    from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PENDING_MEDIA' then
    raise exception 'This product is not waiting for photos' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  if not (v_mrp > 0 and v_dp > 0) then
    raise exception 'This product has no price yet. Ask a manager to set it.' using errcode = '22023';
  end if;
  if app.needs_product_approval() then
    update public.products set publish_status = 'PENDING_APPROVAL', review_note = null, submitted_by = auth.uid()
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;

-- 018 body; a sent-back product that already carries prices goes back to approval, one without to pricing.
create or replace function public.resubmit_product_draft(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to resubmit products' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set
    publish_status = case when mrp_price > 0 and dp_price > 0 then 'PENDING_APPROVAL' else 'PENDING_PRICING' end,
    review_note = null, submitted_by = auth.uid()
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED';
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Manager / owner decisions on a submitted product
-- ---------------------------------------------------------------------
-- p_seen is the updated_at the reviewer was looking at: a product resubmitted since then is not published unseen.
create or replace function public.approve_product_submission(p_product_id uuid, p_seen timestamptz default null,
                                                             p_edits jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.products%rowtype;
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can approve products' using errcode = '42501';
  end if;
  select * into v_row from public.products p where p.id = p_product_id for update;
  if v_row.id is null then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_row.publish_status <> 'PENDING_APPROVAL' then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
  if p_seen is not null and v_row.updated_at <> p_seen then
    raise exception 'This product changed since you opened it. Check it again.' using errcode = '22023';
  end if;
  perform app.apply_product_changes(p_product_id, coalesce(p_edits, '{}'::jsonb));
  select * into v_row from public.products p where p.id = p_product_id;
  perform app.assert_product_prices(v_row.mrp_price, v_row.dp_price, v_row.gst_rate);
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
end $$;

create or replace function public.request_product_changes(p_product_id uuid, p_review_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := btrim(coalesce(p_review_note, ''));
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can send products back' using errcode = '42501';
  end if;
  if length(v_note) not between 1 and 500 then
    raise exception 'Say what needs changing, in 500 characters at most' using errcode = '22023';
  end if;
  update public.products set publish_status = 'CHANGES_REQUESTED', is_active = false, review_note = v_note
   where id = p_product_id and publish_status = 'PENDING_APPROVAL';
  if not found then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
end $$;

create or replace function public.reject_product_submission(p_product_id uuid, p_review_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can reject products' using errcode = '42501';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  update public.products set publish_status = 'REJECTED', is_active = false, review_note = v_note
   where id = p_product_id and publish_status = 'PENDING_APPROVAL';
  if not found then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. Change requests for a live product
-- ---------------------------------------------------------------------
-- One waiting request per product. Sending again replaces your own; another person's has to be decided first.
create or replace function public.submit_product_update_request(p_product_id uuid, p_changes jsonb, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_status text;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_id     uuid;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot ask for product changes' using errcode = '42501';
  end if;
  select p.publish_status into v_status from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PUBLISHED' then
    raise exception 'Only a live product takes a change request' using errcode = '22023';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if p_changes = '{}'::jsonb then
    raise exception 'Nothing has changed yet' using errcode = '22023';
  end if;
  perform app.check_product_changes(p_product_id, p_changes);
  if exists (select 1 from public.product_update_requests r
              where r.product_id = p_product_id and r.status = 'PENDING' and r.submitted_by is distinct from v_uid) then
    raise exception 'Another change request for this product is waiting for a Manager' using errcode = '22023';
  end if;
  delete from public.product_update_requests r
   where r.product_id = p_product_id and r.status = 'PENDING' and r.submitted_by = v_uid;
  insert into public.product_update_requests (product_id, proposed_changes, note, submitted_by)
  values (p_product_id, p_changes, v_note, v_uid)
  returning id into v_id;
  return v_id;
end $$;

-- p_overrides: the Manager's own corrections, laid over what was asked.
create or replace function public.approve_product_update_request(p_request_id uuid, p_overrides jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row    public.product_update_requests%rowtype;
  v_status text;
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can approve changes' using errcode = '42501';
  end if;
  select * into v_row from public.product_update_requests r where r.id = p_request_id for update;
  if v_row.id is null then
    raise exception 'Change request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'PENDING' then
    raise exception 'This request has already been decided' using errcode = '22023';
  end if;
  select p.publish_status into v_status from public.products p where p.id = v_row.product_id for update;
  if v_status <> 'PUBLISHED' then
    raise exception 'This product is no longer live. Reject the request.' using errcode = '22023';
  end if;
  perform app.apply_product_changes(v_row.product_id, v_row.proposed_changes || coalesce(p_overrides, '{}'::jsonb));
  update public.product_update_requests
     set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now(), review_note = null
   where id = p_request_id;
end $$;

create or replace function public.reject_product_update_request(p_request_id uuid, p_review_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can reject changes' using errcode = '42501';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  update public.product_update_requests
     set status = 'REJECTED', reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
   where id = p_request_id and status = 'PENDING';
  if not found then
    raise exception 'This request has already been decided' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 8. Badge numbers: the 026 body without the modules retired in 028, plus approvals and what was sent back to you.
-- ---------------------------------------------------------------------
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_approval   int := 0;
  v_updates    int := 0;
  v_mine       int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();

    if v_photos then
      -- a sent-back product is its submitter's job; only one with nobody behind it is in the shared queue
      select count(*) into v_media from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null);
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
      select count(*) into v_approval from public.products p where p.publish_status = 'PENDING_APPROVAL';
      select count(*) into v_updates from public.product_update_requests r where r.status = 'PENDING';
    end if;

    if app.can_work_product_media() then
      select count(*) into v_mine from public.products p
       where p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by = v_uid;
    end if;

    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo from public.profiles p
         where p.is_active and p.avatar_path is null and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'productsAwaitingApproval', v_approval,
    'productUpdateRequests', v_updates,
    'myChangesRequested', v_mine,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_approval + v_updates + v_mine
  );
end $$;
-- <<< 039:schema

-- >>> 040:schema
-- ---------------------------------------------------------------------
-- 1. Browser push subscriptions. The endpoint check keeps the server from ever posting to an address that is not a
--    browser vendor's push service (the value comes from the browser, so it is not trusted).
-- ---------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  user_agent      text,
  device_key_hash text,          -- which browser (029 device cookie, hashed): sign-out and device reset remove its row
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions(profile_id);
alter table public.push_subscriptions drop constraint if exists push_subscriptions_shape_check;
alter table public.push_subscriptions add constraint push_subscriptions_shape_check check (
  char_length(endpoint) <= 1000
  and endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
  and p256dh ~ '^[A-Za-z0-9_=-]{80,100}$'
  and auth ~ '^[A-Za-z0-9_=-]{16,32}$'
  and (user_agent is null or char_length(user_agent) <= 300)
  and (device_key_hash is null or char_length(device_key_hash) <= 100)
);

-- ---------------------------------------------------------------------
-- 2. In-app notifications. href is always a path inside the app.
-- ---------------------------------------------------------------------
create table if not exists public.user_notifications (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED')),
  title       text not null check (char_length(title) <= 200),
  body        text not null check (char_length(body) <= 500),
  href        text not null check (href ~ '^/([a-z0-9]|$)' and char_length(href) <= 300),
  entity_id   uuid,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists user_notifications_unread_idx on public.user_notifications(profile_id, created_at desc) where read_at is null;

-- ---------------------------------------------------------------------
-- 3. A reset or released device stops receiving alerts.
-- ---------------------------------------------------------------------
create or replace function app.forget_push_on_device_revoke() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_subscriptions s
   where s.device_key_hash = new.key_hash
      or (new.kind <> 'shared' and s.profile_id = new.profile_id);
  return new;
end $$;
drop trigger if exists staff_devices_forget_push on public.staff_devices;
create trigger staff_devices_forget_push after update of revoked_at on public.staff_devices
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function app.forget_push_on_device_revoke();

-- ---------------------------------------------------------------------
-- 4. Turn alerts on for this browser. A browser that changes hands moves to the new person: the endpoint is a secret
--    only that browser holds. Never on a shared showroom tablet. At most 10 browsers a person.
-- ---------------------------------------------------------------------
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text, p_device_hash text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.session_ok() or not exists (
       select 1 from public.profiles p
        where p.id = v_uid and p.is_active and p.approval_status = 'APPROVED' and not p.must_change_password) then
    raise exception 'Sign-in required' using errcode = '42501';
  end if;
  if p_device_hash is not null and exists (
       select 1 from public.staff_devices d where d.key_hash = p_device_hash and d.kind = 'shared' and d.revoked_at is null) then
    raise exception 'Alerts stay off on a shared showroom tablet' using errcode = '22023';
  end if;

  delete from public.push_subscriptions where endpoint = p_endpoint and profile_id <> v_uid;
  insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth, user_agent, device_key_hash)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300), p_device_hash)
  on conflict (endpoint) do update
    set profile_id = excluded.profile_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, device_key_hash = excluded.device_key_hash, updated_at = now();
  delete from public.push_subscriptions
   where id in (select id from public.push_subscriptions where profile_id = v_uid order by updated_at desc offset 10);
end $$;

-- ---------------------------------------------------------------------
-- 5. Who is told about a complaint. Service role only, after the action has succeeded. Nothing from
--    complaint_inspections is read here, so no notification can carry it.
-- ---------------------------------------------------------------------
create or replace function public.complaint_push_targets(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  select c.token_no, c.status, c.decision, c.raised_by, c.dealer_org_id, o.shop_name, o.status as org_status,
         o.salesperson_id, coalesce(p.name, c.product_text) as item
    into v
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.id = p_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'token_no', v.token_no, 'firm', v.shop_name, 'item', v.item, 'status', v.status, 'decision', v.decision,
    -- the firm's salesperson, only while they are still allowed to work customers (never marketing, warehouse, driver)
    'salesperson_id', case when app.is_dealer_salesperson(v.salesperson_id) then v.salesperson_id end,
    'approver_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where p.is_active and p.approval_status = 'APPROVED'
         and (p.role::text = 'super_admin'
              or (p.role::text = 'manager'
                  and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb))),
    'dealer_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where v.org_status = 'ACTIVE' and p.dealer_org_id = v.dealer_org_id
         and p.is_active and p.approval_status = 'APPROVED' and not p.dealer_blocked
         and p.role::text in ('dealer_owner','dealer_staff')
         and (p.id = v.raised_by or p.role::text = 'dealer_owner')));
end $$;

-- ---------------------------------------------------------------------
-- 6. The salesperson / approver board. Own dealers (salesperson) or all (approvers), and only for people who handle
--    customers. p_scope: 'action' (waiting on someone) | 'all'. p_id narrows it to one complaint.
-- ---------------------------------------------------------------------
create or replace function public.list_complaint_queue(p_scope text, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers'), false) then
    raise exception 'You cannot see complaints' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, o.shop_name as firm, o.dealer_code,
           o.contact_name, o.mobile as contact_mobile, coalesce(p.name, c.product_text) as item, c.product_id,
           left(c.description, 200) as preview, c.voice_path is not null as has_voice, cardinality(c.photos) as photo_count,
           coalesce(o.salesperson_id = auth.uid(), false) as mine,
           not coalesce(app.is_dealer_salesperson(o.salesperson_id), false) as unassigned
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.products p on p.id = c.product_id
     where (p_id is null or c.id = p_id)
       and (p_scope <> 'action' or c.status in ('REGISTERED','AWAITING_INSPECTION','INSPECTED'))
       and app.can_work_complaint(c.dealer_org_id)
     order by (c.status = 'CLOSED'), c.created_at desc
     limit 200
  ) t;
  return v_rows;
end $$;
-- <<< 040:schema

-- >>> 041:schema
-- ---------------------------------------------------------------------
-- 1. The wording. The app server stores a text before a dealer accepts it (service role); nobody can change it after.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_terms_documents (
  document_hash text primary key,
  version       int not null check (version between 1 and 1000),
  body          text not null check (char_length(body) between 1 and 200000),
  published_at  timestamptz not null default now()
);
alter table public.dealer_terms_documents drop constraint if exists dealer_terms_documents_hash_check;
alter table public.dealer_terms_documents add constraint dealer_terms_documents_hash_check
  check (document_hash = encode(sha256(convert_to(body, 'UTF8')), 'hex'));

-- ---------------------------------------------------------------------
-- 2. The acceptances. No foreign key to the login or the firm: removing either must neither delete nor block the
--    evidence, so the names and codes are copied in at the time.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_terms_acceptances (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null,
  partner_code  text not null,
  person_name   text not null,
  role          text not null,
  dealer_org_id uuid not null,
  dealer_code   text not null,
  firm_name     text not null,
  terms_version int not null,
  document_hash text not null references public.dealer_terms_documents(document_hash),
  accepted_at   timestamptz not null default now()
);
create index if not exists dealer_terms_acceptances_profile_idx on public.dealer_terms_acceptances(profile_id, accepted_at desc);
create index if not exists dealer_terms_acceptances_org_idx on public.dealer_terms_acceptances(dealer_org_id, accepted_at desc);
create index if not exists dealer_terms_acceptances_document_idx on public.dealer_terms_acceptances(document_hash);

-- ---------------------------------------------------------------------
-- 3. Append-only, for every role including the service role.
-- ---------------------------------------------------------------------
create or replace function app.refuse_record_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;
drop trigger if exists dealer_terms_documents_append_only on public.dealer_terms_documents;
create trigger dealer_terms_documents_append_only before update or delete or truncate on public.dealer_terms_documents
  for each statement execute function app.refuse_record_change();
drop trigger if exists dealer_terms_acceptances_append_only on public.dealer_terms_acceptances;
create trigger dealer_terms_acceptances_append_only before update or delete or truncate on public.dealer_terms_acceptances
  for each statement execute function app.refuse_record_change();

-- ---------------------------------------------------------------------
-- 4. Accepting. The 030 checks and profile write, plus one record. A dealer can call this straight against Supabase,
--    so only the hash of a text the app server stored for that version is taken.
-- ---------------------------------------------------------------------
create or replace function public.dealer_accept_terms(p_version int, p_document_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or app.dealer_org_id() is null then
    raise exception 'Sign in again' using errcode = '42501';
  end if;
  if not exists (select 1 from public.dealer_terms_documents d
                  where d.document_hash = p_document_hash and d.version = p_version) then
    raise exception 'Unknown terms' using errcode = '22023';
  end if;
  perform set_config('app.dealer_target', v_uid::text, true);
  update public.profiles
     set terms_version = p_version, terms_accepted_at = now(), activated_at = coalesce(activated_at, now())
   where id = v_uid;
  perform set_config('app.dealer_target', '', true);

  -- A repeat of the same text within a minute is one acceptance (double taps, and no flooding a table nobody can clear).
  insert into public.dealer_terms_acceptances
    (profile_id, partner_code, person_name, role, dealer_org_id, dealer_code, firm_name, terms_version, document_hash)
  select p.id, p.employee_code, p.full_name, p.role::text, o.id, o.dealer_code, o.shop_name, p_version, p_document_hash
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = v_uid
     and not exists (select 1 from public.dealer_terms_acceptances a
                      where a.profile_id = v_uid and a.document_hash = p_document_hash
                        and a.accepted_at > now() - interval '1 minute');
end $$;
-- <<< 041:schema

-- >>> 042:schema
-- ---------------------------------------------------------------------
-- 042: price read lockdown
-- ---------------------------------------------------------------------
-- 039 body; a media-only caller gets no price for a live product.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_gated boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  -- (042) without manage_products: a live product's figures are null, what they propose is theirs to type
  v_gated := app.needs_product_approval();
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', case when not (v_gated and p.publish_status = 'PUBLISHED') then p.mrp_price end,
             'dp_price', case when not (v_gated and p.publish_status = 'PUBLISHED') then p.dp_price end,
             'gst_rate', p.gst_rate,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', case when not (v_gated and p.publish_status = 'PUBLISHED') then v.price_delta end,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     where p.id = p_product_id
       and (not v_gated
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 039 body; nothing a media-only caller sends is compared with a figure they cannot see.
create or replace function app.check_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_row   public.products%rowtype;
  v_item  jsonb;
  v_mrp   numeric;
  v_dp    numeric;
  v_gated boolean;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'The changes are not in the expected form' using errcode = '22023';
  end if;
  if (p_changes - array['name','brand','categories','tags','description','specs','mrp_price','dp_price','gst_rate','variant_deltas']) <> '{}'::jsonb then
    raise exception 'Only details and prices can be changed here' using errcode = '42501';
  end if;
  select * into v_row from public.products p where p.id = p_product_id;
  if v_row.id is null then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  -- only what is changing is checked: older catalogue rows need not meet every rule to take a new price
  perform app.assert_product_details(
    jsonb_build_object('name', 'x', 'brand', v_row.brand, 'categories', jsonb_build_array('x'))
    || (p_changes - array['tags','mrp_price','dp_price','gst_rate','variant_deltas']));
  perform app.assert_product_tags(p_changes);
  if not (p_changes ?| array['mrp_price','dp_price','gst_rate','variant_deltas']) then
    return;
  end if;

  -- (042) one price alone would be compared with the hidden other one, and the answer would give it away
  v_gated := app.needs_product_approval();
  if v_gated and (p_changes ? 'mrp_price') <> (p_changes ? 'dp_price') then
    raise exception 'Enter both MRP and DP to change a price' using errcode = '22023';
  end if;

  v_mrp := case when p_changes ? 'mrp_price' then app.json_amount(p_changes->'mrp_price') else v_row.mrp_price end;
  v_dp  := case when p_changes ? 'dp_price'  then app.json_amount(p_changes->'dp_price')  else v_row.dp_price end;
  perform app.assert_product_prices(v_mrp, v_dp,
    case when p_changes ? 'gst_rate' then app.json_amount(p_changes->'gst_rate') else v_row.gst_rate end);

  if p_changes ? 'variant_deltas' then
    if coalesce(jsonb_typeof(p_changes->'variant_deltas'), '') <> 'array' or jsonb_array_length(p_changes->'variant_deltas') > 60 then
      raise exception 'The colour prices are not in the expected form' using errcode = '22023';
    end if;
    for v_item in select * from jsonb_array_elements(p_changes->'variant_deltas') loop
      if not exists (select 1 from public.product_variants x
                      where x.id = (v_item->>'variant_id')::uuid and x.product_id = p_product_id) then
        raise exception 'That colour is not part of this product' using errcode = '22023';
      end if;
      if abs(app.json_amount(v_item->'price_delta')) > 9999999 then
        raise exception 'A colour price change is too large' using errcode = '22023';
      end if;
    end loop;
  end if;

  -- (042) reads the current colour figures, so it runs for a Manager only: approving checks the request again
  if not v_gated and exists (
    select 1
      from public.product_variants x
      left join jsonb_array_elements(coalesce(p_changes->'variant_deltas', '[]'::jsonb)) d
        on (d->>'variant_id')::uuid = x.id
     where x.product_id = p_product_id and x.is_active
       and least(v_mrp, v_dp) + coalesce((d->>'price_delta')::numeric, x.price_delta) <= 0
  ) then
    raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
  end if;
end $$;

-- 039 body; a media-only caller takes back only their own, or nobody's, sent-back product.
create or replace function public.resubmit_product_draft(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to resubmit products' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set
    publish_status = case when mrp_price > 0 and dp_price > 0 then 'PENDING_APPROVAL' else 'PENDING_PRICING' end,
    review_note = null, submitted_by = auth.uid()
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED'
     -- (042) becoming the submitter also opens the product's prices
     and (not app.needs_product_approval() or submitted_by is null or submitted_by = auth.uid());
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;
-- <<< 042:schema

-- >>> 043:schema
-- ---------------------------------------------------------------------
-- 043: MRP price option + salesperson instant dealer approval
-- ---------------------------------------------------------------------
alter table public.dealer_pricing drop constraint if exists dealer_pricing_policy_check;
alter table public.dealer_pricing add constraint dealer_pricing_policy_check check (policy in ('NO_PRICE','SRP','MRP','DP','MARKUP'));

insert into public.app_settings (key, value) values ('salesperson_dealer_approval', '{"enabled": true}'::jsonb)
on conflict (key) do nothing;

-- 031 body plus MRP. A team login is never shown more than the firm's own login.
create or replace function app.dealer_staff_options(p_firm text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_firm
    when 'SRP'    then array['NO_PRICE','SRP']
    when 'MRP'    then array['NO_PRICE','MRP']
    when 'DP'     then array['NO_PRICE','SRP','DP','MARKUP']
    when 'MARKUP' then array['NO_PRICE','SRP','MARKUP']
    else array['NO_PRICE']
  end
$$;

-- A salesperson who may approve their own dealers right now: registered session, active sales staff with customers,
-- and the owner's switch on. Managers and the owner are not this: they go through app.can_approve_dealers().
create or replace function app.salesperson_can_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.session_ok()
    and app.role()::text = 'sales_staff'
    and app.has_permission('manage_customers')
    and (select s.value -> 'enabled' = 'true'::jsonb from public.app_settings s where s.key = 'salesperson_dealer_approval'),
    false)
$$;

-- Their dealer: assigned to them, or registered from an invite they made (dealer_orgs.created_by is the invite's maker).
create or replace function app.salesperson_owns_dealer(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_orgs o
                  where o.id = p_org and (o.salesperson_id = auth.uid() or o.created_by = auth.uid()))
$$;

-- 036 body plus one path: a salesperson approving the firm login of their own dealer.
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- 043: a salesperson may only move their own dealer's waiting firm login to approved.
    if old.role::text = 'dealer_owner' and old.approval_status::text = 'PENDING' and new.approval_status::text = 'APPROVED'
       and (to_jsonb(new) - array['approval_status','updated_at'])
         = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.salesperson_can_approve_dealers() and app.salesperson_owns_dealer(old.dealer_org_id) then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- 031 body plus MRP. Managers and the owner only: a salesperson never changes a price option.
create or replace function public.admin_set_dealer_pricing(p_org uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_policy is null or p_policy not in ('NO_PRICE','SRP','MRP','DP','MARKUP') then
    raise exception 'Choose a price option' using errcode = '22023';
  end if;
  if p_policy = 'DP' and not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can give a dealer the dealer price' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  if not exists (select 1 from public.dealer_orgs o where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED') then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (p_org, null, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (dealer_org_id) where profile_id is null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Approve or reject a PENDING registration (030). A manager or the owner may send a price option with the approval.
-- A salesperson (switch on, own dealer) may only approve, only with MRP: the firm keeps its salesperson and 2 seats,
-- whatever else was sent.
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2,
  p_pricing_policy text default null, p_markup numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_approver    boolean := coalesce(app.can_approve_dealers(), false);
  v_status      text;
  v_current     uuid;
  v_brands      public.brand_pool[];
  v_person      uuid;
  v_salesperson uuid := p_salesperson;
  v_seats       int := p_seats;
begin
  if not v_approver then
    if not app.salesperson_can_approve_dealers() then
      raise exception 'You cannot manage dealers' using errcode = '42501';
    end if;
    if p_approve is distinct from true then
      raise exception 'Only a manager or the owner can reject a registration' using errcode = '42501';
    end if;
    if p_pricing_policy is distinct from 'MRP' then
      raise exception 'A salesperson can approve with MRP only' using errcode = '42501';
    end if;
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status, o.salesperson_id into v_status, v_current from public.dealer_orgs o where o.id = p_org for update;
  -- Before the status check, so another firm's state is never told.
  if not v_approver and not app.salesperson_owns_dealer(p_org) then
    raise exception 'You can approve only the dealers you invited' using errcode = '42501';
  end if;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;
  if not v_approver then
    v_salesperson := case when app.is_dealer_salesperson(v_current) then v_current else auth.uid() end;
    v_seats := 2;
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if not app.is_dealer_salesperson(v_salesperson) then
      raise exception 'Choose an INDFURN salesperson' using errcode = '22023';
    end if;
    if v_seats is null or v_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    if not v_approver then
      insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
      values (p_org, null, 'MRP', null, auth.uid(), now())
      on conflict (dealer_org_id) where profile_id is null do update
         set policy = 'MRP', markup_pct = null, updated_by = excluded.updated_by, updated_at = now();
    elsif p_pricing_policy is not null then
      perform public.admin_set_dealer_pricing(p_org, p_pricing_policy, p_markup);
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = v_salesperson, max_sub_users = v_seats,
           approved_by = auth.uid(), approved_at = now(), status_changed_at = now()
     where id = p_org;
  else
    update public.dealer_orgs set status = 'REVOKED', status_changed_at = now() where id = p_org;
  end if;

  for v_person in select p.id from public.profiles p
                   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.approval_status = 'PENDING' loop
    perform set_config('app.dealer_target', v_person::text, true);
    if p_approve then
      update public.profiles set approval_status = 'APPROVED' where id = v_person;
    else
      update public.profiles set approval_status = 'REJECTED' where id = v_person;
    end if;
  end loop;
  perform set_config('app.dealer_target', '', true);

  if not p_approve then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
  end if;
end $$;

-- Whether to show a salesperson the dealer approval screens at all.
create or replace function public.can_self_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.salesperson_can_approve_dealers()
$$;

-- The only dealer list a salesperson has: their own waiting registrations. No price, no other firm, no device.
create or replace function public.sales_list_my_pending_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.salesperson_can_approve_dealers() then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'contact_name', o.contact_name,
             'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
             'owner_id', (select p.id from public.profiles p
                           where p.dealer_org_id = o.id and p.role::text = 'dealer_owner' and p.approval_status::text = 'PENDING'
                           order by p.created_at limit 1)
           ) order by o.created_at desc), '[]'::jsonb)
      from public.dealer_orgs o
     where o.status = 'PENDING' and o.dealer_code is not null
       and (o.salesperson_id = auth.uid() or o.created_by = auth.uid())
  );
end $$;

-- 039 body plus a salesperson's own waiting dealers (0 while the owner's switch is off).
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_approval   int := 0;
  v_updates    int := 0;
  v_mine       int := 0;
  v_dealers    int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();

    if v_photos then
      -- a sent-back product is its submitter's job; only one with nobody behind it is in the shared queue
      select count(*) into v_media from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null);
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
      select count(*) into v_approval from public.products p where p.publish_status = 'PENDING_APPROVAL';
      select count(*) into v_updates from public.product_update_requests r where r.status = 'PENDING';
    end if;

    if app.can_work_product_media() then
      select count(*) into v_mine from public.products p
       where p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by = v_uid;
    end if;

    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo from public.profiles p
         where p.is_active and p.avatar_path is null and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;

    if app.salesperson_can_approve_dealers() then
      select count(*) into v_dealers from public.dealer_orgs o
       where o.status = 'PENDING' and o.dealer_code is not null
         and (o.salesperson_id = v_uid or o.created_by = v_uid);
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'productsAwaitingApproval', v_approval,
    'productUpdateRequests', v_updates,
    'myChangesRequested', v_mine,
    'myDealerApprovals', v_dealers,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_approval + v_updates + v_mine + v_dealers
  );
end $$;
-- <<< 043:schema

-- >>> 044:schema
-- ---------------------------------------------------------------------
-- 044: owner gate for dealer complaints
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value) values ('dealer_complaints', '{"enabled": false, "pilot_org_ids": []}'::jsonb)
on conflict (key) do nothing;

-- Closed unless the stored value says otherwise: a missing row, a null firm or a malformed value all answer false.
create or replace function app.dealer_complaints_open(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_org is not null and (
      select coalesce(s.value -> 'enabled' = 'true'::jsonb, false)
          or (jsonb_typeof(s.value -> 'pilot_org_ids') = 'array' and (s.value -> 'pilot_org_ids') ? p_org::text)
        from public.app_settings s
       where s.key = 'dealer_complaints'),
    false)
$$;

-- For the dealer app: is it open for the caller's own firm? False for anyone without a usable dealer login.
create or replace function public.my_dealer_complaints_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.dealer_complaints_open(app.dealer_org_id())
$$;

-- 033 body plus one check: the owner's gate. (044)
create or replace function public.dealer_submit_complaint(
  p_product_id uuid, p_variant_id uuid, p_product_text text, p_description text, p_voice_path text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.dealer_org_id();
  v_role  text := app.role()::text;
  v_uid   uuid := auth.uid();
  v_year  int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_desc  text := nullif(left(trim(coalesce(p_description, '')), 2000), '');
  v_text  text := nullif(left(trim(coalesce(p_product_text, '')), 200), '');
  v_photos text[] := coalesce(p_photos, '{}');
  v_path  text;
  v_n     int;
  v_no    text;
  v_id    uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  -- (044)
  if not app.dealer_complaints_open(v_org) then
    raise exception 'Complaints are not open yet' using errcode = '42501';
  end if;
  if v_desc is null and p_voice_path is null then
    raise exception 'Describe the problem in words or record a voice note' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  if p_voice_path is not null and p_voice_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.(m4a|webm)$') then
    raise exception 'The voice note is not valid' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from public.dealer_complaints
       where dealer_org_id = v_org and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many complaints today. Call your INDFURN salesperson.' using errcode = '22023';
  end if;

  if p_product_id is not null then
    if not exists (select 1 from public.dealer_products p where p.id = p_product_id) then
      raise exception 'That product is not in your catalogue. Type its name instead.' using errcode = '22023';
    end if;
    if p_variant_id is not null and not exists (
         select 1 from public.dealer_variants v where v.id = p_variant_id and v.product_id = p_product_id) then
      raise exception 'That colour is not in your catalogue' using errcode = '22023';
    end if;
  elsif p_variant_id is not null then
    raise exception 'Pick the product first' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('CMP', v_year);
  v_no := 'CMP-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.dealer_complaints (token_no, dealer_org_id, raised_by, product_id, variant_id, product_text,
                                        description, voice_path, photos)
  values (v_no, v_org, v_uid, p_product_id, p_variant_id, v_text, v_desc, p_voice_path, v_photos)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token_no', v_no);
end $$;
-- <<< 044:schema

-- >>> 045:schema
-- ---------------------------------------------------------------------
-- 045: INDFURN Team. TS twin of everything in section 1: src/lib/auth/permissions.ts.
-- Roles are compared as text throughout.
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff','ops_staff')
  or employee_code is not null
);

-- 1. Keys, roles, ceilings.
create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_products','manage_team','manage_media',
               'ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']
$$;

-- Retired and dealer roles are not internal. ops_staff is: it reads the price-free catalogue views and does return pickups.
create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','marketing_staff','ops_staff'), false)
$$;

-- 028 body plus ops_staff, whatever its department says.
create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('ops_staff','warehouse_staff','production_staff','accounts_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'     then app.permission_keys()
      when 'manager'         then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_team']
      when 'sales_staff'     then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders']
      when 'marketing_staff' then array['view_catalogue','manage_media']
      when 'ops_staff'       then array['view_catalogue']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

-- Applies every ceiling to a set of flags. Always returns all thirteen keys as booleans.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  -- INDFURN Team: built up from all-false. No other stored flag is even read for this role.
  if p_role = 'ops_staff' then
    return app.default_permissions(null) || jsonb_build_object(
      'view_catalogue', coalesce(f->'view_catalogue' = 'true'::jsonb, false),
      'ops_dispatch',   coalesce(f->'ops_dispatch'   = 'true'::jsonb, false),
      'ops_receiving',  coalesce(f->'ops_receiving'  = 'true'::jsonb, false),
      'ops_warehouse',  coalesce(f->'ops_warehouse'  = 'true'::jsonb, false),
      'ops_service',    coalesce(f->'ops_service'    = 'true'::jsonb, false),
      'ops_accounts',   coalesce(f->'ops_accounts'   = 'true'::jsonb, false)
    );
  end if;
  -- Everyone else: the 036 ceilings. Every ops_* key stays false.
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp and not mkt;
  return app.default_permissions(null) || jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp and not mkt, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- The ceiling once more as a constraint, so it holds even with the profile trigger switched off.
-- (View prices are already covered by profiles_price_ceiling, which calls app.is_price_blocked.)
alter table public.profiles drop constraint if exists profiles_ops_ceiling;
alter table public.profiles add constraint profiles_ops_ceiling check (
  role::text <> 'ops_staff'
  or (    permissions -> 'view_mrp'         is distinct from 'true'::jsonb
      and permissions -> 'view_dp'          is distinct from 'true'::jsonb
      and permissions -> 'manage_customers' is distinct from 'true'::jsonb
      and permissions -> 'create_orders'    is distinct from 'true'::jsonb
      and permissions -> 'manage_products'  is distinct from 'true'::jsonb
      and permissions -> 'manage_team'      is distinct from 'true'::jsonb
      and permissions -> 'manage_media'     is distinct from 'true'::jsonb)
);

-- 2. Does the caller hold this duty? has_permission brings the rest: registered session, active, approved, own password.
--    The owner holds every duty.
create or replace function app.has_ops_duty(p_duty text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_duty = any (array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts'])
    and app.has_permission(p_duty),
    false)
$$;

-- 3. Profile write guard: the 043 body plus one rule, marked (045).
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- 043: a salesperson may only move their own dealer's waiting firm login to approved.
    if old.role::text = 'dealer_owner' and old.approval_status::text = 'PENDING' and new.approval_status::text = 'APPROVED'
       and (to_jsonb(new) - array['approval_status','updated_at'])
         = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.salesperson_can_approve_dealers() and app.salesperson_owns_dealer(old.dealer_org_id) then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
      -- (045) INDFURN Team accounts and their duties are the owner's alone, in and out of the role.
      if new.role::text = 'ops_staff' or (tg_op = 'UPDATE' and old.role::text = 'ops_staff') then
        raise exception 'Only the owner can add or change INDFURN Team accounts' using errcode = '42501';
      end if;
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
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- 4. Dealer complaints belong to sales. The 036 body; a Team account never works one, even if a firm still names it as
--    its salesperson from an earlier role. Return pickup (lookup / confirm_complaint_pickup) is unchanged and open to Team.
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and app.role()::text <> 'ops_staff' and not app.is_digital_marketing() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;
-- <<< 045:schema

-- >>> 046:schema
-- ---------------------------------------------------------------------
-- 1. Dealer-safe columns. Everything on this table is readable by the dealer who owns the row.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints add column if not exists registered_by uuid references public.profiles(id) on delete set null;
alter table public.dealer_complaints add column if not exists service_mode  text;
alter table public.dealer_complaints add column if not exists charge_mode   text;
alter table public.dealer_complaints add column if not exists driver_name   text;
alter table public.dealer_complaints add column if not exists vehicle_no    text;
alter table public.dealer_complaints add column if not exists assigned_at   timestamptz;
create index if not exists dealer_complaints_registered_by_idx on public.dealer_complaints(registered_by);

alter table public.dealer_complaints drop constraint if exists dealer_complaints_decision_check;
alter table public.dealer_complaints add constraint dealer_complaints_decision_check check (
  decision is null or decision in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','SERVICE','CREDIT_NOTE'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_service_mode_check;
alter table public.dealer_complaints add constraint dealer_complaints_service_mode_check check (
  service_mode is null or service_mode in ('ON_SITE','OFF_SITE'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_charge_mode_check;
alter table public.dealer_complaints add constraint dealer_complaints_charge_mode_check check (
  charge_mode is null or charge_mode in ('PAID','FOC'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_driver_check;
alter table public.dealer_complaints add constraint dealer_complaints_driver_check check (
  (driver_name is null or char_length(driver_name) <= 120) and (vehicle_no is null or char_length(vehicle_no) <= 20));

-- ---------------------------------------------------------------------
-- 2. Sales assessment: three more internal-only fields.
-- ---------------------------------------------------------------------
alter table public.complaint_inspections add column if not exists priority         text not null default 'NORMAL';
alter table public.complaint_inspections add column if not exists service_location text;
alter table public.complaint_inspections add column if not exists estimated_cost   numeric(12,2);

alter table public.complaint_inspections drop constraint if exists complaint_inspections_recommendation_check;
alter table public.complaint_inspections add constraint complaint_inspections_recommendation_check check (
  recommendation in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','REJECT','SERVICE','CREDIT_NOTE'));
alter table public.complaint_inspections drop constraint if exists complaint_inspections_assessment_check;
alter table public.complaint_inspections add constraint complaint_inspections_assessment_check check (
  priority in ('HIGH','NORMAL')
  and (service_location is null or service_location in ('DEALER_POINT','CUSTOMER_POINT'))
  and (estimated_cost is null or estimated_cost >= 0));

-- ---------------------------------------------------------------------
-- 3. What the office decided, beyond what the dealer is told. Internal only.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_decisions (
  complaint_id     uuid primary key references public.dealer_complaints(id) on delete cascade,
  priority         text not null default 'NORMAL' check (priority in ('HIGH','NORMAL')),
  service_location text check (service_location is null or service_location in ('DEALER_POINT','CUSTOMER_POINT')),
  approved_cost    numeric(12,2) check (approved_cost is null or approved_cost >= 0),
  credit_required  boolean not null default false,
  office_note      text check (office_note is null or char_length(office_note) <= 1000),
  decided_by       uuid references public.profiles(id) on delete set null,
  decided_at       timestamptz not null default now()
);
create index if not exists complaint_decisions_decided_by_idx on public.complaint_decisions(decided_by);

-- ---------------------------------------------------------------------
-- 4. Work for the Team duties. An OWNER task is done by that duty; a VIEW task is for coordination only and closes by
--    itself once the OWNER tasks are done.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_tasks (
  id           uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.dealer_complaints(id) on delete cascade,
  duty         text not null check (duty in ('ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts')),
  kind         text not null check (kind ~ '^[A-Z_]{2,40}$'),
  role         text not null check (role in ('OWNER','VIEW')),
  status       text not null default 'OPEN' check (status in ('OPEN','DONE','CANCELLED')),
  assignee     uuid references public.profiles(id) on delete set null,
  due_at       timestamptz,
  done_at      timestamptz,
  done_by      uuid references public.profiles(id) on delete set null,
  details      jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  escalated_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (complaint_id, duty, kind)
);
create index if not exists complaint_tasks_open_idx on public.complaint_tasks(duty, created_at) where status = 'OPEN';
create index if not exists complaint_tasks_assignee_idx on public.complaint_tasks(assignee);
create index if not exists complaint_tasks_done_by_idx on public.complaint_tasks(done_by);

create or replace function app.settle_complaint_tasks(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.complaint_tasks t
     set status = 'DONE', done_at = now()
   where t.complaint_id = p_complaint and t.role = 'VIEW' and t.status = 'OPEN'
     and not exists (select 1 from public.complaint_tasks o
                      where o.complaint_id = p_complaint and o.role = 'OWNER' and o.status = 'OPEN');
$$;

-- A confirmed pickup finishes the PICKUP task; a closed complaint leaves nothing open.
create or replace function app.complaint_tasks_follow_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'PICKED_UP' then
    update public.complaint_tasks
       set status = 'DONE', done_at = now(), done_by = new.picked_up_by
     where complaint_id = new.id and kind = 'PICKUP' and status = 'OPEN';
    perform app.settle_complaint_tasks(new.id);
  elsif new.status = 'CLOSED' then
    update public.complaint_tasks set status = 'CANCELLED' where complaint_id = new.id and status = 'OPEN';
  end if;
  return new;
end $$;
drop trigger if exists dealer_complaints_tasks_follow on public.dealer_complaints;
create trigger dealer_complaints_tasks_follow after update of status on public.dealer_complaints
  for each row when (old.status is distinct from new.status)
  execute function app.complaint_tasks_follow_status();

-- ---------------------------------------------------------------------
-- 5. Stage 1: register a complaint for a dealer. The row belongs to the firm's owner login, so the dealer sees it like
--    one of their own; registered_by names the colleague who typed it in.
-- ---------------------------------------------------------------------
create or replace function public.sales_list_complaint_firms() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers'), false) then
    raise exception 'You cannot register complaints' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'firm', o.shop_name, 'code', o.dealer_code) order by o.shop_name), '[]'::jsonb)
      from public.dealer_orgs o
     where o.status::text = 'ACTIVE' and app.can_work_complaint(o.id)
       and exists (select 1 from public.profiles p
                    where p.dealer_org_id = o.id and p.role::text = 'dealer_owner' and p.is_active));
end $$;

create or replace function public.sales_register_complaint(
  p_org uuid, p_product_id uuid, p_variant_id uuid, p_product_text text, p_description text, p_voice_path text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_owner  uuid;
  v_brands public.brand_pool[];
  v_year   int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_desc   text := nullif(left(trim(coalesce(p_description, '')), 2000), '');
  v_text   text := nullif(left(trim(coalesce(p_product_text, '')), 200), '');
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
  v_n      int;
  v_no     text;
  v_id     uuid;
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers') and app.can_work_complaint(p_org), false) then
    raise exception 'You cannot register a complaint for this dealer' using errcode = '42501';
  end if;
  select o.allowed_brands into v_brands from public.dealer_orgs o where o.id = p_org and o.status::text = 'ACTIVE';
  if not found then
    raise exception 'This dealer is not active' using errcode = '22023';
  end if;
  select p.id into v_owner from public.profiles p
   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.is_active
   order by p.created_at limit 1;
  if v_owner is null then
    raise exception 'This dealer has no active login yet' using errcode = '22023';
  end if;
  if v_desc is null and p_voice_path is null then
    raise exception 'Describe the problem in words or record a voice note' using errcode = '22023';
  end if;
  if p_product_id is null and v_text is null then
    raise exception 'Pick the product or type its name' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  if p_voice_path is not null and p_voice_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.(m4a|webm)$') then
    raise exception 'The voice note is not valid' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from public.dealer_complaints
       where dealer_org_id = p_org and created_at > now() - interval '1 day') >= 20 then
    raise exception 'This dealer already has 20 complaints today' using errcode = '22023';
  end if;

  if p_product_id is not null then
    if not exists (select 1 from public.products pr
                    where pr.id = p_product_id and pr.is_active and pr.publish_status::text = 'PUBLISHED'
                      and pr.brand = any (v_brands)) then
      raise exception 'That product is not in this dealer''s catalogue. Type its name instead.' using errcode = '22023';
    end if;
    if p_variant_id is not null and not exists (
         select 1 from public.product_variants v where v.id = p_variant_id and v.product_id = p_product_id) then
      raise exception 'That colour does not belong to the product' using errcode = '22023';
    end if;
  elsif p_variant_id is not null then
    raise exception 'Pick the product first' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('CMP', v_year);
  v_no := 'CMP-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.dealer_complaints (token_no, dealer_org_id, raised_by, registered_by, product_id, variant_id, product_text,
                                        description, voice_path, photos)
  values (v_no, p_org, v_owner, v_uid, p_product_id, p_variant_id, v_text, v_desc, p_voice_path, v_photos)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token_no', v_no);
end $$;

-- ---------------------------------------------------------------------
-- 6. Stage 2: the assessment. The new parameters have defaults, so a four-argument call still works (the four-argument
--    function itself is dropped in 046:access).
-- ---------------------------------------------------------------------
create or replace function public.sales_submit_inspection(
  p_id uuid, p_recommendation text, p_notes text, p_photos text[],
  p_priority text default 'NORMAL', p_service_location text default null, p_estimated_cost numeric default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_uid    uuid := auth.uid();
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  if p_recommendation is null or p_recommendation not in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','REJECT') then
    raise exception 'Pick a recommendation' using errcode = '22023';
  end if;
  if coalesce(p_priority, 'NORMAL') not in ('HIGH','NORMAL') then
    raise exception 'Pick a priority' using errcode = '22023';
  end if;
  if p_service_location is not null and p_service_location not in ('DEALER_POINT','CUSTOMER_POINT') then
    raise exception 'Pick where the service happens' using errcode = '22023';
  end if;
  if p_estimated_cost is not null and (p_estimated_cost < 0 or p_estimated_cost > 99999999) then
    raise exception 'Check the estimated cost' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^inspections/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;

  update public.dealer_complaints
     set status = 'INSPECTED', updated_at = now(), acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and status in ('REGISTERED','AWAITING_INSPECTION');
  if not found then
    raise exception 'This complaint was already inspected' using errcode = '22023';
  end if;

  insert into public.complaint_inspections (complaint_id, inspector_id, recommendation, notes, photos,
                                            priority, service_location, estimated_cost)
  values (p_id, v_uid, p_recommendation, nullif(left(trim(coalesce(p_notes, '')), 2000), ''), v_photos,
          coalesce(p_priority, 'NORMAL'), p_service_location, p_estimated_cost)
  on conflict (complaint_id) do update
    set inspector_id = excluded.inspector_id, recommendation = excluded.recommendation,
        notes = excluded.notes, photos = excluded.photos, priority = excluded.priority,
        service_location = excluded.service_location, estimated_cost = excluded.estimated_cost;

  return jsonb_build_object('id', p_id, 'status', 'INSPECTED');
end $$;

-- ---------------------------------------------------------------------
-- 7. Stage 3: the office decision, its internal record and the tasks it creates, in one transaction.
--    Only RETURN and REPLACEMENT mint a pickup token.
-- ---------------------------------------------------------------------
create or replace function public.office_decide_complaint(
  p_id uuid, p_outcome text, p_decision text, p_message text,
  p_service_mode text default null, p_charge_mode text default null,
  p_priority text default null, p_service_location text default null,
  p_approved_cost numeric default null, p_credit_required boolean default null, p_office_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_msg     text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_token   text;
  v_mode    text;
  v_charge  text;
  v_insp    record;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can decide' using errcode = '42501';
  end if;
  if p_priority is not null and p_priority not in ('HIGH','NORMAL') then
    raise exception 'Pick a priority' using errcode = '22023';
  end if;
  if p_service_location is not null and p_service_location not in ('DEALER_POINT','CUSTOMER_POINT') then
    raise exception 'Pick where the service happens' using errcode = '22023';
  end if;
  if p_approved_cost is not null and (p_approved_cost < 0 or p_approved_cost > 99999999) then
    raise exception 'Check the approved cost' using errcode = '22023';
  end if;

  if p_outcome = 'REJECT' then
    update public.dealer_complaints
       set status = 'REJECTED', decision = null, dealer_message = v_msg, pickup_token = null,
           service_mode = null, charge_mode = null, decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  elsif p_outcome = 'APPROVE' then
    if p_decision is null or p_decision not in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY') then
      raise exception 'Pick a decision' using errcode = '22023';
    end if;
    if p_decision = 'REPAIR_SERVICE' then
      if p_service_mode is null or p_service_mode not in ('ON_SITE','OFF_SITE') then
        raise exception 'Pick on site or off site' using errcode = '22023';
      end if;
      v_mode := p_service_mode;
    end if;
    if p_decision in ('REPAIR_SERVICE','SPARE_SUPPLY') then
      if p_charge_mode is null or p_charge_mode not in ('PAID','FOC') then
        raise exception 'Pick paid or free of charge' using errcode = '22023';
      end if;
      v_charge := p_charge_mode;
    end if;
    if p_decision in ('RETURN','REPLACEMENT') then
      v_token := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48);
    end if;
    update public.dealer_complaints
       set status = 'APPROVED', decision = p_decision, dealer_message = v_msg, pickup_token = v_token,
           service_mode = v_mode, charge_mode = v_charge, decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  else
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  if not found then
    raise exception 'Only an inspected complaint can be decided' using errcode = '22023';
  end if;

  select ci.priority, ci.service_location into v_insp from public.complaint_inspections ci where ci.complaint_id = p_id;

  insert into public.complaint_decisions (complaint_id, priority, service_location, approved_cost, credit_required, office_note, decided_by)
  values (p_id, coalesce(p_priority, v_insp.priority, 'NORMAL'), coalesce(p_service_location, v_insp.service_location),
          case when p_outcome = 'APPROVE' then p_approved_cost end,
          p_outcome = 'APPROVE' and coalesce(p_credit_required, p_decision = 'RETURN'),
          nullif(left(trim(coalesce(p_office_note, '')), 1000), ''), auth.uid())
  on conflict (complaint_id) do update
    set priority = excluded.priority, service_location = excluded.service_location, approved_cost = excluded.approved_cost,
        credit_required = excluded.credit_required, office_note = excluded.office_note,
        decided_by = excluded.decided_by, decided_at = now();

  if p_outcome = 'APPROVE' then
    insert into public.complaint_tasks (complaint_id, duty, kind, role)
    select p_id, t.duty, t.kind, t.role
      from (values
        ('RETURN',             'ops_dispatch',  'PICKUP',               'OWNER'),
        ('RETURN',             'ops_warehouse', 'COORDINATE',           'VIEW'),
        ('REPLACEMENT',        'ops_dispatch',  'PICKUP',               'OWNER'),
        ('REPLACEMENT',        'ops_dispatch',  'REPLACEMENT_DELIVERY', 'OWNER'),
        ('REPLACEMENT',        'ops_warehouse', 'COORDINATE',           'VIEW'),
        ('REPAIR_SERVICE',     'ops_service',   'REPAIR',               'OWNER'),
        ('REPAIR_SERVICE',     'ops_dispatch',  'COORDINATE',           'VIEW'),
        ('TECHNICAL_GUIDANCE', 'ops_service',   'GUIDANCE',             'OWNER'),
        ('SPARE_SUPPLY',       'ops_dispatch',  'SPARE_DELIVERY',       'OWNER'),
        ('SPARE_SUPPLY',       'ops_service',   'PART_ID',              'OWNER')
      ) as t(decision, duty, kind, role)
     where t.decision = p_decision
    on conflict (complaint_id, duty, kind) do nothing;
  end if;

  return jsonb_build_object('id', p_id, 'status', case when p_outcome = 'REJECT' then 'REJECTED' else 'APPROVED' end);
end $$;

-- A complaint closes once it was rejected, or once no OWNER task is still open and nothing is waiting to be picked up.
create or replace function app.complaint_closable(p_id uuid, p_status text, p_decision text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_status = 'REJECTED'
    or ((p_status = 'PICKED_UP'
         or (p_status = 'APPROVED' and p_decision in ('CREDIT_NOTE','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY')))
        and not exists (select 1 from public.complaint_tasks t
                         where t.complaint_id = p_id and t.role = 'OWNER' and t.status = 'OPEN')),
    false)
$$;

create or replace function public.office_close_complaint(p_id uuid, p_message text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can close' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null,
         dealer_message = coalesce(nullif(left(trim(coalesce(p_message, '')), 500), ''), dealer_message)
   where id = p_id and app.complaint_closable(id, status, decision);
  if not found then
    raise exception 'This complaint cannot be closed yet' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'CLOSED');
end $$;

create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP','APPROVED') and app.complaint_closable(c.id, c.status, c.decision)) else 0 end);
end $$;

-- The staff detail read: 033's, plus the assessment, the office record and the tasks. can_work_complaint only.
create or replace function public.get_complaint_internal(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_org  uuid;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    return null;
  end if;
  select to_jsonb(t) into v_row from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.description, c.voice_path, c.photos,
           c.product_id, c.variant_id, c.product_text, c.dealer_message, c.picked_up_at, c.collector_name,
           c.pickup_photo_path, c.dealer_org_id, o.shop_name as firm, o.dealer_code, o.mobile as firm_mobile,
           pr.full_name as raised_by_name, rp.full_name as registered_by_name, p.name as product_name, p.sku_code as product_sku,
           c.service_mode, c.charge_mode, c.driver_name, c.vehicle_no, c.assigned_at,
           app.complaint_closable(c.id, c.status, c.decision) as closable,
           (select to_jsonb(i) from (
               select ci.recommendation, ci.notes, ci.photos, ci.created_at, ip.full_name as inspector_name,
                      ci.priority, ci.service_location, ci.estimated_cost
                 from public.complaint_inspections ci
                 left join public.profiles ip on ip.id = ci.inspector_id
                where ci.complaint_id = c.id) i) as inspection,
           (select to_jsonb(d) from (
               select cd.priority, cd.service_location, cd.approved_cost, cd.credit_required, cd.office_note, cd.decided_at,
                      dp.full_name as decided_by_name
                 from public.complaint_decisions cd
                 left join public.profiles dp on dp.id = cd.decided_by
                where cd.complaint_id = c.id) d) as office,
           (select coalesce(jsonb_agg(jsonb_build_object('duty', ct.duty, 'kind', ct.kind, 'role', ct.role, 'status', ct.status)
                                      order by ct.created_at, ct.role, ct.kind), '[]'::jsonb)
              from public.complaint_tasks ct where ct.complaint_id = c.id) as tasks
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.profiles pr on pr.id = c.raised_by
      left join public.profiles rp on rp.id = c.registered_by
      left join public.products p on p.id = c.product_id
     where c.id = p_id
  ) t;
  return v_row;
end $$;

-- ---------------------------------------------------------------------
-- 8. The Team's side. No price, no cost, no inspection notes, no pickup token in or out.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;

create or replace function public.ops_complete_task(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v    record;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  select k.complaint_id, k.duty, k.kind, k.role, k.status into v
    from public.complaint_tasks k where k.id = p_id for update;
  if not found or not coalesce(app.is_internal() and app.has_ops_duty(v.duty), false) then
    raise exception 'This task is not one of yours' using errcode = '42501';
  end if;
  if v.role <> 'OWNER' then
    raise exception 'This task is for coordination only. Another team marks the work done.' using errcode = '22023';
  end if;
  if v.status <> 'OPEN' then
    raise exception 'This task is already closed' using errcode = '22023';
  end if;
  if v.kind = 'PICKUP' then
    raise exception 'A pickup is completed by scanning the dealer''s QR code' using errcode = '22023';
  end if;
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid(),
         details = case when v_note is null then details else details || jsonb_build_object('note', v_note) end
   where id = p_id;
  perform app.settle_complaint_tasks(v.complaint_id);
  return jsonb_build_object('id', p_id, 'complaint_id', v.complaint_id, 'status', 'DONE');
end $$;

create or replace function public.ops_list_drivers() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
      from public.profiles p
     where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED');
end $$;

-- Driver and vehicle for a complaint that has open dispatch work of its own. A coordination (VIEW) task is not enough.
create or replace function public.ops_assign_pickup(p_complaint uuid, p_driver_id uuid, p_driver_name text, p_vehicle_no text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := nullif(left(trim(coalesce(p_driver_name, '')), 120), '');
  v_vehicle text := nullif(left(upper(trim(coalesce(p_vehicle_no, ''))), 20), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  if p_driver_id is not null then
    select p.full_name into v_name from public.profiles p
     where p.id = p_driver_id and p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED';
    if not found then
      raise exception 'Pick a driver from the list' using errcode = '22023';
    end if;
  end if;
  if v_name is null then
    raise exception 'Enter the driver''s name' using errcode = '22023';
  end if;
  if v_vehicle is null then
    raise exception 'Enter the vehicle number' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.status = 'OPEN'
   for update;
  if not found then
    raise exception 'This complaint has no open dispatch task' using errcode = '22023';
  end if;
  update public.dealer_complaints
     set driver_name = v_name, vehicle_no = v_vehicle, assigned_at = now(), updated_at = now()
   where id = p_complaint;
  update public.complaint_tasks
     set assignee = p_driver_id
   where complaint_id = p_complaint and duty = 'ops_dispatch' and role = 'OWNER' and status = 'OPEN';
  return jsonb_build_object('id', p_complaint, 'driver_id', p_driver_id);
end $$;

-- ---------------------------------------------------------------------
-- 9. Alerts: two more kinds, and the duty holders in the targets. Service role only. Nothing from complaint_inspections
--    or complaint_decisions is read here, so no notification can carry it.
-- ---------------------------------------------------------------------
alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (
  kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED','COMPLAINT_ASSIGNED','OPS_TASK_NEW'));

create or replace function public.complaint_push_targets(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  select c.token_no, c.status, c.decision, c.raised_by, c.dealer_org_id, o.shop_name, o.status as org_status,
         o.salesperson_id, coalesce(p.name, c.product_text) as item
    into v
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.id = p_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'token_no', v.token_no, 'firm', v.shop_name, 'item', v.item, 'status', v.status, 'decision', v.decision,
    -- the firm's salesperson, only while they are still allowed to work customers (never marketing, warehouse, driver)
    'salesperson_id', case when app.is_dealer_salesperson(v.salesperson_id) then v.salesperson_id end,
    'approver_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where p.is_active and p.approval_status = 'APPROVED'
         and (p.role::text = 'super_admin'
              or (p.role::text = 'manager'
                  and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb))),
    'dealer_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where v.org_status = 'ACTIVE' and p.dealer_org_id = v.dealer_org_id
         and p.is_active and p.approval_status = 'APPROVED' and not p.dealer_blocked
         and p.role::text in ('dealer_owner','dealer_staff')
         and (p.id = v.raised_by or p.role::text = 'dealer_owner')),
    -- Team people holding a duty that has an open task on this complaint, per duty.
    'duty_ids', (
      select coalesce(jsonb_object_agg(d.duty, d.ids), '{}'::jsonb) from (
        select k.duty, jsonb_agg(distinct p.id) as ids
          from public.complaint_tasks k
          join public.profiles p
            on p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED'
           and app.effective_permissions(p.role::text, p.department, p.permissions) -> k.duty = 'true'::jsonb
         where k.complaint_id = p_id and k.status = 'OPEN'
         group by k.duty) d),
    'driver_id', (
      select k.assignee from public.complaint_tasks k
       where k.complaint_id = p_id and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.assignee is not null
       order by (k.status = 'OPEN') desc limit 1));
end $$;
-- <<< 046:schema

-- >>> 047:schema
-- ---------------------------------------------------------------------
-- 1. Dealer-safe columns. Everything on this table is readable by the dealer who owns the row.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints add column if not exists received_at     timestamptz;
alter table public.dealer_complaints add column if not exists credit_note_ref text;

alter table public.dealer_complaints drop constraint if exists dealer_complaints_credit_ref_check;
alter table public.dealer_complaints add constraint dealer_complaints_credit_ref_check check (
  credit_note_ref is null or char_length(credit_note_ref) between 1 and 60);

-- ---------------------------------------------------------------------
-- 2. What happens to a returned item. Internal only: read and written through the functions below, never selected.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_returns (
  complaint_id       uuid primary key references public.dealer_complaints(id) on delete cascade,
  recommended_bucket text check (recommended_bucket is null or recommended_bucket in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP')),
  recommended_note   text check (recommended_note is null or char_length(recommended_note) <= 500),
  recommended_by     uuid references public.profiles(id) on delete set null,
  recommended_at     timestamptz,
  confirmed_bucket   text check (confirmed_bucket is null or confirmed_bucket in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP')),
  confirmed_note     text check (confirmed_note is null or char_length(confirmed_note) <= 500),
  confirmed_by       uuid references public.profiles(id) on delete set null,
  confirmed_at       timestamptz
);
create index if not exists complaint_returns_recommended_by_idx on public.complaint_returns(recommended_by);
create index if not exists complaint_returns_confirmed_by_idx on public.complaint_returns(confirmed_by);
create index if not exists complaint_returns_confirmed_at_idx on public.complaint_returns(confirmed_at desc) where confirmed_at is not null;

create index if not exists complaint_tasks_sla_idx on public.complaint_tasks(due_at)
  where kind = 'RECEIVE' and status = 'OPEN' and escalated_at is null;

-- ---------------------------------------------------------------------
-- 3. The return SLA. Owner-editable (047:access); a missing or malformed value reads as 24 hours.
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value) values ('return_sla', '{"hours": 24}'::jsonb)
on conflict (key) do nothing;

create or replace function app.return_sla_hours() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when jsonb_typeof(s.value -> 'hours') = 'number'
                then least(greatest(round((s.value ->> 'hours')::numeric), 1), 720)::int end
      from public.app_settings s
     where s.key = 'return_sla'), 24)
$$;

-- The accounts task of a complaint whose office decision asked for a credit note. True only when it was created now.
create or replace function app.ensure_credit_task(p_complaint uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  insert into public.complaint_tasks (complaint_id, duty, kind, role)
  select d.complaint_id, 'ops_accounts', 'ACCOUNTS', 'OWNER'
    from public.complaint_decisions d
   where d.complaint_id = p_complaint and d.credit_required
  on conflict (complaint_id, duty, kind) do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- ---------------------------------------------------------------------
-- 4. Driver pickup -> receiving. 036 body plus the RECEIVE task, created before the status changes so that the 046 trigger
--    (which finishes the PICKUP task and settles coordination tasks) already sees open work. (047)
-- ---------------------------------------------------------------------
create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_id   uuid;
  v_no   text;
begin
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  select c.id into v_id
    from public.dealer_complaints c
   where c.pickup_token = p_token and c.status = 'APPROVED' and c.picked_up_at is null
     for update;
  if v_id is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (v_id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours()))
  on conflict (complaint_id, duty, kind) do nothing;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where id = v_id
  returning token_no into v_no;

  return jsonb_build_object('id', v_id, 'token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- Returns that were already picked up, and not closed, when 047 arrived join the queue with a fresh window.
insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
select c.id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours())
  from public.dealer_complaints c
 where c.status = 'PICKED_UP'
on conflict (complaint_id, duty, kind) do nothing;

-- ---------------------------------------------------------------------
-- 5. Triage. Receiving recommends, the warehouse confirms. No price or cost in or out.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_returns(p_complaint uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal()
       and (app.has_ops_duty('ops_receiving') or app.has_ops_duty('ops_warehouse') or app.can_approve_dealers()), false) then
    raise exception 'Returns are for receiving and the warehouse' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'pending', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at nulls last), '[]'::jsonb) from (
        select k.complaint_id, k.due_at, c.token_no, c.decision, c.picked_up_at, c.collector_name,
               coalesce(p.name, c.product_text) as item, p.sku_code as sku, o.shop_name as firm,
               r.recommended_bucket, r.recommended_note, r.recommended_at, rp.full_name as recommended_by_name
          from public.complaint_tasks k
          join public.dealer_complaints c on c.id = k.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.complaint_returns r on r.complaint_id = k.complaint_id
          left join public.profiles rp on rp.id = r.recommended_by
         where k.kind = 'RECEIVE' and k.status = 'OPEN' and c.status = 'PICKED_UP'
           and (p_complaint is null or k.complaint_id = p_complaint)
         order by k.due_at nulls last
         limit 300
      ) t),
    'history', (
      select coalesce(jsonb_agg(to_jsonb(h) order by h.confirmed_at desc), '[]'::jsonb) from (
        select r.complaint_id, r.recommended_bucket, r.recommended_note, r.confirmed_bucket, r.confirmed_note, r.confirmed_at,
               cp.full_name as confirmed_by_name, c.token_no, coalesce(p.name, c.product_text) as item, o.shop_name as firm
          from public.complaint_returns r
          join public.dealer_complaints c on c.id = r.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.profiles cp on cp.id = r.confirmed_by
         where r.confirmed_at is not null
           and (p_complaint is null or r.complaint_id = p_complaint)
         order by r.confirmed_at desc
         limit 20
      ) h));
end $$;

create or replace function public.ops_recommend_triage(p_complaint_id uuid, p_bucket text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_due  timestamptz;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_receiving'), false) then
    raise exception 'Only receiving recommends what happens to a return' using errcode = '42501';
  end if;
  if p_bucket is null or p_bucket not in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP') then
    raise exception 'Pick what should happen to the item' using errcode = '22023';
  end if;

  -- The lock keeps a recommendation and the warehouse's confirmation from passing each other.
  select k.due_at into v_due
    from public.complaint_tasks k
    join public.dealer_complaints c on c.id = k.complaint_id
   where k.complaint_id = p_complaint_id and k.duty = 'ops_receiving' and k.kind = 'RECEIVE' and k.status = 'OPEN'
     and c.status = 'PICKED_UP'
     for update of k;
  if not found then
    raise exception 'This return is not waiting to be received' using errcode = '22023';
  end if;

  insert into public.complaint_returns (complaint_id, recommended_bucket, recommended_note, recommended_by, recommended_at)
  values (p_complaint_id, p_bucket, v_note, auth.uid(), now())
  on conflict (complaint_id) do update
    set recommended_bucket = excluded.recommended_bucket, recommended_note = excluded.recommended_note,
        recommended_by = excluded.recommended_by, recommended_at = excluded.recommended_at;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (p_complaint_id, 'ops_warehouse', 'TRIAGE', 'OWNER', v_due)
  on conflict (complaint_id, duty, kind) do nothing;

  return jsonb_build_object('complaint_id', p_complaint_id);
end $$;

create or replace function public.ops_confirm_triage(p_complaint_id uuid, p_bucket text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_note   text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_credit boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_warehouse'), false) then
    raise exception 'Only the warehouse manager confirms a return' using errcode = '42501';
  end if;
  if p_bucket is null or p_bucket not in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP') then
    raise exception 'Pick what happens to the item' using errcode = '22023';
  end if;

  perform 1
    from public.complaint_tasks k
    join public.dealer_complaints c on c.id = k.complaint_id
   where k.complaint_id = p_complaint_id and k.duty = 'ops_receiving' and k.kind = 'RECEIVE' and k.status = 'OPEN'
     and c.status = 'PICKED_UP'
     for update of k;
  if not found then
    raise exception 'This return is not waiting for confirmation' using errcode = '22023';
  end if;

  insert into public.complaint_returns (complaint_id, confirmed_bucket, confirmed_note, confirmed_by, confirmed_at)
  values (p_complaint_id, p_bucket, v_note, auth.uid(), now())
  on conflict (complaint_id) do update
    set confirmed_bucket = excluded.confirmed_bucket, confirmed_note = excluded.confirmed_note,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at;

  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind in ('RECEIVE','TRIAGE') and status = 'OPEN';

  update public.dealer_complaints
     set received_at = coalesce(received_at, now()), updated_at = now()
   where id = p_complaint_id;

  -- Before settling: the accounts task is open work, so coordination tasks stay open until it is done.
  v_credit := app.ensure_credit_task(p_complaint_id);
  perform app.settle_complaint_tasks(p_complaint_id);

  return jsonb_build_object('complaint_id', p_complaint_id, 'credit', v_credit);
end $$;

-- ---------------------------------------------------------------------
-- 6. Stage 5: the credit note number, and nothing else about it.
-- ---------------------------------------------------------------------
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$'
     or v_ref ~* '(^|[^a-z])(rs\.?\s+[0-9]|rs\.[0-9]|inr\s*[0-9])' then
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;

-- 046 body plus: the three tasks above have their own functions, the last task of a decision without a pickup opens the
-- accounts task when credit was asked for, and the last task after a recorded credit note closes the complaint. (047)
create or replace function public.ops_complete_task(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        record;
  v_c      record;
  v_note   text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_credit boolean := false;
  v_closed boolean := false;
begin
  select k.complaint_id, k.duty, k.kind, k.role, k.status into v
    from public.complaint_tasks k where k.id = p_id for update;
  if not found or not coalesce(app.is_internal() and app.has_ops_duty(v.duty), false) then
    raise exception 'This task is not one of yours' using errcode = '42501';
  end if;
  if v.role <> 'OWNER' then
    raise exception 'This task is for coordination only. Another team marks the work done.' using errcode = '22023';
  end if;
  if v.status <> 'OPEN' then
    raise exception 'This task is already closed' using errcode = '22023';
  end if;
  if v.kind = 'PICKUP' then
    raise exception 'A pickup is completed by scanning the dealer''s QR code' using errcode = '22023';
  end if;
  if v.kind in ('RECEIVE','TRIAGE') then
    raise exception 'A return is finished when the warehouse manager confirms what happens to the item' using errcode = '22023';
  end if;
  if v.kind = 'ACCOUNTS' then
    raise exception 'Enter the credit note number to finish this' using errcode = '22023';
  end if;
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid(),
         details = case when v_note is null then details else details || jsonb_build_object('note', v_note) end
   where id = p_id;

  if not exists (select 1 from public.complaint_tasks t
                  where t.complaint_id = v.complaint_id and t.role = 'OWNER' and t.status = 'OPEN') then
    select c.decision, c.credit_note_ref into v_c from public.dealer_complaints c where c.id = v.complaint_id;
    if v_c.credit_note_ref is not null then
      update public.dealer_complaints
         set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
       where id = v.complaint_id and status in ('APPROVED','PICKED_UP');
      v_closed := found;
    elsif v_c.decision in ('REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY') then
      v_credit := app.ensure_credit_task(v.complaint_id);
    end if;
  end if;

  perform app.settle_complaint_tasks(v.complaint_id);
  return jsonb_build_object('id', p_id, 'complaint_id', v.complaint_id, 'status', 'DONE', 'credit', v_credit, 'closed', v_closed);
end $$;

-- ---------------------------------------------------------------------
-- 7. SLA escalation. Claims each overdue return once, however many servers ask at the same moment.
-- ---------------------------------------------------------------------
create or replace function public.ops_claim_overdue_escalations() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_to    jsonb;
begin
  with due as (
    select k.id
      from public.complaint_tasks k
      join public.dealer_complaints c on c.id = k.complaint_id and c.status = 'PICKED_UP'
     where k.kind = 'RECEIVE' and k.status = 'OPEN' and k.escalated_at is null and k.due_at < now()
     order by k.due_at
     limit 50
     for update of k skip locked
  ), claimed as (
    update public.complaint_tasks t
       set escalated_at = now()
      from due
     where t.id = due.id and t.escalated_at is null
    returning t.complaint_id, t.due_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('complaint_id', cl.complaint_id, 'due_at', cl.due_at,
                                               'token_no', c.token_no, 'firm', o.shop_name) order by cl.due_at), '[]'::jsonb)
    into v_items
    from claimed cl
    join public.dealer_complaints c on c.id = cl.complaint_id
    join public.dealer_orgs o on o.id = c.dealer_org_id;

  if v_items = '[]'::jsonb then
    return jsonb_build_object('items', v_items, 'recipient_ids', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(p.id), '[]'::jsonb) into v_to
    from public.profiles p
   where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'ops_warehouse' = 'true'::jsonb;
  if v_to = '[]'::jsonb then
    select coalesce(jsonb_agg(p.id), '[]'::jsonb) into v_to
      from public.profiles p
     where p.role::text = 'super_admin' and p.is_active and p.approval_status = 'APPROVED';
  end if;

  return jsonb_build_object('items', v_items, 'recipient_ids', v_to);
end $$;

-- ---------------------------------------------------------------------
-- 8. Handover voucher. Words and numbers of the delivery only. Null when the ticket has nothing to hand over.
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_voucher_data(p_complaint_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if not coalesce(app.is_internal() and not app.is_digital_marketing()
       and (app.can_approve_dealers()
            or exists (select 1 from public.complaint_tasks t
                        where t.complaint_id = p_complaint_id and t.duty in ('ops_dispatch','ops_service')
                          and app.has_ops_duty(t.duty))), false) then
    raise exception 'You cannot print the handover voucher for this ticket' using errcode = '42501';
  end if;
  select jsonb_build_object(
           'token_no', c.token_no, 'firm', o.shop_name, 'dealer_code', o.dealer_code, 'city', o.city,
           'item', coalesce(p.name, c.product_text), 'sku', p.sku_code, 'qty', 1,
           'decision', c.decision, 'charge', c.charge_mode,
           'driver_name', c.driver_name, 'vehicle_no', c.vehicle_no)
    into v
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.id = p_complaint_id
     and c.status in ('APPROVED','PICKED_UP','CLOSED')
     and c.decision in ('RETURN','REPLACEMENT','REPAIR_SERVICE','SPARE_SUPPLY','SERVICE');
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 9. The staff detail read: 046 body plus received_at and credit_note_ref. (047)
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_internal(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_org  uuid;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    return null;
  end if;
  select to_jsonb(t) into v_row from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.description, c.voice_path, c.photos,
           c.product_id, c.variant_id, c.product_text, c.dealer_message, c.picked_up_at, c.collector_name,
           c.pickup_photo_path, c.dealer_org_id, o.shop_name as firm, o.dealer_code, o.mobile as firm_mobile,
           pr.full_name as raised_by_name, rp.full_name as registered_by_name, p.name as product_name, p.sku_code as product_sku,
           c.service_mode, c.charge_mode, c.driver_name, c.vehicle_no, c.assigned_at, c.received_at, c.credit_note_ref,
           app.complaint_closable(c.id, c.status, c.decision) as closable,
           (select to_jsonb(i) from (
               select ci.recommendation, ci.notes, ci.photos, ci.created_at, ip.full_name as inspector_name,
                      ci.priority, ci.service_location, ci.estimated_cost
                 from public.complaint_inspections ci
                 left join public.profiles ip on ip.id = ci.inspector_id
                where ci.complaint_id = c.id) i) as inspection,
           (select to_jsonb(d) from (
               select cd.priority, cd.service_location, cd.approved_cost, cd.credit_required, cd.office_note, cd.decided_at,
                      dp.full_name as decided_by_name
                 from public.complaint_decisions cd
                 left join public.profiles dp on dp.id = cd.decided_by
                where cd.complaint_id = c.id) d) as office,
           (select coalesce(jsonb_agg(jsonb_build_object('duty', ct.duty, 'kind', ct.kind, 'role', ct.role, 'status', ct.status)
                                      order by ct.created_at, ct.role, ct.kind), '[]'::jsonb)
              from public.complaint_tasks ct where ct.complaint_id = c.id) as tasks
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.profiles pr on pr.id = c.raised_by
      left join public.profiles rp on rp.id = c.registered_by
      left join public.products p on p.id = c.product_id
     where c.id = p_id
  ) t;
  return v_row;
end $$;

-- ---------------------------------------------------------------------
-- 10. Alerts: the kinds this batch sends.
-- ---------------------------------------------------------------------
alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (
  kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED','COMPLAINT_ASSIGNED','OPS_TASK_NEW',
           'RETURN_PICKED_UP','RETURN_TRIAGE_READY','RETURN_SLA_ESCALATED','CREDIT_NOTE_NEEDED','CREDIT_NOTE_DONE'));
-- <<< 047:schema

-- >>> 048:schema
create index if not exists customer_visits_handed_from_idx
  on public.customer_visits (handed_over_from) where handed_over_from is not null;
-- <<< 048:schema

-- >>> 049:schema
-- ---------------------------------------------------------------------
-- 1. Complaint location: kept for the records, no longer asked for.
-- ---------------------------------------------------------------------
alter table public.complaint_inspections alter column service_location set default 'DEALER_POINT';
alter table public.complaint_decisions   alter column service_location set default 'DEALER_POINT';

-- The assessment and decision functions name the column in their insert, so a call without a location would store null
-- and never reach the default.
create or replace function app.default_service_location() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.service_location := coalesce(new.service_location, 'DEALER_POINT');
  return new;
end $$;
drop trigger if exists complaint_inspections_default_location on public.complaint_inspections;
create trigger complaint_inspections_default_location before insert on public.complaint_inspections
  for each row execute function app.default_service_location();
drop trigger if exists complaint_decisions_default_location on public.complaint_decisions;
create trigger complaint_decisions_default_location before insert on public.complaint_decisions
  for each row execute function app.default_service_location();

-- ---------------------------------------------------------------------
-- 2. Who may be a dealer's salesperson: the 030 rule narrowed to sales_staff. The other conditions are unchanged
--    (active, approved, handles customers). Every reader of this function follows: the pickers, registration, approval
--    and the complaint alerts.
-- ---------------------------------------------------------------------
create or replace function app.is_dealer_salesperson(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and p.role::text = 'sales_staff'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb
  )
$$;

-- Every write of the column, whichever function makes it. A value that is not being changed is left alone, so a firm
-- whose salesperson has since left can still be suspended or edited.
create or replace function app.guard_dealer_salesperson() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.salesperson_id is not distinct from old.salesperson_id then
    return new;
  end if;
  if new.salesperson_id is not null and not coalesce(app.is_dealer_salesperson(new.salesperson_id), false) then
    raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists dealer_orgs_guard_salesperson on public.dealer_orgs;
create trigger dealer_orgs_guard_salesperson before insert or update of salesperson_id on public.dealer_orgs
  for each row execute function app.guard_dealer_salesperson();

-- ---------------------------------------------------------------------
-- 3. The invite carries the salesperson. dealer_invites has no client grant or policy, so only the functions write it.
-- ---------------------------------------------------------------------
alter table public.dealer_invites add column if not exists salesperson_id uuid references public.profiles(id) on delete set null;
create index if not exists dealer_invites_salesperson_idx on public.dealer_invites(salesperson_id) where salesperson_id is not null;

-- 030 body plus p_salesperson_id. The ten-argument form is dropped in 049:access.
create or replace function public.create_dealer_invite(
  p_kind text, p_code_hash text, p_token_hash text,
  p_firm text default null, p_name text default null, p_mobile text default null,
  p_brands text[] default null, p_customer uuid default null, p_profile uuid default null, p_hours int default 4,
  p_salesperson_id uuid default null
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_firm    text := btrim(coalesce(p_firm, ''));
  v_name    text := btrim(coalesce(p_name, ''));
  v_mobile  text := btrim(coalesce(p_mobile, ''));
  v_brands  public.brand_pool[] := '{}';
  v_org     uuid;
  v_profile uuid;
  v_sales   uuid;
  v_expires timestamptz;
begin
  if v_uid is null or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot invite dealers' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 48 then
    raise exception 'An invite lasts 1 to 48 hours' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Bad invite' using errcode = '22023';
  end if;

  if p_kind = 'OWNER' then
    if not coalesce(app.has_permission('manage_customers'), false) then
      raise exception 'You cannot invite dealers' using errcode = '42501';
    end if;
    -- A salesperson's invite is their own. The owner and managers must name a Sales Staff member; neither is ever the
    -- fallback.
    if coalesce(app.role()::text = 'sales_staff', false) then
      if p_salesperson_id is not null and p_salesperson_id <> v_uid then
        raise exception 'Only a manager or the owner can invite a dealer for another salesperson' using errcode = '42501';
      end if;
      v_sales := v_uid;
    elsif p_salesperson_id is null then
      raise exception 'Choose the assigned salesperson' using errcode = '22023';
    else
      v_sales := p_salesperson_id;
    end if;
    if not coalesce(app.is_dealer_salesperson(v_sales), false) then
      raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
    end if;
    if length(v_firm) not between 2 and 120 then
      raise exception 'Enter the firm name' using errcode = '22023';
    end if;
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter the contact name' using errcode = '22023';
    end if;
    if v_mobile !~ '^[6-9][0-9]{9}$' then
      raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
    end if;
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if p_customer is not null and not exists (
         select 1 from public.customers c where c.id = p_customer and c.segment::text in ('B2B_REGISTERED','B2B_UNREGISTERED')) then
      raise exception 'Only B2B customers can be invited as dealers' using errcode = '22023';
    end if;
    if exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                where p.phone = v_mobile and p.role::text in ('dealer_owner','dealer_staff') and o.status <> 'REVOKED') then
      raise exception 'This mobile number already has a dealer account' using errcode = '23505';
    end if;
  elsif p_kind = 'REINSTALL' then
    if not app.can_approve_dealers() then
      raise exception 'Only the owner or a manager with customers can issue a re-install code' using errcode = '42501';
    end if;
    select p.id, p.dealer_org_id, p.full_name, p.phone, o.shop_name
      into v_profile, v_org, v_name, v_mobile, v_firm
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That dealer login is not open for a re-install code' using errcode = '22023';
    end if;
  else
    raise exception 'Unknown invite type' using errcode = '22023';
  end if;

  -- One live invite per mobile number: a new one replaces the old.
  update public.dealer_invites set revoked_at = now()
   where mobile = v_mobile and kind = p_kind and used_at is null and revoked_at is null;

  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, profile_id, firm_name, contact_name, mobile,
                                     suggested_brands, customer_id, expires_at, created_by, salesperson_id)
  values (p_code_hash, p_token_hash, p_kind, v_org, v_profile, v_firm, v_name, v_mobile,
          v_brands, case when p_kind = 'OWNER' then p_customer end, now() + make_interval(hours => p_hours), v_uid, v_sales)
  returning expires_at into v_expires;
  return v_expires;
end $$;

-- 031 body. Only the choice of salesperson changes: the invite's, else the customer's, else the inviter, and each only
-- while that person is a Sales Staff member. Otherwise the firm waits unassigned for the approver to choose.
create or replace function public.register_dealer_from_invite(
  p_invite uuid, p_token_hash text, p_user uuid, p_dealer_code text, p_firm text, p_name text, p_key_hash text, p_ua text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v           public.dealer_invites%rowtype;
  v_org       uuid;
  v_profile   uuid;
  v_code      text;
  v_status    text;
  v_firm      text := btrim(coalesce(p_firm, ''));
  v_name      text := btrim(coalesce(p_name, ''));
  v_sales     uuid;
  v_device    uuid;
  v_seats     int;
  v_firm_code text;
begin
  select * into v from public.dealer_invites i where i.id = p_invite for update;
  if not found or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or v.failed_attempts >= 5 or v.token_hash is distinct from p_token_hash then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad device' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_devices d
              where d.key_hash = p_key_hash and d.revoked_at is null
                and not (d.kind = 'dealer' and d.profile_id is not distinct from v.profile_id)) then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  if v.kind = 'OWNER' then
    if length(v_firm) not between 2 and 120 or length(v_name) not between 2 and 100 then
      raise exception 'Enter the firm name and your name' using errcode = '22023';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    v_sales := v.salesperson_id;
    if not coalesce(app.is_dealer_salesperson(v_sales), false) then
      select c.assigned_salesman_id into v_sales from public.customers c where c.id = v.customer_id;
      if not coalesce(app.is_dealer_salesperson(v_sales), false) then
        v_sales := case when app.is_dealer_salesperson(v.created_by) then v.created_by end;
      end if;
    end if;

    insert into public.dealer_orgs (shop_name, dealer_code, status, contact_name, mobile, allowed_brands, salesperson_id,
                                    customer_id, created_by, status_changed_at)
    values (v_firm, p_dealer_code, 'PENDING', v_name, v.mobile, v.suggested_brands, v_sales, v.customer_id, v.created_by, now())
    returning id into v_org;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_owner', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'STAFF' then
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter your name' using errcode = '22023';
    end if;
    select o.id, o.status, o.max_sub_users, o.dealer_code into v_org, v_status, v_seats, v_firm_code
      from public.dealer_orgs o where o.id = v.dealer_org_id for update;
    if v_status is distinct from 'ACTIVE' or coalesce(p_dealer_code, '') !~ ('^' || v_firm_code || '-S[0-9]{1,2}$') then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    if app.dealer_seats_used(v_org) >= v_seats then
      raise exception 'Your firm has no free team login' using errcode = 'P0001';
    end if;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_staff', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'REINSTALL' then
    select p.id, p.dealer_org_id, p.employee_code, case when p.approval_status::text = 'APPROVED' then o.status else 'PENDING' end
      into v_profile, v_org, v_code, v_status
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = v.profile_id and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s where s.profile_id = v_profile;
    update public.staff_devices set revoked_at = now() where profile_id = v_profile and kind = 'dealer' and revoked_at is null;
    -- The new phone sets a new password on the activation screen (this also covers a forgotten one).
    update public.profiles set activated_at = null where id = v_profile;
  else
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;

  insert into public.staff_devices as d (kind, profile_id, key_hash, ua_summary, last_seen_at, created_by)
  values ('dealer', v_profile, p_key_hash, left(p_ua, 120), now(), v_profile)
  on conflict (key_hash) do update
     set revoked_at = null, bound_at = now(), last_seen_at = now(), ua_summary = excluded.ua_summary
   where d.kind = 'dealer' and d.profile_id = excluded.profile_id
  returning d.id into v_device;
  if v_device is null then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  update public.dealer_invites set used_at = now(), profile_id = v_profile, dealer_org_id = v_org where id = v.id;
  return jsonb_build_object('dealer_code', v_code, 'org_status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- 4. Approval: the 043 body with the salesperson check worded for people. A salesperson approving their own dealer keeps
--    the firm's salesperson while that person still qualifies, else takes it themselves.
-- ---------------------------------------------------------------------
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2,
  p_pricing_policy text default null, p_markup numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_approver    boolean := coalesce(app.can_approve_dealers(), false);
  v_status      text;
  v_current     uuid;
  v_brands      public.brand_pool[];
  v_person      uuid;
  v_salesperson uuid := p_salesperson;
  v_seats       int := p_seats;
begin
  if not v_approver then
    if not app.salesperson_can_approve_dealers() then
      raise exception 'You cannot manage dealers' using errcode = '42501';
    end if;
    if p_approve is distinct from true then
      raise exception 'Only a manager or the owner can reject a registration' using errcode = '42501';
    end if;
    if p_pricing_policy is distinct from 'MRP' then
      raise exception 'A salesperson can approve with MRP only' using errcode = '42501';
    end if;
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status, o.salesperson_id into v_status, v_current from public.dealer_orgs o where o.id = p_org for update;
  -- Before the status check, so another firm's state is never told.
  if not v_approver and not app.salesperson_owns_dealer(p_org) then
    raise exception 'You can approve only the dealers you invited' using errcode = '42501';
  end if;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;
  if not v_approver then
    v_salesperson := case when app.is_dealer_salesperson(v_current) then v_current else auth.uid() end;
    v_seats := 2;
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if v_salesperson is null then
      raise exception 'Choose the assigned salesperson' using errcode = '22023';
    end if;
    if not coalesce(app.is_dealer_salesperson(v_salesperson), false) then
      raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
    end if;
    if v_seats is null or v_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    if not v_approver then
      insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
      values (p_org, null, 'MRP', null, auth.uid(), now())
      on conflict (dealer_org_id) where profile_id is null do update
         set policy = 'MRP', markup_pct = null, updated_by = excluded.updated_by, updated_at = now();
    elsif p_pricing_policy is not null then
      perform public.admin_set_dealer_pricing(p_org, p_pricing_policy, p_markup);
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = v_salesperson, max_sub_users = v_seats,
           approved_by = auth.uid(), approved_at = now(), status_changed_at = now()
     where id = p_org;
  else
    update public.dealer_orgs set status = 'REVOKED', status_changed_at = now() where id = p_org;
  end if;

  for v_person in select p.id from public.profiles p
                   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.approval_status = 'PENDING' loop
    perform set_config('app.dealer_target', v_person::text, true);
    if p_approve then
      update public.profiles set approval_status = 'APPROVED' where id = v_person;
    else
      update public.profiles set approval_status = 'REJECTED' where id = v_person;
    end if;
  end loop;
  perform set_config('app.dealer_target', '', true);

  if not p_approve then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
  end if;
end $$;

-- Give a firm another salesperson after it was approved. Approvers only; the salesperson is the one thing it changes.
create or replace function public.admin_update_dealer_org(p_org uuid, p_salesperson_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_salesperson_id is null then
    raise exception 'Choose the assigned salesperson' using errcode = '22023';
  end if;
  if not coalesce(app.is_dealer_salesperson(p_salesperson_id), false) then
    raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
  end if;
  update public.dealer_orgs
     set salesperson_id = p_salesperson_id
   where id = p_org and dealer_code is not null and status <> 'REVOKED';
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. A retired roster account comes back as INDFURN Team. Owner only, in one transaction: role, duties and the Active
--    switch together (profiles_retired_roles_inactive would refuse the switch on its own). app.guard_profile_write runs as
--    for any owner write and applies the ops_staff ceiling. Returns the Staff ID.
-- ---------------------------------------------------------------------
create or replace function public.owner_activate_as_team(p_profile uuid, p_duties text[]) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v        record;
  v_duties text[] := coalesce(p_duties, '{}');
begin
  if not coalesce(app.role()::text = 'super_admin', false) then
    raise exception 'Only the owner can activate Team accounts' using errcode = '42501';
  end if;
  if not (v_duties <@ array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) then
    raise exception 'Unknown Team duty' using errcode = '22023';
  end if;
  select p.role::text as role, p.department, p.is_active, p.employee_code into v
    from public.profiles p where p.id = p_profile for update;
  if not found or v.is_active or not (
       v.role in ('warehouse_staff','production_staff','accounts_staff','security_staff')
    or (v.role = 'manager' and coalesce(v.department, '') ~* '(warehouse|production|account|security)')) then
    raise exception 'This is not a retired account. Change its role from the staff list instead' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles r where r.manager_id = p_profile and r.is_active) then
    raise exception 'Active staff still report to this person. Move them to another manager first' using errcode = '22023';
  end if;

  update public.profiles set manager_id = null where manager_id = p_profile;
  update public.profiles
     set role = 'ops_staff',
         is_active = true,
         approval_status = 'APPROVED',
         manager_id = null,
         permissions = jsonb_build_object(
           'view_catalogue', true,
           'ops_dispatch',   'ops_dispatch'  = any (v_duties),
           'ops_receiving',  'ops_receiving' = any (v_duties),
           'ops_warehouse',  'ops_warehouse' = any (v_duties),
           'ops_service',    'ops_service'   = any (v_duties),
           'ops_accounts',   'ops_accounts'  = any (v_duties))
   where id = p_profile;
  -- A session left over from before the account was retired must not come back with it.
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  return v.employee_code;
end $$;

-- ---------------------------------------------------------------------
-- 6. Who dispatch can assign: every active Team member, dedicated drivers first (no desk duty, or a driver / delivery
--    designation). The 046 function plus the `driver` mark and the order.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_drivers() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.full_name, 'driver', d.driver) order by d.driver desc, d.full_name), '[]'::jsonb)
      from (
        select p.id, p.full_name,
               (not exists (select 1
                              from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) k
                             where app.effective_permissions(p.role::text, p.department, p.permissions) -> k = 'true'::jsonb)
                or coalesce(p.designation, '') ~* '(driver|delivery)') as driver
          from public.profiles p
         where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED') d);
end $$;
-- <<< 049:schema

-- >>> 050:schema
-- ---------------------------------------------------------------------
-- 1. The rule, for a named person and for the caller. A desk duty of Service or Accounts takes a person out of the
--    department branch.
-- ---------------------------------------------------------------------
create or replace function app.handles_return_pickup(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.profiles p
     cross join lateral (select app.effective_permissions(p.role::text, p.department, p.permissions) as flags) e
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and (p.role::text = 'super_admin'
            or (p.role::text = 'ops_staff'
                and (e.flags -> 'ops_dispatch'  = 'true'::jsonb
                  or e.flags -> 'ops_receiving' = 'true'::jsonb
                  or e.flags -> 'ops_warehouse' = 'true'::jsonb
                  or (e.flags -> 'ops_service'  is distinct from 'true'::jsonb
                  and e.flags -> 'ops_accounts' is distinct from 'true'::jsonb
                  and coalesce(p.department, '') ~* '(warehouse|logistic|despatch|dispatch)'))))
  )
$$;

-- app.is_internal() brings the rest: a registered session and a password of the person's own.
create or replace function app.can_handle_return_pickup() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.session_ok() and app.is_internal() and app.handles_return_pickup(auth.uid()), false)
$$;

-- ---------------------------------------------------------------------
-- 2. The two pickup functions: 036 and 047 bodies with the rule above as their gate. (050)
-- ---------------------------------------------------------------------
create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  select c.token_no, c.decision, c.status, c.picked_up_at, o.shop_name,
         coalesce(p.name, c.product_text) as item
    into v_row
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.pickup_token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object('token_no', v_row.token_no, 'firm', v_row.shop_name, 'decision', v_row.decision,
                            'item', v_row.item, 'status', v_row.status, 'picked_up_at', v_row.picked_up_at);
end $$;

create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_id   uuid;
  v_no   text;
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  select c.id into v_id
    from public.dealer_complaints c
   where c.pickup_token = p_token and c.status = 'APPROVED' and c.picked_up_at is null
     for update;
  if v_id is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (v_id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours()))
  on conflict (complaint_id, duty, kind) do nothing;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where id = v_id
  returning token_no into v_no;

  return jsonb_build_object('id', v_id, 'token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- ---------------------------------------------------------------------
-- 3. The pickup code, for the dealer it was issued to and nobody else. The same rows the dealer select policy gives, as
--    { complaint id: code }. pickup_token is left out of the column grant in 050:access, so this is the only read.
-- ---------------------------------------------------------------------
create or replace function public.my_dealer_pickup_tokens() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(c.id, c.pickup_token), '{}'::jsonb)
    from public.dealer_complaints c
   where coalesce(app.session_ok(), false)
     and c.dealer_org_id = app.dealer_org_id()
     and (app.role()::text = 'dealer_owner' or c.raised_by = auth.uid())
     and c.status = 'APPROVED'
     and c.pickup_token is not null
$$;

-- ---------------------------------------------------------------------
-- 4. Who dispatch can assign: Team people who can confirm the pickup, the Warehouse & Logistics drivers (no desk duty)
--    first. 049 body with the rule added. (050)
-- ---------------------------------------------------------------------
create or replace function public.ops_list_drivers() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.full_name, 'driver', d.driver) order by d.driver desc, d.full_name), '[]'::jsonb)
      from (
        select p.id, p.full_name,
               not exists (select 1
                             from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) k
                            where app.effective_permissions(p.role::text, p.department, p.permissions) -> k = 'true'::jsonb) as driver
          from public.profiles p
         where p.role::text = 'ops_staff' and app.handles_return_pickup(p.id)) d);
end $$;

-- 046 body; a person picked from the list must pass the same rule. A name typed in (an outside driver) is unchanged.
create or replace function public.ops_assign_pickup(p_complaint uuid, p_driver_id uuid, p_driver_name text, p_vehicle_no text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := nullif(left(trim(coalesce(p_driver_name, '')), 120), '');
  v_vehicle text := nullif(left(upper(trim(coalesce(p_vehicle_no, ''))), 20), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  if p_driver_id is not null then
    select p.full_name into v_name from public.profiles p
     where p.id = p_driver_id and p.role::text = 'ops_staff' and app.handles_return_pickup(p.id);
    if not found then
      raise exception 'This person does not handle return pickups. Pick a driver from the list.' using errcode = '22023';
    end if;
  end if;
  if v_name is null then
    raise exception 'Enter the driver''s name' using errcode = '22023';
  end if;
  if v_vehicle is null then
    raise exception 'Enter the vehicle number' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.status = 'OPEN'
   for update;
  if not found then
    raise exception 'This complaint has no open dispatch task' using errcode = '22023';
  end if;
  update public.dealer_complaints
     set driver_name = v_name, vehicle_no = v_vehicle, assigned_at = now(), updated_at = now()
   where id = p_complaint;
  update public.complaint_tasks
     set assignee = p_driver_id
   where complaint_id = p_complaint and duty = 'ops_dispatch' and role = 'OWNER' and status = 'OPEN';
  return jsonb_build_object('id', p_complaint, 'driver_id', p_driver_id);
end $$;

-- ---------------------------------------------------------------------
-- 5. A driver's own list. Open PICKUP tasks assigned to the caller, on a complaint still waiting to be collected. Where to
--    go, whom to call and what to load: no price, no cost, no pickup code, nothing from the assessment or the decision.
-- ---------------------------------------------------------------------
create or replace function public.ops_my_assigned_pickups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.assigned_at nulls last, t.token_no), '[]'::jsonb) from (
      select k.id as task_id, k.complaint_id, c.token_no, o.shop_name as firm_name, o.city, o.address,
             o.mobile as dealer_phone, coalesce(p.name, c.product_text) as item_label, c.vehicle_no, c.assigned_at
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
       where k.assignee = auth.uid() and k.kind = 'PICKUP' and k.status = 'OPEN' and c.status = 'APPROVED'
       order by c.assigned_at nulls last
       limit 100
    ) t);
end $$;

-- ---------------------------------------------------------------------
-- 6. The credit note number: 047 body with a wider amount check. (050)
-- ---------------------------------------------------------------------
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$'
     or v_ref ~* '(^|[^a-z])(rs|inr)\.?\s*[0-9]'     -- Rs45000, Rs. 45000, INR 45000
     or v_ref ~  '^[0-9]+\s*\.\s*[0-9]+\s*(/-?)?$'   -- 45000.00, 45000.5/-
     or v_ref ~  '^[0-9]+\s*/-$' then                -- 45000/-
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;
-- <<< 050:schema

-- >>> 051:schema
-- ---------------------------------------------------------------------
-- 1. A hidden draft waiting for photos may carry 0 prices (proposed prices are optional)
-- ---------------------------------------------------------------------
alter table public.products drop constraint if exists products_prices_vs_status;
alter table public.products add constraint products_prices_vs_status check (
  (mrp_price > 0 and dp_price > 0)
  or (publish_status in ('PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED') and not is_active)
);

-- ---------------------------------------------------------------------
-- 2. Up to 100 new products from one sheet, hidden, waiting for photos
-- ---------------------------------------------------------------------
-- p_products: [{ sku_code, name, brand, sub_brand?, categories[], tags[]?, description?, specs{}?, manufacturer_info?,
--                pieces_per_set?, mrp_price?, dp_price?, gst_rate?, variants: [{ variant_sku, color_name, color_hex?,
--                price_delta?, is_hero? }] }]
-- Photos are not accepted here (every colour starts with none). Returns
-- { created, failed, results: [{ sku, ok: true, id } | { sku, ok: false, error }] }.
create or replace function public.bulk_submit_product_drafts(p_products jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_item     jsonb;
  v_ord      bigint;
  v_results  jsonb := '[]'::jsonb;
  v_created  int := 0;
  v_failed   int := 0;
  v_sku      text;
  v_id       uuid;
  v_mrp      numeric;
  v_dp       numeric;
  v_gst      numeric;
  v_pieces   int;
  v_priced   boolean;
  v_variants jsonb;
  v_var      jsonb;
  v_vord     bigint;
  v_vsku     text;
  v_delta    numeric;
  v_heroes   int;
  v_hero     boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot submit products' using errcode = '42501';
  end if;
  if coalesce(jsonb_typeof(p_products), '') <> 'array' or jsonb_array_length(p_products) not between 1 and 100 then
    raise exception 'Send 1 to 100 products at a time' using errcode = '22023';
  end if;

  for v_item, v_ord in select t.value, t.ordinality from jsonb_array_elements(p_products) with ordinality as t loop
    v_sku := case when jsonb_typeof(v_item) = 'object' then upper(btrim(coalesce(v_item->>'sku_code', ''))) else '' end;
    begin
      if jsonb_typeof(v_item) <> 'object' then
        raise exception 'Product % is not in the expected form', v_ord using errcode = '22023';
      end if;
      perform app.assert_product_details(v_item);
      perform app.assert_product_tags(v_item);
      if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
        raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
      end if;
      -- a live or waiting product is never overwritten from a sheet
      if exists (select 1 from public.products p where p.sku_code = v_sku) then
        raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
      end if;

      -- prices are proposals and optional: both, or neither (stored as 0 and 0)
      v_mrp := case when nullif(v_item->'mrp_price', 'null'::jsonb) is null then 0 else app.json_amount(v_item->'mrp_price') end;
      v_dp  := case when nullif(v_item->'dp_price',  'null'::jsonb) is null then 0 else app.json_amount(v_item->'dp_price') end;
      v_gst := case when nullif(v_item->'gst_rate',  'null'::jsonb) is null then 18 else app.json_amount(v_item->'gst_rate') end;
      if v_mrp < 0 or v_dp < 0 then
        raise exception 'Prices cannot be negative' using errcode = '22023';
      end if;
      if v_gst < 0 or v_gst > 28 then
        raise exception 'Choose a GST rate' using errcode = '22023';
      end if;
      v_priced := v_mrp > 0 or v_dp > 0;
      if v_priced then
        if not (v_mrp > 0 and v_dp > 0) then
          raise exception 'Enter both MRP and DP, or leave both blank' using errcode = '22023';
        end if;
        perform app.assert_product_prices(v_mrp, v_dp, v_gst);
      end if;

      v_pieces := coalesce((v_item->>'pieces_per_set')::int, 1);
      if v_pieces not between 1 and 500 or length(coalesce(v_item->>'sub_brand', '')) > 60
         or length(coalesce(v_item->>'manufacturer_info', '')) > 1000 then
        raise exception 'Check pieces per set, sub-brand and manufacturer' using errcode = '22023';
      end if;

      v_variants := v_item->'variants';
      if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
        raise exception 'Add at least one colour' using errcode = '22023';
      end if;
      if jsonb_array_length(v_variants) not between 1 and 30 then
        raise exception 'Add 1 to 30 colours' using errcode = '22023';
      end if;
      select count(*) into v_heroes from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb;
      if v_heroes > 1 then
        raise exception 'Only one colour can be the main colour' using errcode = '22023';
      end if;

      -- hidden and waiting for photos, whoever sends it: the 039 trigger refuses anything else from a caller who needs approval
      insert into public.products (sku_code, name, brand, sub_brand, categories, tags, description, specs, manufacturer_info,
                                   mrp_price, dp_price, gst_rate, pieces_per_set, is_active, publish_status, submitted_by)
      values (v_sku, btrim(v_item->>'name'), (v_item->>'brand')::public.brand_pool,
              nullif(btrim(coalesce(v_item->>'sub_brand', '')), ''),
              array(select jsonb_array_elements_text(v_item->'categories')),
              array(select jsonb_array_elements_text(coalesce(v_item->'tags', '[]'::jsonb))),
              nullif(btrim(coalesce(v_item->>'description', '')), ''), coalesce(v_item->'specs', '{}'::jsonb),
              nullif(btrim(coalesce(v_item->>'manufacturer_info', '')), ''),
              v_mrp, v_dp, v_gst, v_pieces, false, 'PENDING_MEDIA', v_uid)
      returning id into v_id;

      for v_var, v_vord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
        if jsonb_typeof(v_var) <> 'object' then
          raise exception 'A colour is not in the expected form' using errcode = '22023';
        end if;
        v_vsku := upper(btrim(coalesce(v_var->>'variant_sku', '')));
        if v_vsku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
          raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
        end if;
        if length(btrim(coalesce(v_var->>'color_name', ''))) not between 1 and 60 then
          raise exception 'Enter each colour name' using errcode = '22023';
        end if;
        if coalesce(v_var->>'color_hex', '') !~ '^(#[0-9A-Fa-f]{6})?$' then
          raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
        end if;
        v_delta := case when nullif(v_var->'price_delta', 'null'::jsonb) is null then 0 else app.json_amount(v_var->'price_delta') end;
        if abs(v_delta) > 9999999 or (v_priced and least(v_mrp, v_dp) + v_delta <= 0) then
          raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
        end if;
        if exists (select 1 from public.product_variants x where x.variant_sku = v_vsku) then
          raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
        end if;
        v_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) or (v_heroes = 0 and v_vord = 1);
        insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
        values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), v_delta, '{}', v_hero, true);
      end loop;

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object('sku', v_sku, 'ok', true, 'id', v_id));
    exception when others then
      -- the sub-transaction rolled this one product back; the others in the sheet are untouched
      v_failed := v_failed + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'sku', v_sku, 'ok', false,
        'error', case
                   when sqlstate in ('22023','42501','P0002') then sqlerrm
                   when sqlstate = '23505' and sqlerrm not like 'duplicate key%' then sqlerrm
                   else 'This product could not be saved' end));
    end;
  end loop;

  return jsonb_build_object('created', v_created, 'failed', v_failed, 'results', v_results);
end $$;

-- ---------------------------------------------------------------------
-- 3. Photos confirmed on a draft: 039 body, plus "no price yet" goes to pricing instead of an error
-- ---------------------------------------------------------------------
-- Priced + a Manager or the owner -> PUBLISHED. Priced + anyone who needs approval -> PENDING_APPROVAL (hidden). Not priced ->
-- PENDING_PRICING (hidden): a Manager sets the price on To Price and publishes it. Never PUBLISHED for a caller who needs approval.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
  v_gst    numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price, p.gst_rate into v_status, v_mrp, v_dp, v_gst
    from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PENDING_MEDIA' then
    raise exception 'This product is not waiting for photos' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;

  if not (v_mrp > 0 and v_dp > 0) then
    update public.products
       set publish_status = 'PENDING_PRICING', is_active = false, review_note = null,
           submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_product_id;
  elsif app.needs_product_approval() then
    perform app.assert_product_prices(v_mrp, v_dp, v_gst);
    update public.products set publish_status = 'PENDING_APPROVAL', is_active = false, review_note = null, submitted_by = auth.uid()
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;
-- <<< 051:schema

-- >>> 053:schema
-- ---------------------------------------------------------------------
-- 1. Emergency info opt-in toggle on profiles
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists show_emergency_on_card boolean not null default false;

-- Refresh select p.* SQL functions after adding a column to public.profiles so their
-- compiled tuple descriptors match the table cleanly.
create or replace function public.my_profile() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.id = (select auth.uid()) and (select app.session_ok())
$$;

create or replace function public.staff_profiles() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where (select app.session_ok())
     and (
       p.id = (select auth.uid())
       or (select app.is_admin())
       or ((select app.is_manager()) and (select app.has_permission('manage_team'))
           and p.manager_id = (select auth.uid()) and app.is_team_role(p.role::text))
     )
$$;

-- Profile write guard: the 045 body plus show_emergency_on_card in the own-card-details allowance.
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015 / 053: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','show_emergency_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','show_emergency_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- 043: a salesperson may only move their own dealer's waiting firm login to approved.
    if old.role::text = 'dealer_owner' and old.approval_status::text = 'PENDING' and new.approval_status::text = 'APPROVED'
       and (to_jsonb(new) - array['approval_status','updated_at'])
         = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.salesperson_can_approve_dealers() and app.salesperson_owns_dealer(old.dealer_org_id) then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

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
      -- (045) INDFURN Team accounts and their duties are the owner's alone, in and out of the role.
      if new.role::text = 'ops_staff' or (tg_op = 'UPDATE' and old.role::text = 'ops_staff') then
        raise exception 'Only the owner can add or change INDFURN Team accounts' using errcode = '42501';
      end if;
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
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- ---------------------------------------------------------------------
-- 2. Public ID card scan log (service-role writes only; scoped RPC reads)
-- ---------------------------------------------------------------------
create table if not exists public.staff_card_scans (
  id                 bigserial primary key,
  profile_id         uuid not null references public.profiles(id) on delete cascade,
  employee_code      text not null,
  full_name          text not null,
  organisation       text,
  card_status        text not null check (card_status in ('ACTIVE', 'INACTIVE')),
  event_type         text not null default 'VIEW' check (event_type in ('VIEW', 'CALL', 'WHATSAPP', 'VCARD', 'EMERGENCY_CALL', 'FLIP')),
  city               text,
  region             text,
  country            text,
  device_label       text,
  visitor_hash       text,
  scanner_profile_id uuid references public.profiles(id) on delete set null,
  scanner_name       text,
  scanner_code       text,
  created_at         timestamptz not null default now()
);

create index if not exists staff_card_scans_created_idx
  on public.staff_card_scans(created_at desc, id desc);
create index if not exists staff_card_scans_profile_created_idx
  on public.staff_card_scans(profile_id, created_at desc);
create index if not exists staff_card_scans_revoked_idx
  on public.staff_card_scans(created_at desc)
  where card_status = 'INACTIVE';
create index if not exists staff_card_scans_scanner_idx
  on public.staff_card_scans(scanner_profile_id)
  where scanner_profile_id is not null;
-- <<< 053:schema

-- >>> 054:schema
-- ---------------------------------------------------------------------
-- 1. Discount limits on order lines (P0-1)
-- ---------------------------------------------------------------------
alter table public.order_items add column if not exists discount_set_by uuid references public.profiles(id) on delete set null;
create index if not exists order_items_discount_set_by_idx on public.order_items (discount_set_by);

-- A line copied unchanged from the order this one revises (create_order_revision is security invoker, so the copy
-- arrives as the person revising). Returns who gave that line its discount, or null when there is no such line.
create or replace function app.revision_source_line(p_order uuid, p_product uuid, p_variant uuid, p_base numeric,
                                                    p_type text, p_value numeric)
returns table (hit boolean, set_by uuid)
language sql stable security definer set search_path = '' as $$
  select true, i.discount_set_by
    from public.orders_quotes n
    join public.orders_quotes src on src.id = n.revision_of_id and src.customer_id = n.customer_id
    join public.order_items i on i.order_id = src.id
   where n.id = p_order
     and i.product_id is not distinct from p_product
     and i.variant_id is not distinct from p_variant
     and i.base_unit_price = p_base
     and i.discount_type::text is not distinct from p_type
     and i.discount_value = p_value
   limit 1
$$;

-- Out of stock, switched off, not live, or gone: such a product cannot be added or have its quantity raised.
create or replace function app.product_unorderable(p_product uuid, p_variant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_product is null
      or not exists (
           select 1 from public.products p
            where p.id = p_product and p.is_active and p.publish_status::text = 'PUBLISHED'
              and coalesce(p.specs ->> 'availability', '') <> 'Out of stock')
      or (p_variant is not null and not exists (
           select 1 from public.product_variants v where v.id = p_variant and v.product_id = p_product and v.is_active))
$$;

create or replace function app.guard_item_discount_cap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_new     numeric;
  v_old     numeric;
  v_typed   numeric;
  v_src     record;
  o         public.orders_quotes%rowtype;
begin
  -- SQL editor, service role and security definer functions owned by postgres write what they write.
  if current_user not in ('authenticated', 'anon') or v_uid is null then
    return new;
  end if;
  if coalesce(new.discount_value, 0) > 0 and new.discount_type is null then
    raise exception 'Choose percent or rupees for the discount' using errcode = '22023';
  end if;

  -- (054) out of stock: nothing new, and no more of it (lowering, removing and repricing stay possible)
  if (tg_op = 'INSERT' or new.requested_qty > old.requested_qty
      or new.product_id is distinct from old.product_id or new.variant_id is distinct from old.variant_id)
     and app.product_unorderable(new.product_id, new.variant_id) then
    -- a revision may carry a line over unchanged; quoting it is refused later (finalize_quotation)
    if not (tg_op = 'INSERT' and exists (
              select 1 from app.revision_source_line(new.order_id, new.product_id, new.variant_id, new.base_unit_price,
                                                     new.discount_type::text, new.discount_value))) then
      raise exception 'This product is out of stock and cannot be added to a quote.' using errcode = 'P0001';
    end if;
  end if;

  v_new := app.line_discount_pct(new.base_unit_price, new.net_unit_price, new.discount_type::text, new.discount_value);

  if tg_op = 'UPDATE' then
    v_old := app.line_discount_pct(old.base_unit_price, old.net_unit_price, old.discount_type::text, old.discount_value);
    if new.discount_type is not distinct from old.discount_type and new.discount_value = old.discount_value then
      -- the agreed discount is unchanged (a quantity change, or today's rate on a FIXED amount): the net price must still
      -- be what that discount gives
      v_typed := app.line_discount_pct(new.base_unit_price, new.base_unit_price, new.discount_type::text, new.discount_value);
      if v_new <= greatest(v_typed, v_old) + 0.01 then
        new.discount_set_by := old.discount_set_by;
        return new;
      end if;
    elsif v_new <= v_old + 0.01 then
      -- an earlier, higher discount may stay or come down; it stays under the limit it was given with
      new.discount_set_by := old.discount_set_by;
      return new;
    end if;
  else
    select * into v_src
      from app.revision_source_line(new.order_id, new.product_id, new.variant_id, new.base_unit_price,
                                    new.discount_type::text, new.discount_value);
    if coalesce(v_src.hit, false) and app.line_discount_pct(new.base_unit_price, new.base_unit_price, new.discount_type::text, new.discount_value) + 0.01 >= v_new then
      new.discount_set_by := v_src.set_by;
      return new;
    end if;
  end if;

  if v_new <= 0 then
    new.discount_set_by := null;
    return new;
  end if;
  if v_new > app.discount_cap_of(v_uid) then
    select * into o from public.orders_quotes q where q.id = new.order_id;
    if not (o.discount_approval_status::text = 'APPROVED' and v_new <= coalesce(o.discount_max_pct_snapshot, -1)) then
      raise exception 'The most you can discount is % percent. Ask your manager or the owner for anything above that.',
        trim_scale(app.discount_cap_of(v_uid)) using errcode = '42501';
    end if;
  end if;
  new.discount_set_by := v_uid;
  return new;
end $$;
drop trigger if exists order_items_zz_discount_cap on public.order_items;
create trigger order_items_zz_discount_cap before insert or update on public.order_items
  for each row execute function app.guard_item_discount_cap();

-- The first reason a draft cannot become a quotation, or null. Definer: an MRP-only salesperson cannot read products.
create or replace function app.quote_blockers(p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  o       public.orders_quotes%rowtype;
  i       record;
  v_pct   numeric;
  v_total numeric := 0;
  v_lines int := 0;
begin
  select * into o from public.orders_quotes q where q.id = p_order;
  if not found then
    return 'Order not found';
  end if;
  for i in select * from public.order_items x where x.order_id = p_order loop
    v_lines := v_lines + 1;
    if app.product_unorderable(i.product_id, i.variant_id) then
      return format('%s is out of stock or no longer in the catalogue. Remove it first.', i.name_snapshot);
    end if;
    if coalesce(i.discount_value, 0) > 0 and i.discount_type is null then
      return format('Choose percent or rupees for the discount on %s.', i.name_snapshot);
    end if;
    v_pct := app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value);
    if v_pct > 0 and i.discount_set_by is not null and v_pct > app.discount_cap_of(i.discount_set_by)
       and not (o.discount_approval_status::text = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1)) then
      return format('The discount on %s is above the allowed limit. Ask your manager or the owner.', i.name_snapshot);
    end if;
    -- MRP lines carry GST inside the rate; dealer price lines add it on top
    v_total := v_total + case when o.pricing_tier::text = 'MRP'
                                then round(i.net_unit_price * i.requested_qty, 2)
                              else round(i.net_unit_price * i.requested_qty, 2)
                                   + round(round(i.net_unit_price * i.requested_qty, 2) * i.gst_rate / 100, 2) end;
  end loop;
  if abs(coalesce(o.grand_total, 0) - v_total) > greatest(1, v_lines * 0.02) then
    return 'The quotation total does not match its items. Change a quantity to recalculate, then try again.';
  end if;
  return null;
end $$;

-- 007 body + (054) the lines are checked again before a number is given.
create or replace function public.finalize_quotation(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
  v_problem text;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can become a quotation' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  v_problem := app.quote_blockers(p_order);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  n := public.next_doc_number('QT');
  update public.orders_quotes set doc_type = 'QUOTATION', doc_number = n, status = 'QUOTATION_SENT' where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- ---------------------------------------------------------------------
-- 2. Who typed a product's prices (P0-2)
-- ---------------------------------------------------------------------
alter table public.products add column if not exists prices_set_by uuid references public.profiles(id) on delete set null;
create index if not exists products_prices_set_by_idx on public.products (prices_set_by);

-- One-time backfill, BEFORE the trigger exists on a first run: an unpublished product's prices are its submitter's.
update public.products
   set prices_set_by = submitted_by
 where prices_set_by is null and submitted_by is not null and publish_status::text <> 'PUBLISHED';

create or replace function app.stamp_price_author() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  -- no signed-in person (SQL editor, service role, a backfill): keep what was written
  if v_uid is null then
    return new;
  end if;
  if tg_op = 'INSERT'
     or new.mrp_price is distinct from old.mrp_price
     or new.dp_price is distinct from old.dp_price
     or new.gst_rate is distinct from old.gst_rate then
    new.prices_set_by := v_uid;
  else
    new.prices_set_by := old.prices_set_by;
  end if;
  return new;
end $$;
drop trigger if exists products_aa_price_author on public.products;
create trigger products_aa_price_author before insert or update on public.products
  for each row execute function app.stamp_price_author();

-- 042 body; (054) a caller who needs approval sees prices only where they typed them, on an unpublished product.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_gated boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  v_gated := app.needs_product_approval();
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', case when s.show then p.mrp_price end,
             'dp_price', case when s.show then p.dp_price end,
             'gst_rate', case when s.show then p.gst_rate end,
             'prices_visible', s.show,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', case when s.show then v.price_delta end,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     cross join lateral (
       select (not v_gated or (p.publish_status::text <> 'PUBLISHED' and p.prices_set_by = v_uid)) as show
     ) s
     where p.id = p_product_id
       and (not v_gated
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 051 body; (054) adding photos never makes the photo person the submitter of someone else's product.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
  v_gst    numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price, p.gst_rate into v_status, v_mrp, v_dp, v_gst
    from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PENDING_MEDIA' then
    raise exception 'This product is not waiting for photos' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;

  if not (v_mrp > 0 and v_dp > 0) then
    update public.products
       set publish_status = 'PENDING_PRICING', is_active = false, review_note = null,
           submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_product_id;
  elsif app.needs_product_approval() then
    perform app.assert_product_prices(v_mrp, v_dp, v_gst);
    update public.products set publish_status = 'PENDING_APPROVAL', is_active = false, review_note = null,
           submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;

-- 042 body; (054) a caller who needs approval never becomes the submitter of a priced product.
create or replace function public.resubmit_product_draft(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to resubmit products' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set
    publish_status = case when mrp_price > 0 and dp_price > 0 then 'PENDING_APPROVAL' else 'PENDING_PRICING' end,
    review_note = null,
    submitted_by = case
                     when app.needs_product_approval()
                       then coalesce(submitted_by, case when coalesce(mrp_price, 0) = 0 and coalesce(dp_price, 0) = 0 then auth.uid() end)
                     else auth.uid()
                   end
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED'
     and (not app.needs_product_approval() or submitted_by is null or submitted_by = auth.uid());
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Price floor (P1-13)
-- ---------------------------------------------------------------------
-- Checked at commit (deferred), so a save that writes the product and then its colours is judged as a whole. Only rows
-- being written are checked: an older live product does not block an unrelated change until its price is touched.
create or replace function app.check_publish_floor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  p         record;
begin
  if tg_table_name = 'products' then
    v_product := new.id;
  else
    v_product := new.product_id;
  end if;
  select x.id, x.mrp_price, x.dp_price, x.is_active, x.publish_status::text as status into p
    from public.products x where x.id = v_product;
  if not found or p.status <> 'PUBLISHED' or not p.is_active then
    return null;
  end if;
  if not (coalesce(p.mrp_price, 0) > 0 and coalesce(p.dp_price, 0) > 0) then
    raise exception 'A live product needs an MRP and a dealer price above zero' using errcode = '23514';
  end if;
  if exists (select 1 from public.product_variants v
              where v.product_id = v_product and v.is_active
                and least(p.mrp_price, p.dp_price) + coalesce(v.price_delta, 0) <= 0) then
    raise exception 'A colour price change brings a price to zero or below' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists products_publish_floor on public.products;
create constraint trigger products_publish_floor
  after insert or update of publish_status, is_active, mrp_price, dp_price on public.products
  deferrable initially deferred
  for each row execute function app.check_publish_floor();
drop trigger if exists product_variants_publish_floor on public.product_variants;
create constraint trigger product_variants_publish_floor
  after insert or update of price_delta, is_active, product_id on public.product_variants
  deferrable initially deferred
  for each row execute function app.check_publish_floor();

-- 051 body; (054) a colour on a draft with no prices yet can only add to a price.
create or replace function public.bulk_submit_product_drafts(p_products jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_item     jsonb;
  v_ord      bigint;
  v_results  jsonb := '[]'::jsonb;
  v_created  int := 0;
  v_failed   int := 0;
  v_sku      text;
  v_id       uuid;
  v_mrp      numeric;
  v_dp       numeric;
  v_gst      numeric;
  v_pieces   int;
  v_priced   boolean;
  v_variants jsonb;
  v_var      jsonb;
  v_vord     bigint;
  v_vsku     text;
  v_delta    numeric;
  v_heroes   int;
  v_hero     boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot submit products' using errcode = '42501';
  end if;
  if coalesce(jsonb_typeof(p_products), '') <> 'array' or jsonb_array_length(p_products) not between 1 and 100 then
    raise exception 'Send 1 to 100 products at a time' using errcode = '22023';
  end if;

  for v_item, v_ord in select t.value, t.ordinality from jsonb_array_elements(p_products) with ordinality as t loop
    v_sku := case when jsonb_typeof(v_item) = 'object' then upper(btrim(coalesce(v_item->>'sku_code', ''))) else '' end;
    begin
      if jsonb_typeof(v_item) <> 'object' then
        raise exception 'Product % is not in the expected form', v_ord using errcode = '22023';
      end if;
      perform app.assert_product_details(v_item);
      perform app.assert_product_tags(v_item);
      if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
        raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
      end if;
      -- a live or waiting product is never overwritten from a sheet
      if exists (select 1 from public.products p where p.sku_code = v_sku) then
        raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
      end if;

      -- prices are proposals and optional: both, or neither (stored as 0 and 0)
      v_mrp := case when nullif(v_item->'mrp_price', 'null'::jsonb) is null then 0 else app.json_amount(v_item->'mrp_price') end;
      v_dp  := case when nullif(v_item->'dp_price',  'null'::jsonb) is null then 0 else app.json_amount(v_item->'dp_price') end;
      v_gst := case when nullif(v_item->'gst_rate',  'null'::jsonb) is null then 18 else app.json_amount(v_item->'gst_rate') end;
      if v_mrp < 0 or v_dp < 0 then
        raise exception 'Prices cannot be negative' using errcode = '22023';
      end if;
      if v_gst < 0 or v_gst > 28 then
        raise exception 'Choose a GST rate' using errcode = '22023';
      end if;
      v_priced := v_mrp > 0 or v_dp > 0;
      if v_priced then
        if not (v_mrp > 0 and v_dp > 0) then
          raise exception 'Enter both MRP and DP, or leave both blank' using errcode = '22023';
        end if;
        perform app.assert_product_prices(v_mrp, v_dp, v_gst);
      end if;

      v_pieces := coalesce((v_item->>'pieces_per_set')::int, 1);
      if v_pieces not between 1 and 500 or length(coalesce(v_item->>'sub_brand', '')) > 60
         or length(coalesce(v_item->>'manufacturer_info', '')) > 1000 then
        raise exception 'Check pieces per set, sub-brand and manufacturer' using errcode = '22023';
      end if;

      v_variants := v_item->'variants';
      if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
        raise exception 'Add at least one colour' using errcode = '22023';
      end if;
      if jsonb_array_length(v_variants) not between 1 and 30 then
        raise exception 'Add 1 to 30 colours' using errcode = '22023';
      end if;
      select count(*) into v_heroes from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb;
      if v_heroes > 1 then
        raise exception 'Only one colour can be the main colour' using errcode = '22023';
      end if;

      -- hidden and waiting for photos, whoever sends it: the 039 trigger refuses anything else from a caller who needs approval
      insert into public.products (sku_code, name, brand, sub_brand, categories, tags, description, specs, manufacturer_info,
                                   mrp_price, dp_price, gst_rate, pieces_per_set, is_active, publish_status, submitted_by)
      values (v_sku, btrim(v_item->>'name'), (v_item->>'brand')::public.brand_pool,
              nullif(btrim(coalesce(v_item->>'sub_brand', '')), ''),
              array(select jsonb_array_elements_text(v_item->'categories')),
              array(select jsonb_array_elements_text(coalesce(v_item->'tags', '[]'::jsonb))),
              nullif(btrim(coalesce(v_item->>'description', '')), ''), coalesce(v_item->'specs', '{}'::jsonb),
              nullif(btrim(coalesce(v_item->>'manufacturer_info', '')), ''),
              v_mrp, v_dp, v_gst, v_pieces, false, 'PENDING_MEDIA', v_uid)
      returning id into v_id;

      for v_var, v_vord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
        if jsonb_typeof(v_var) <> 'object' then
          raise exception 'A colour is not in the expected form' using errcode = '22023';
        end if;
        v_vsku := upper(btrim(coalesce(v_var->>'variant_sku', '')));
        if v_vsku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
          raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
        end if;
        if length(btrim(coalesce(v_var->>'color_name', ''))) not between 1 and 60 then
          raise exception 'Enter each colour name' using errcode = '22023';
        end if;
        if coalesce(v_var->>'color_hex', '') !~ '^(#[0-9A-Fa-f]{6})?$' then
          raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
        end if;
        v_delta := case when nullif(v_var->'price_delta', 'null'::jsonb) is null then 0 else app.json_amount(v_var->'price_delta') end;
        if abs(v_delta) > 9999999 or (v_priced and least(v_mrp, v_dp) + v_delta <= 0) then
          raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
        end if;
        -- (054) with no price yet, a negative change could only be checked once the price exists: refuse it now
        if not v_priced and v_delta < 0 then
          raise exception 'A colour can only add to a price before the product has one' using errcode = '22023';
        end if;
        if exists (select 1 from public.product_variants x where x.variant_sku = v_vsku) then
          raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
        end if;
        v_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) or (v_heroes = 0 and v_vord = 1);
        insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
        values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), v_delta, '{}', v_hero, true);
      end loop;

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object('sku', v_sku, 'ok', true, 'id', v_id));
    exception when others then
      -- the sub-transaction rolled this one product back; the others in the sheet are untouched
      v_failed := v_failed + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'sku', v_sku, 'ok', false,
        'error', case
                   when sqlstate in ('22023','42501','P0002') then sqlerrm
                   when sqlstate = '23505' and sqlerrm not like 'duplicate key%' then sqlerrm
                   else 'This product could not be saved' end));
    end;
  end loop;

  return jsonb_build_object('created', v_created, 'failed', v_failed, 'results', v_results);
end $$;

-- ---------------------------------------------------------------------
-- 4. Credit note number: no amounts (P1-14)
-- ---------------------------------------------------------------------
-- True when the text reads like a rupee amount rather than a document number. Mirrored in src/lib/ops/credit-note.ts.
create or replace function app.looks_like_amount(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
       p ~* '(^|[^a-z])(rs|inr)\.?\s*[0-9]'            -- Rs45000, Rs. 45000, INR 45000
    or p ~* '(^|[^a-z])rupees?([^a-z]|$)'               -- Rupees 45000, 45000 rupee
    or p ~* '[0-9]\s*(rs|inr)\.?([^a-z]|$)'             -- 45000 Rs, 45000INR
    or p ~  '[0-9]\s*/-'                                -- 45000/-, CN-45000/-
    or p ~  '(^|[^0-9])[0-9]+\.[0-9]{2}([^0-9]|$)'      -- 45000.00, CN-45000.50
    or p ~  '^[0-9]+\s*\.\s*[0-9]+\s*(/-?)?$'           -- 45000.5, 45000 . 5/
    or p ~  '^[0-9]+\s*/$',                             -- 45000/
    false)
$$;

-- 050 body; (054) the amount check is app.looks_like_amount.
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$' or app.looks_like_amount(v_ref) then
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;

-- ---------------------------------------------------------------------
-- 5. Team jobs: credit note number and warehouse receipt (P1-3)
-- ---------------------------------------------------------------------
-- 046 body + received_at and (accounts jobs only) credit_note_ref; both are dealer-visible and carry no amount.
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location,
             c.received_at,
             case when k.kind = 'ACCOUNTS' then c.credit_note_ref end as credit_note_ref
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;
-- <<< 054:schema

-- >>> 055:schema
-- ---------------------------------------------------------------------
-- 1. Columns, FK index and named check constraints on public.dealer_orgs
-- ---------------------------------------------------------------------
alter table public.dealer_orgs
  add column if not exists allowed_categories          text[],                          -- null = all categories
  add column if not exists product_filter_mode         text not null default 'EXCLUDE',
  add column if not exists hidden_product_ids          uuid[] not null default '{}',
  add column if not exists allowed_product_ids         uuid[] not null default '{}',
  add column if not exists hidden_variant_ids          uuid[] not null default '{}',
  add column if not exists min_price                   numeric(12,2),
  add column if not exists max_price                   numeric(12,2),
  add column if not exists price_filter_basis          text not null default 'MRP',
  add column if not exists catalogue_access_updated_at timestamptz,
  add column if not exists catalogue_access_updated_by uuid references public.profiles(id) on delete set null;
create index if not exists dealer_orgs_access_updated_by_idx on public.dealer_orgs(catalogue_access_updated_by);

alter table public.dealer_orgs drop constraint if exists dealer_orgs_filter_mode_check;
alter table public.dealer_orgs add  constraint dealer_orgs_filter_mode_check check (product_filter_mode in ('EXCLUDE','INCLUDE'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_basis_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_basis_check check (price_filter_basis in ('MRP','DP'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_range_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_range_check check (
  (min_price is null or min_price > 0) and (max_price is null or max_price > 0)
  and (min_price is null or max_price is null or min_price <= max_price));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_access_lists_check;
alter table public.dealer_orgs add  constraint dealer_orgs_access_lists_check check (
  (allowed_categories is null or (cardinality(allowed_categories) between 1 and 100 and array_position(allowed_categories, null) is null))
  and cardinality(hidden_product_ids) <= 2000 and array_position(hidden_product_ids, null) is null
  and cardinality(allowed_product_ids) <= 2000 and array_position(allowed_product_ids, null) is null
  and cardinality(hidden_variant_ids) <= 5000 and array_position(hidden_variant_ids, null) is null);

-- ---------------------------------------------------------------------
-- 2. Pure predicates (no table access; mirrored in TypeScript by src/lib/dealer/catalogue-access.ts)
-- ---------------------------------------------------------------------
create or replace function app.catalogue_price_ok(p_price numeric, p_min numeric, p_max numeric) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (p_min is null and p_max is null)
      or (p_price is not null and (p_min is null or p_price >= p_min) and (p_max is null or p_price <= p_max))
$$;

create or replace function app.dealer_product_in_scope(
  p_product uuid, p_categories text[], p_mrp numeric, p_dp numeric,
  a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (a_categories is null or coalesce(p_categories, '{}') && a_categories)
     and (case when a_mode = 'INCLUDE' then p_product = any(coalesce(a_allowed, '{}'))
               else not (p_product = any(coalesce(a_hidden, '{}'))) end)
     and app.catalogue_price_ok(case when a_basis = 'DP' then p_dp else p_mrp end, a_min, a_max)
$$;

create or replace function app.dealer_variant_in_scope(
  p_variant uuid, p_delta numeric, p_mrp numeric, p_dp numeric,
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select not (p_variant = any(coalesce(a_hidden_variants, '{}')))
     and app.catalogue_price_ok((case when a_basis = 'DP' then p_dp else p_mrp end) + coalesce(p_delta, 0), a_min, a_max)
$$;

-- Approver-side count (reads prices: never executable by authenticated, see access block).
create or replace function app.catalogue_access_count(
  a_brands public.brand_pool[], a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[],
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int
    from public.products p
   where p.is_active and p.publish_status::text = 'PUBLISHED' and p.brand = any(a_brands)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
                                     a_categories, a_mode, a_hidden, a_allowed, a_min, a_max, a_basis)
     and (not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)
          or exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                       and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
                                                       a_hidden_variants, a_min, a_max, a_basis)))
$$;

-- ---------------------------------------------------------------------
-- 3. Approver write RPC: brands, categories, mode, model/colour lists, price limit
-- ---------------------------------------------------------------------
create or replace function public.admin_set_dealer_catalogue_access(p_org uuid, p_access jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cur             record;
  v_brands          public.brand_pool[];
  v_categories      text[];
  v_mode            text;
  v_hidden_products uuid[];
  v_allowed_products uuid[];
  v_hidden_variants uuid[];
  v_price           jsonb;
  v_min             numeric(12,2);
  v_max             numeric(12,2);
  v_basis           text;
  v_can_stored      boolean;
  v_can_effective   boolean;
  v_has_rule        boolean;
  v_uuid_re         constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_amount_re       constant text := '^\d{1,10}(\.\d{1,2})?$';
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_access is null
     or jsonb_typeof(p_access) <> 'object'
     or (p_access - array['brands','categories','mode','hidden_product_ids','allowed_product_ids','hidden_variant_ids','price']) <> '{}'::jsonb then
    raise exception 'Bad catalogue access' using errcode = '22023';
  end if;

  select o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
         o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis
    into v_cur
    from public.dealer_orgs o
   where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED'
     for update;
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;

  -- brands (required): check element types and enum text before casting to public.brand_pool.
  if not (p_access ? 'brands') or jsonb_typeof(p_access->'brands') <> 'array' then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_access->'brands') as el
     where jsonb_typeof(el) <> 'string'
        or not ((el #>> '{}') = any(enum_range(null::public.brand_pool)::text[]))
  ) then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct b::public.brand_pool order by b::public.brand_pool), '{}')
    into v_brands
    from jsonb_array_elements_text(p_access->'brands') as b;
  if cardinality(v_brands) = 0 then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;

  -- categories: null (or absent) = all categories; else 1..100 trimmed distinct non-empty strings <= 60 chars.
  if not (p_access ? 'categories') or jsonb_typeof(p_access->'categories') = 'null' then
    v_categories := null;
  elsif jsonb_typeof(p_access->'categories') <> 'array' then
    raise exception 'Choose at least one category, or All categories' using errcode = '22023';
  else
    if exists (select 1 from jsonb_array_elements(p_access->'categories') as el where jsonb_typeof(el) <> 'string') then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements_text(p_access->'categories') as c
       where char_length(btrim(c)) > 60
    ) then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct btrim(c) order by btrim(c)), '{}')
      into v_categories
      from jsonb_array_elements_text(p_access->'categories') as c
     where btrim(c) <> '';
    if cardinality(v_categories) not between 1 and 100 then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
  end if;

  -- mode: EXCLUDE (default when absent) or INCLUDE.
  if not (p_access ? 'mode') or jsonb_typeof(p_access->'mode') = 'null' then
    v_mode := 'EXCLUDE';
  elsif jsonb_typeof(p_access->'mode') <> 'string' or (p_access->>'mode') not in ('EXCLUDE','INCLUDE') then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    v_mode := p_access->>'mode';
  end if;

  -- hidden_product_ids (cap 2000): validate regex before casting to uuid; keep only existing products.
  if not (p_access ? 'hidden_product_ids') or jsonb_typeof(p_access->'hidden_product_ids') = 'null' then
    v_hidden_products := '{}';
  elsif jsonb_typeof(p_access->'hidden_product_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'hidden_product_ids') > 2000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'hidden_product_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct p.id order by p.id), '{}')
      into v_hidden_products
      from jsonb_array_elements_text(p_access->'hidden_product_ids') as u
      join public.products p on p.id = u::uuid;
  end if;

  -- allowed_product_ids (cap 2000): validate regex before casting to uuid; keep only existing products.
  if not (p_access ? 'allowed_product_ids') or jsonb_typeof(p_access->'allowed_product_ids') = 'null' then
    v_allowed_products := '{}';
  elsif jsonb_typeof(p_access->'allowed_product_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'allowed_product_ids') > 2000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'allowed_product_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct p.id order by p.id), '{}')
      into v_allowed_products
      from jsonb_array_elements_text(p_access->'allowed_product_ids') as u
      join public.products p on p.id = u::uuid;
  end if;

  -- hidden_variant_ids (cap 5000): validate regex before casting to uuid; keep only existing variants.
  if not (p_access ? 'hidden_variant_ids') or jsonb_typeof(p_access->'hidden_variant_ids') = 'null' then
    v_hidden_variants := '{}';
  elsif jsonb_typeof(p_access->'hidden_variant_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'hidden_variant_ids') > 5000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'hidden_variant_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct v.id order by v.id), '{}')
      into v_hidden_variants
      from jsonb_array_elements_text(p_access->'hidden_variant_ids') as u
      join public.product_variants v on v.id = u::uuid;
  end if;

  -- price: absent keeps stored bounds untouched; present requires caller to hold the flag for stored and new basis.
  v_min   := v_cur.min_price;
  v_max   := v_cur.max_price;
  v_basis := v_cur.price_filter_basis;

  if p_access ? 'price' then
    v_can_stored := coalesce(
      case v_cur.price_filter_basis
        when 'DP' then app.has_permission('view_dp')
        else app.has_permission('view_mrp')
      end, false);
    if (v_cur.min_price is not null or v_cur.max_price is not null) and not v_can_stored then
      raise exception 'A price limit set by someone with price access applies. Ask the owner to change it' using errcode = '42501';
    end if;

    if jsonb_typeof(p_access->'price') = 'null' then
      v_min   := null;
      v_max   := null;
      v_basis := 'MRP';
    elsif jsonb_typeof(p_access->'price') = 'object' then
      v_price := p_access->'price';
      if (v_price - array['basis','min','max']) <> '{}'::jsonb then
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;
      if not (v_price ? 'basis') or jsonb_typeof(v_price->'basis') <> 'string' or (v_price->>'basis') not in ('MRP','DP') then
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;
      v_basis := v_price->>'basis';
      if v_basis = 'DP' and not coalesce(app.has_permission('view_dp'), false) then
        raise exception 'Only someone with dealer price access can limit by dealer price' using errcode = '42501';
      end if;
      if v_basis = 'MRP' and not coalesce(app.has_permission('view_mrp'), false) then
        raise exception 'You need price access to set a price limit' using errcode = '42501';
      end if;

      if not (v_price ? 'min') or jsonb_typeof(v_price->'min') = 'null' then
        v_min := null;
      elsif jsonb_typeof(v_price->'min') in ('string','number') and (v_price->>'min') ~ v_amount_re then
        v_min := (v_price->>'min')::numeric(12,2);
        if v_min <= 0 then
          raise exception 'Price limit must be above zero' using errcode = '22023';
        end if;
      else
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;

      if not (v_price ? 'max') or jsonb_typeof(v_price->'max') = 'null' then
        v_max := null;
      elsif jsonb_typeof(v_price->'max') in ('string','number') and (v_price->>'max') ~ v_amount_re then
        v_max := (v_price->>'max')::numeric(12,2);
        if v_max <= 0 then
          raise exception 'Price limit must be above zero' using errcode = '22023';
        end if;
      else
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;

      if v_min is null and v_max is null then
        raise exception 'Enter a minimum or maximum price' using errcode = '22023';
      end if;
      if v_min is not null and v_max is not null and v_min > v_max then
        raise exception 'Minimum price cannot be above maximum price' using errcode = '22023';
      end if;
    else
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
  end if;

  -- Zero-visible guard (only when a non-default rule applies). Pass bounds ONLY when the caller may see that basis,
  -- so a caller without price access never gets an oracle for hidden prices.
  v_has_rule := (
    v_categories is not null
    or v_mode = 'INCLUDE'
    or cardinality(v_hidden_products) > 0
    or cardinality(v_allowed_products) > 0
    or cardinality(v_hidden_variants) > 0
    or v_min is not null
    or v_max is not null
  );
  if v_has_rule then
    v_can_effective := coalesce(
      case v_basis
        when 'DP' then app.has_permission('view_dp')
        else app.has_permission('view_mrp')
      end, false);
    if app.catalogue_access_count(
         v_brands, v_categories, v_mode, v_hidden_products, v_allowed_products, v_hidden_variants,
         case when v_can_effective then v_min end,
         case when v_can_effective then v_max end,
         v_basis
       ) = 0 then
      raise exception 'No model would be visible to this dealer. Widen the filter' using errcode = 'P0001';
    end if;
  end if;

  update public.dealer_orgs
     set allowed_brands              = v_brands,
         allowed_categories          = v_categories,
         product_filter_mode         = v_mode,
         hidden_product_ids          = v_hidden_products,
         allowed_product_ids         = v_allowed_products,
         hidden_variant_ids          = v_hidden_variants,
         min_price                   = v_min,
         max_price                   = v_max,
         price_filter_basis          = v_basis,
         catalogue_access_updated_at = now(),
         catalogue_access_updated_by = auth.uid()
   where id = p_org;
end $$;

-- ---------------------------------------------------------------------
-- 4. admin_list_dealers: exact 031 body (latest live definition across 031..054) + catalogue_access
-- ---------------------------------------------------------------------
create or replace function public.admin_list_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dealers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'status', o.status,
               'contact_name', o.contact_name, 'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'seats_requested', o.seats_requested,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'pricing', (select jsonb_build_object('policy', r.policy, 'markup_pct', r.markup_pct)
                             from public.dealer_pricing r where r.dealer_org_id = o.id and r.profile_id is null),
               'catalogue_access', jsonb_build_object(
                 'categories', to_jsonb(o.allowed_categories),
                 'mode', o.product_filter_mode,
                 'hidden_product_ids', to_jsonb(o.hidden_product_ids),
                 'allowed_product_ids', to_jsonb(o.allowed_product_ids),
                 'hidden_variant_ids', to_jsonb(o.hidden_variant_ids),
                 'price', case
                   when o.min_price is null and o.max_price is null then null
                   when coalesce(case o.price_filter_basis when 'DP' then app.has_permission('view_dp') else app.has_permission('view_mrp') end, false)
                     then jsonb_build_object('basis', o.price_filter_basis, 'min', o.min_price, 'max', o.max_price)
                   else jsonb_build_object('locked', true)
                 end,
                 'updated_at', o.catalogue_access_updated_at),
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'is_active', p.is_active,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1),
               'staff', (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
                          'approval_status', p.approval_status, 'is_active', p.is_active, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null)
                        ) order by p.created_at), '[]'::jsonb)
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED')
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
       where o.dealer_code is not null),
    'salespeople', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
        from public.profiles p
       where app.is_dealer_salesperson(p.id)),
    'blocks', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]'::jsonb)
        from (
          select e.id, e.employee_code, p.full_name, o.shop_name as firm, e.reason, e.ua_summary, e.ip_hint, e.created_at
            from public.device_block_events e
            join public.profiles p on p.id = e.profile_id
            left join public.dealer_orgs o on o.id = p.dealer_org_id
           where p.role::text in ('dealer_owner','dealer_staff') and e.created_at >= now() - interval '30 days'
           order by e.created_at desc
           limit 100
        ) b)
  );
end $$;

-- ---------------------------------------------------------------------
-- 5. Approver catalogue index (price keys stripped completely when caller lacks view_mrp / view_dp)
-- ---------------------------------------------------------------------
create or replace function public.admin_dealer_catalogue_index() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mrp boolean := coalesce(app.has_permission('view_mrp'), false);
  v_dp  boolean := coalesce(app.has_permission('view_dp'), false);
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'can', jsonb_build_object('mrp', v_mrp, 'dp', v_dp),
    'products', coalesce((
      select jsonb_agg(
               jsonb_strip_nulls(jsonb_build_object(
                 'id', p.id,
                 'sku_code', p.sku_code,
                 'name', p.name,
                 'brand', p.brand,
                 'categories', to_jsonb(p.categories),
                 'availability', p.specs ->> 'availability',
                 'hero_path', (
                   select v.images[1]
                     from public.product_variants v
                    where v.product_id = p.id and v.is_active and cardinality(v.images) > 0
                    order by v.is_hero desc, v.variant_sku
                    limit 1
                 ),
                 'mrp_price', case when v_mrp then p.mrp_price end,
                 'dp_price', case when v_dp then p.dp_price end,
                 'variants', coalesce((
                   select jsonb_agg(
                            jsonb_strip_nulls(jsonb_build_object(
                              'id', v.id,
                              'variant_sku', v.variant_sku,
                              'color_name', v.color_name,
                              'color_hex', v.color_hex,
                              'price_delta', case when v_mrp then v.price_delta end
                            )) order by v.is_hero desc, v.variant_sku
                          )
                     from public.product_variants v
                    where v.product_id = p.id and v.is_active
                 ), '[]'::jsonb)
               )) order by p.name, p.sku_code
             )
        from public.products p
       where p.is_active and p.publish_status::text = 'PUBLISHED'
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------
-- 6. Complaint product name snapshot trigger + approved one-time backfill
-- ---------------------------------------------------------------------
create or replace function app.dealer_complaint_product_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is not null and new.product_text is null then
    select left(p.name, 200) into new.product_text from public.products p where p.id = new.product_id;
  end if;
  return new;
end $$;
drop trigger if exists dealer_complaints_aa_product_name on public.dealer_complaints;
create trigger dealer_complaints_aa_product_name before insert on public.dealer_complaints
  for each row execute function app.dealer_complaint_product_name();

-- One-time fill (idempotent: only rows still null). The only update trigger on dealer_complaints is `after update of status`.
update public.dealer_complaints c set product_text = left(p.name, 200)
  from public.products p where p.id = c.product_id and c.product_text is null;
-- <<< 055:schema

-- >>> 056:schema
create table if not exists public.temp_marketing_media_status (
  product_id      uuid primary key references public.products(id) on delete cascade,
  photo_done      boolean not null default false,
  details_pending boolean not null default false,
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);

create index if not exists temp_marketing_media_status_updated_by_idx
  on public.temp_marketing_media_status (updated_by)
  where updated_by is not null;
-- <<< 056:schema

-- >>> 057:schema
create table if not exists public.product_extras (
  product_id    uuid primary key references public.products(id) on delete cascade,
  moq_qty       integer check (moq_qty is null or moq_qty > 0),
  -- Counted in the unit the product is sold in: a piece, or a set when products.pieces_per_set is above 1.
  pack_qty      integer check (pack_qty is null or pack_qty > 0),
  made_to_order boolean not null default false,
  video_path    text,
  manual_path   text,
  updated_by    uuid references public.profiles(id) on delete set null,
  updated_at    timestamptz not null default now()
);
create index if not exists product_extras_updated_by_idx on public.product_extras (updated_by) where updated_by is not null;

create table if not exists public.mto_shades (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  hex         text,
  swatch_path text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.product_mto_shades (
  product_id uuid not null references public.products(id) on delete cascade,
  shade_id   uuid not null references public.mto_shades(id) on delete cascade,
  position   integer not null default 0,
  primary key (product_id, shade_id)
);
create index if not exists product_mto_shades_shade_idx on public.product_mto_shades (shade_id);

alter table public.product_extras enable row level security;
alter table public.mto_shades enable row level security;
alter table public.product_mto_shades enable row level security;

revoke all on public.product_extras, public.mto_shades, public.product_mto_shades from public, anon, authenticated;
grant all on public.product_extras, public.mto_shades, public.product_mto_shades to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-files', 'product-files', false, 26214400, array['video/mp4','video/webm','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 057:schema

-- >>> 058:schema
alter table public.order_items add column if not exists pack_qty integer;
alter table public.order_items add column if not exists loose_qty integer not null default 0;
alter table public.order_items add column if not exists loose_pct numeric(5,2) not null default 0;
alter table public.order_items add column if not exists loose_surcharge numeric(12,2) not null default 0;

insert into public.app_settings (key, value) values ('loose_piece_rule', '{"pct": 5}'::jsonb)
on conflict (key) do nothing;

-- The one formula, used by the line trigger and by the check at issue time. Mirrors loosePiece() in src/lib/money.ts.
create or replace function app.loose_piece_charge(p_product uuid, p_qty int, p_base numeric, p_tier text)
returns table (pack_qty int, loose_qty int, loose_pct numeric, loose_surcharge numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_pack  int;
  v_loose int;
  v_pct   numeric;
begin
  if p_tier = 'DP' then
    select x.pack_qty into v_pack from public.product_extras x where x.product_id = p_product;
  end if;
  if v_pack is null or v_pack < 2 then
    return query select null::int, 0, 0::numeric, 0::numeric;
    return;
  end if;
  select case when jsonb_typeof(s.value -> 'pct') = 'number' then (s.value ->> 'pct')::numeric end
    into v_pct from public.app_settings s where s.key = 'loose_piece_rule';
  v_pct := round(least(greatest(coalesce(v_pct, 5), 0), 50), 2);
  v_loose := coalesce(p_qty, 0) % v_pack;
  return query select v_pack,
                      v_loose,
                      case when v_loose > 0 then v_pct else 0::numeric end,
                      case when v_loose > 0 then v_loose * round(p_base * v_pct / 100.0, 2) else 0::numeric end;
end $$;
revoke all on function app.loose_piece_charge(uuid, int, numeric, text) from public, anon, authenticated;

create or replace function app.set_loose_piece_charge() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_tier   text;
  r        record;
begin
  select o.status::text, o.pricing_tier::text into v_status, v_tier
    from public.orders_quotes o where o.id = new.order_id;
  if v_status is distinct from 'DRAFT' then
    -- an issued document keeps what it was issued with
    if tg_op = 'UPDATE' then
      new.pack_qty := old.pack_qty;
      new.loose_qty := old.loose_qty;
      new.loose_pct := old.loose_pct;
      new.loose_surcharge := old.loose_surcharge;
    else
      new.pack_qty := null;
      new.loose_qty := 0;
      new.loose_pct := 0;
      new.loose_surcharge := 0;
    end if;
    return new;
  end if;
  select * into r from app.loose_piece_charge(new.product_id, new.requested_qty, new.base_unit_price, v_tier);
  new.pack_qty := r.pack_qty;
  new.loose_qty := r.loose_qty;
  new.loose_pct := r.loose_pct;
  new.loose_surcharge := r.loose_surcharge;
  return new;
end $$;
drop trigger if exists order_items_loose_piece on public.order_items;
create trigger order_items_loose_piece before insert or update on public.order_items
  for each row execute function app.set_loose_piece_charge();
revoke all on function app.set_loose_piece_charge() from public, anon, authenticated;

-- 054's check, with the loose-piece charge in the total and refused when it is out of date.
create or replace function app.quote_blockers(p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  o         public.orders_quotes%rowtype;
  i         record;
  v_pct     numeric;
  v_loose   numeric;
  v_taxable numeric;
  v_total   numeric := 0;
  v_lines   int := 0;
begin
  select * into o from public.orders_quotes q where q.id = p_order;
  if not found then return 'Order not found'; end if;
  for i in select * from public.order_items x where x.order_id = p_order loop
    v_lines := v_lines + 1;
    if app.product_unorderable(i.product_id, i.variant_id) then
      return format('%s is out of stock or no longer in the catalogue. Remove it first.', i.name_snapshot);
    end if;
    if coalesce(i.discount_value, 0) > 0 and i.discount_type is null then
      return format('Choose percent or rupees for the discount on %s.', i.name_snapshot);
    end if;
    v_pct := app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value);
    if v_pct > 0 and i.discount_set_by is not null and v_pct > app.discount_cap_of(i.discount_set_by)
       and not (o.discount_approval_status::text = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1)) then
      return format('The discount on %s is above the allowed limit. Ask your manager or the owner.', i.name_snapshot);
    end if;
    select c.loose_surcharge into v_loose
      from app.loose_piece_charge(i.product_id, i.requested_qty, i.base_unit_price, o.pricing_tier::text) c;
    if i.loose_surcharge is distinct from v_loose then
      return format('The loose-piece charge on %s has changed. Change a quantity to recalculate, then try again.', i.name_snapshot);
    end if;
    -- MRP lines carry GST inside the rate; dealer price lines add it on top of goods plus the loose-piece charge
    v_taxable := round(i.net_unit_price * i.requested_qty, 2) + i.loose_surcharge;
    v_total := v_total + case when o.pricing_tier::text = 'MRP' then v_taxable
                              else v_taxable + round(v_taxable * i.gst_rate / 100, 2) end;
  end loop;
  if abs(coalesce(o.grand_total, 0) - v_total) > greatest(1, v_lines * 0.02) then
    return 'The quotation total does not match its items. Change a quantity to recalculate, then try again.';
  end if;
  return null;
end $$;
revoke all on function app.quote_blockers(uuid) from public, anon;
-- <<< 058:schema

-- >>> 059:schema
-- One row per saved design per dealer login. A dealer reads their own rows only (002); every write goes through
-- dealer_set_wishlist. INDFURN reads demand through list_wishlist_demand, never the table.
create table if not exists public.dealer_wishlists (
  profile_id    uuid not null references public.profiles(id) on delete cascade,
  product_id    uuid not null references public.products(id) on delete cascade,
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (profile_id, product_id)
);
create index if not exists dealer_wishlists_product_idx on public.dealer_wishlists (product_id, created_at desc);
create index if not exists dealer_wishlists_org_idx on public.dealer_wishlists (dealer_org_id, created_at desc);

-- Product page opens, counted per product, day (IST) and audience. No person, profile, customer or firm is recorded.
create table if not exists public.product_view_daily (
  product_id uuid not null references public.products(id) on delete cascade,
  day        date not null default (now() at time zone 'Asia/Kolkata')::date,
  audience   text not null check (audience in ('STAFF','DEALER')),
  views      integer not null default 1 check (views > 0),
  primary key (product_id, day, audience)
);
-- <<< 059:schema

-- >>> 060:schema
-- 054 body + (060) a colour marked unavailable. Ids are compared as src/lib/specs.ts reads them (trimmed, any case).
create or replace function app.product_unorderable(p_product uuid, p_variant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_product is null
      or not exists (
           select 1 from public.products p
            where p.id = p_product and p.is_active and p.publish_status::text = 'PUBLISHED'
              and coalesce(p.specs ->> 'availability', '') <> 'Out of stock')
      or (p_variant is not null and not exists (
           select 1 from public.product_variants v where v.id = p_variant and v.product_id = p_product and v.is_active))
      or (p_variant is not null and exists (
           select 1
             from public.products p
            cross join lateral jsonb_array_elements_text(
                    case when jsonb_typeof(p.specs -> 'out_of_stock_variants') = 'array'
                         then p.specs -> 'out_of_stock_variants' else '[]'::jsonb end) as oos(variant_id)
            where p.id = p_product and lower(btrim(oos.variant_id)) = p_variant::text))
$$;

create index if not exists customer_followups_created_by_idx on public.customer_followups (created_by);
create index if not exists customer_followups_visit_idx on public.customer_followups (visit_id);
-- <<< 060:schema

-- >>> 061:schema
-- ---------------------------------------------------------------------
-- 1. Permanent card registry (decoupled from mutable profile fields)
-- ---------------------------------------------------------------------
create table if not exists public.staff_cards (
  token             text primary key check (token ~ '^[0-9a-f]{48}$'),
  profile_id        uuid references public.profiles(id) on delete set null,
  status            text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'REVOKED')),
  batch_label       text check (batch_label is null or length(batch_label) <= 120),
  redirect_url      text check (redirect_url is null or (length(redirect_url) <= 500 and redirect_url ~ '^https://[A-Za-z0-9.-]+(/[^\s]*)?$')),
  custom_meta       jsonb not null default '{}'::jsonb check (jsonb_typeof(custom_meta) = 'object'),
  issued_at         timestamptz not null default now(),
  issued_by         uuid references public.profiles(id) on delete set null,
  paused_at         timestamptz,
  pause_note        text check (pause_note is null or length(pause_note) <= 240),
  revoked_at        timestamptz,
  revoked_by        uuid references public.profiles(id) on delete set null,
  revoked_reason    text check (revoked_reason is null or revoked_reason in ('LOST', 'STOLEN', 'DAMAGED', 'REPLACED', 'OTHER')),
  revoked_note      text check (revoked_note is null or length(revoked_note) <= 240),
  replaced_by_token text references public.staff_cards(token) on delete set null,
  updated_at        timestamptz not null default now()
);

create index if not exists staff_cards_profile_idx
  on public.staff_cards (profile_id) where profile_id is not null;
create index if not exists staff_cards_status_idx
  on public.staff_cards (status, issued_at desc);
create unique index if not exists staff_cards_one_live_per_profile_idx
  on public.staff_cards (profile_id) where profile_id is not null and status in ('ACTIVE', 'PAUSED');

-- Keep staff_cards updated whenever a profile is created or its token changes outside the card RPCs.
create or replace function app.sync_staff_card_from_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.staff_card_op', true), '') = 'rpc' then
    return new;
  end if;
  if not app.is_internal_role(new.role::text) or new.role::text = 'super_admin' then
    return new;
  end if;
  if new.id_card_token is null or new.id_card_token !~ '^[0-9a-f]{48}$' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.id_card_token is distinct from new.id_card_token then
    update public.staff_cards
       set status = 'REVOKED',
           revoked_at = coalesce(revoked_at, now()),
           revoked_reason = coalesce(revoked_reason, 'REPLACED'),
           revoked_note = coalesce(revoked_note, 'Token updated on profile'),
           updated_at = now()
     where token = old.id_card_token
       and profile_id = new.id
       and status in ('ACTIVE', 'PAUSED');
  end if;

  if tg_op = 'INSERT' or old.id_card_token is distinct from new.id_card_token then
    insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
    values (new.id_card_token, new.id, 'ACTIVE', 'Initial card', now(), auth.uid())
    on conflict (token) do nothing;

    if tg_op = 'UPDATE' and old.id_card_token is distinct from new.id_card_token then
      update public.staff_cards
         set replaced_by_token = new.id_card_token,
             updated_at = now()
       where token = old.id_card_token
         and profile_id = new.id
         and replaced_by_token is null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profiles_sync_staff_cards on public.profiles;
create trigger profiles_sync_staff_cards
  after insert or update of id_card_token on public.profiles
  for each row execute function app.sync_staff_card_from_profile();

-- Idempotent backfill for every existing non-owner internal profile.
insert into public.staff_cards (token, profile_id, status, batch_label, issued_at)
select p.id_card_token, p.id, 'ACTIVE', 'Initial card', p.created_at
  from public.profiles p
 where p.id_card_token ~ '^[0-9a-f]{48}$'
   and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
on conflict (token) do nothing;

-- ---------------------------------------------------------------------
-- 2. Print export audit log
-- ---------------------------------------------------------------------
create table if not exists public.staff_card_print_exports (
  id                 bigserial primary key,
  exported_by        uuid references public.profiles(id) on delete set null,
  exported_by_name   text not null,
  exported_by_code   text,
  export_kind        text not null check (export_kind in ('BULK_PDF', 'DESIGNER_PACK')),
  layout             text check (layout is null or length(layout) <= 60),
  card_count         integer not null check (card_count between 1 and 1000),
  included_sensitive boolean not null default false,
  employee_codes     text[] not null default '{}'::text[],
  created_at         timestamptz not null default now()
);

create index if not exists staff_card_print_exports_created_idx
  on public.staff_card_print_exports (created_at desc, id desc);

-- Owner switch for whether Digital Marketing may export DOJ, blood group, and emergency phone for physical PVC printing.
insert into public.app_settings (key, value)
values ('allow_media_print_card_details', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;
-- <<< 061:schema

-- >>> 062:indexes
-- ---------------------------------------------------------------------
-- 1. Composite & partial indexes for hot filter/sort queries
-- ---------------------------------------------------------------------
create index if not exists products_live_created_idx
  on public.products (is_active, publish_status, created_at desc, name, id);

create index if not exists products_live_updated_idx
  on public.products (is_active, publish_status, updated_at desc, created_at desc);

create index if not exists orders_scope_status_updated_idx
  on public.orders_quotes (created_by, status, updated_at desc);

create index if not exists orders_status_updated_idx
  on public.orders_quotes (status, updated_at desc);

create index if not exists customers_created_by_last_visit_idx
  on public.customers (created_by, last_visited_at desc);

create index if not exists customers_salesman_last_visit_idx
  on public.customers (assigned_salesman_id, last_visited_at desc);

create index if not exists customer_followups_open_due_idx
  on public.customer_followups (due_date, assigned_to)
  where status = 'OPEN';

create index if not exists product_variants_color_lower_idx
  on public.product_variants (lower(color_name), product_id)
  where is_active;
-- <<< 062:indexes

-- >>> 063:schema
-- ---------------------------------------------------------------------
-- 1. Watch-only tasks close when the work they watch is done. The credit note is accounts' own job, not part of it.
-- ---------------------------------------------------------------------
create or replace function app.settle_complaint_tasks(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.complaint_tasks t
     set status = 'DONE', done_at = now()
   where t.complaint_id = p_complaint and t.role = 'VIEW' and t.status = 'OPEN'
     and not exists (select 1 from public.complaint_tasks o
                      where o.complaint_id = p_complaint and o.role = 'OWNER' and o.status = 'OPEN' and o.kind <> 'ACCOUNTS');
$$;

-- ---------------------------------------------------------------------
-- 2. Alerts. A work alert is finished once its work is: it is marked read, never deleted. News for a dealer or a
--    salesperson (a decision, a driver, a credit note) is left alone.
-- ---------------------------------------------------------------------
create index if not exists user_notifications_entity_unread_idx on public.user_notifications (entity_id) where read_at is null;

create or replace function app.resolve_complaint_alerts(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.user_notifications n
     set read_at = now()
    from public.dealer_complaints c
   where c.id = p_complaint and n.entity_id = c.id and n.read_at is null
     and case n.kind
           when 'COMPLAINT_NEW' then c.status not in ('REGISTERED','AWAITING_INSPECTION')
           when 'COMPLAINT_INSPECTED' then c.status <> 'INSPECTED'
           when 'RETURN_PICKED_UP' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'RECEIVE' and t.status = 'OPEN')
             or exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'TRIAGE' and t.status = 'OPEN')
           when 'RETURN_TRIAGE_READY' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'TRIAGE' and t.status = 'OPEN')
           when 'RETURN_SLA_ESCALATED' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'RECEIVE' and t.status = 'OPEN')
           when 'CREDIT_NOTE_NEEDED' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'ACCOUNTS' and t.status = 'OPEN')
           when 'OPS_TASK_NEW' then
             not exists (select 1 from public.complaint_tasks t
                           join public.profiles p on p.id = n.profile_id
                          where t.complaint_id = c.id and t.status = 'OPEN'
                            and (t.assignee = p.id
                                 or app.effective_permissions(p.role::text, p.department, p.permissions) ->> t.duty = 'true'))
           else false
         end;
$$;

create or replace function app.complaint_alerts_follow_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.resolve_complaint_alerts(new.id);
  return new;
end $$;

create or replace function app.complaint_alerts_follow_tasks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.resolve_complaint_alerts(new.complaint_id);
  return new;
end $$;

drop trigger if exists dealer_complaints_alerts_follow on public.dealer_complaints;
create trigger dealer_complaints_alerts_follow after update of status on public.dealer_complaints
  for each row when (old.status is distinct from new.status)
  execute function app.complaint_alerts_follow_status();

drop trigger if exists complaint_tasks_alerts_follow_new on public.complaint_tasks;
create trigger complaint_tasks_alerts_follow_new after insert on public.complaint_tasks
  for each row execute function app.complaint_alerts_follow_tasks();

drop trigger if exists complaint_tasks_alerts_follow on public.complaint_tasks;
create trigger complaint_tasks_alerts_follow after update of status on public.complaint_tasks
  for each row when (old.status is distinct from new.status)
  execute function app.complaint_alerts_follow_tasks();

-- The same alert for the same thing again: only the newest stays unread.
create or replace function app.supersede_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.entity_id is not null then
    update public.user_notifications n
       set read_at = now()
     where n.profile_id = new.profile_id and n.entity_id = new.entity_id and n.kind = new.kind
       and n.title = new.title and n.read_at is null;
  end if;
  return new;
end $$;
drop trigger if exists user_notifications_supersede on public.user_notifications;
create trigger user_notifications_supersede before insert on public.user_notifications
  for each row execute function app.supersede_notification();

-- ---------------------------------------------------------------------
-- 3. Repair what is already there: stuck watch-only rows, then repeated and finished alerts.
-- ---------------------------------------------------------------------
update public.complaint_tasks t
   set status = 'DONE',
       done_at = coalesce((select max(o.done_at) from public.complaint_tasks o
                            where o.complaint_id = t.complaint_id and o.role = 'OWNER' and o.kind <> 'ACCOUNTS'), now())
 where t.role = 'VIEW' and t.status = 'OPEN'
   and exists (select 1 from public.complaint_tasks o where o.complaint_id = t.complaint_id and o.role = 'OWNER')
   and not exists (select 1 from public.complaint_tasks o
                    where o.complaint_id = t.complaint_id and o.role = 'OWNER' and o.status = 'OPEN' and o.kind <> 'ACCOUNTS');

update public.user_notifications n
   set read_at = now()
 where n.read_at is null and n.entity_id is not null
   and exists (select 1 from public.user_notifications m
                where m.profile_id = n.profile_id and m.entity_id = n.entity_id and m.kind = n.kind and m.title = n.title
                  and m.read_at is null and (m.created_at, m.id) > (n.created_at, n.id));

select app.resolve_complaint_alerts(c.id)
  from public.dealer_complaints c
 where exists (select 1 from public.user_notifications n where n.entity_id = c.id and n.read_at is null);

-- ---------------------------------------------------------------------
-- 4. Team jobs. 054 body + registered_at, decided_at, approved_by_name, open_with and service_contacts.
--    A phone is listed only where that person already shows it on their own public ID card.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location,
             c.received_at,
             case when k.kind = 'ACCOUNTS' then c.credit_note_ref end as credit_note_ref,
             c.created_at as registered_at, c.decided_at, ap.full_name as approved_by_name,
             (select coalesce(jsonb_agg(jsonb_build_object('duty', w.duty, 'kind', w.kind) order by w.created_at, w.duty), '[]'::jsonb)
                from public.complaint_tasks w
               where w.complaint_id = k.complaint_id and w.role = 'OWNER' and w.status = 'OPEN') as open_with,
             case when k.duty = 'ops_dispatch' and c.decision in ('REPAIR_SERVICE','SPARE_SUPPLY') then (
               select coalesce(jsonb_agg(jsonb_build_object('name', s.full_name, 'phone', s.phone) order by s.full_name), '[]'::jsonb)
                 from public.profiles s
                where s.role::text = 'ops_staff' and s.is_active and s.approval_status = 'APPROVED'
                  and s.show_phone_on_card and nullif(btrim(s.phone), '') is not null
                  and app.effective_permissions(s.role::text, s.department, s.permissions) ->> 'ops_service' = 'true'
             ) end as service_contacts
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.profiles ap on ap.id = cd.decided_by and c.decision is not null
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;

-- ---------------------------------------------------------------------
-- 5. Receiving's recommendation. 047 body + `changed`: false when the same choice is saved again.
-- ---------------------------------------------------------------------
create or replace function public.ops_recommend_triage(p_complaint_id uuid, p_bucket text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_due  timestamptz;
  v_prev text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_receiving'), false) then
    raise exception 'Only receiving recommends what happens to a return' using errcode = '42501';
  end if;
  if p_bucket is null or p_bucket not in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP') then
    raise exception 'Pick what should happen to the item' using errcode = '22023';
  end if;

  -- The lock keeps a recommendation and the warehouse's confirmation from passing each other.
  select k.due_at into v_due
    from public.complaint_tasks k
    join public.dealer_complaints c on c.id = k.complaint_id
   where k.complaint_id = p_complaint_id and k.duty = 'ops_receiving' and k.kind = 'RECEIVE' and k.status = 'OPEN'
     and c.status = 'PICKED_UP'
     for update of k;
  if not found then
    raise exception 'This return is not waiting to be received' using errcode = '22023';
  end if;

  select r.recommended_bucket into v_prev from public.complaint_returns r where r.complaint_id = p_complaint_id;

  insert into public.complaint_returns (complaint_id, recommended_bucket, recommended_note, recommended_by, recommended_at)
  values (p_complaint_id, p_bucket, v_note, auth.uid(), now())
  on conflict (complaint_id) do update
    set recommended_bucket = excluded.recommended_bucket, recommended_note = excluded.recommended_note,
        recommended_by = excluded.recommended_by, recommended_at = excluded.recommended_at;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (p_complaint_id, 'ops_warehouse', 'TRIAGE', 'OWNER', v_due)
  on conflict (complaint_id, duty, kind) do nothing;

  return jsonb_build_object('complaint_id', p_complaint_id, 'changed', v_prev is distinct from p_bucket);
end $$;

-- ---------------------------------------------------------------------
-- 6. Dealer approval lists: the facts an approver checks. 055 body + gstin, city, address.
-- ---------------------------------------------------------------------
create or replace function public.admin_list_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dealers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'status', o.status,
               'contact_name', o.contact_name, 'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
               'gstin', coalesce(o.gstin, cu.gstin), 'city', o.city, 'address', coalesce(o.address, cu.billing_address),
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'seats_requested', o.seats_requested,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'pricing', (select jsonb_build_object('policy', r.policy, 'markup_pct', r.markup_pct)
                             from public.dealer_pricing r where r.dealer_org_id = o.id and r.profile_id is null),
               'catalogue_access', jsonb_build_object(
                 'categories', to_jsonb(o.allowed_categories),
                 'mode', o.product_filter_mode,
                 'hidden_product_ids', to_jsonb(o.hidden_product_ids),
                 'allowed_product_ids', to_jsonb(o.allowed_product_ids),
                 'hidden_variant_ids', to_jsonb(o.hidden_variant_ids),
                 'price', case
                   when o.min_price is null and o.max_price is null then null
                   when coalesce(case o.price_filter_basis when 'DP' then app.has_permission('view_dp') else app.has_permission('view_mrp') end, false)
                     then jsonb_build_object('basis', o.price_filter_basis, 'min', o.min_price, 'max', o.max_price)
                   else jsonb_build_object('locked', true)
                 end,
                 'updated_at', o.catalogue_access_updated_at),
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'is_active', p.is_active,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1),
               'staff', (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
                          'approval_status', p.approval_status, 'is_active', p.is_active, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null)
                        ) order by p.created_at), '[]'::jsonb)
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED')
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
        left join public.customers cu on cu.id = o.customer_id
       where o.dealer_code is not null),
    'salespeople', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
        from public.profiles p
       where app.is_dealer_salesperson(p.id)),
    'blocks', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]'::jsonb)
        from (
          select e.id, e.employee_code, p.full_name, o.shop_name as firm, e.reason, e.ua_summary, e.ip_hint, e.created_at
            from public.device_block_events e
            join public.profiles p on p.id = e.profile_id
            left join public.dealer_orgs o on o.id = p.dealer_org_id
           where p.role::text in ('dealer_owner','dealer_staff') and e.created_at >= now() - interval '30 days'
           order by e.created_at desc
           limit 100
        ) b)
  );
end $$;

-- A salesperson's own waiting dealers. The linked customer is read only where that customer is theirs (048).
create or replace function public.sales_list_my_pending_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.salesperson_can_approve_dealers() then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'contact_name', o.contact_name,
             'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
             'gstin', coalesce(o.gstin, cu.gstin), 'city', o.city, 'address', coalesce(o.address, cu.billing_address),
             'owner_id', (select p.id from public.profiles p
                           where p.dealer_org_id = o.id and p.role::text = 'dealer_owner' and p.approval_status::text = 'PENDING'
                           order by p.created_at limit 1)
           ) order by o.created_at desc), '[]'::jsonb)
      from public.dealer_orgs o
      left join public.customers cu
        on cu.id = o.customer_id and (app.sees_all_sales_data() or cu.id = any (app.my_customer_ids()))
     where o.status = 'PENDING' and o.dealer_code is not null
       and (o.salesperson_id = auth.uid() or o.created_by = auth.uid())
  );
end $$;
-- <<< 063:schema

-- >>> 064:schema
alter table public.product_extras add column if not exists model_glb_path text;
alter table public.product_extras add column if not exists model_usdz_path text;
alter table public.product_extras add column if not exists model_ar_placement text not null default 'floor'
  check (model_ar_placement in ('floor', 'wall'));

-- Many browsers do not know .glb and .usdz and call them application/octet-stream (or nothing at all).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-files', 'product-files', false, 26214400,
   array['video/mp4','video/webm','application/pdf','model/gltf-binary','model/vnd.usdz+zip','application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 064:schema

-- >>> 065:schema
-- ---------------------------------------------------------------------
-- 1. An alert that asked for work is finished once its work is: `resolved_at` is stamped (and it is marked read), so the
--    Bell can leave it out. Nothing is deleted. News for a dealer or a salesperson is never resolved. 063 body otherwise.
--    People may still write `read_at` only (040): the new column is not in their update grant.
-- ---------------------------------------------------------------------
alter table public.user_notifications add column if not exists resolved_at timestamptz;
create index if not exists user_notifications_entity_unresolved_idx on public.user_notifications (entity_id) where resolved_at is null;

create or replace function app.resolve_complaint_alerts(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.user_notifications n
     set read_at = coalesce(n.read_at, now()), resolved_at = now()
    from public.dealer_complaints c
   where c.id = p_complaint and n.entity_id = c.id and n.resolved_at is null
     and case n.kind
           when 'COMPLAINT_NEW' then c.status not in ('REGISTERED','AWAITING_INSPECTION')
           when 'COMPLAINT_INSPECTED' then c.status <> 'INSPECTED'
           when 'RETURN_PICKED_UP' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'RECEIVE' and t.status = 'OPEN')
             or exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'TRIAGE' and t.status = 'OPEN')
           when 'RETURN_TRIAGE_READY' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'TRIAGE' and t.status = 'OPEN')
           when 'RETURN_SLA_ESCALATED' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'RECEIVE' and t.status = 'OPEN')
           when 'CREDIT_NOTE_NEEDED' then
             not exists (select 1 from public.complaint_tasks t where t.complaint_id = c.id and t.kind = 'ACCOUNTS' and t.status = 'OPEN')
           when 'OPS_TASK_NEW' then
             not exists (select 1 from public.complaint_tasks t
                           join public.profiles p on p.id = n.profile_id
                          where t.complaint_id = c.id and t.status = 'OPEN'
                            and (t.assignee = p.id
                                 or app.effective_permissions(p.role::text, p.department, p.permissions) ->> t.duty = 'true'))
           else false
         end;
$$;

-- What is already finished, read or not.
select app.resolve_complaint_alerts(c.id)
  from public.dealer_complaints c
 where exists (select 1 from public.user_notifications n where n.entity_id = c.id and n.resolved_at is null);

-- ---------------------------------------------------------------------
-- 2. to_answer = exactly what the Pending complaints list shows: waiting for a decision (approvers), or new / being checked
--    and theirs or without a valid salesperson. A ticket a salesperson is already handling is not counted. 046 body otherwise.
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0, 'to_answer', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP','APPROVED') and app.complaint_closable(c.id, c.status, c.decision)) else 0 end,
    'to_answer', (select count(*)
                    from public.dealer_complaints c
                    join public.dealer_orgs o on o.id = c.dealer_org_id
                   where (v_approver and c.status = 'INSPECTED')
                      or (c.status in ('REGISTERED','AWAITING_INSPECTION')
                          and app.can_work_complaint(c.dealer_org_id)
                          and (coalesce(o.salesperson_id = auth.uid(), false)
                               or not coalesce(app.is_dealer_salesperson(o.salesperson_id), false)))));
end $$;

-- ---------------------------------------------------------------------
-- 3. 063 body, plus two facts on an accounts task only: what the assessment recommended, and the approver's phone when that
--    person publishes it on their own ID card (never the owner's: the app offers the office number instead).
-- ---------------------------------------------------------------------
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location,
             c.received_at,
             case when k.kind = 'ACCOUNTS' then c.credit_note_ref end as credit_note_ref,
             c.created_at as registered_at, c.decided_at, ap.full_name as approved_by_name,
             (select coalesce(jsonb_agg(jsonb_build_object('duty', w.duty, 'kind', w.kind) order by w.created_at, w.duty), '[]'::jsonb)
                from public.complaint_tasks w
               where w.complaint_id = k.complaint_id and w.role = 'OWNER' and w.status = 'OPEN') as open_with,
             case when k.duty = 'ops_dispatch' and c.decision in ('REPAIR_SERVICE','SPARE_SUPPLY') then (
               select coalesce(jsonb_agg(jsonb_build_object('name', s.full_name, 'phone', s.phone) order by s.full_name), '[]'::jsonb)
                 from public.profiles s
                where s.role::text = 'ops_staff' and s.is_active and s.approval_status = 'APPROVED'
                  and s.show_phone_on_card and nullif(btrim(s.phone), '') is not null
                  and app.effective_permissions(s.role::text, s.department, s.permissions) ->> 'ops_service' = 'true'
             ) end as service_contacts,
             case when k.kind = 'ACCOUNTS' then ci.recommendation end as recommendation,
             case when k.kind = 'ACCOUNTS' and ap.role::text in ('manager','sales_staff') and ap.is_active
                       and ap.approval_status = 'APPROVED' and ap.show_phone_on_card
                  then nullif(btrim(ap.phone), '') end as approver_phone
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.complaint_inspections ci on ci.complaint_id = c.id and k.kind = 'ACCOUNTS'
        left join public.profiles ap on ap.id = cd.decided_by and c.decision is not null
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;

-- ---------------------------------------------------------------------
-- 4. 050 body, plus whom to ask for and whether this pickup is for a replacement.
-- ---------------------------------------------------------------------
create or replace function public.ops_my_assigned_pickups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.assigned_at nulls last, t.token_no), '[]'::jsonb) from (
      select k.id as task_id, k.complaint_id, c.token_no, o.shop_name as firm_name, o.city, o.address,
             o.mobile as dealer_phone, coalesce(p.name, c.product_text) as item_label, c.vehicle_no, c.assigned_at,
             c.decision, o.contact_name
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
       where k.assignee = auth.uid() and k.kind = 'PICKUP' and k.status = 'OPEN' and c.status = 'APPROVED'
       order by c.assigned_at nulls last
       limit 100
    ) t);
end $$;

-- ---------------------------------------------------------------------
-- 5. 047 body, plus what has been approved and is not collected yet, for information. No date of any kind.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_returns(p_complaint uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal()
       and (app.has_ops_duty('ops_receiving') or app.has_ops_duty('ops_warehouse') or app.can_approve_dealers()), false) then
    raise exception 'Returns are for receiving and the warehouse' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'pending', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at nulls last), '[]'::jsonb) from (
        select k.complaint_id, k.due_at, c.token_no, c.decision, c.picked_up_at, c.collector_name,
               coalesce(p.name, c.product_text) as item, p.sku_code as sku, o.shop_name as firm,
               r.recommended_bucket, r.recommended_note, r.recommended_at, rp.full_name as recommended_by_name
          from public.complaint_tasks k
          join public.dealer_complaints c on c.id = k.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.complaint_returns r on r.complaint_id = k.complaint_id
          left join public.profiles rp on rp.id = r.recommended_by
         where k.kind = 'RECEIVE' and k.status = 'OPEN' and c.status = 'PICKED_UP'
           and (p_complaint is null or k.complaint_id = p_complaint)
         order by k.due_at nulls last
         limit 300
      ) t),
    'history', (
      select coalesce(jsonb_agg(to_jsonb(h) order by h.confirmed_at desc), '[]'::jsonb) from (
        select r.complaint_id, r.recommended_bucket, r.recommended_note, r.confirmed_bucket, r.confirmed_note, r.confirmed_at,
               cp.full_name as confirmed_by_name, c.token_no, coalesce(p.name, c.product_text) as item, o.shop_name as firm
          from public.complaint_returns r
          join public.dealer_complaints c on c.id = r.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.profiles cp on cp.id = r.confirmed_by
         where r.confirmed_at is not null
           and (p_complaint is null or r.complaint_id = p_complaint)
         order by r.confirmed_at desc
         limit 20
      ) h),
    'incoming', case when p_complaint is not null then '[]'::jsonb else (
      select coalesce(jsonb_agg(to_jsonb(i) order by (i.vehicle_no is null), i.token_no), '[]'::jsonb) from (
        select c.id as complaint_id, c.token_no, o.shop_name as firm, coalesce(p.name, c.product_text) as item,
               c.driver_name, c.vehicle_no
          from public.dealer_complaints c
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
         where c.status = 'APPROVED'
           and exists (select 1 from public.complaint_tasks k
                        where k.complaint_id = c.id and k.kind = 'PICKUP' and k.status = 'OPEN')
         order by (c.vehicle_no is null), c.token_no
         limit 100
      ) i) end);
end $$;
-- <<< 065:schema

-- >>> 066:schema
-- ---------------------------------------------------------------------
-- 1. Keys
-- ---------------------------------------------------------------------
create table if not exists public.mcp_access_tokens (
  id           uuid primary key default gen_random_uuid(),
  label        text not null check (char_length(btrim(label)) between 2 and 80),
  scope        text not null check (scope in ('catalogue_stock','owner_briefing')),
  token_prefix text not null check (token_prefix ~ '^indf_mcp_[0-9a-f]{4}$'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by   uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid references public.profiles(id)
);
create index if not exists mcp_access_tokens_live_hash_idx on public.mcp_access_tokens (token_hash) where revoked_at is null;
create index if not exists mcp_access_tokens_created_by_idx on public.mcp_access_tokens (created_by);
create index if not exists mcp_access_tokens_revoked_by_idx on public.mcp_access_tokens (revoked_by) where revoked_by is not null;

-- ---------------------------------------------------------------------
-- 2. How a product looks, in words
-- ---------------------------------------------------------------------
alter table public.products add column if not exists visual_tags text;
alter table public.products drop constraint if exists products_visual_tags_length;
alter table public.products add constraint products_visual_tags_length
  check (visual_tags is null or char_length(visual_tags) <= 500);

-- ---------------------------------------------------------------------
-- 3. The key check. A key works while it is not revoked AND the owner who made it is still an active owner.
-- ---------------------------------------------------------------------
create or replace function app.mcp_scope(p_token_hash text) returns text
language sql stable security definer set search_path = '' as $$
  select t.scope
    from public.mcp_access_tokens t
    join public.profiles p on p.id = t.created_by
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED'
$$;

create or replace function app.mcp_require(p_token_hash text, p_owner_only boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_scope text := app.mcp_scope(p_token_hash);
begin
  if v_scope is null then
    raise exception 'This access key is not valid' using errcode = '28000';
  end if;
  if p_owner_only and v_scope <> 'owner_briefing' then
    raise exception 'This access key cannot open owner briefings' using errcode = '42501';
  end if;
end $$;

create or replace function public.mcp_verify_token(p_token_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'scope', app.mcp_scope(t.token_hash))
    from public.mcp_access_tokens t
   where t.token_hash = p_token_hash and app.mcp_scope(t.token_hash) is not null
$$;

-- The only write. Nothing but the time, and not more than once in five minutes.
create or replace function public.mcp_touch_token(p_token_hash text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.mcp_access_tokens t
     set last_used_at = now()
   where t.token_hash = p_token_hash and t.revoked_at is null
     and (t.last_used_at is null or t.last_used_at < now() - interval '5 minutes')
$$;

-- ---------------------------------------------------------------------
-- 4. Catalogue reads (both scopes). No price, GST, tag, description, maker or person is selected here.
-- ---------------------------------------------------------------------
-- The first recorded value among these spec names. A custom detail spelled "Frame material" counts as frame_material.
create or replace function app.mcp_spec(p_specs jsonb, p_keys text[]) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(d.value), 200)
    from jsonb_each_text(case when jsonb_typeof(p_specs) = 'object' then p_specs else '{}'::jsonb end) as d
   where lower(replace(btrim(d.key), ' ', '_')) = any (p_keys)
     and btrim(coalesce(d.value, '')) <> ''
   order by array_position(p_keys, lower(replace(btrim(d.key), ' ', '_')))
   limit 1
$$;

-- What the catalogue shows: out of stock also when every live colour is marked out.
create or replace function app.mcp_availability(p_product uuid, p_specs jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select case
           when lower(s.stored) = 'out of stock' or (c.live > 0 and c.gone = c.live) then 'Out of stock'
           when lower(s.stored) = 'ready stock' then 'Ready stock'
           when lower(s.stored) = 'limited stock' then 'Limited stock'
           when lower(s.stored) = 'made to order' then 'Made to order'
         end
    from (select app.mcp_spec(p_specs, array['availability']) as stored) s
   cross join (
     select count(*) as live,
            count(*) filter (where coalesce(p_specs -> 'out_of_stock_variants', '[]'::jsonb) ? v.id::text) as gone
       from public.product_variants v
      where v.product_id = p_product and v.is_active
   ) c
$$;

-- One product as the server needs it. `photo` values are Storage paths: the app turns them into small pictures and never sends them on.
create or replace function app.mcp_product(p_product uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand::text,
           'categories', to_jsonb(p.categories), 'is_active', p.is_active, 'visual_tags', p.visual_tags,
           'availability', app.mcp_availability(p.id, p.specs),
           'specs', jsonb_strip_nulls(jsonb_build_object(
             'dimensions', app.mcp_spec(p.specs, array['dimensions','product_dimensions']),
             'seat_height', app.mcp_spec(p.specs, array['seat_height']),
             'material', app.mcp_spec(p.specs, array['frame_material','material']),
             'legs', app.mcp_spec(p.specs, array['leg_base']),
             'finish', app.mcp_spec(p.specs, array['finish']),
             'moq', coalesce(e.moq_qty::text, app.mcp_spec(p.specs, array['moq'])),
             'packing', coalesce(e.pack_qty::text || ' per carton', app.mcp_spec(p.specs, array['packing'])))),
           'variants', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'color_name', v.color_name, 'variant_sku', v.variant_sku, 'is_active', v.is_active, 'is_main', v.is_hero,
                      'out', coalesce(p.specs -> 'out_of_stock_variants', '[]'::jsonb) ? v.id::text,
                      'photo', v.images[1]) order by v.is_hero desc, v.variant_sku)
               from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
    from public.products p
    left join public.product_extras e on e.product_id = p.id
   where p.id = p_product and p.publish_status = 'PUBLISHED'
$$;

create or replace function public.mcp_catalogue_taxonomy(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.brand::text as brand, p.categories, p.is_active, app.mcp_availability(p.id, p.specs) as availability
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ),
    cats as (
      select btrim(c.name) as name, count(*) filter (where pool.is_active) as live, count(*) filter (where not pool.is_active) as hidden
        from pool cross join lateral unnest(pool.categories) as c(name)
       where btrim(c.name) <> ''
       group by btrim(c.name)
    ),
    colours as (
      select min(btrim(v.color_name)) as name, count(distinct v.product_id) as products
        from public.product_variants v
        join pool on pool.id = v.product_id and pool.is_active
       where v.is_active and btrim(v.color_name) <> ''
       group by lower(btrim(v.color_name))
       order by count(distinct v.product_id) desc, 1
       limit 200
    )
    select jsonb_build_object(
      'live', (select count(*) from pool where is_active),
      'hidden', (select count(*) from pool where not is_active),
      'brands', (select coalesce(jsonb_agg(jsonb_build_object('name', b.brand, 'live', b.live, 'hidden', b.hidden) order by b.brand), '[]'::jsonb)
                   from (select brand, count(*) filter (where is_active) as live, count(*) filter (where not is_active) as hidden
                           from pool group by brand) b),
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'live', c.live, 'hidden', c.hidden) order by c.live desc, c.name), '[]'::jsonb) from cats c),
      'colours', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'products', c.products) order by c.products desc, c.name), '[]'::jsonb) from colours c),
      'availability', (select coalesce(jsonb_agg(jsonb_build_object('name', a.availability, 'products', a.n) order by a.n desc), '[]'::jsonb)
                         from (select availability, count(*) as n from pool where is_active group by availability) a)));
end $$;

-- Any word may match; more matching words come first. p_code is the typed text as letters and digits only.
create or replace function public.mcp_catalogue_search(
  p_token_hash text, p_words text[] default '{}', p_code text default null, p_brand text default null, p_category text default null,
  p_availability text default null, p_colour text default null, p_include_hidden boolean default false,
  p_limit int default 15, p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_words    text[] := coalesce(p_words[1:12], '{}');
  v_code     text := case when char_length(coalesce(p_code, '')) >= 4 then upper(p_code) end;
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_colour   text := nullif(lower(btrim(coalesce(p_colour, ''))), '');
  v_limit    int := least(greatest(coalesce(p_limit, 15), 1), 30);
  v_offset   int := least(greatest(coalesce(p_offset, 0), 0), 5000);
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.name, p.is_active,
             lower(concat_ws(' ', p.name, array_to_string(p.categories, ' '))) as head,
             lower(concat_ws(' ', p.name, p.sku_code, array_to_string(p.categories, ' '), p.visual_tags,
               app.mcp_spec(p.specs, array['dimensions','product_dimensions']), app.mcp_spec(p.specs, array['frame_material','material']),
               app.mcp_spec(p.specs, array['leg_base']), app.mcp_spec(p.specs, array['finish']), c.words)) as hay,
             (v_code is not null and (
               position(v_code in upper(regexp_replace(p.sku_code, '[^A-Za-z0-9]', '', 'g'))) > 0
               or exists (select 1 from public.product_variants k
                           where k.product_id = p.id and k.is_active
                             and position(v_code in upper(regexp_replace(k.variant_sku, '[^A-Za-z0-9]', '', 'g'))) > 0))) as code_hit
        from public.products p
       cross join lateral (
         select string_agg(v.color_name || ' ' || v.variant_sku, ' ') as words
           from public.product_variants v where v.product_id = p.id and v.is_active
       ) c
       where p.publish_status = 'PUBLISHED'
         and (p.is_active or coalesce(p_include_hidden, false))
         and (p_brand is null or p.brand::text = p_brand)
         and (v_category is null or exists (select 1 from unnest(p.categories) as x(name) where position(v_category in lower(x.name)) > 0))
         and (v_colour is null or exists (select 1 from public.product_variants k
                                           where k.product_id = p.id and k.is_active and position(v_colour in lower(k.color_name)) > 0))
         and (p_availability is null or app.mcp_availability(p.id, p.specs) = p_availability)
    ),
    scored as (
      select pool.id, pool.name, pool.is_active, pool.code_hit,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.hay) > 0) as hits,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.head) > 0) as head_hits
        from pool
    ),
    matched as (
      select * from scored where cardinality(v_words) = 0 or hits > 0 or code_hit
    ),
    page as (
      select *, row_number() over (order by code_hit desc, hits desc, head_hits desc, is_active desc, name, id) as place
        from matched
       order by place
       limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'items', (select coalesce(jsonb_agg(app.mcp_product(page.id) || jsonb_build_object('words_matched', page.hits) order by page.place), '[]'::jsonb) from page)));
end $$;

-- By id (up to 8, in the order asked), or the one product behind a product or colour code, typed with or without its dashes.
create or replace function public.mcp_catalogue_products(p_token_hash text, p_ids uuid[] default null, p_code text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids  uuid[] := p_ids[1:8];
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_bare text := regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
begin
  perform app.mcp_require(p_token_hash, false);
  if v_ids is null and char_length(v_bare) >= 2 then
    select array[f.id] into v_ids from (
      select p.id,
             case when p.sku_code = v_code then 1
                  when exists (select 1 from public.product_variants v where v.product_id = p.id and v.variant_sku = v_code) then 2
                  when regexp_replace(p.sku_code, '[^A-Z0-9]', '', 'g') = v_bare then 3
                  when exists (select 1 from public.product_variants v
                                where v.product_id = p.id and regexp_replace(v.variant_sku, '[^A-Z0-9]', '', 'g') = v_bare) then 4
             end as rank
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ) f
    where f.rank is not null
    order by f.rank, f.id
    limit 1;
  end if;
  return (
    select coalesce(jsonb_agg(x.item order by x.place), '[]'::jsonb)
      from (select app.mcp_product(i.id) as item, min(i.place) as place
              from unnest(coalesce(v_ids, '{}'::uuid[])) with ordinality as i(id, place)
             group by i.id) x
     where x.item is not null);
end $$;

-- ---------------------------------------------------------------------
-- 5. Owner briefings (scope owner_briefing only). Counts, product names, firm names and staff names. No amount, phone,
--    address, customer, note or document.
-- ---------------------------------------------------------------------
-- The same rules as the scoreboard (026): visits by their time, quotations by the day they were issued, cancelled ones left out.
create or replace function public.mcp_sales_briefing(p_token_hash text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  perform app.mcp_require(p_token_hash, true);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then
    raise exception 'Choose a period of up to one month' using errcode = '22023';
  end if;
  v_from := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with visits as (
      select cv.handled_by, cv.channel::text as channel
        from public.customer_visits cv
       where cv.visited_at >= v_from and cv.visited_at < v_to
    ),
    quotes as (
      select o.id, o.created_by
        from public.orders_quotes o
       where o.doc_type::text = 'QUOTATION' and o.status::text <> 'CANCELLED'
         and coalesce(o.quoted_at, o.updated_at) >= v_from and coalesce(o.quoted_at, o.updated_at) < v_to
    ),
    quoted as (
      select i.product_id, sum(coalesce(i.verified_qty, i.requested_qty)) as pieces, count(distinct i.order_id) as quotations
        from public.order_items i
        join quotes q on q.id = i.order_id
       where i.product_id is not null
       group by i.product_id
    ),
    team as (
      select p.full_name as name,
             (select count(*) from visits v where v.handled_by = p.id) as visits,
             (select count(*) from quotes q where q.created_by = p.id) as quotations
        from public.profiles p
       where p.is_active and p.approval_status::text = 'APPROVED' and p.role::text in ('sales_staff','manager')
    )
    select jsonb_build_object(
      'visits', jsonb_build_object(
        'total', (select count(*) from visits),
        'showroom', (select count(*) from visits where channel = 'SHOWROOM'),
        'expo', (select count(*) from visits where channel = 'EXPO'),
        'phone', (select count(*) from visits where channel = 'PHONE'),
        'field', (select count(*) from visits where channel = 'FIELD')),
      'quotations', (select count(*) from quotes),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.quotations desc, t.name), '[]'::jsonb) from (
          select p.name, p.sku_code, p.brand::text as brand, q.pieces, q.quotations
            from quoted q join public.products p on p.id = q.product_id
           order by q.pieces desc, q.quotations desc, p.name limit 10) t),
      'active_staff', (select count(*) from team where visits + quotations > 0),
      'team', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.visits + t.quotations desc, t.name), '[]'::jsonb) from (
          select name, visits, quotations from team where visits + quotations > 0
           order by visits + quotations desc, name limit 20) t)));
end $$;

-- The owner's own Pending figures (043, 062, 065), read without a signed-in session.
create or replace function public.mcp_pending_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with gaps as (
      select exists (select 1 from public.product_variants v
                      where v.product_id = p.id and v.is_active and coalesce(cardinality(v.images), 0) = 0) as photo,
             app.mcp_spec(p.specs, array['moq']) is null and coalesce(e.moq_qty, 0) = 0 as moq,
             app.mcp_spec(p.specs, array['packing']) is null and coalesce(e.pack_qty, 0) = 0 as packing,
             app.mcp_spec(p.specs, array['availability']) is null as availability
        from public.products p
        left join public.product_extras e on e.product_id = p.id
       where p.publish_status = 'PUBLISHED' and p.is_active
    )
    select jsonb_build_object(
      'products_to_approve', (select count(*) from public.products p where p.publish_status = 'PENDING_APPROVAL'),
      'product_changes_to_approve', (select count(*) from public.product_update_requests r where r.status = 'PENDING'),
      'products_waiting_for_pricing', (select count(*) from public.products p where p.publish_status = 'PENDING_PRICING'),
      'new_products_waiting_for_photos', (select count(*) from public.products p
         where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null)),
      'new_staff_to_verify', (select count(*) from public.staff_requests r where r.status = 'PENDING'),
      'dealers_to_approve', (select count(*) from public.dealer_orgs o where o.status::text = 'PENDING'),
      'dealer_team_logins_to_approve', (select count(*) from public.profiles s join public.dealer_orgs o on o.id = s.dealer_org_id
         where o.status::text = 'ACTIVE' and s.role::text = 'dealer_staff' and s.approval_status::text = 'PENDING' and s.is_active),
      'dealer_seat_requests', (select count(*) from public.dealer_orgs o where o.seats_requested is not null and o.status::text <> 'REVOKED'),
      'complaints_awaiting_decision', (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED'),
      'complaints_without_salesperson', (select count(*) from public.dealer_complaints c join public.dealer_orgs o on o.id = c.dealer_org_id
         where c.status in ('REGISTERED','AWAITING_INSPECTION') and not coalesce(app.is_dealer_salesperson(o.salesperson_id), false)),
      'live_products_missing', jsonb_build_object(
        'colour_photos', (select count(*) from gaps where photo),
        'moq', (select count(*) from gaps where moq),
        'packing', (select count(*) from gaps where packing),
        'availability', (select count(*) from gaps where availability)),
      'staff_without_id_photo', (select count(*) from public.profiles p
         where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)),
      'dealers_without_logo', (select count(*) from public.dealer_orgs o
         where o.status::text = 'ACTIVE' and o.dealer_code is not null and o.logo_path is null)));
end $$;

create or replace function public.mcp_complaints_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with open_tickets as (
      select c.id, c.token_no, c.status, c.created_at, o.shop_name as firm, coalesce(p.name, c.product_text) as product,
             coalesce(d.priority, i.priority, 'NORMAL') as priority,
             greatest((now() at time zone 'Asia/Kolkata')::date - (c.created_at at time zone 'Asia/Kolkata')::date, 0) as age_days
        from public.dealer_complaints c
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions d on d.complaint_id = c.id
        left join public.complaint_inspections i on i.complaint_id = c.id
       where c.status not in ('CLOSED','REJECTED')
    )
    select jsonb_build_object(
      'open', (select count(*) from open_tickets),
      'high_priority', (select count(*) from open_tickets where priority = 'HIGH'),
      'by_status', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
                      from (select status, count(*) as n from open_tickets group by status) s),
      'tickets', (
        select coalesce(jsonb_agg(to_jsonb(t) order by (t.priority = 'HIGH') desc, t.age_days desc, t.ticket_no), '[]'::jsonb) from (
          select k.token_no as ticket_no, k.firm, k.product, k.status, k.priority, k.age_days,
                 (select coalesce(jsonb_agg(distinct w.duty), '[]'::jsonb) from public.complaint_tasks w
                   where w.complaint_id = k.id and w.role = 'OWNER' and w.status = 'OPEN') as open_with
            from open_tickets k
           order by (k.priority = 'HIGH') desc, k.age_days desc, k.token_no
           limit 40) t)));
end $$;

-- How many dealer firms saved each product (059). One firm counts once per product; no firm is named.
create or replace function public.mcp_demand_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with saved as (
      select distinct w.dealer_org_id, w.product_id
        from public.dealer_wishlists w
        join public.dealer_orgs o on o.id = w.dealer_org_id
       where o.status::text <> 'REVOKED'
    )
    select jsonb_build_object(
      'saves', (select count(*) from saved),
      'products', (select count(distinct product_id) from saved),
      'dealers', (select count(distinct dealer_org_id) from saved),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select p.name, p.sku_code, p.brand::text as brand, p.is_active, app.mcp_availability(p.id, p.specs) as availability, count(*) as saves
            from saved s join public.products p on p.id = s.product_id
           group by p.id
           order by count(*) desc, p.name
           limit 15) t)));
end $$;
-- <<< 066:schema

-- >>> 067:schema
-- ---------------------------------------------------------------------
-- 1. Requests
-- ---------------------------------------------------------------------
create table if not exists public.ai_access_requests (
  id              uuid primary key default gen_random_uuid(),
  requester_id    uuid not null references public.profiles(id) on delete cascade,
  requested_scope text not null check (requested_scope in ('catalogue_stock','manager_briefing')),
  note            text check (note is null or char_length(note) <= 300),
  status          text not null default 'pending' check (status in ('pending','approved','declined','claimed','revoked')),
  decided_by      uuid references public.profiles(id) on delete set null,
  decided_at      timestamptz,
  decision_note   text check (decision_note is null or char_length(decision_note) <= 300),
  created_at      timestamptz not null default now()
);
-- One request at a time: a new one is possible once the last was declined, activated or revoked.
create unique index if not exists ai_access_requests_one_open on public.ai_access_requests (requester_id) where status in ('pending','approved');
create index if not exists ai_access_requests_requester_idx on public.ai_access_requests (requester_id, created_at desc);
create index if not exists ai_access_requests_status_idx on public.ai_access_requests (status, created_at desc);
create index if not exists ai_access_requests_decided_by_idx on public.ai_access_requests (decided_by) where decided_by is not null;

-- ---------------------------------------------------------------------
-- 2. Keys: the person, the request and the assistant. assigned_to is empty on an owner's own key. It cascades on purpose:
--    emptied instead, a manager's key would turn into an owner's.
-- ---------------------------------------------------------------------
alter table public.mcp_access_tokens add column if not exists assigned_to uuid references public.profiles(id) on delete cascade;
alter table public.mcp_access_tokens add column if not exists request_id uuid references public.ai_access_requests(id) on delete cascade;
alter table public.mcp_access_tokens add column if not exists client_channel text not null default 'mcp';
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_client_channel_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_client_channel_check check (client_channel in ('mcp','chatgpt'));
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_scope_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_scope_check
  check (scope in ('catalogue_stock','manager_briefing','owner_briefing'));
-- A key handed to someone never opens the owner's briefings.
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_assigned_scope_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_assigned_scope_check
  check (assigned_to is null or scope <> 'owner_briefing');
create index if not exists mcp_access_tokens_assigned_to_idx on public.mcp_access_tokens (assigned_to) where assigned_to is not null;
create index if not exists mcp_access_tokens_request_id_idx on public.mcp_access_tokens (request_id) where request_id is not null;

-- ---------------------------------------------------------------------
-- 3. Activity log
-- ---------------------------------------------------------------------
create table if not exists public.ai_activity_logs (
  id             bigint generated always as identity primary key,
  token_id       uuid not null references public.mcp_access_tokens(id) on delete cascade,
  actor_id       uuid references public.profiles(id) on delete set null,
  client_channel text not null check (client_channel in ('mcp','chatgpt')),
  tool_name      text not null check (char_length(tool_name) between 1 and 64),
  scope          text not null check (scope in ('catalogue_stock','manager_briefing','owner_briefing')),
  query_summary  text check (query_summary is null or (char_length(query_summary) <= 240 and query_summary !~* 'indf_mcp_[0-9a-f]')),
  result_count   integer check (result_count is null or result_count >= 0),
  outcome        text not null check (outcome in ('ok','denied','rate_limited','error')),
  created_at     timestamptz not null default now()
);
create index if not exists ai_activity_logs_created_idx on public.ai_activity_logs (created_at desc);
create index if not exists ai_activity_logs_actor_idx on public.ai_activity_logs (actor_id, created_at desc);
create index if not exists ai_activity_logs_token_idx on public.ai_activity_logs (token_id);

-- ---------------------------------------------------------------------
-- 4. ChatGPT sign-in codes
-- ---------------------------------------------------------------------
create table if not exists public.ai_oauth_codes (
  code_hash      text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  request_id     uuid references public.ai_access_requests(id) on delete cascade,
  scope          text not null check (scope in ('catalogue_stock','manager_briefing','owner_briefing')),
  client_id      text not null check (client_id ~ '^https://chatgpt\.com/oauth/' and char_length(client_id) <= 300),
  redirect_uri   text not null check (redirect_uri ~ '^https://chatgpt\.com/connector' and char_length(redirect_uri) <= 300),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource       text not null check (char_length(resource) <= 300),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '5 minutes',
  used_at        timestamptz
);
create index if not exists ai_oauth_codes_profile_idx on public.ai_oauth_codes (profile_id);
create index if not exists ai_oauth_codes_request_idx on public.ai_oauth_codes (request_id) where request_id is not null;

-- ---------------------------------------------------------------------
-- 5. Who may hold what (mirrored by src/lib/mcp/access.ts)
--    catalogue_stock : a manager, or an Operations login that runs the warehouse desk (ops_warehouse).
--    manager_briefing: a manager who handles customers. The ceilings of 045 already take that switch away from anyone in a
--                      Warehouse or Production department, so a Warehouse manager can never have it.
--    owner_briefing  : nobody but the owner.
-- ---------------------------------------------------------------------
create or replace function app.ai_access_allows(p_profile uuid, p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p_scope
             when 'catalogue_stock' then f.flags -> 'view_catalogue' = 'true'::jsonb
               and (p.role::text = 'manager' or (p.role::text = 'ops_staff' and f.flags -> 'ops_warehouse' = 'true'::jsonb))
             when 'manager_briefing' then f.flags -> 'view_catalogue' = 'true'::jsonb
               and p.role::text = 'manager' and f.flags -> 'manage_customers' = 'true'::jsonb
             else false
           end
      from public.profiles p
     cross join lateral (select app.effective_permissions(p.role::text, p.department, p.permissions) as flags) f
     where p.id = p_profile and p.is_active and p.approval_status::text = 'APPROVED' and not p.must_change_password
  ), false)
$$;

-- The same question for the signed-in person. Used by the insert policy, so authenticated may call it.
create or replace function app.can_request_ai_access(p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.session_ok() and app.ai_access_allows(auth.uid(), p_scope), false)
$$;

-- A manager's key also needs that manager to be allowed the scope today.
create or replace function app.mcp_scope(p_token_hash text) returns text
language sql stable security definer set search_path = '' as $$
  select t.scope
    from public.mcp_access_tokens t
    join public.profiles p on p.id = t.created_by
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED'
     and (t.assigned_to is null or app.ai_access_allows(t.assigned_to, t.scope))
$$;

-- p_owner_only is the 066 name; since 067 it means "a briefing": the owner's and the manager's scope both pass.
create or replace function app.mcp_require(p_token_hash text, p_owner_only boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_scope text := app.mcp_scope(p_token_hash);
begin
  if v_scope is null then
    raise exception 'This access key is not valid' using errcode = '28000';
  end if;
  if p_owner_only and v_scope not in ('owner_briefing','manager_briefing') then
    raise exception 'This access key cannot open briefings' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. The life of a request
-- ---------------------------------------------------------------------
create or replace function app.guard_ai_access_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.requester_id <> old.requester_id or new.requested_scope <> old.requested_scope
     or new.note is distinct from old.note or new.created_at <> old.created_at then
    raise exception 'A sent request cannot be changed.' using errcode = '22023';
  end if;
  if new.status <> old.status then
    if not ((old.status = 'pending' and new.status in ('approved','declined'))
         or (old.status = 'approved' and new.status in ('claimed','revoked'))
         or (old.status = 'claimed' and new.status = 'revoked')) then
      raise exception 'This request has already been decided. Refresh the page.' using errcode = '22023';
    end if;
    if new.status = 'approved' and not app.ai_access_allows(new.requester_id, new.requested_scope) then
      raise exception 'This person''s role or switches no longer allow this access.' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ai_access_requests_guard on public.ai_access_requests;
create trigger ai_access_requests_guard before update on public.ai_access_requests
  for each row execute function app.guard_ai_access_request();

-- One approval is one access. Ending the approval ends every key that came from it, and revoking a key ends the approval, so the
-- person cannot connect again without asking. A key replaced by its own person (ChatGPT signed in again) ends nothing.
create or replace function app.ai_request_revoked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.mcp_access_tokens t
     set revoked_at = now(), revoked_by = coalesce(auth.uid(), new.decided_by)
   where t.request_id = new.id and t.revoked_at is null;
  return null;
end $$;
drop trigger if exists ai_access_requests_revoked on public.ai_access_requests;
create trigger ai_access_requests_revoked after update of status on public.ai_access_requests
  for each row when (new.status = 'revoked' and old.status <> 'revoked') execute function app.ai_request_revoked();

create or replace function app.mcp_token_revoked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_access_requests r set status = 'revoked'
   where r.id = new.request_id and r.status in ('approved','claimed');
  return null;
end $$;
drop trigger if exists mcp_access_tokens_revoked on public.mcp_access_tokens;
create trigger mcp_access_tokens_revoked after update of revoked_at on public.mcp_access_tokens
  for each row when (old.revoked_at is null and new.revoked_at is not null and new.request_id is not null
                     and new.revoked_by is distinct from new.assigned_to)
  execute function app.mcp_token_revoked();

-- The owner gives access without waiting for a request. It is an approved request: the manager still activates it on their screen.
create or replace function public.grant_ai_access(p_profile uuid, p_scope text, p_note text default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if app.role()::text is distinct from 'super_admin' then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not app.ai_access_allows(p_profile, p_scope) then
    raise exception 'This person''s role or switches do not allow this access.' using errcode = '22023';
  end if;
  insert into public.ai_access_requests (requester_id, requested_scope, note, status, decided_by, decided_at)
  values (p_profile, p_scope, nullif(left(btrim(coalesce(p_note, '')), 300), ''), 'approved', auth.uid(), now())
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'This person already has a request open. Decide that one first.' using errcode = '22023';
  end if;
  return v_id;
end $$;

-- The manager activates an approved request. The key was made on the server for this one screen; only its hash arrives here.
create or replace function public.claim_approved_ai_request(p_request_id uuid, p_token_prefix text, p_token_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r     public.ai_access_requests%rowtype;
begin
  if v_uid is null or not app.session_ok() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.ai_access_requests q set status = 'claimed'
   where q.id = p_request_id and q.requester_id = v_uid and q.status = 'approved'
     and app.ai_access_allows(v_uid, q.requested_scope)
     and exists (select 1 from public.profiles o where o.id = q.decided_by and o.role::text = 'super_admin' and o.is_active)
  returning * into r;
  if r.id is null then
    raise exception 'This access is no longer available. Send a new request.' using errcode = '22023';
  end if;
  insert into public.mcp_access_tokens (label, scope, token_prefix, token_hash, created_by, assigned_to, request_id, client_channel)
  values ('Access key', r.requested_scope, p_token_prefix, p_token_hash, r.decided_by, v_uid, r.id, 'mcp');
  return jsonb_build_object('scope', r.requested_scope);
end $$;

-- What a manager sees: their own requests and the keys that came from them. Never another person's, never a hash.
create or replace function public.my_ai_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'catalogue_stock', app.can_request_ai_access('catalogue_stock'),
    'manager_briefing', app.can_request_ai_access('manager_briefing'),
    'requests', case when app.session_ok() then coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
        select r.id, r.requested_scope as scope, r.note, r.status, r.decided_at, r.decision_note, r.created_at,
               (select coalesce(jsonb_agg(jsonb_build_object(
                         'id', t.id, 'prefix', t.token_prefix, 'channel', t.client_channel, 'created_at', t.created_at,
                         'last_used_at', t.last_used_at) order by t.created_at desc), '[]'::jsonb)
                  from public.mcp_access_tokens t
                 where t.request_id = r.id and t.assigned_to = r.requester_id and t.revoked_at is null) as keys
          from public.ai_access_requests r
         where r.requester_id = auth.uid()
         order by r.created_at desc
         limit 10) x), '[]'::jsonb) else '[]'::jsonb end)
$$;

-- ---------------------------------------------------------------------
-- 7. ChatGPT sign-in. ai_oauth_issue_code runs as the person who tapped Allow; ai_oauth_exchange is the server's, for one code once.
-- ---------------------------------------------------------------------
create or replace function public.ai_oauth_issue_code(
  p_code_hash text, p_scope text, p_client_id text, p_redirect_uri text, p_code_challenge text, p_resource text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_scope   text;
  v_request uuid;
begin
  if app.role()::text = 'super_admin' then
    if p_scope is null or p_scope not in ('catalogue_stock','owner_briefing') then
      raise exception 'Choose what ChatGPT may read.' using errcode = '22023';
    end if;
    v_scope := p_scope;
  else
    -- The person's own approval decides the scope, never what the page sent.
    select r.id, r.requested_scope into v_request, v_scope
      from public.ai_access_requests r
     where r.requester_id = v_uid and r.status in ('approved','claimed') and app.can_request_ai_access(r.requested_scope)
     order by r.created_at desc
     limit 1;
    if v_request is null then
      raise exception 'Your AI assistant access is not approved yet.' using errcode = '42501';
    end if;
  end if;
  delete from public.ai_oauth_codes c where c.expires_at < now() - interval '1 day' or (c.profile_id = v_uid and c.used_at is null);
  insert into public.ai_oauth_codes (code_hash, profile_id, request_id, scope, client_id, redirect_uri, code_challenge, resource)
  values (p_code_hash, v_uid, v_request, v_scope, p_client_id, p_redirect_uri, p_code_challenge, p_resource);
  return jsonb_build_object('scope', v_scope);
end $$;

-- Null = refused, whatever the reason. The code is spent by the first call that names it with the right client and address.
create or replace function public.ai_oauth_exchange(
  p_code_hash text, p_client_id text, p_redirect_uri text, p_code_challenge text, p_resource text, p_token_prefix text, p_token_hash text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c         public.ai_oauth_codes%rowtype;
  v_creator uuid;
begin
  update public.ai_oauth_codes k set used_at = now()
   where k.code_hash = p_code_hash and k.used_at is null and k.expires_at > now()
     and k.client_id = p_client_id and k.redirect_uri = p_redirect_uri
     and k.code_challenge = p_code_challenge and k.resource = p_resource
  returning * into c;
  if c.code_hash is null then
    return null;
  end if;
  if c.request_id is null then
    select p.id into v_creator from public.profiles p
     where p.id = c.profile_id and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED';
  else
    select o.id into v_creator
      from public.ai_access_requests r join public.profiles o on o.id = r.decided_by
     where r.id = c.request_id and r.requester_id = c.profile_id and r.status in ('approved','claimed') and r.requested_scope = c.scope
       and o.role::text = 'super_admin' and o.is_active and app.ai_access_allows(c.profile_id, c.scope);
  end if;
  if v_creator is null then
    return null;
  end if;
  -- Signing in again replaces the earlier ChatGPT key of the same person.
  update public.mcp_access_tokens t set revoked_at = now(), revoked_by = c.profile_id
   where t.client_channel = 'chatgpt' and t.revoked_at is null
     and coalesce(t.assigned_to, t.created_by) = c.profile_id;
  insert into public.mcp_access_tokens (label, scope, token_prefix, token_hash, created_by, assigned_to, request_id, client_channel)
  values ('ChatGPT sign-in', c.scope, p_token_prefix, p_token_hash, v_creator,
          case when c.request_id is null then null else c.profile_id end, c.request_id, 'chatgpt');
  return jsonb_build_object('scope', c.scope);
end $$;

-- ---------------------------------------------------------------------
-- 8. Writing the log. The person, scope and assistant come from the key itself, never from the caller.
-- ---------------------------------------------------------------------
create or replace function app.log_ai_activity(p_token_hash text, p_tool text, p_summary text, p_result_count integer, p_outcome text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_text text := coalesce(p_summary, '');
begin
  v_text := regexp_replace(v_text, 'indf_mcp_\S*', '[key]', 'gi');
  v_text := regexp_replace(v_text, 'bearer\s+\S+', '[key]', 'gi');
  v_text := regexp_replace(v_text, '[0-9a-fA-F]{32,}', '[key]', 'g');
  v_text := left(btrim(regexp_replace(v_text, '\s+', ' ', 'g')), 240);
  insert into public.ai_activity_logs (token_id, actor_id, client_channel, tool_name, scope, query_summary, result_count, outcome)
  select t.id, coalesce(t.assigned_to, t.created_by), t.client_channel, left(p_tool, 64), t.scope, nullif(v_text, ''),
         case when p_result_count >= 0 then p_result_count end, p_outcome
    from public.mcp_access_tokens t
   where t.token_hash = p_token_hash and t.revoked_at is null;
end $$;

-- The door PostgREST can reach: it only passes the call on.
create or replace function public.mcp_log_activity(p_token_hash text, p_tool text, p_summary text, p_result_count integer, p_outcome text) returns void
language sql volatile security definer set search_path = '' as $$
  select app.log_ai_activity(p_token_hash, p_tool, p_summary, p_result_count, p_outcome)
$$;

-- ---------------------------------------------------------------------
-- 9. Catalogue reads: how many photos a colour has, its second photo, and several categories in one search
-- ---------------------------------------------------------------------
create or replace function app.mcp_product(p_product uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand::text,
           'categories', to_jsonb(p.categories), 'is_active', p.is_active, 'visual_tags', p.visual_tags,
           'availability', app.mcp_availability(p.id, p.specs),
           'specs', jsonb_strip_nulls(jsonb_build_object(
             'dimensions', app.mcp_spec(p.specs, array['dimensions','product_dimensions']),
             'seat_height', app.mcp_spec(p.specs, array['seat_height']),
             'material', app.mcp_spec(p.specs, array['frame_material','material']),
             'legs', app.mcp_spec(p.specs, array['leg_base']),
             'finish', app.mcp_spec(p.specs, array['finish']),
             'moq', coalesce(e.moq_qty::text, app.mcp_spec(p.specs, array['moq'])),
             'packing', coalesce(e.pack_qty::text || ' per carton', app.mcp_spec(p.specs, array['packing'])))),
           'variants', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'color_name', v.color_name, 'variant_sku', v.variant_sku, 'is_active', v.is_active, 'is_main', v.is_hero,
                      'out', coalesce(p.specs -> 'out_of_stock_variants', '[]'::jsonb) ? v.id::text,
                      'photo', v.images[1], 'photo_2', v.images[2], 'photo_count', coalesce(cardinality(v.images), 0))
                      order by v.is_hero desc, v.variant_sku)
               from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
    from public.products p
    left join public.product_extras e on e.product_id = p.id
   where p.id = p_product and p.publish_status = 'PUBLISHED'
$$;

-- The 066 body; p_category may name several categories, one per line. A product in any of them matches.
create or replace function public.mcp_catalogue_search(
  p_token_hash text, p_words text[] default '{}', p_code text default null, p_brand text default null, p_category text default null,
  p_availability text default null, p_colour text default null, p_include_hidden boolean default false,
  p_limit int default 15, p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_words      text[] := coalesce(p_words[1:12], '{}');
  v_code       text := case when char_length(coalesce(p_code, '')) >= 4 then upper(p_code) end;
  v_categories text[] := (select array_agg(lower(btrim(x.line))) from unnest(string_to_array(coalesce(p_category, ''), chr(10))) as x(line) where btrim(x.line) <> '');
  v_colour     text := nullif(lower(btrim(coalesce(p_colour, ''))), '');
  v_limit      int := least(greatest(coalesce(p_limit, 15), 1), 30);
  v_offset     int := least(greatest(coalesce(p_offset, 0), 0), 5000);
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.name, p.is_active,
             lower(concat_ws(' ', p.name, array_to_string(p.categories, ' '))) as head,
             lower(concat_ws(' ', p.name, p.sku_code, array_to_string(p.categories, ' '), p.visual_tags,
               app.mcp_spec(p.specs, array['dimensions','product_dimensions']), app.mcp_spec(p.specs, array['frame_material','material']),
               app.mcp_spec(p.specs, array['leg_base']), app.mcp_spec(p.specs, array['finish']), c.words)) as hay,
             (v_code is not null and (
               position(v_code in upper(regexp_replace(p.sku_code, '[^A-Za-z0-9]', '', 'g'))) > 0
               or exists (select 1 from public.product_variants k
                           where k.product_id = p.id and k.is_active
                             and position(v_code in upper(regexp_replace(k.variant_sku, '[^A-Za-z0-9]', '', 'g'))) > 0))) as code_hit
        from public.products p
       cross join lateral (
         select string_agg(v.color_name || ' ' || v.variant_sku, ' ') as words
           from public.product_variants v where v.product_id = p.id and v.is_active
       ) c
       where p.publish_status = 'PUBLISHED'
         and (p.is_active or coalesce(p_include_hidden, false))
         and (p_brand is null or p.brand::text = p_brand)
         and (v_categories is null or exists (select 1 from unnest(p.categories) as x(name) cross join unnest(v_categories) as y(wanted)
                                               where position(y.wanted in lower(x.name)) > 0))
         and (v_colour is null or exists (select 1 from public.product_variants k
                                           where k.product_id = p.id and k.is_active and position(v_colour in lower(k.color_name)) > 0))
         and (p_availability is null or app.mcp_availability(p.id, p.specs) = p_availability)
    ),
    scored as (
      select pool.id, pool.name, pool.is_active, pool.code_hit,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.hay) > 0) as hits,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.head) > 0) as head_hits
        from pool
    ),
    matched as (
      select * from scored where cardinality(v_words) = 0 or hits > 0 or code_hit
    ),
    page as (
      select *, row_number() over (order by code_hit desc, hits desc, head_hits desc, is_active desc, name, id) as place
        from matched
       order by place
       limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'items', (select coalesce(jsonb_agg(app.mcp_product(page.id) || jsonb_build_object('words_matched', page.hits) order by page.place), '[]'::jsonb) from page)));
end $$;

-- How complete and how available the live catalogue is, by brand and by category. A product in two categories counts in both.
create or replace function public.mcp_catalogue_health(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.brand::text as brand, p.categories, p.is_active,
             coalesce(app.mcp_availability(p.id, p.specs), 'Not recorded') as availability,
             (not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)
               or exists (select 1 from public.product_variants v
                           where v.product_id = p.id and v.is_active and coalesce(cardinality(v.images), 0) = 0)) as no_photo,
             app.mcp_spec(p.specs, array['dimensions','product_dimensions']) is null as no_dimensions,
             (btrim(coalesce(p.description, '')) = '' and btrim(coalesce(p.manufacturer_info, '')) = ''
               and not exists (select 1 from jsonb_each_text(case when jsonb_typeof(p.specs) = 'object' then p.specs else '{}'::jsonb end) as d
                                where lower(replace(btrim(d.key), ' ', '_')) not in ('availability','out_of_stock_variants')
                                  and btrim(coalesce(d.value, '')) <> '')) as no_specs
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ),
    grouped as (
      select 'all' as kind, 'All products' as name, pool.* from pool
      union all
      select 'brand', pool.brand, pool.* from pool
      union all
      select 'category', c.name, pool.*
        from pool cross join lateral (select distinct btrim(u.name) as name from unnest(pool.categories) as u(name) where btrim(u.name) <> '') c
    ),
    counted as (
      select g.kind, g.name,
             count(*) filter (where g.is_active) as live,
             count(*) filter (where g.is_active and g.availability = 'Ready stock') as ready,
             count(*) filter (where g.is_active and g.availability = 'Limited stock') as limited,
             count(*) filter (where g.is_active and g.availability = 'Made to order') as made_to_order,
             count(*) filter (where g.is_active and g.availability = 'Out of stock') as out_of_stock,
             count(*) filter (where g.is_active and g.availability = 'Not recorded') as not_recorded,
             count(*) filter (where not g.is_active) as hidden,
             count(*) filter (where g.is_active and g.no_photo) as missing_photos,
             count(*) filter (where g.is_active and g.no_dimensions) as missing_dimensions,
             count(*) filter (where g.is_active and g.no_specs) as missing_specs
        from grouped g
       group by g.kind, g.name
    )
    select jsonb_build_object(
      'total', (select to_jsonb(c) - 'kind' from counted c where c.kind = 'all'),
      'brands', (select coalesce(jsonb_agg(to_jsonb(c) - 'kind' order by c.live desc, c.name), '[]'::jsonb) from counted c where c.kind = 'brand'),
      'categories', (select coalesce(jsonb_agg(to_jsonb(c) - 'kind' order by c.live desc, c.name), '[]'::jsonb) from counted c where c.kind = 'category')));
end $$;

-- ---------------------------------------------------------------------
-- 10. Briefings (owner_briefing and manager_briefing). Still no amount, phone, address, customer, note or document.
-- ---------------------------------------------------------------------
-- The 066 body plus categories and brands. A manager reads names only of themself and the people who report to them.
create or replace function public.mcp_sales_briefing(p_token_hash text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from   timestamptz;
  v_to     timestamptz;
  v_person uuid;
begin
  perform app.mcp_require(p_token_hash, true);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then
    raise exception 'Choose a period of up to one month' using errcode = '22023';
  end if;
  select t.assigned_to into v_person from public.mcp_access_tokens t where t.token_hash = p_token_hash;
  v_from := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with visits as (
      select cv.handled_by, cv.channel::text as channel
        from public.customer_visits cv
       where cv.visited_at >= v_from and cv.visited_at < v_to
    ),
    quotes as (
      select o.id, o.created_by
        from public.orders_quotes o
       where o.doc_type::text = 'QUOTATION' and o.status::text <> 'CANCELLED'
         and coalesce(o.quoted_at, o.updated_at) >= v_from and coalesce(o.quoted_at, o.updated_at) < v_to
    ),
    quoted as (
      select i.product_id, sum(coalesce(i.verified_qty, i.requested_qty)) as pieces, count(distinct i.order_id) as quotations
        from public.order_items i
        join quotes q on q.id = i.order_id
       where i.product_id is not null
       group by i.product_id
    ),
    team as (
      select p.full_name as name,
             (select count(*) from visits v where v.handled_by = p.id) as visits,
             (select count(*) from quotes q where q.created_by = p.id) as quotations
        from public.profiles p
       where p.is_active and p.approval_status::text = 'APPROVED' and p.role::text in ('sales_staff','manager')
         and (v_person is null or p.id = v_person or p.manager_id = v_person)
    )
    select jsonb_build_object(
      'visits', jsonb_build_object(
        'total', (select count(*) from visits),
        'showroom', (select count(*) from visits where channel = 'SHOWROOM'),
        'expo', (select count(*) from visits where channel = 'EXPO'),
        'phone', (select count(*) from visits where channel = 'PHONE'),
        'field', (select count(*) from visits where channel = 'FIELD')),
      'quotations', (select count(*) from quotes),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.quotations desc, t.name), '[]'::jsonb) from (
          select p.name, p.sku_code, p.brand::text as brand, q.pieces, q.quotations, app.mcp_availability(p.id, p.specs) as availability
            from quoted q join public.products p on p.id = q.product_id
           order by q.pieces desc, q.quotations desc, p.name limit 10) t),
      'top_categories', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.name), '[]'::jsonb) from (
          select btrim(c.name) as name, sum(q.pieces) as pieces, count(distinct q.product_id) as products
            from quoted q join public.products p on p.id = q.product_id cross join lateral unnest(p.categories) as c(name)
           where btrim(c.name) <> ''
           group by btrim(c.name)
           order by sum(q.pieces) desc, btrim(c.name) limit 10) t),
      'by_brand', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.name), '[]'::jsonb) from (
          select p.brand::text as name, sum(q.pieces) as pieces, count(distinct q.product_id) as products
            from quoted q join public.products p on p.id = q.product_id
           group by p.brand) t),
      'team_only', v_person is not null,
      'active_staff', (select count(*) from team where visits + quotations > 0),
      'team', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.visits + t.quotations desc, t.name), '[]'::jsonb) from (
          select name, visits, quotations from team where visits + quotations > 0
           order by visits + quotations desc, name limit 20) t)));
end $$;

-- The 066 body. The two staff figures are the owner's: a manager's key does not get them.
create or replace function public.mcp_pending_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_all jsonb;
begin
  perform app.mcp_require(p_token_hash, true);
  with gaps as (
    select exists (select 1 from public.product_variants v
                    where v.product_id = p.id and v.is_active and coalesce(cardinality(v.images), 0) = 0) as photo,
           app.mcp_spec(p.specs, array['moq']) is null and coalesce(e.moq_qty, 0) = 0 as moq,
           app.mcp_spec(p.specs, array['packing']) is null and coalesce(e.pack_qty, 0) = 0 as packing,
           app.mcp_spec(p.specs, array['availability']) is null as availability
      from public.products p
      left join public.product_extras e on e.product_id = p.id
     where p.publish_status = 'PUBLISHED' and p.is_active
  )
  select jsonb_build_object(
    'products_to_approve', (select count(*) from public.products p where p.publish_status = 'PENDING_APPROVAL'),
    'product_changes_to_approve', (select count(*) from public.product_update_requests r where r.status = 'PENDING'),
    'products_waiting_for_pricing', (select count(*) from public.products p where p.publish_status = 'PENDING_PRICING'),
    'new_products_waiting_for_photos', (select count(*) from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null)),
    'new_staff_to_verify', (select count(*) from public.staff_requests r where r.status = 'PENDING'),
    'dealers_to_approve', (select count(*) from public.dealer_orgs o where o.status::text = 'PENDING'),
    'dealer_team_logins_to_approve', (select count(*) from public.profiles s join public.dealer_orgs o on o.id = s.dealer_org_id
       where o.status::text = 'ACTIVE' and s.role::text = 'dealer_staff' and s.approval_status::text = 'PENDING' and s.is_active),
    'dealer_seat_requests', (select count(*) from public.dealer_orgs o where o.seats_requested is not null and o.status::text <> 'REVOKED'),
    'complaints_awaiting_decision', (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED'),
    'complaints_without_salesperson', (select count(*) from public.dealer_complaints c join public.dealer_orgs o on o.id = c.dealer_org_id
       where c.status in ('REGISTERED','AWAITING_INSPECTION') and not coalesce(app.is_dealer_salesperson(o.salesperson_id), false)),
    'live_products_missing', jsonb_build_object(
      'colour_photos', (select count(*) from gaps where photo),
      'moq', (select count(*) from gaps where moq),
      'packing', (select count(*) from gaps where packing),
      'availability', (select count(*) from gaps where availability)),
    'staff_without_id_photo', (select count(*) from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)),
    'dealers_without_logo', (select count(*) from public.dealer_orgs o
       where o.status::text = 'ACTIVE' and o.dealer_code is not null and o.logo_path is null))
    into v_all;
  if app.mcp_scope(p_token_hash) <> 'owner_briefing' then
    v_all := v_all - array['new_staff_to_verify','staff_without_id_photo'];
  end if;
  return v_all;
end $$;

-- The 066 body plus demand by brand and category. One firm counts once per product; no firm is named.
create or replace function public.mcp_demand_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with saved as (
      select distinct w.dealer_org_id, w.product_id
        from public.dealer_wishlists w
        join public.dealer_orgs o on o.id = w.dealer_org_id
       where o.status::text <> 'REVOKED'
    ),
    wanted as (
      select p.id, p.name, p.sku_code, p.brand::text as brand, p.categories, p.is_active,
             app.mcp_availability(p.id, p.specs) as availability, s.saves
        from (select product_id, count(*) as saves from saved group by product_id) s
        join public.products p on p.id = s.product_id
    )
    select jsonb_build_object(
      'saves', (select count(*) from saved),
      'products', (select count(distinct product_id) from saved),
      'dealers', (select count(distinct dealer_org_id) from saved),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select w.name, w.sku_code, w.brand, w.is_active, w.availability, w.saves
            from wanted w order by w.saves desc, w.name limit 15) t),
      'by_brand', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select w.brand as name, sum(w.saves) as saves, count(*) as products,
                 count(*) filter (where w.availability = 'Out of stock') as out_of_stock
            from wanted w group by w.brand) t),
      'by_category', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select btrim(c.name) as name, sum(w.saves) as saves, count(distinct w.id) as products,
                 count(distinct w.id) filter (where w.availability = 'Out of stock') as out_of_stock
            from wanted w cross join lateral unnest(w.categories) as c(name)
           where btrim(c.name) <> ''
           group by btrim(c.name)
           order by sum(w.saves) desc, btrim(c.name) limit 15) t)));
end $$;
-- <<< 067:schema

-- >>> 068:schema
-- ---------------------------------------------------------------------
-- 1. Non-destructive promo columns & partial indexes
-- ---------------------------------------------------------------------
alter table public.products add column if not exists is_promo boolean not null default false;
alter table public.products add column if not exists promo_display_floor boolean not null default true;

create index if not exists products_is_promo_idx
  on public.products (is_promo)
  where is_promo = true;

create index if not exists products_promo_live_idx
  on public.products (created_at desc, name, id)
  where is_promo = true and is_active = true;

alter table public.product_variants add column if not exists promo_stock integer;
alter table public.product_variants drop constraint if exists product_variants_promo_stock_nonneg;
alter table public.product_variants add constraint product_variants_promo_stock_nonneg
  check (promo_stock is null or promo_stock >= 0);

create index if not exists product_variants_promo_stock_idx
  on public.product_variants (product_id, promo_stock)
  where promo_stock is not null;

-- Tracks how many pieces of a promo variant this order line currently holds reserved (always 0 for non-promo lines).
alter table public.order_items add column if not exists promo_reserved_qty integer not null default 0;
alter table public.order_items drop constraint if exists order_items_promo_reserved_nonneg;
alter table public.order_items add constraint order_items_promo_reserved_nonneg
  check (promo_reserved_qty >= 0);

create index if not exists orders_quotes_open_draft_idx
  on public.orders_quotes (id)
  where status = 'DRAFT';

-- ---------------------------------------------------------------------
-- 2. Promo campaign settings seed in app_settings
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value)
values (
  'promo_catalogue',
  jsonb_build_object(
    'enabled', true,
    'title', 'Promotions',
    'starts_at', null,
    'ends_at', null,
    'dealer_visible', true,
    'show_dealer_promo_count', false,
    'deduct_on', 'draft'
  )
)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 3. Promo stock audit ledger (append-only; written only by SECURITY DEFINER functions)
-- ---------------------------------------------------------------------
create table if not exists public.promo_stock_ledger (
  id            uuid primary key default gen_random_uuid(),
  variant_id    uuid not null references public.product_variants(id) on delete cascade,
  product_id    uuid not null references public.products(id) on delete cascade,
  delta         integer not null,
  balance_after integer not null check (balance_after >= 0),
  reason        text not null check (reason in (
    'ORDER_ADD', 'ORDER_QTY_CHANGE', 'ORDER_REMOVE', 'ORDER_CANCEL', 'MANUAL_ADJUST', 'BULK_IMPORT'
  )),
  order_id      uuid references public.orders_quotes(id) on delete set null,
  actor_id      uuid references public.profiles(id) on delete set null,
  note          text check (note is null or char_length(note) <= 300),
  created_at    timestamptz not null default now()
);

create index if not exists promo_stock_ledger_created_idx on public.promo_stock_ledger (created_at desc);
create index if not exists promo_stock_ledger_variant_idx on public.promo_stock_ledger (variant_id, created_at desc);
create index if not exists promo_stock_ledger_product_idx on public.promo_stock_ledger (product_id, created_at desc);
create index if not exists promo_stock_ledger_order_idx on public.promo_stock_ledger (order_id) where order_id is not null;
create index if not exists promo_stock_ledger_actor_idx on public.promo_stock_ledger (actor_id) where actor_id is not null;

-- ---------------------------------------------------------------------
-- 4. Private promo campaign helpers
-- ---------------------------------------------------------------------
create or replace function app.promo_settings()
returns table (
  enabled                 boolean,
  title                   text,
  starts_at               timestamptz,
  ends_at                 timestamptz,
  dealer_visible          boolean,
  show_dealer_promo_count boolean,
  deduct_on               text,
  window_open             boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_raw      jsonb;
  v_enabled  boolean := true;
  v_title    text := 'Promotions';
  v_starts   timestamptz := null;
  v_ends     timestamptz := null;
  v_dvis     boolean := true;
  v_dcount   boolean := false;
  v_deduct   text := 'draft';
begin
  select s.value into v_raw from public.app_settings s where s.key = 'promo_catalogue';
  if jsonb_typeof(v_raw) = 'object' then
    if jsonb_typeof(v_raw -> 'enabled') = 'boolean' then
      v_enabled := (v_raw -> 'enabled') = 'true'::jsonb;
    end if;
    if jsonb_typeof(v_raw -> 'title') = 'string' and nullif(btrim(v_raw ->> 'title'), '') is not null then
      v_title := left(btrim(v_raw ->> 'title'), 60);
    end if;
    if jsonb_typeof(v_raw -> 'starts_at') = 'string' and nullif(btrim(v_raw ->> 'starts_at'), '') is not null then
      begin
        v_starts := (v_raw ->> 'starts_at')::timestamptz;
      exception when others then v_starts := null;
      end;
    end if;
    if jsonb_typeof(v_raw -> 'ends_at') = 'string' and nullif(btrim(v_raw ->> 'ends_at'), '') is not null then
      begin
        v_ends := (v_raw ->> 'ends_at')::timestamptz;
      exception when others then v_ends := null;
      end;
    end if;
    if jsonb_typeof(v_raw -> 'dealer_visible') = 'boolean' then
      v_dvis := (v_raw -> 'dealer_visible') = 'true'::jsonb;
    end if;
    if jsonb_typeof(v_raw -> 'show_dealer_promo_count') = 'boolean' then
      v_dcount := (v_raw -> 'show_dealer_promo_count') = 'true'::jsonb;
    end if;
    if (v_raw ->> 'deduct_on') in ('draft', 'issued') then
      v_deduct := v_raw ->> 'deduct_on';
    end if;
  end if;

  return query
  select v_enabled,
         v_title,
         v_starts,
         v_ends,
         v_dvis,
         v_dcount,
         v_deduct,
         (v_enabled
          and (v_starts is null or now() >= v_starts)
          and (v_ends is null or now() <= v_ends));
end $$;

create or replace function app.promo_dealer_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.window_open and s.dealer_visible from app.promo_settings() s), false)
$$;

create or replace function app.promo_show_dealer_count() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.show_dealer_promo_count from app.promo_settings() s), false)
$$;

-- Owner or a Manager holding manage_products ONLY (never sales_staff, marketing_staff, ops_staff, or dealers).
create or replace function app.can_manage_promotions() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_admin(), false)
      or (coalesce(app.role()::text, '') = 'manager' and coalesce(app.has_permission('manage_products'), false))
$$;

-- ---------------------------------------------------------------------
-- 5. Atomic row-locked stock reservation engine
-- ---------------------------------------------------------------------
-- Internal core: assumes authorization already checked by caller (public RPC or trigger).
create or replace function app.apply_promo_stock(
  p_variant_id uuid,
  p_delta      integer,
  p_order_id   uuid,
  p_reason     text,
  p_note       text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_stock      integer;
  v_product_id uuid;
  v_is_promo   boolean;
  v_cur        integer;
  v_next       integer;
begin
  if p_variant_id is null then
    return jsonb_build_object('tracked', false);
  end if;
  if p_reason not in ('ORDER_ADD', 'ORDER_QTY_CHANGE', 'ORDER_REMOVE', 'ORDER_CANCEL', 'MANUAL_ADJUST', 'BULK_IMPORT') then
    raise exception 'Invalid promo stock reason' using errcode = '22023';
  end if;

  -- Row-level lock on the variant prevents concurrent overselling.
  select v.promo_stock, v.product_id, p.is_promo
    into v_stock, v_product_id, v_is_promo
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where v.id = p_variant_id
     for update of v;

  if not found or not coalesce(v_is_promo, false) then
    return jsonb_build_object('tracked', false);
  end if;

  v_cur := coalesce(v_stock, 0);
  if coalesce(p_delta, 0) = 0 then
    return jsonb_build_object('tracked', true, 'balance', v_cur);
  end if;

  if p_delta < 0 then
    if v_cur <= 0 then
      raise exception 'PROMO_SOLD_OUT' using errcode = 'P0001';
    end if;
    if v_cur < abs(p_delta) then
      raise exception 'PROMO_INSUFFICIENT_STOCK:%', v_cur using errcode = 'P0001';
    end if;
  end if;

  v_next := greatest(0, v_cur + p_delta);

  update public.product_variants
     set promo_stock = v_next
   where id = p_variant_id;

  insert into public.promo_stock_ledger (
    variant_id, product_id, delta, balance_after, reason, order_id, actor_id, note
  )
  values (
    p_variant_id,
    v_product_id,
    p_delta,
    v_next,
    p_reason,
    p_order_id,
    auth.uid(),
    nullif(left(btrim(coalesce(p_note, '')), 300), '')
  );

  return jsonb_build_object('tracked', true, 'balance', v_next);
end $$;

-- Public atomic RPC for explicit reservation/release/adjustments.
create or replace function public.reserve_promo_stock(
  p_variant_id uuid,
  p_delta      integer,
  p_order_id   uuid default null,
  p_reason     text default 'MANUAL_ADJUST'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sign-in required' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' then
    if p_reason in ('MANUAL_ADJUST', 'BULK_IMPORT') then
      if not coalesce(app.can_manage_promotions(), false) then
        raise exception 'Only product managers can adjust promotional stock' using errcode = '42501';
      end if;
    elsif p_reason in ('ORDER_ADD', 'ORDER_QTY_CHANGE', 'ORDER_REMOVE', 'ORDER_CANCEL') then
      if not coalesce(app.can_work_orders(), false) then
        raise exception 'Only order handlers can reserve promotional stock' using errcode = '42501';
      end if;
    else
      raise exception 'Invalid promo stock reason' using errcode = '22023';
    end if;
  end if;

  return app.apply_promo_stock(p_variant_id, p_delta, p_order_id, p_reason, null);
end $$;

-- Admin atomic toggle of promo status + per-variant stock quantities.
create or replace function public.admin_set_promo_product(
  p_product_id     uuid,
  p_is_promo       boolean,
  p_variant_stocks jsonb default null,
  p_note           text default null,
  p_display_floor  boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_prod      public.products%rowtype;
  v_reason    text;
  v_clean     text;
  v_rec       record;
  v_raw       jsonb;
  v_qty       integer;
  v_old       integer;
  v_total     integer := 0;
  v_variants  jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is null or not coalesce(app.can_manage_promotions(), false) then
      raise exception 'Only product managers can manage Promotions' using errcode = '42501';
    end if;
  end if;
  if p_product_id is null or p_is_promo is null then
    raise exception 'Product and promo status are required' using errcode = '22023';
  end if;
  if p_variant_stocks is not null and jsonb_typeof(p_variant_stocks) <> 'object' then
    raise exception 'Variant stocks must be a JSON object' using errcode = '22023';
  end if;

  select * into v_prod from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;

  update public.products
     set is_promo            = p_is_promo,
         promo_display_floor = coalesce(p_display_floor, promo_display_floor)
   where id = p_product_id
  returning * into v_prod;

  v_clean := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  if v_clean is not null and v_clean like 'BULK_IMPORT:%' then
    v_reason := 'BULK_IMPORT';
    v_clean := nullif(btrim(substring(v_clean from 13)), '');
  else
    v_reason := 'MANUAL_ADJUST';
  end if;

  -- Lock all variants of this product in consistent ID order to prevent deadlocks.
  for v_rec in
    select v.id, v.promo_stock, v.is_active
      from public.product_variants v
     where v.product_id = p_product_id
     order by v.id
       for update
  loop
    if p_variant_stocks is not null and (p_variant_stocks ? v_rec.id::text) then
      v_raw := p_variant_stocks -> v_rec.id::text;
      if jsonb_typeof(v_raw) <> 'number' or (v_raw #>> '{}') !~ '^\d{1,5}$' then
        raise exception 'Stock quantity must be a whole number from 0 to 99999' using errcode = '22023';
      end if;
      v_qty := (v_raw #>> '{}')::integer;
      v_old := coalesce(v_rec.promo_stock, 0);

      update public.product_variants
         set promo_stock = v_qty
       where id = v_rec.id;

      if v_rec.promo_stock is null or v_qty <> v_old then
        insert into public.promo_stock_ledger (
          variant_id, product_id, delta, balance_after, reason, order_id, actor_id, note
        )
        values (
          v_rec.id, p_product_id, v_qty - v_old, v_qty, v_reason, null, auth.uid(), v_clean
        );
      end if;
    elsif p_is_promo and v_rec.is_active and v_rec.promo_stock is null then
      -- First move into Promotions without explicit counts starts safely at 0 (never phantom stock).
      update public.product_variants
         set promo_stock = 0
       where id = v_rec.id;
    end if;
  end loop;

  select coalesce(sum(coalesce(v.promo_stock, 0)) filter (where v.is_active), 0)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id,
           'variant_sku', v.variant_sku,
           'color_name', v.color_name,
           'promo_stock', v.promo_stock,
           'is_active', v.is_active
         ) order by v.is_hero desc, v.variant_sku), '[]'::jsonb)
    into v_total, v_variants
    from public.product_variants v
   where v.product_id = p_product_id;

  -- On promo products, promo_stock is the live stock authority: clear stale manual OOS markers when positive stock is set.
  if v_prod.is_promo and v_total > 0 then
    if lower(btrim(coalesce(v_prod.specs ->> 'availability', ''))) = 'out of stock'
       or (jsonb_typeof(v_prod.specs -> 'out_of_stock_variants') = 'array'
           and jsonb_array_length(v_prod.specs -> 'out_of_stock_variants') > 0) then
      update public.products
         set specs = (coalesce(specs, '{}'::jsonb) - 'out_of_stock_variants')
                     || case when lower(btrim(coalesce(specs ->> 'availability', ''))) = 'out of stock'
                             then jsonb_build_object('availability', 'Limited stock')
                             else '{}'::jsonb end
       where id = p_product_id;
    end if;
  end if;

  return jsonb_build_object(
    'product_id', p_product_id,
    'is_promo', v_prod.is_promo,
    'promo_display_floor', v_prod.promo_display_floor,
    'total_stock', v_total,
    'variants', v_variants
  );
end $$;

-- Admin campaign settings writer (Owner + manage_products; show_dealer_promo_count is Owner-only).
create or replace function public.admin_set_promo_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cur     record;
  v_is_adm  boolean := coalesce(app.is_admin(), false);
  v_enabled boolean;
  v_title   text;
  v_starts  timestamptz;
  v_ends    timestamptz;
  v_dvis    boolean;
  v_dcount  boolean;
  v_deduct  text;
  v_out     jsonb;
begin
  if auth.uid() is null or not coalesce(app.can_manage_promotions(), false) then
    raise exception 'Only product managers can update Promotions settings' using errcode = '42501';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object'
     or (p_settings - array['enabled','title','starts_at','ends_at','dealer_visible','show_dealer_promo_count','deduct_on']) <> '{}'::jsonb then
    raise exception 'Invalid Promotions settings' using errcode = '22023';
  end if;

  select * into v_cur from app.promo_settings();

  v_enabled := case when p_settings ? 'enabled' then
                 case when jsonb_typeof(p_settings -> 'enabled') = 'boolean' then (p_settings -> 'enabled') = 'true'::jsonb
                      else null end
               else v_cur.enabled end;
  if v_enabled is null then
    raise exception 'Invalid enabled flag' using errcode = '22023';
  end if;

  v_title := case when p_settings ? 'title' then nullif(left(btrim(coalesce(p_settings ->> 'title', '')), 60), '')
             else v_cur.title end;
  if v_title is null or v_title like '%₹%' then
    raise exception 'Enter a valid section title' using errcode = '22023';
  end if;

  if p_settings ? 'starts_at' then
    if jsonb_typeof(p_settings -> 'starts_at') = 'null' or nullif(btrim(coalesce(p_settings ->> 'starts_at', '')), '') is null then
      v_starts := null;
    else
      begin
        v_starts := (p_settings ->> 'starts_at')::timestamptz;
      exception when others then
        raise exception 'Invalid start date' using errcode = '22023';
      end;
    end if;
  else
    v_starts := v_cur.starts_at;
  end if;

  if p_settings ? 'ends_at' then
    if jsonb_typeof(p_settings -> 'ends_at') = 'null' or nullif(btrim(coalesce(p_settings ->> 'ends_at', '')), '') is null then
      v_ends := null;
    else
      begin
        v_ends := (p_settings ->> 'ends_at')::timestamptz;
      exception when others then
        raise exception 'Invalid end date' using errcode = '22023';
      end;
    end if;
  else
    v_ends := v_cur.ends_at;
  end if;

  if v_starts is not null and v_ends is not null and v_ends < v_starts then
    raise exception 'End date must be after start date' using errcode = '22023';
  end if;

  v_dvis := case when p_settings ? 'dealer_visible' then
              case when jsonb_typeof(p_settings -> 'dealer_visible') = 'boolean' then (p_settings -> 'dealer_visible') = 'true'::jsonb
                   else null end
            else v_cur.dealer_visible end;
  if v_dvis is null then
    raise exception 'Invalid dealer visibility flag' using errcode = '22023';
  end if;

  v_dcount := case when p_settings ? 'show_dealer_promo_count' then
                case when jsonb_typeof(p_settings -> 'show_dealer_promo_count') = 'boolean' then (p_settings -> 'show_dealer_promo_count') = 'true'::jsonb
                     else null end
              else v_cur.show_dealer_promo_count end;
  if v_dcount is null then
    raise exception 'Invalid dealer stock count flag' using errcode = '22023';
  end if;
  if v_dcount is distinct from v_cur.show_dealer_promo_count and not v_is_adm then
    raise exception 'Only the owner can change dealer stock count visibility' using errcode = '42501';
  end if;

  v_deduct := case when p_settings ? 'deduct_on' then p_settings ->> 'deduct_on' else v_cur.deduct_on end;
  if v_deduct not in ('draft', 'issued') then
    raise exception 'Choose when stock is deducted' using errcode = '22023';
  end if;

  v_out := jsonb_build_object(
    'enabled', v_enabled,
    'title', v_title,
    'starts_at', v_starts,
    'ends_at', v_ends,
    'dealer_visible', v_dvis,
    'show_dealer_promo_count', v_dcount,
    'deduct_on', v_deduct
  );

  insert into public.app_settings (key, value)
  values ('promo_catalogue', v_out)
  on conflict (key) do update set value = excluded.value, updated_at = now();

  return v_out;
end $$;

-- Recent promo stock activity ledger for Owner & manage_products managers (zero prices).
create or replace function public.admin_promo_ledger(p_limit integer default 50, p_product_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if auth.uid() is null or not coalesce(app.can_manage_promotions(), false) then
    raise exception 'Only product managers can read promotional stock activity' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
      select l.id,
             l.created_at,
             l.product_id,
             p.name as product_name,
             p.sku_code,
             l.variant_id,
             v.color_name,
             v.variant_sku,
             l.delta,
             l.balance_after,
             l.reason,
             l.order_id,
             o.doc_number as order_number,
             a.full_name as actor_name,
             a.employee_code as actor_code,
             l.note
        from public.promo_stock_ledger l
        join public.products p on p.id = l.product_id
        join public.product_variants v on v.id = l.variant_id
        left join public.orders_quotes o on o.id = l.order_id
        left join public.profiles a on a.id = l.actor_id
       where p_product_id is null or l.product_id = p_product_id
       order by l.created_at desc
       limit v_limit
    ) r
  ), '[]'::jsonb);
end $$;

-- Price-free in-draft piece counts per promo variant across all open DRAFT quotations (internal staff ONLY; dealers & anon get 0 rows).
create or replace function public.promo_in_draft_counts(p_product_id uuid default null)
returns table (variant_id uuid, product_id uuid, in_draft_qty integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(app.is_internal(), false) then
    return;
  end if;
  return query
  select i.variant_id,
         v.product_id,
         coalesce(sum(i.requested_qty), 0)::integer as in_draft_qty
    from public.order_items i
    join public.orders_quotes o on o.id = i.order_id
    join public.product_variants v on v.id = i.variant_id
    join public.products p on p.id = v.product_id
   where o.status = 'DRAFT'
     and p.is_promo = true
     and i.variant_id is not null
     and (p_product_id is null or v.product_id = p_product_id)
   group by i.variant_id, v.product_id
  having coalesce(sum(i.requested_qty), 0) > 0;
end $$;

-- ---------------------------------------------------------------------
-- 6. Order lifecycle atomic triggers & RPC updates (zero overselling, zero non-promo impact)
-- ---------------------------------------------------------------------

-- Update guard_locked_items (007) to allow our internal SECURITY DEFINER cancel trigger to zero ONLY promo_reserved_qty.
-- Locked PIs remain strictly immutable for every commercial column.
create or replace function app.guard_locked_items() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_status public.order_status;
  v_old_status public.order_status;
begin
  if tg_op = 'UPDATE'
     and coalesce(current_setting('app.promo_internal', true), '') = '1'
     and old.order_id = new.order_id
     and (to_jsonb(new) - 'promo_reserved_qty') = (to_jsonb(old) - 'promo_reserved_qty') then
    return new;
  end if;

  select o.status into v_status from public.orders_quotes o
   where o.id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if tg_op = 'UPDATE' and old.order_id <> new.order_id then
    select o.status into v_old_status from public.orders_quotes o where o.id = old.order_id;
    if v_old_status is not null and v_old_status <> 'DRAFT' then
      raise exception 'Items cannot be moved out of an order that is no longer a draft' using errcode = 'P0001';
    end if;
  end if;
  if v_status is null or v_status = 'DRAFT' then   -- no parent row = cascade from deleting a draft
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_status = 'PENDING_STOCK_CHECK' and tg_op = 'UPDATE' and old.order_id = new.order_id
     and (to_jsonb(new) - 'verified_qty' - 'line_total') = (to_jsonb(old) - 'verified_qty' - 'line_total') then
    return new;
  end if;
  if app.is_locked_status(v_status) then
    raise exception 'Order items of a locked PI cannot be changed' using errcode = 'P0001';
  end if;
  raise exception 'Items can only be changed while the order is a draft' using errcode = 'P0001';
end $$;

-- Runs LAST on order_items (after guard_locked, guard_tier, loose_piece, zz_discount_cap).
-- Atomically reserves / adjusts / releases promo stock inside the exact same transaction as the order line write.
create or replace function app.sync_order_item_promo_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status    text;
  v_deduct_on text;
  v_is_promo  boolean := false;
  v_stock     integer := 0;
  v_diff      integer;
begin
  -- Internal updates clearing promo_reserved_qty during order cancel or finalize_quotation skip recursion.
  if coalesce(current_setting('app.promo_internal', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if coalesce(old.promo_reserved_qty, 0) > 0 and old.variant_id is not null then
      select o.status::text into v_status from public.orders_quotes o where o.id = old.order_id;
      -- If the order was already cancelled, orders_zzz_promo_cancel already released its stock.
      -- If v_status is null, the parent draft is being cascade-deleted: pass null order_id so the ledger FK stays valid.
      if v_status is distinct from 'CANCELLED' then
        perform app.apply_promo_stock(
          old.variant_id,
          old.promo_reserved_qty,
          case when v_status is null then null else old.order_id end,
          'ORDER_REMOVE',
          null
        );
      end if;
    end if;
    return old;
  end if;

  -- Ignore non-quantity / non-variant updates (e.g. recalcOrder updating line_total or loose_surcharge).
  if tg_op = 'UPDATE'
     and new.requested_qty = old.requested_qty
     and new.variant_id is not distinct from old.variant_id
     and new.product_id is not distinct from old.product_id then
    new.promo_reserved_qty := old.promo_reserved_qty;
    return new;
  end if;

  select o.status::text into v_status from public.orders_quotes o where o.id = new.order_id;
  if v_status is distinct from 'DRAFT' then
    if tg_op = 'UPDATE' then
      new.promo_reserved_qty := old.promo_reserved_qty;
    else
      new.promo_reserved_qty := 0;
    end if;
    return new;
  end if;

  select s.deduct_on into v_deduct_on from app.promo_settings() s;
  v_deduct_on := coalesce(v_deduct_on, 'draft');

  -- INSERT on DRAFT
  if tg_op = 'INSERT' then
    if new.variant_id is null then
      new.promo_reserved_qty := 0;
      return new;
    end if;

    select p.is_promo, coalesce(v.promo_stock, 0)
      into v_is_promo, v_stock
      from public.product_variants v
      join public.products p on p.id = v.product_id
     where v.id = new.variant_id
       for update of v;

    if not found or not coalesce(v_is_promo, false) then
      new.promo_reserved_qty := 0;
      return new;
    end if;

    if v_deduct_on = 'draft' then
      perform app.apply_promo_stock(new.variant_id, -new.requested_qty, new.order_id, 'ORDER_ADD', null);
      new.promo_reserved_qty := new.requested_qty;
    else
      -- deduct_on = 'issued': validate availability now; actual deduction happens atomically in finalize_quotation.
      if v_stock <= 0 then
        raise exception 'PROMO_SOLD_OUT' using errcode = 'P0001';
      end if;
      if v_stock < new.requested_qty then
        raise exception 'PROMO_INSUFFICIENT_STOCK:%', v_stock using errcode = 'P0001';
      end if;
      new.promo_reserved_qty := 0;
    end if;
    return new;
  end if;

  -- UPDATE on DRAFT: variant changed (e.g. change_colour) -> lock both IDs in ascending order to prevent deadlocks.
  if new.variant_id is distinct from old.variant_id then
    if old.variant_id is not null and new.variant_id is not null then
      perform 1
        from public.product_variants
       where id in (old.variant_id, new.variant_id)
       order by id
         for update;
    end if;

    if coalesce(old.promo_reserved_qty, 0) > 0 and old.variant_id is not null then
      perform app.apply_promo_stock(old.variant_id, old.promo_reserved_qty, new.order_id, 'ORDER_REMOVE', null);
    end if;

    if new.variant_id is null then
      new.promo_reserved_qty := 0;
      return new;
    end if;

    select p.is_promo, coalesce(v.promo_stock, 0)
      into v_is_promo, v_stock
      from public.product_variants v
      join public.products p on p.id = v.product_id
     where v.id = new.variant_id
       for update of v;

    if not found or not coalesce(v_is_promo, false) then
      new.promo_reserved_qty := 0;
      return new;
    end if;

    if v_deduct_on = 'draft' then
      perform app.apply_promo_stock(new.variant_id, -new.requested_qty, new.order_id, 'ORDER_ADD', null);
      new.promo_reserved_qty := new.requested_qty;
    else
      if v_stock <= 0 then
        raise exception 'PROMO_SOLD_OUT' using errcode = 'P0001';
      end if;
      if v_stock < new.requested_qty then
        raise exception 'PROMO_INSUFFICIENT_STOCK:%', v_stock using errcode = 'P0001';
      end if;
      new.promo_reserved_qty := 0;
    end if;
    return new;
  end if;

  -- UPDATE on DRAFT: same variant, requested_qty changed.
  if new.variant_id is null then
    new.promo_reserved_qty := 0;
    return new;
  end if;

  select p.is_promo, coalesce(v.promo_stock, 0)
    into v_is_promo, v_stock
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where v.id = new.variant_id
     for update of v;

  if not found or not coalesce(v_is_promo, false) then
    new.promo_reserved_qty := 0;
    return new;
  end if;

  if v_deduct_on = 'draft' or coalesce(old.promo_reserved_qty, 0) > 0 then
    v_diff := coalesce(old.promo_reserved_qty, 0) - new.requested_qty;
    if v_diff <> 0 then
      perform app.apply_promo_stock(new.variant_id, v_diff, new.order_id, 'ORDER_QTY_CHANGE', null);
    end if;
    new.promo_reserved_qty := new.requested_qty;
  else
    -- deduct_on = 'issued' and nothing reserved yet: validate on growth.
    if new.requested_qty > old.requested_qty then
      if v_stock <= 0 then
        raise exception 'PROMO_SOLD_OUT' using errcode = 'P0001';
      end if;
      if v_stock < new.requested_qty then
        raise exception 'PROMO_INSUFFICIENT_STOCK:%', v_stock using errcode = 'P0001';
      end if;
    end if;
    new.promo_reserved_qty := 0;
  end if;

  return new;
end $$;

drop trigger if exists order_items_zzz_promo_stock on public.order_items;
create trigger order_items_zzz_promo_stock
  before insert or update or delete on public.order_items
  for each row execute function app.sync_order_item_promo_stock();

-- Release all reserved promo stock atomically when a draft or quotation is cancelled.
create or replace function app.release_order_promo_stock_on_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_line record;
begin
  -- Lock all referenced promo variants in consistent ID order before modifying any row.
  perform 1
    from public.product_variants v
   where v.id in (
     select i.variant_id
       from public.order_items i
      where i.order_id = new.id
        and i.variant_id is not null
        and i.promo_reserved_qty > 0
   )
   order by v.id
     for update;

  for v_line in
    select i.id, i.variant_id, i.promo_reserved_qty
      from public.order_items i
     where i.order_id = new.id
       and i.variant_id is not null
       and i.promo_reserved_qty > 0
     order by i.variant_id, i.id
  loop
    perform app.apply_promo_stock(v_line.variant_id, v_line.promo_reserved_qty, new.id, 'ORDER_CANCEL', null);
  end loop;

  perform set_config('app.promo_internal', '1', true);
  update public.order_items
     set promo_reserved_qty = 0
   where order_id = new.id and promo_reserved_qty > 0;
  perform set_config('app.promo_internal', '0', true);

  return null;
end $$;

drop trigger if exists orders_zzz_promo_cancel on public.orders_quotes;
create trigger orders_zzz_promo_cancel
  after update of status on public.orders_quotes
  for each row
  when (old.status is distinct from 'CANCELLED' and new.status = 'CANCELLED')
  execute function app.release_order_promo_stock_on_cancel();

-- Helper called by finalize_quotation (SECURITY INVOKER) to atomically lock & reserve any unreserved promo lines
-- (needed when deduct_on = 'issued' or a draft predated reservation).
create or replace function app.reserve_order_promo_stock(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_line record;
  v_need integer;
begin
  if not coalesce(app.can_work_orders(), false) then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;

  -- Lock every promo variant on this order in consistent ID order first.
  perform 1
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where p.is_promo = true
     and v.id in (
       select i.variant_id
         from public.order_items i
        where i.order_id = p_order and i.variant_id is not null
     )
   order by v.id
     for update of v;

  for v_line in
    select i.id, i.variant_id, i.requested_qty, i.promo_reserved_qty
      from public.order_items i
      join public.products p on p.id = i.product_id
     where i.order_id = p_order
       and p.is_promo = true
       and i.variant_id is not null
       and i.promo_reserved_qty < i.requested_qty
     order by i.variant_id, i.id
  loop
    v_need := v_line.requested_qty - v_line.promo_reserved_qty;
    perform app.apply_promo_stock(v_line.variant_id, -v_need, p_order, 'ORDER_ADD', null);
    perform set_config('app.promo_internal', '1', true);
    update public.order_items
       set promo_reserved_qty = v_line.requested_qty
     where id = v_line.id;
    perform set_config('app.promo_internal', '0', true);
  end loop;
end $$;

-- Update app.quote_blockers (058 body + promo live stock check for any unreserved quantity).
create or replace function app.quote_blockers(p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  o           public.orders_quotes%rowtype;
  i           record;
  v_pct       numeric;
  v_loose     numeric;
  v_taxable   numeric;
  v_total     numeric := 0;
  v_lines     int := 0;
  v_is_promo  boolean;
  v_pstock    integer;
  v_need      integer;
begin
  select * into o from public.orders_quotes q where q.id = p_order;
  if not found then return 'Order not found'; end if;
  for i in select * from public.order_items x where x.order_id = p_order loop
    v_lines := v_lines + 1;
    if app.product_unorderable(i.product_id, i.variant_id) then
      return format('%s is out of stock or no longer in the catalogue. Remove it first.', i.name_snapshot);
    end if;
    -- Promo stock check: if this line already reserved its full requested_qty, remaining shelf stock of 0 is allowed!
    if i.product_id is not null and i.variant_id is not null then
      select p.is_promo, coalesce(v.promo_stock, 0)
        into v_is_promo, v_pstock
        from public.products p
        join public.product_variants v on v.id = i.variant_id and v.product_id = p.id
       where p.id = i.product_id;
      if coalesce(v_is_promo, false) then
        v_need := greatest(0, i.requested_qty - coalesce(i.promo_reserved_qty, 0));
        if v_need > 0 and v_pstock < v_need then
          if v_pstock <= 0 then
            return format('%s is sold out. Remove it first.', i.name_snapshot);
          end if;
          return format('Only %s left in stock for %s. Lower the quantity first.', v_pstock, i.name_snapshot);
        end if;
      end if;
    end if;
    if coalesce(i.discount_value, 0) > 0 and i.discount_type is null then
      return format('Choose percent or rupees for the discount on %s.', i.name_snapshot);
    end if;
    v_pct := app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value);
    if v_pct > 0 and i.discount_set_by is not null and v_pct > app.discount_cap_of(i.discount_set_by)
       and not (o.discount_approval_status::text = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1)) then
      return format('The discount on %s is above the allowed limit. Ask your manager or the owner.', i.name_snapshot);
    end if;
    select c.loose_surcharge into v_loose
      from app.loose_piece_charge(i.product_id, i.requested_qty, i.base_unit_price, o.pricing_tier::text) c;
    if i.loose_surcharge is distinct from v_loose then
      return format('The loose-piece charge on %s has changed. Change a quantity to recalculate, then try again.', i.name_snapshot);
    end if;
    v_taxable := round(i.net_unit_price * i.requested_qty, 2) + i.loose_surcharge;
    v_total := v_total + case when o.pricing_tier::text = 'MRP' then v_taxable
                              else v_taxable + round(v_taxable * i.gst_rate / 100, 2) end;
  end loop;
  if abs(coalesce(o.grand_total, 0) - v_total) > greatest(1, v_lines * 0.02) then
    return 'The quotation total does not match its items. Change a quantity to recalculate, then try again.';
  end if;
  return null;
end $$;

-- Update finalize_quotation (054 body + atomic promo reservation when deduct_on = 'issued').
create or replace function public.finalize_quotation(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
  v_problem text;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can become a quotation' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  v_problem := app.quote_blockers(p_order);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  -- Reserve any unreserved promo stock atomically before issuing.
  perform app.reserve_order_promo_stock(p_order);
  n := public.next_doc_number('QT');
  update public.orders_quotes set doc_type = 'QUOTATION', doc_number = n, status = 'QUOTATION_SENT' where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- Update log_dealer_enquiry (032 body + promo stock privacy-safe validation).
create or replace function public.log_dealer_enquiry(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org      uuid := app.dealer_org_id();
  v_role     text := app.role()::text;
  v_target   text;
  v_to       uuid;
  v_name     text;
  v_phone    text;
  v_clean    jsonb := '[]'::jsonb;
  v_el       jsonb;
  v_prod     uuid;
  v_var      uuid;
  v_qty      int;
  v_sku      text;
  v_pname    text;
  v_colour   text;
  v_is_promo boolean;
  v_pstock   int;
  v_id       uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Add 1 to 20 products to the enquiry' using errcode = '22023';
  end if;

  for v_el in select value from jsonb_array_elements(p_items) loop
    begin
      v_prod := (v_el ->> 'product_id')::uuid;
      v_var  := nullif(v_el ->> 'variant_id', '')::uuid;
      v_qty  := (v_el ->> 'qty')::int;
    exception when others then
      raise exception 'An enquiry line is not valid' using errcode = '22023';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 999 then
      raise exception 'Quantity must be 1 to 999' using errcode = '22023';
    end if;

    v_sku := null;
    v_is_promo := false;
    select p.sku_code, p.name, p.is_promo into v_sku, v_pname, v_is_promo from public.dealer_products p where p.id = v_prod;
    if v_sku is null then
      raise exception 'A product is not in your catalogue' using errcode = '22023';
    end if;
    v_colour := null;
    if v_var is not null then
      select v.color_name into v_colour from public.dealer_variants v where v.id = v_var and v.product_id = v_prod;
      if not found then
        raise exception 'A colour is not in your catalogue' using errcode = '22023';
      end if;
    end if;

    -- Promo stock check for dealers: never leak raw count unless Owner turned show_dealer_promo_count ON.
    if coalesce(v_is_promo, false) then
      if v_var is not null then
        select coalesce(pv.promo_stock, 0) into v_pstock
          from public.product_variants pv
         where pv.id = v_var and pv.product_id = v_prod and pv.is_active;
      else
        select coalesce(sum(coalesce(pv.promo_stock, 0)), 0)::int into v_pstock
          from public.product_variants pv
         where pv.product_id = v_prod and pv.is_active;
      end if;
      v_pstock := coalesce(v_pstock, 0);
      if v_pstock <= 0 then
        raise exception 'PROMO_SOLD_OUT' using errcode = 'P0001';
      end if;
      if v_qty > v_pstock then
        if app.promo_show_dealer_count() then
          raise exception 'PROMO_INSUFFICIENT_STOCK:%', v_pstock using errcode = 'P0001';
        else
          raise exception 'PROMO_DEALER_EXCEEDS_STOCK:%', v_pname using errcode = 'P0001';
        end if;
      end if;
    end if;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'product_id', v_prod, 'variant_id', v_var, 'sku', v_sku, 'name', v_pname, 'colour', v_colour, 'qty', v_qty));
  end loop;

  if v_role = 'dealer_owner' then
    v_target := 'SALESPERSON';
    select s.id, s.full_name, s.phone into v_to, v_name, v_phone
      from public.dealer_orgs o
      join public.profiles s on s.id = o.salesperson_id and s.is_active
     where o.id = v_org;
    if v_to is null or v_phone is null then
      raise exception 'No salesperson with a phone number is assigned to your firm yet' using errcode = '22023';
    end if;
  else
    v_target := 'DEALER_OWNER';
    select p.id, p.full_name, p.phone into v_to, v_name, v_phone
      from public.profiles p
     where p.dealer_org_id = v_org and p.role::text = 'dealer_owner' and p.is_active and p.approval_status::text = 'APPROVED'
     order by p.created_at
     limit 1;
    if v_to is null or v_phone is null then
      raise exception 'Your firm''s owner has no phone number on file' using errcode = '22023';
    end if;
  end if;

  insert into public.dealer_enquiries (dealer_org_id, sent_by, target, recipient_id, items, item_count)
  values (v_org, auth.uid(), v_target, v_to, v_clean, jsonb_array_length(v_clean))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'target', v_target, 'name', v_name, 'phone', v_phone, 'items', v_clean);
end $$;
-- <<< 068:schema
