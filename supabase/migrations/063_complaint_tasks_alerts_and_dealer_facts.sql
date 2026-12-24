-- =====================================================================
-- INDFURN Smart Catalogue - 063_complaint_tasks_alerts_and_dealer_facts.sql
--
--   * A watch-only task (Dispatch, Warehouse) closes when the real work ends. A credit note still to be recorded no
--     longer keeps it open (CMP-2026-0003). Stuck rows are repaired. No credit note is changed or removed.
--   * ops_list_tasks also returns: the registered date, who approved and when, which teams still have work, and on a
--     dispatch ticket the Service people who publish a phone number on their own ID card. No cost, no amount.
--   * ops_recommend_triage says whether the recommendation is new or different, so the warehouse is told once.
--   * Alerts: a repeat replaces the earlier unread one, and a work alert is marked read once its work is done.
--   * Dealer approval lists also return GSTIN, town and address.
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query. Run after 062.
-- Blocks between `-- >>> 063:*` and `-- <<< 063:*` are mirrored verbatim into 001_initial_schema.sql (schema) and
-- 002_rls_policies.sql (access).
-- =====================================================================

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

-- >>> 063:access
-- ---------------------------------------------------------------------
-- 7. Grants. The helpers and trigger functions are not callable from the Data API.
-- ---------------------------------------------------------------------
revoke all on function app.settle_complaint_tasks(uuid) from public, anon, authenticated;
revoke all on function app.resolve_complaint_alerts(uuid) from public, anon, authenticated;
revoke all on function app.complaint_alerts_follow_status() from public, anon, authenticated;
revoke all on function app.complaint_alerts_follow_tasks() from public, anon, authenticated;
revoke all on function app.supersede_notification() from public, anon, authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_recommend_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_recommend_triage(uuid, text, text) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.sales_list_my_pending_dealers() from public, anon;
grant execute on function public.sales_list_my_pending_dealers() to authenticated;
-- <<< 063:access

-- ---------------------------------------------------------------------
-- Check row.
-- ---------------------------------------------------------------------
select
  (select count(*) from public.complaint_tasks t
    where t.role = 'VIEW' and t.status = 'OPEN'
      and exists (select 1 from public.complaint_tasks o where o.complaint_id = t.complaint_id and o.role = 'OWNER')
      and not exists (select 1 from public.complaint_tasks o
                       where o.complaint_id = t.complaint_id and o.role = 'OWNER' and o.status = 'OPEN' and o.kind <> 'ACCOUNTS'))
                                                                                                  as stuck_watch_rows_expect_0,
  (select count(*) from (select 1 from public.user_notifications n
                          where n.read_at is null and n.entity_id is not null
                          group by n.profile_id, n.entity_id, n.kind, n.title having count(*) > 1) d)  as repeated_unread_alerts_expect_0,
  (select count(*) from pg_trigger where not tgisinternal and tgname in
     ('dealer_complaints_alerts_follow','complaint_tasks_alerts_follow_new','complaint_tasks_alerts_follow','user_notifications_supersede'))
                                                                                                  as alert_triggers_expect_4,
  (pg_get_functiondef('public.ops_list_tasks(text, uuid)'::regprocedure) like '%open_with%')      as task_list_updated_expect_true,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ops\_%'
      and (p.prosrc like '%approved_cost%' or p.prosrc like '%estimated_cost%' or p.prosrc like '%office_note%'))
                                                                                                  as ops_functions_reading_cost_expect_0,
  (has_function_privilege('anon', 'public.ops_list_tasks(text, uuid)', 'execute')
    or has_function_privilege('anon', 'public.ops_recommend_triage(uuid, text, text)', 'execute')
    or has_function_privilege('anon', 'public.admin_list_dealers()', 'execute')
    or has_function_privilege('anon', 'public.sales_list_my_pending_dealers()', 'execute')
    or has_function_privilege('authenticated', 'app.resolve_complaint_alerts(uuid)', 'execute'))  as closed_doors_open_expect_false,
  (has_function_privilege('authenticated', 'public.ops_list_tasks(text, uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.ops_recommend_triage(uuid, text, text)', 'execute')
    and has_function_privilege('authenticated', 'public.admin_list_dealers()', 'execute')
    and has_function_privilege('authenticated', 'public.sales_list_my_pending_dealers()', 'execute'))
                                                                                                  as auth_execute_expect_true;
