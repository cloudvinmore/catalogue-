-- =====================================================================
-- INDFURN Smart Catalogue — 010_delivered_order_claims.sql
-- Idempotent. Run AFTER 001..009.
--   * Delivery confirmation on public.orders_quotes (delivered_at, delivered_by)
--     + atomic mark_order_delivered(p_order) RPC & delivery immutability trigger.
--   * Delivered-order linking on public.damage_claims (order_id, order_item_id, quantity)
--     + guard_claim_order trigger enforcing locked & delivered PIs, item ownership,
--       customer match, SKU match, and claimed quantity <= delivered quantity.
--   * Price-free list_claimable_orders(p_customer_id, p_search, p_sku) SECURITY DEFINER RPC
--     so staff with log_claims (including warehouse) can select delivered orders & items
--     without exposing prices or unguarded customer/order tables.
--   * Updated damage_claims RLS policies (claims_select, claims_internal_insert).
-- Blocks between `-- >>> 010:*` and `-- <<< 010:*` are mirrored verbatim into
-- 001_initial_schema.sql and 002_rls_policies.sql for fresh installs.
-- =====================================================================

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
