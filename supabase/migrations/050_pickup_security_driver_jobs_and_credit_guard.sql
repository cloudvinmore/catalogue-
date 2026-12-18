-- =====================================================================
-- INDFURN Smart Catalogue — 050_pickup_security_driver_jobs_and_credit_guard.sql (2026-12-17)
-- Idempotent. Run after 049, as one query, and deploy the app that goes with it straight afterwards: the dealer complaint
-- screens read the pickup code through my_dealer_pickup_tokens(), and the older app selects a column that is closed here.
-- Run again after re-running 033, 036, 046, 047 or 049 (they bring back older versions of what is redefined here, and 033
-- grants select on the whole dealer_complaints table again).
-- 001 carries `>>> 050:schema` and 002 carries `>>> 050:access`, verbatim.
--
--   * One rule for who handles a dealer's return pickup: the owner, and INDFURN Team with Dispatch, Receiving or Warehouse
--     manager, or with no desk duty in a Warehouse & Logistics department. TS twin: canHandleReturnPickup() in
--     src/lib/auth/permissions.ts. Looking a code up, confirming it and uploading the pickup photo all ask it.
--   * The pickup code itself is read only by the dealer it was issued to. No staff session can select it.
--   * Dispatch can list and assign only people who can confirm the pickup afterwards.
--   * ops_my_assigned_pickups(): the pickups assigned to the caller, without any price or cost.
--   * A credit note number that is plainly an amount (Rs45000, 45000.00, 45000/-) is refused.
-- =====================================================================

-- >>> 050:schema
-- ---------------------------------------------------------------------
-- 1. The rule, for a named person and for the caller. A desk duty of Service or Accounts takes a person out of the
--    department branch.
-- ---------------------------------------------------------------------
create or replace function app.handles_return_pickup(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.profiles p
     cross join lateral (select app.effective_permissions(p.role::text, p.department, p.permissions) as flags) e
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and (p.role::text = 'super_admin'
            or (p.role::text = 'ops_staff'
                and (e.flags -> 'ops_dispatch'  = 'true'::jsonb
                  or e.flags -> 'ops_receiving' = 'true'::jsonb
                  or e.flags -> 'ops_warehouse' = 'true'::jsonb
                  or (e.flags -> 'ops_service'  is distinct from 'true'::jsonb
                  and e.flags -> 'ops_accounts' is distinct from 'true'::jsonb
                  and coalesce(p.department, '') ~* '(warehouse|logistic|despatch|dispatch)'))))
  )
$$;

-- app.is_internal() brings the rest: a registered session and a password of the person's own.
create or replace function app.can_handle_return_pickup() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.session_ok() and app.is_internal() and app.handles_return_pickup(auth.uid()), false)
$$;

-- ---------------------------------------------------------------------
-- 2. The two pickup functions: 036 and 047 bodies with the rule above as their gate. (050)
-- ---------------------------------------------------------------------
create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  select c.token_no, c.decision, c.status, c.picked_up_at, o.shop_name,
         coalesce(p.name, c.product_text) as item
    into v_row
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.pickup_token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object('token_no', v_row.token_no, 'firm', v_row.shop_name, 'decision', v_row.decision,
                            'item', v_row.item, 'status', v_row.status, 'picked_up_at', v_row.picked_up_at);
end $$;

create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_id   uuid;
  v_no   text;
begin
  if not coalesce(app.can_handle_return_pickup(), false) then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  select c.id into v_id
    from public.dealer_complaints c
   where c.pickup_token = p_token and c.status = 'APPROVED' and c.picked_up_at is null
     for update;
  if v_id is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (v_id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours()))
  on conflict (complaint_id, duty, kind) do nothing;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where id = v_id
  returning token_no into v_no;

  return jsonb_build_object('id', v_id, 'token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- ---------------------------------------------------------------------
-- 3. The pickup code, for the dealer it was issued to and nobody else. The same rows the dealer select policy gives, as
--    { complaint id: code }. pickup_token is left out of the column grant in 050:access, so this is the only read.
-- ---------------------------------------------------------------------
create or replace function public.my_dealer_pickup_tokens() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(c.id, c.pickup_token), '{}'::jsonb)
    from public.dealer_complaints c
   where coalesce(app.session_ok(), false)
     and c.dealer_org_id = app.dealer_org_id()
     and (app.role()::text = 'dealer_owner' or c.raised_by = auth.uid())
     and c.status = 'APPROVED'
     and c.pickup_token is not null
$$;

-- ---------------------------------------------------------------------
-- 4. Who dispatch can assign: Team people who can confirm the pickup, the Warehouse & Logistics drivers (no desk duty)
--    first. 049 body with the rule added. (050)
-- ---------------------------------------------------------------------
create or replace function public.ops_list_drivers() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.full_name, 'driver', d.driver) order by d.driver desc, d.full_name), '[]'::jsonb)
      from (
        select p.id, p.full_name,
               not exists (select 1
                             from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) k
                            where app.effective_permissions(p.role::text, p.department, p.permissions) -> k = 'true'::jsonb) as driver
          from public.profiles p
         where p.role::text = 'ops_staff' and app.handles_return_pickup(p.id)) d);
end $$;

