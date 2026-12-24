-- =====================================================================
-- INDFURN Smart Catalogue - 065_alert_resolution_and_ops_facts.sql
--
--   * Finished work alerts leave the Bell: user_notifications.resolved_at, set with the work, and set now for past ones.
--   * get_complaint_counts also returns to_answer, the same rule as the Pending complaints list.
--   * ops_list_tasks: accounts tasks carry the assessment's recommendation and the approver's published phone.
--   * ops_my_assigned_pickups: the contact's name and the decision. ops_list_returns: approved, not collected yet.
--   * No cost, amount, internal note, message to the dealer or date is added anywhere. No new grant.
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query. Run after 064, and again after re-running
-- 033, 046, 047, 050, 054 or 063 (they bring back the older functions). Safe before or after the matching deploy.
-- Blocks between `-- >>> 065:*` and `-- <<< 065:*` are mirrored verbatim into 001_initial_schema.sql (schema) and
-- 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 065:schema
-- ---------------------------------------------------------------------
-- 1. An alert that asked for work is finished once its work is: `resolved_at` is stamped (and it is marked read), so the
--    Bell can leave it out. Nothing is deleted. News for a dealer or a salesperson is never resolved. 063 body otherwise.
--    People may still write `read_at` only (040): the new column is not in their update grant.
-- ---------------------------------------------------------------------
alter table public.user_notifications add column if not exists resolved_at timestamptz;
create index if not exists user_notifications_entity_unresolved_idx on public.user_notifications (entity_id) where resolved_at is null;

create or replace function app.resolve_complaint_alerts(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.user_notifications n
     set read_at = coalesce(n.read_at, now()), resolved_at = now()
    from public.dealer_complaints c
   where c.id = p_complaint and n.entity_id = c.id and n.resolved_at is null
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

-- What is already finished, read or not.
select app.resolve_complaint_alerts(c.id)
  from public.dealer_complaints c
 where exists (select 1 from public.user_notifications n where n.entity_id = c.id and n.resolved_at is null);

-- ---------------------------------------------------------------------
-- 2. to_answer = exactly what the Pending complaints list shows: waiting for a decision (approvers), or new / being checked
--    and theirs or without a valid salesperson. A ticket a salesperson is already handling is not counted. 046 body otherwise.
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0, 'to_answer', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP','APPROVED') and app.complaint_closable(c.id, c.status, c.decision)) else 0 end,
    'to_answer', (select count(*)
                    from public.dealer_complaints c
                    join public.dealer_orgs o on o.id = c.dealer_org_id
                   where (v_approver and c.status = 'INSPECTED')
                      or (c.status in ('REGISTERED','AWAITING_INSPECTION')
                          and app.can_work_complaint(c.dealer_org_id)
                          and (coalesce(o.salesperson_id = auth.uid(), false)
                               or not coalesce(app.is_dealer_salesperson(o.salesperson_id), false)))));
end $$;

-- ---------------------------------------------------------------------
-- 3. 063 body, plus two facts on an accounts task only: what the assessment recommended, and the approver's phone when that
--    person publishes it on their own ID card (never the owner's: the app offers the office number instead).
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
             ) end as service_contacts,
             case when k.kind = 'ACCOUNTS' then ci.recommendation end as recommendation,
             case when k.kind = 'ACCOUNTS' and ap.role::text in ('manager','sales_staff') and ap.is_active
                       and ap.approval_status = 'APPROVED' and ap.show_phone_on_card
                  then nullif(btrim(ap.phone), '') end as approver_phone
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.complaint_inspections ci on ci.complaint_id = c.id and k.kind = 'ACCOUNTS'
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
-- 4. 050 body, plus whom to ask for and whether this pickup is for a replacement.
-- ---------------------------------------------------------------------
create or replace function public.ops_my_assigned_pickups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.assigned_at nulls last, t.token_no), '[]'::jsonb) from (
      select k.id as task_id, k.complaint_id, c.token_no, o.shop_name as firm_name, o.city, o.address,
             o.mobile as dealer_phone, coalesce(p.name, c.product_text) as item_label, c.vehicle_no, c.assigned_at,
             c.decision, o.contact_name
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
       where k.assignee = auth.uid() and k.kind = 'PICKUP' and k.status = 'OPEN' and c.status = 'APPROVED'
       order by c.assigned_at nulls last
       limit 100
    ) t);
end $$;

