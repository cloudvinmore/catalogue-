-- =====================================================================
-- 048: a salesperson sees their own orders and their own customers.
--
--   * super_admin and manager: unchanged (their permission flags still decide whether they open orders / customers at all).
--   * sales_staff: orders they created; customers they created, are assigned, attended (a visit they handle or handed over),
--     quoted, or have a follow-up for; only the visits they handle now.
--   * A returning customer is found by exact mobile or exact GSTIN through lookup_customer_by_mobile_or_gstin(), which returns
--     who they are and nothing of anyone's visits, notes or orders. Starting a visit (start_customer_visit) makes them theirs.
--
-- Idempotent. Paste as one query in the Cloud SQL Editor, after 047, and again after re-running 002, 008, 020, 021 or 025.
-- =====================================================================

-- >>> 048:schema
create index if not exists customer_visits_handed_from_idx
  on public.customer_visits (handed_over_from) where handed_over_from is not null;
-- <<< 048:schema

-- >>> 048:access
-- Everyone who is not the owner or a manager is scoped to their own rows. An unknown or inactive caller is scoped too.
create or replace function app.sees_all_sales_data() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text in ('super_admin', 'manager'), false)
$$;

-- The customers that are the caller's own. SECURITY DEFINER, so the customers policy does not recurse through the policies of
-- visits, orders and follow-ups; policies call it once per statement as an InitPlan.
create or replace function app.my_customer_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null or not app.session_ok() or not (app.can_manage_customers() or app.can_work_orders())
      then '{}'::uuid[]
    else array(
      select c.id from public.customers c where c.created_by = auth.uid()
      union
      select c.id from public.customers c where c.assigned_salesman_id = auth.uid()
      union
      select v.customer_id from public.customer_visits v where v.handled_by = auth.uid()
      union
      select v.customer_id from public.customer_visits v where v.handed_over_from = auth.uid()
      union
      select o.customer_id from public.orders_quotes o where o.created_by = auth.uid()
      union
      select f.customer_id from public.customer_followups f where f.assigned_to = auth.uid()
    )
  end
$$;

revoke all on function app.sees_all_sales_data(), app.my_customer_ids() from public, anon;
grant execute on function app.sees_all_sales_data(), app.my_customer_ids() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Customers. Delete stays owner only (customers_admin_delete) and insert stays manage_customers (customers_sales_insert).
-- created_by / assigned_salesman_id are also read off the row itself, so INSERT ... RETURNING sees the new row.
-- ---------------------------------------------------------------------
drop policy if exists customers_sales_select on public.customers;
create policy customers_sales_select on public.customers for select to authenticated
  using (
    ((select app.can_manage_customers()) or (select app.can_work_orders()))
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  );

drop policy if exists customers_sales_update on public.customers;
create policy customers_sales_update on public.customers for update to authenticated
  using (
    (select app.can_manage_customers())
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  )
  with check (
    (select app.can_manage_customers())
    and (
      (select app.sees_all_sales_data())
      or created_by = (select auth.uid())
      or assigned_salesman_id = (select auth.uid())
      or id = any ((select app.my_customer_ids())::uuid[])
    )
  );

-- ---------------------------------------------------------------------
-- Visits: a salesperson reads the visits they handle now, which includes one handed over TO them and not one they handed away.
-- ---------------------------------------------------------------------
drop policy if exists visits_sales_select on public.customer_visits;
create policy visits_sales_select on public.customer_visits for select to authenticated
  using (
    ((select app.can_manage_customers()) or (select app.can_work_orders()))
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

drop policy if exists visits_sales_insert on public.customer_visits;
create policy visits_sales_insert on public.customer_visits for insert to authenticated
  with check (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

drop policy if exists visits_sales_update on public.customer_visits;
create policy visits_sales_update on public.customer_visits for update to authenticated
  using (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  )
  with check (
    (select app.can_manage_customers())
    and ((select app.sees_all_sales_data()) or handled_by = (select auth.uid()))
  );

-- ---------------------------------------------------------------------
-- Orders and quotations: a salesperson's own only, and only for a customer they can already read
-- (writing an order must not be a way to make somebody else's customer readable).
-- ---------------------------------------------------------------------
drop policy if exists orders_sales_select on public.orders_quotes;
create policy orders_sales_select on public.orders_quotes for select to authenticated
  using (
    (select app.can_work_orders())
    and ((select app.sees_all_sales_data()) or created_by = (select auth.uid()))
  );

drop policy if exists orders_sales_insert on public.orders_quotes;
create policy orders_sales_insert on public.orders_quotes for insert to authenticated
  with check (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or (
        created_by = (select auth.uid())
        and exists (select 1 from public.customers c where c.id = orders_quotes.customer_id)
      )
    )
  );

drop policy if exists orders_sales_update on public.orders_quotes;
create policy orders_sales_update on public.orders_quotes for update to authenticated
  using (
    (select app.can_work_orders())
    and ((select app.sees_all_sales_data()) or created_by = (select auth.uid()))
  )
  with check (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or (
        created_by = (select auth.uid())
        and exists (select 1 from public.customers c where c.id = orders_quotes.customer_id)
      )
    )
  );

-- ---------------------------------------------------------------------
-- Order lines follow their order.
-- ---------------------------------------------------------------------
drop policy if exists items_sales_select on public.order_items;
create policy items_sales_select on public.order_items for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_insert on public.order_items;
create policy items_sales_insert on public.order_items for insert to authenticated
  with check (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_update on public.order_items;
create policy items_sales_update on public.order_items for update to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  )
  with check (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists items_sales_delete on public.order_items;
create policy items_sales_delete on public.order_items for delete to authenticated
  using (
    (select app.has_permission('create_orders'))
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_items.order_id and o.created_by = (select auth.uid()))
    )
  );

