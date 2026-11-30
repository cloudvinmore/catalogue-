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

create or replace function app.is_sales_or_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role() in ('super_admin','sales_staff'), false)
$$;

create or replace function app.is_internal() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role() in ('super_admin','sales_staff','warehouse_staff'), false)
$$;

create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and p.role in ('dealer_owner','dealer_staff')
$$;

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
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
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
        new.gst_type, new.gst_amount, new.grand_total, new.locked_at, new.verified_by, new.verified_at, new.created_by)
       is distinct from
       (old.doc_type, old.doc_number, old.customer_id, old.pricing_tier, old.subtotal, old.item_discount_total,
        old.gst_type, old.gst_amount, old.grand_total, old.locked_at, old.verified_by, old.verified_at, old.created_by) then
      raise exception 'PI % is locked; create a new revision instead of editing', coalesce(old.doc_number, old.id::text) using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_locked on public.orders_quotes;
create trigger orders_guard_locked before update or delete on public.orders_quotes
  for each row execute function app.guard_locked_order();

create or replace function app.guard_locked_items() returns trigger
language plpgsql set search_path = '' as $$
declare v_status public.order_status;
begin
  select o.status into v_status from public.orders_quotes o
   where o.id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if v_status is not null and app.is_locked_status(v_status) then
    raise exception 'Order items of a locked PI cannot be changed' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and old.order_id <> new.order_id then
    select o.status into v_status from public.orders_quotes o where o.id = old.order_id;
    if app.is_locked_status(v_status) then
      raise exception 'Order items of a locked PI cannot be changed' using errcode = 'P0001';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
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

-- ---------------------------------------------------------------------
-- Atomic product + variant upsert used by the admin form and bulk import.
-- security invoker: RLS still applies (admin-only writes) + explicit check.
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
  if not app.is_admin() then
    raise exception 'Only super_admin can modify products' using errcode = '42501';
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
