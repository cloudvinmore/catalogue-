-- =====================================================================
-- INDFURN Smart Catalogue - 068_promotions_catalogue_and_stock.sql
--
-- Dedicated Promotions (Clearance / Promo Area) Catalogue with Atomic Live Stock Tracking:
--   * Non-destructive promo flags on products (is_promo, promo_display_floor) & stock on product_variants (promo_stock).
--     Existing brand_pool / brand_view enums are untouched, preserving orders and QR stickers.
--   * Strict pool separation: regular catalogue views & RPCs filter is_promo = false; Promotions filters is_promo = true.
--   * Dealer stock privacy: dealer_variants exposes promo_in_stock (boolean) ONLY; promo_stock_visible (int) stays NULL
--     unless the Owner explicitly enables show_dealer_promo_count in app_settings.promo_catalogue.
--   * Dealer visibility rule: promo products are visible in dealer_products ONLY when promo_catalogue.enabled = true,
--     dealer_visible = true, current time is within [starts_at, ends_at] (when set), AND the dealer's own dealer_orgs
--     brand/visibility/scope rules allow the underlying product (055 isolation preserved).
--   * Dealer auto-hide sold-out: dealer_promo_* RPCs and my_dealer_catalogue_shape() count/list ONLY in-stock promo models;
--     dealer_products retains sold-out rows solely so existing cart items / direct links display "Sold out" rather than 404.
--   * Strict owner + manager gate (app.can_manage_promotions): promo stock mutations, settings, and ledger reads are limited
--     to super_admin and managers with manage_products (blocked for sales_staff, marketing_staff, ops_staff, and dealers).
--   * Staff-only price-free in-draft piece counts: public.promo_in_draft_counts(p_product_id) returns per-variant draft totals
--     for internal staff only (dealers & anon receive 0 rows; zero prices/customers/orders exposed).
--   * Atomic row-locked (FOR UPDATE, consistent ID ordering) stock engine:
--     - promo_stock_ledger (append-only audit log; readable ONLY by super_admin & manage_products managers; zero direct writes)
--     - public.reserve_promo_stock(p_variant_id, p_delta, p_order_id, p_reason)
--     - public.admin_set_promo_product(p_product_id, p_is_promo, p_variant_stocks, p_note, p_display_floor)
--     - public.admin_set_promo_settings(p_settings) & public.admin_promo_ledger(p_limit, p_product_id)
--     - Transactional order_items & orders_quotes triggers (reserve on add/qty increase, release on decrease/remove/cancel,
--       reserve on finalize_quotation when deduct_on = 'issued'), with zero impact on non-promo products.
--   * Dealer enquiry stock guard in log_dealer_enquiry (blocks sold-out & excess qty without leaking raw counts).
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query.
-- Run after 067 and BEFORE deploying the code that goes with it.
-- Run 068 again after re-running 002, 003, 007, 018, 032, 036, 054, 055, 058, 060, 062, or 066.
-- Blocks between `-- >>> 068:*` and `-- <<< 068:*` are mirrored verbatim into
-- 001_initial_schema.sql (schema) and 002_rls_policies.sql (access).
-- =====================================================================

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

-- Verification: one row. Every column should read as its name says.
select 'migration 068 applied' as status,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'products'
           and column_name in ('is_promo','promo_display_floor'))                                             as product_cols_expect_2,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'product_variants'
           and column_name = 'promo_stock')                                                                   as variant_col_expect_1,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'order_items'
           and column_name = 'promo_reserved_qty')                                                            as order_item_col_expect_1,
       (select relrowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname = 'promo_stock_ledger')                      as ledger_rls_expect_true,
       (has_table_privilege('authenticated', 'public.promo_stock_ledger', 'insert')
         or has_table_privilege('authenticated', 'public.promo_stock_ledger', 'update')
         or has_table_privilege('authenticated', 'public.promo_stock_ledger', 'delete'))                      as ledger_direct_write_expect_false,
       has_table_privilege('anon', 'public.promo_stock_ledger', 'select')                                     as anon_reads_ledger_expect_false,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_variants'
           and column_name in ('promo_in_stock','promo_stock_visible'))                                       as dealer_variant_cols_expect_2,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_variants'
           and column_name = 'promo_stock')                                                                   as dealer_raw_stock_col_expect_0,
       (select count(*) from pg_trigger
         where tgname in ('order_items_zzz_promo_stock','orders_zzz_promo_cancel') and not tgisinternal)      as promo_triggers_expect_2,
       (select count(*) from public.app_settings where key = 'promo_catalogue')                               as setting_expect_1,
       (has_function_privilege('anon', 'public.reserve_promo_stock(uuid,integer,uuid,text)', 'execute')
         or has_function_privilege('anon', 'public.admin_set_promo_product(uuid,boolean,jsonb,text,boolean)', 'execute')
         or has_function_privilege('anon', 'public.admin_set_promo_settings(jsonb)', 'execute')
         or has_function_privilege('anon', 'public.admin_promo_ledger(integer,uuid)', 'execute')
         or has_function_privilege('anon', 'public.promo_in_draft_counts(uuid)', 'execute'))                   as anon_rpcs_expect_false,
       has_function_privilege('authenticated', 'app.apply_promo_stock(uuid,integer,uuid,text,text)', 'execute') as apply_engine_open_expect_false,
       has_function_privilege('authenticated', 'app.can_manage_promotions()', 'execute')                        as manage_helper_open_expect_false,
       has_function_privilege('authenticated', 'app.reserve_order_promo_stock(uuid)', 'execute')                as finalize_helper_open_expect_true;