-- Frozen payment history (028) follows its order too.
drop policy if exists payment_links_sales_select on public.payment_links;
create policy payment_links_sales_select on public.payment_links for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = payment_links.order_id and o.created_by = (select auth.uid()))
    )
  );

drop policy if exists order_payments_sales_select on public.order_payments;
create policy order_payments_sales_select on public.order_payments for select to authenticated
  using (
    (select app.can_work_orders())
    and (
      (select app.sees_all_sales_data())
      or exists (select 1 from public.orders_quotes o where o.id = order_payments.order_id and o.created_by = (select auth.uid()))
    )
  );

-- 021's read-everything policies hang off a flag 028 retired. Permissive policies are OR-ed, so they must not come back to life.
drop policy if exists customers_verify_select on public.customers;
drop policy if exists orders_verify_select on public.orders_quotes;
drop policy if exists items_verify_select on public.order_items;
drop policy if exists payment_links_verify_select on public.payment_links;
drop policy if exists order_payments_verify_select on public.order_payments;

-- ---------------------------------------------------------------------
-- Follow-ups. Reading: a manager sees every follow-up (writes stay with 020's own-and-team rule; sales stays own).
-- Writing: a salesperson only about a customer they can already read, or a follow-up would grant them one.
-- ---------------------------------------------------------------------
drop policy if exists followups_manager_select on public.customer_followups;
create policy followups_manager_select on public.customer_followups for select to authenticated
  using ((select app.is_manager()) and (select app.can_manage_customers()));

drop policy if exists followups_scope_insert on public.customer_followups;
create policy followups_scope_insert on public.customer_followups as restrictive for insert to authenticated
  with check (
    (select app.sees_all_sales_data())
    or exists (select 1 from public.customers c where c.id = customer_followups.customer_id)
  );

drop policy if exists followups_scope_update on public.customer_followups;
create policy followups_scope_update on public.customer_followups as restrictive for update to authenticated
  using (true)
  with check (
    (select app.sees_all_sales_data())
    or exists (select 1 from public.customers c where c.id = customer_followups.customer_id)
  );

-- ---------------------------------------------------------------------
-- Returning customer, by the exact number they give. Identity only: no visits, notes, addresses, salesperson or orders.
-- GSTIN first, then mobile. Anything that is not a whole mobile or a whole GSTIN finds nothing (no prefix or pattern search).
-- ---------------------------------------------------------------------
create or replace function public.lookup_customer_by_mobile_or_gstin(p_mobile text default null, p_gstin text default null)
returns table (
  id uuid,
  full_name text,
  business_name text,
  mobile_number text,
  segment text,
  default_brand text,
  profile_complete boolean,
  gst_status text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_mobile text := btrim(coalesce(p_mobile, ''));
  v_gstin  text := upper(btrim(coalesce(p_gstin, '')));
begin
  if auth.uid() is null or not app.session_ok() or not app.can_manage_customers() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if v_gstin ~ '^[0-9A-Z]{15}$' then
    return query
      select c.id, c.full_name::text, c.business_name::text, c.mobile_number::text, c.segment::text,
             c.default_brand_view::text, c.profile_complete, c.gst_health_status::text
        from public.customers c
       where c.gstin = v_gstin
       limit 1;
    if found then
      return;
    end if;
  end if;

  if v_mobile ~ '^[6-9][0-9]{9}$' then
    return query
      select c.id, c.full_name::text, c.business_name::text, c.mobile_number::text, c.segment::text,
             c.default_brand_view::text, c.profile_complete, c.gst_health_status::text
        from public.customers c
       where c.mobile_number = v_mobile
       order by c.last_visited_at desc nulls last, c.created_at desc
       limit 5;
  end if;
end $$;

revoke all on function public.lookup_customer_by_mobile_or_gstin(text, text) from public, anon;
grant execute on function public.lookup_customer_by_mobile_or_gstin(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 025's request_discount_approval runs as its owner, past RLS: the only change is that a salesperson reaches their own order only.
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
  if not found or (not app.sees_all_sales_data() and o.created_by is distinct from v_uid) then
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

revoke all on function public.request_discount_approval(uuid, text) from public, anon;
grant execute on function public.request_discount_approval(uuid, text) to authenticated;
-- <<< 048:access

select
  'migration 048 applied' as status,
  (select count(*) from pg_policies
    where schemaname = 'public'
      and policyname in ('customers_sales_select', 'customers_sales_update', 'visits_sales_select', 'visits_sales_insert', 'visits_sales_update',
                         'orders_sales_select', 'orders_sales_insert', 'orders_sales_update',
                         'items_sales_select', 'items_sales_insert', 'items_sales_update', 'items_sales_delete',
                         'payment_links_sales_select', 'order_payments_sales_select')
      and coalesce(qual, '') || coalesce(with_check, '') like '%sees_all_sales_data%') as scoped_policies_expect_14,
  (select count(*) from pg_policies
    where schemaname = 'public'
      and policyname in ('followups_manager_select', 'followups_scope_insert', 'followups_scope_update')) as followup_policies_expect_3,
  (select count(*) from pg_policies
    where schemaname = 'public'
      and policyname in ('customers_verify_select', 'orders_verify_select', 'items_verify_select', 'payment_links_verify_select', 'order_payments_verify_select')) as dead_policies_expect_0,
  to_regprocedure('public.lookup_customer_by_mobile_or_gstin(text,text)') is not null as lookup_function_expect_true,
  has_function_privilege('anon', 'public.lookup_customer_by_mobile_or_gstin(text,text)', 'execute') as anon_lookup_expect_false;