-- 046 body; a person picked from the list must pass the same rule. A name typed in (an outside driver) is unchanged.
create or replace function public.ops_assign_pickup(p_complaint uuid, p_driver_id uuid, p_driver_name text, p_vehicle_no text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := nullif(left(trim(coalesce(p_driver_name, '')), 120), '');
  v_vehicle text := nullif(left(upper(trim(coalesce(p_vehicle_no, ''))), 20), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  if p_driver_id is not null then
    select p.full_name into v_name from public.profiles p
     where p.id = p_driver_id and p.role::text = 'ops_staff' and app.handles_return_pickup(p.id);
    if not found then
      raise exception 'This person does not handle return pickups. Pick a driver from the list.' using errcode = '22023';
    end if;
  end if;
  if v_name is null then
    raise exception 'Enter the driver''s name' using errcode = '22023';
  end if;
  if v_vehicle is null then
    raise exception 'Enter the vehicle number' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.status = 'OPEN'
   for update;
  if not found then
    raise exception 'This complaint has no open dispatch task' using errcode = '22023';
  end if;
  update public.dealer_complaints
     set driver_name = v_name, vehicle_no = v_vehicle, assigned_at = now(), updated_at = now()
   where id = p_complaint;
  update public.complaint_tasks
     set assignee = p_driver_id
   where complaint_id = p_complaint and duty = 'ops_dispatch' and role = 'OWNER' and status = 'OPEN';
  return jsonb_build_object('id', p_complaint, 'driver_id', p_driver_id);
end $$;

-- ---------------------------------------------------------------------
-- 5. A driver's own list. Open PICKUP tasks assigned to the caller, on a complaint still waiting to be collected. Where to
--    go, whom to call and what to load: no price, no cost, no pickup code, nothing from the assessment or the decision.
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
             o.mobile as dealer_phone, coalesce(p.name, c.product_text) as item_label, c.vehicle_no, c.assigned_at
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
-- 6. The credit note number: 047 body with a wider amount check. (050)
-- ---------------------------------------------------------------------
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$'
     or v_ref ~* '(^|[^a-z])(rs|inr)\.?\s*[0-9]'     -- Rs45000, Rs. 45000, INR 45000
     or v_ref ~  '^[0-9]+\s*\.\s*[0-9]+\s*(/-?)?$'   -- 45000.00, 45000.5/-
     or v_ref ~  '^[0-9]+\s*/-$' then                -- 45000/-
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;
-- <<< 050:schema

-- >>> 050:access
-- Every column a signed-in session may read, which is all of them except pickup_token. Revoking the table privilege also
-- drops earlier column grants, so this can run again. A column added to dealer_complaints later must be added here by its
-- own migration (and be safe for the dealer who owns the row), or no screen can select it.
revoke select on public.dealer_complaints from public, anon, authenticated;
grant select (
  id, token_no, dealer_org_id, raised_by, product_id, variant_id, product_text, description, voice_path, photos,
  status, decision, dealer_message, picked_up_at, picked_up_by, collector_name, pickup_photo_path,
  acknowledged_at, decided_at, closed_at, created_at, updated_at,
  registered_by, service_mode, charge_mode, driver_name, vehicle_no, assigned_at, received_at, credit_note_ref
) on public.dealer_complaints to authenticated;

-- The photo taken at a pickup is uploaded by the person who confirms it.
drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_handle_return_pickup())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

-- About another person: used only inside the definer functions.
revoke all on function app.handles_return_pickup(uuid) from public, anon, authenticated;
-- About the caller only: the storage policy above asks it with the caller's own role.
revoke all on function app.can_handle_return_pickup() from public, anon, authenticated;
grant execute on function app.can_handle_return_pickup() to authenticated, service_role;

revoke all on function public.lookup_complaint_pickup(text) from public, anon;
grant execute on function public.lookup_complaint_pickup(text) to authenticated;
revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.my_dealer_pickup_tokens() from public, anon;
grant execute on function public.my_dealer_pickup_tokens() to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
revoke all on function public.ops_assign_pickup(uuid, uuid, text, text) from public, anon;
grant execute on function public.ops_assign_pickup(uuid, uuid, text, text) to authenticated;
revoke all on function public.ops_my_assigned_pickups() from public, anon;
grant execute on function public.ops_my_assigned_pickups() to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
-- <<< 050:access

-- Check: one row. Every column should read as its name says; the last one is for information.
select 'migration 050 applied' as status,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('lookup_complaint_pickup','confirm_complaint_pickup','ops_my_assigned_pickups')
           and p.prosrc like '%app.can_handle_return_pickup()%') as pickup_functions_gated_expect_3,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('ops_list_drivers','ops_assign_pickup')
           and p.prosrc like '%app.handles_return_pickup(p.id)%') as driver_functions_gated_expect_2,
       has_column_privilege('authenticated', 'public.dealer_complaints', 'pickup_token', 'select') as session_reads_pickup_code_expect_false,
       (select count(*) from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'dealer_complaints' and c.column_name <> 'pickup_token'
           and not has_column_privilege('authenticated', 'public.dealer_complaints', c.column_name, 'select')) as other_columns_closed_expect_0,
       (select count(*) from pg_policies
         where schemaname = 'storage' and policyname = 'complaint media: pickup insert'
           and with_check like '%can_handle_return_pickup%') as pickup_photo_policy_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'ops_record_credit_note'
           and strpos(p.prosrc, '(rs|inr)') > 0) as credit_amount_guard_expect_1,
       has_function_privilege('authenticated', 'app.handles_return_pickup(uuid)', 'execute') as session_asks_about_others_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('lookup_complaint_pickup','confirm_complaint_pickup','my_dealer_pickup_tokens','ops_list_drivers',
                             'ops_assign_pickup','ops_my_assigned_pickups','ops_record_credit_note')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0,
       (select count(*) from public.profiles p
         where p.role::text = 'ops_staff' and app.handles_return_pickup(p.id)) as people_in_driver_picker;
