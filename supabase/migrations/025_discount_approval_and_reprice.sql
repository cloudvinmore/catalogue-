-- =====================================================================
-- INDFURN Smart Catalogue — 025_discount_approval_and_reprice.sql
-- Idempotent. Run after 024, as one query. 001/002 carry `>>> 025:schema` and `>>> 025:access` verbatim.
-- After re-running 007, 011, 018, 022 or 023, run this file again (they bring back older functions).
--
--   * Discount limits (app_settings.discount_caps, owner only): staff 5 %, manager 10 % by default.
--   * Approval columns on orders_quotes, writable ONLY through request / review (a direct update is refused).
--   * A PI cannot be locked above the caller's limit without an approval that still covers the discount; raising a
--     discount after approval sends it back to the approver.
--   * public.request_discount_approval / review_discount_approval / list_discount_approvals, and the discount_approvals
--     number in get_pending_verification_counts (owner and eligible managers only; everyone else 0).
--   * Every order line must now carry today's catalogue rate when written (retail / architect lines already had to carry
--     MRP), so a limit cannot be sidestepped by lowering the rate instead of adding a discount. The price update on an
--     old draft writes exactly that rate.
-- =====================================================================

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

select 'migration 025 applied' as status,
       (select value from public.app_settings where key = 'discount_caps') as discount_caps,
       (select count(*) from pg_trigger where tgname in ('orders_guard_discount_fields', 'orders_guard_discount_lock', 'order_items_discount_sync')) as discount_triggers_expect_3;
