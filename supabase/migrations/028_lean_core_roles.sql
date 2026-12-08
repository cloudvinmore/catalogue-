-- =====================================================================
-- INDFURN Smart Catalogue — 028_lean_core_roles.sql
-- Idempotent. Run after 027, as one query. 001/002 carry `>>> 028:schema` and `>>> 028:access` verbatim.
-- Run it again after re-running 008, 013, 016, 018 or 021 to 027 (they bring back older effective_permissions,
-- role lists, permission keys and grants).
--
--   * Phase 1 lean core: four internal roles (super_admin, manager, sales_staff, marketing_staff) and eight permission keys.
--   * Warehouse, Production, Accounts and Security accounts (and managers of those departments) are DEACTIVATED, never deleted.
--   * Their ERP tables, enums, statuses and buckets stay for the records; the ERP functions can no longer be called.
--   * Product specs may hold up to 40 keys (was 26).
--
-- BEFORE applying: run the preview query below on its own (remove the leading "-- " from each line) and read the result.
-- It changes nothing.
-- =====================================================================

-- >>> 028:preview
-- with retiring as (
--   select p.id, p.employee_code, p.full_name, p.role::text as role, p.department, p.is_active
--     from public.profiles p
--    where p.role::text in ('warehouse_staff','production_staff','accounts_staff','security_staff')
--       or (p.role::text = 'manager' and coalesce(p.department, '') ~* '(warehouse|production|account|security)')
-- )
-- select '1. will be deactivated' as section, r.employee_code, r.full_name,
--        r.role || ' / ' || coalesce(r.department, 'no department') || case when r.is_active then '' else ' (already inactive)' end as detail
--   from retiring r
-- union all
-- select '2. active, reports to a retiring account', p.employee_code, p.full_name,
--        p.role::text || ' -> reports to ' || coalesce(r.employee_code, r.full_name)
--   from public.profiles p
--   join retiring r on r.id = p.manager_id
--  where p.is_active and p.id not in (select id from retiring)
-- union all
-- select '3. orders in a retired stage', null, o.status::text, count(*)::text || ' order(s)'
--   from public.orders_quotes o
--  where o.status::text in ('PENDING_STOCK_CHECK','STOCK_VERIFIED','PI_LOCKED','ADVANCE_PAID')
--  group by o.status
-- union all
-- select '4. pending staff requests to be rejected', null, null, count(*)::text || ' request(s)'
--   from public.staff_requests q
--  where q.status = 'PENDING' and q.target_role in ('warehouse_staff','production_staff','accounts_staff','security_staff')
-- order by 1, 2;
-- <<< 028:preview

-- >>> 028:schema
-- ---------------------------------------------------------------------
-- 1. Roles and permissions (021 bodies without the stock / payment / claims / despatch / gate branches)
-- ---------------------------------------------------------------------
create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_products','manage_team','manage_media']
$$;

-- Retired and dealer roles are not internal: they hold nothing and pass no internal policy.
create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','marketing_staff'), false)
$$;

create or replace function app.is_team_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('sales_staff','marketing_staff'), false)
$$;

