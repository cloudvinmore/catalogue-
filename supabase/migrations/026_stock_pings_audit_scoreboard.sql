-- =====================================================================
-- INDFURN Smart Catalogue — 026_stock_pings_audit_scoreboard.sql
-- Idempotent. Run after 025, as one query. 001/002 carry `>>> 026:schema` and `>>> 026:access` verbatim.
-- After re-running 018, 022, 023 or 025, run this file again (they bring back an older pending count).
--
--   * public.stock_checks: "Ask Warehouse" stock pings. NO price column, no direct table access: staff use
--     request_stock_check / list_stock_checks / get_stock_check / respond_stock_check only. Free text may carry no phone
--     number, GSTIN or price. (public.request_stock_check(p_order) for the PI path is a different function and stays.)
--   * get_pending_verification_counts adds stock_checks_pending (Warehouse and the owner; 0 for everyone else).
--   * public.price_audit_logs: append-only record of dealer-price use. The owner reads it; nobody updates or deletes.
--     Written only by log_price_audit.
--   * public.get_expo_scoreboard(date): the owner's day (IST) at a glance. orders_quotes.quoted_at records when a
--     quotation was issued.
-- =====================================================================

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

select 'migration 026 applied' as status,
       (select count(*) from pg_tables where schemaname = 'public' and tablename in ('stock_checks', 'price_audit_logs') and rowsecurity) as new_tables_with_rls_expect_2,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'stock_checks') as ping_policies_expect_0,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'price_audit_logs') as audit_policies_expect_1,
       has_table_privilege('authenticated', 'public.stock_checks', 'select') as staff_read_pings_directly_expect_false,
       has_table_privilege('authenticated', 'public.price_audit_logs', 'update') as staff_edit_audit_expect_false,
       (select count(*) from pg_proc where proname in ('list_stock_checks', 'get_stock_check', 'respond_stock_check', 'log_price_audit', 'get_expo_scoreboard')) as new_functions_expect_5;
