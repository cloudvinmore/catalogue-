-- =====================================================================
-- INDFURN Smart Catalogue: 037_exclusive_customer_visit_lock.sql (one handler, one device per customer, 2026-12-11)
-- Idempotent. Run after 036, as one query, BEFORE deploying the app that goes with it (the app reads the new columns).
-- Run 037 again after re-running 011 or 035: they bring back the older visit functions, which can no longer write.
--
--   * customer_visits.ended_at (an open visit is ended_at IS NULL) and active_session_id (the sign-in session holding it).
--   * At most ONE open visit per customer (partial unique index).
--   * A visit stops holding its customer when it is closed, 12 hours after it began, when its handler is switched off, or
--     when the session holding it has ended (signed out, locked, device reset, or replaced by a newer sign-in on the same device).
--   * Starting, handing over, resuming and closing go through SECURITY DEFINER functions. Signed-in sessions can no longer
--     insert visits or change who holds one directly.
--   * Order and order-line writes are refused while someone else (or your other device) holds that customer's visit.
-- The brand stored for a visit is unchanged from 035: whatever was chosen, for every customer type.
-- 001/002 carry `>>> 037:schema` and `>>> 037:access` verbatim.
-- =====================================================================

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

-- Check row: every column should read as its name says.
select 'migration 037 applied' as status,
  (select count(*) from pg_indexes where schemaname = 'public' and indexname = 'customer_visits_one_open_per_customer') as one_open_visit_index_expect_1,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'customer_visits'
     and column_name in ('ended_at', 'active_session_id')) as lock_columns_expect_2,
  (select count(*) from (select customer_id from public.customer_visits where ended_at is null group by customer_id having count(*) > 1) d) as customers_with_two_open_visits_expect_0,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and p.proname in ('create_customer_with_visit', 'start_customer_visit', 'handover_customer_visit', 'resume_handed_visit', 'close_customer_visit', 'release_session_visits', 'customer_visit_locks')) as lock_functions_expect_7,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('create_customer_with_visit', 'start_customer_visit', 'handover_customer_visit', 'resume_handed_visit', 'close_customer_visit', 'release_session_visits', 'customer_visit_locks')
      and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0,
  (select count(*) from pg_trigger where tgname in ('orders_visit_lock', 'order_items_visit_lock') and not tgisinternal) as order_lock_triggers_expect_2,
  has_table_privilege('authenticated', 'public.customer_visits', 'insert') as sessions_insert_visits_expect_false,
  has_column_privilege('authenticated', 'public.customer_visits', 'handled_by', 'update') as sessions_change_handler_expect_false,
  has_column_privilege('authenticated', 'public.customer_visits', 'interested_product_ids', 'update') as interest_still_writable_expect_true,
  (select count(*) from public.customer_visits where ended_at is null) as open_visits_now;