-- Defence in depth: the retired roles stay price-blocked even if one is ever switched back on by hand.
create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('warehouse_staff','production_staff','accounts_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'     then app.permission_keys()
      when 'manager'         then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_team']
      when 'sales_staff'     then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders']
      when 'marketing_staff' then array['view_catalogue','manage_media']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

-- Applies every ceiling to a set of flags. Always returns all eight keys as booleans.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never any price, customers, orders, product pricing or team.
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

create or replace function app.can_work_orders() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('create_orders')
$$;

-- ---------------------------------------------------------------------
-- 2. Retire the accounts. One update per row set, so the profile guard sees only known keys.
--    (In the SQL Editor auth.uid() is null, so app.guard_profile_write allows the write and applies the ceilings.)
-- ---------------------------------------------------------------------
update public.profiles
   set is_active = false,
       permissions = coalesce(permissions, '{}'::jsonb) - array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']
 where (role::text in ('warehouse_staff','production_staff','accounts_staff','security_staff')
        or (role::text = 'manager' and coalesce(department, '') ~* '(warehouse|production|account|security)'))
   and (is_active or coalesce(permissions, '{}'::jsonb) ?| array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']);

-- Everyone else: strip the retired flags from what is stored.
update public.profiles
   set permissions = permissions - array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']
 where permissions ?| array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims'];

-- A retired role can never be switched back on.
alter table public.profiles drop constraint if exists profiles_retired_roles_inactive;
alter table public.profiles add constraint profiles_retired_roles_inactive check (
  not is_active or role::text not in ('warehouse_staff','production_staff','accounts_staff','security_staff')
) not valid;
alter table public.profiles validate constraint profiles_retired_roles_inactive;

-- ---------------------------------------------------------------------
-- 3. Staff requests: close the waiting ones for retired roles, accept only the remaining roles from now on.
--    Both checks are NOT VALID so historic rows stay as they were.
-- ---------------------------------------------------------------------
update public.staff_requests
   set status = 'REJECTED', reviewed_at = now(), review_note = 'Closed automatically: this role has been retired.'
 where status = 'PENDING' and target_role in ('warehouse_staff','production_staff','accounts_staff','security_staff');

alter table public.staff_requests drop constraint if exists staff_requests_target_role_check;
alter table public.staff_requests add constraint staff_requests_target_role_check
  check (target_role in ('sales_staff','marketing_staff')) not valid;
alter table public.staff_requests drop constraint if exists staff_requests_reviewer_check;
alter table public.staff_requests add constraint staff_requests_reviewer_check
  check (target_manager_id is not null) not valid;

-- 024 body for the two remaining roles. Every request names the manager who approves it.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or v_manager is null then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','marketing_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  select p.department into v_mdept from public.profiles p
   where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
  if not found then
    raise exception 'Choose an active manager' using errcode = '22023';
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept),
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 4. Product specs: 40 keys instead of 26 (018 body, only the number changes).
-- ---------------------------------------------------------------------
create or replace function app.valid_product_specs(p_specs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_specs is null or jsonb_typeof(p_specs) <> 'object' then false
    else (select count(*) from jsonb_object_keys(p_specs)) <= 40
     and not exists (select 1 from jsonb_each(p_specs) e
                      where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                         or e.key like '%₹%' or (e.value #>> '{}') like '%₹%')
  end
$$;
-- <<< 028:schema

-- >>> 028:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.submit_staff_request(jsonb) from public, anon;
grant execute on function public.submit_staff_request(jsonb) to authenticated;

-- Freeze the retired ERP functions: every overload, found by name. Nothing is dropped, so the records stay readable
-- to the database owner and a later phase can bring them back.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as signature
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'request_stock_check','confirm_stock_verified','lock_pi','apply_advance','verify_order_payment',
         'send_order_to_warehouse','get_order_despatch_status','list_warehouse_despatches','update_warehouse_despatch',
         'lookup_gate_pass_by_token','confirm_gate_despatch_exit','list_stock_checks','get_stock_check','respond_stock_check',
         'mark_order_delivered','search_claimable_orders'
       )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.signature);
  end loop;
end $$;
-- <<< 028:access

select 'migration 028 applied' as status,
       (select count(*) from public.profiles
         where is_active and role::text in ('warehouse_staff','production_staff','accounts_staff','security_staff')) as active_retired_accounts_expect_0,
       (select count(*) from public.profiles
         where permissions ?| array['verify_stock','verify_payments','manage_despatch','gate_security','log_claims']) as retired_flags_left_expect_0,
       (select count(*) from public.staff_requests
         where status = 'PENDING' and target_role not in ('sales_staff','marketing_staff')) as retired_requests_pending_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('lock_pi','apply_advance','search_claimable_orders','request_stock_check')
           and has_function_privilege('authenticated', p.oid, 'execute')) as frozen_functions_callable_expect_0;
