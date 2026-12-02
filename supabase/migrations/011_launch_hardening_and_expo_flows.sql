-- =====================================================================
-- INDFURN Smart Catalogue — 011_launch_hardening_and_expo_flows.sql
-- Idempotent. Run AFTER 001..010.
--   * visit_channel enum; customer_visits.channel / handed_over_from / handed_over_at;
--     customers.profile_complete; profiles.must_change_password
--   * start_customer_visit / create_customer_with_visit take a channel; retail and architects are always shown BOTH brands
--   * visit handover: handover_customer_visit, handover_targets
--   * search_claimable_orders (price-free, scoped, keyset-paged) replaces list_claimable_orders
--   * claim_link_labels (display labels without service-role reads)
--   * DB-level dealer-price block for retail and architects: triggers orders_guard_tier, order_items_guard_tier
--   * per-account sign-in limiter: auth_attempts + auth_fail / auth_fail_count / auth_fail_clear (service role only)
--   * must_change_password can only be written by the service role (app.guard_profile_write re-declared)
--   * customers UPDATE policy: none added, 008 already has customers_sales_update
-- Blocks between `-- >>> 011:*` and `-- <<< 011:*` are mirrored verbatim into
-- 001_initial_schema.sql and 002_rls_policies.sql for fresh installs.
-- The old function signatures are dropped in 011:access (the end of the file), not in 011:schema: the earlier part of
-- 002 still grants on them, so on a fresh install they must survive until 002 has finished.
-- =====================================================================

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
