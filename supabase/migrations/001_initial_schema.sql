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