-- ---------------------------------------------------------------------
-- 5. 047 body, plus what has been approved and is not collected yet, for information. No date of any kind.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_returns(p_complaint uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal()
       and (app.has_ops_duty('ops_receiving') or app.has_ops_duty('ops_warehouse') or app.can_approve_dealers()), false) then
    raise exception 'Returns are for receiving and the warehouse' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'pending', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at nulls last), '[]'::jsonb) from (
        select k.complaint_id, k.due_at, c.token_no, c.decision, c.picked_up_at, c.collector_name,
               coalesce(p.name, c.product_text) as item, p.sku_code as sku, o.shop_name as firm,
               r.recommended_bucket, r.recommended_note, r.recommended_at, rp.full_name as recommended_by_name
          from public.complaint_tasks k
          join public.dealer_complaints c on c.id = k.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.complaint_returns r on r.complaint_id = k.complaint_id
          left join public.profiles rp on rp.id = r.recommended_by
         where k.kind = 'RECEIVE' and k.status = 'OPEN' and c.status = 'PICKED_UP'
           and (p_complaint is null or k.complaint_id = p_complaint)
         order by k.due_at nulls last
         limit 300
      ) t),
    'history', (
      select coalesce(jsonb_agg(to_jsonb(h) order by h.confirmed_at desc), '[]'::jsonb) from (
        select r.complaint_id, r.recommended_bucket, r.recommended_note, r.confirmed_bucket, r.confirmed_note, r.confirmed_at,
               cp.full_name as confirmed_by_name, c.token_no, coalesce(p.name, c.product_text) as item, o.shop_name as firm
          from public.complaint_returns r
          join public.dealer_complaints c on c.id = r.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.profiles cp on cp.id = r.confirmed_by
         where r.confirmed_at is not null
           and (p_complaint is null or r.complaint_id = p_complaint)
         order by r.confirmed_at desc
         limit 20
      ) h),
    'incoming', case when p_complaint is not null then '[]'::jsonb else (
      select coalesce(jsonb_agg(to_jsonb(i) order by (i.vehicle_no is null), i.token_no), '[]'::jsonb) from (
        select c.id as complaint_id, c.token_no, o.shop_name as firm, coalesce(p.name, c.product_text) as item,
               c.driver_name, c.vehicle_no
          from public.dealer_complaints c
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
         where c.status = 'APPROVED'
           and exists (select 1 from public.complaint_tasks k
                        where k.complaint_id = c.id and k.kind = 'PICKUP' and k.status = 'OPEN')
         order by (c.vehicle_no is null), c.token_no
         limit 100
      ) i) end);
end $$;
-- <<< 065:schema

-- >>> 065:access
-- The same doors as before (063, 050, 047, 046), said again. Nothing new is opened.
revoke all on function app.resolve_complaint_alerts(uuid) from public, anon, authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_my_assigned_pickups() from public, anon;
grant execute on function public.ops_my_assigned_pickups() to authenticated;
revoke all on function public.ops_list_returns(uuid) from public, anon;
grant execute on function public.ops_list_returns(uuid) to authenticated;
-- <<< 065:access

-- ---------------------------------------------------------------------
-- Check row.
-- ---------------------------------------------------------------------
select 'migration 065 applied' as status,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'user_notifications' and column_name = 'resolved_at')
                                                                                                  as resolved_column_expect_1,
  (select count(*) from public.user_notifications n join public.dealer_complaints c on c.id = n.entity_id
    where n.resolved_at is null
      and ((n.kind = 'COMPLAINT_NEW' and c.status not in ('REGISTERED','AWAITING_INSPECTION'))
        or (n.kind = 'COMPLAINT_INSPECTED' and c.status <> 'INSPECTED')
        or (n.kind = 'CREDIT_NOTE_NEEDED' and not exists (select 1 from public.complaint_tasks t
              where t.complaint_id = c.id and t.kind = 'ACCOUNTS' and t.status = 'OPEN'))))        as finished_alerts_left_expect_0,
  (select count(*) from public.user_notifications where resolved_at is not null and read_at is null)
                                                                                                  as resolved_but_unread_expect_0,
  has_column_privilege('authenticated', 'public.user_notifications', 'resolved_at', 'update')     as people_can_resolve_expect_false,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and ((p.proname = 'get_complaint_counts' and p.prosrc like '%to_answer%')
        or (p.proname = 'ops_list_tasks' and p.prosrc like '%approver_phone%' and p.prosrc like '%open_with%')
        or (p.proname = 'ops_my_assigned_pickups' and p.prosrc like '%contact_name%')
        or (p.proname = 'ops_list_returns' and p.prosrc like '%incoming%')))                       as functions_updated_expect_4,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ops\_%'
      and p.prosrc ~ '(approved_cost|estimated_cost|office_note|dealer_message|mrp_price|dp_price)')
                                                                                                  as ops_functions_reading_cost_expect_0,
  (has_function_privilege('anon', 'public.get_complaint_counts()', 'execute')
    or has_function_privilege('anon', 'public.ops_list_tasks(text, uuid)', 'execute')
    or has_function_privilege('anon', 'public.ops_my_assigned_pickups()', 'execute')
    or has_function_privilege('anon', 'public.ops_list_returns(uuid)', 'execute')
    or has_function_privilege('authenticated', 'app.resolve_complaint_alerts(uuid)', 'execute'))  as closed_doors_open_expect_false,
  (has_function_privilege('authenticated', 'public.get_complaint_counts()', 'execute')
    and has_function_privilege('authenticated', 'public.ops_list_tasks(text, uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.ops_my_assigned_pickups()', 'execute')
    and has_function_privilege('authenticated', 'public.ops_list_returns(uuid)', 'execute'))      as signed_in_execute_expect_true;
