-- INDFURN Smart Catalogue · Migration 045 · INDFURN Team: the ops_staff role and its five duties
--
--   * New internal role `ops_staff` ("Team"). It is price-blocked like the retired warehouse roles: it can never hold
--     view_mrp, view_dp, manage_customers, create_orders, manage_products, manage_team or manage_media, so it reads
--     products only through products_public / product_variants_public. Its only flags are view_catalogue and the duties.
--   * Five duty flags: ops_dispatch, ops_receiving, ops_warehouse, ops_service, ops_accounts (13 permission keys in all).
--     Only an ops_staff account (and the owner, who holds everything) ever has them. No duty at all = a driver.
--   * Only the owner creates a Team account or changes one, duties included. A manager cannot.
--   * app.has_ops_duty(text) is the check later migrations gate their functions on.
--   * Existing driver accounts (Digital Marketing role with every switch off) become ops_staff with no duties.
--   * warehouse_staff and accounts_staff stay retired (028). No column grant changes.
--
-- Paste as ONE query. The new enum value is committed by the `commit;` below, because Postgres refuses to use an enum
-- value in the transaction that added it and the driver move at the end uses it.
-- Run after 044, and again after re-running any earlier file (008, 013, 014, 021, 028, 032, 033, 036 and 043 bring back
-- older versions of what is redefined here).
-- 001 carries `>>> 045:enum` and `>>> 045:schema`, 002 carries `>>> 045:access`, verbatim.
--
-- Optional, BEFORE applying: run the preview on its own (remove the leading "-- ") to see who will move to the Team role.
-- It changes nothing.

-- >>> 045:preview
-- select p.employee_code, p.full_name, p.designation, p.is_active
--   from public.profiles p
--  where p.role::text = 'marketing_staff'
--    and not exists (select 1 from jsonb_each(app.effective_permissions(p.role::text, p.department, p.permissions)) e
--                     where e.value = 'true'::jsonb)
--  order by p.employee_code;
-- <<< 045:preview

-- >>> 045:enum
alter type public.user_role add value if not exists 'ops_staff';
-- <<< 045:enum

commit;

-- >>> 045:schema
-- ---------------------------------------------------------------------
-- 045: INDFURN Team. TS twin of everything in section 1: src/lib/auth/permissions.ts.
-- Roles are compared as text throughout.
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff','ops_staff')
  or employee_code is not null
);

-- 1. Keys, roles, ceilings.
create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_products','manage_team','manage_media',
               'ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']
$$;

-- Retired and dealer roles are not internal. ops_staff is: it reads the price-free catalogue views and does return pickups.
create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','marketing_staff','ops_staff'), false)
$$;

-- 028 body plus ops_staff, whatever its department says.
create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('ops_staff','warehouse_staff','production_staff','accounts_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'     then app.permission_keys()
      when 'manager'         then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','manage_team']
      when 'sales_staff'     then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders']
      when 'marketing_staff' then array['view_catalogue','manage_media']
      when 'ops_staff'       then array['view_catalogue']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

-- Applies every ceiling to a set of flags. Always returns all thirteen keys as booleans.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  -- INDFURN Team: built up from all-false. No other stored flag is even read for this role.
  if p_role = 'ops_staff' then
    return app.default_permissions(null) || jsonb_build_object(
      'view_catalogue', coalesce(f->'view_catalogue' = 'true'::jsonb, false),
      'ops_dispatch',   coalesce(f->'ops_dispatch'   = 'true'::jsonb, false),
      'ops_receiving',  coalesce(f->'ops_receiving'  = 'true'::jsonb, false),
      'ops_warehouse',  coalesce(f->'ops_warehouse'  = 'true'::jsonb, false),
      'ops_service',    coalesce(f->'ops_service'    = 'true'::jsonb, false),
      'ops_accounts',   coalesce(f->'ops_accounts'   = 'true'::jsonb, false)
    );
  end if;
  -- Everyone else: the 036 ceilings. Every ops_* key stays false.
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp and not mkt;
  return app.default_permissions(null) || jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp and not mkt, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- The ceiling once more as a constraint, so it holds even with the profile trigger switched off.
-- (View prices are already covered by profiles_price_ceiling, which calls app.is_price_blocked.)
alter table public.profiles drop constraint if exists profiles_ops_ceiling;
alter table public.profiles add constraint profiles_ops_ceiling check (
  role::text <> 'ops_staff'
  or (    permissions -> 'view_mrp'         is distinct from 'true'::jsonb
      and permissions -> 'view_dp'          is distinct from 'true'::jsonb
      and permissions -> 'manage_customers' is distinct from 'true'::jsonb
      and permissions -> 'create_orders'    is distinct from 'true'::jsonb
      and permissions -> 'manage_products'  is distinct from 'true'::jsonb
      and permissions -> 'manage_team'      is distinct from 'true'::jsonb
      and permissions -> 'manage_media'     is distinct from 'true'::jsonb)
);

-- 2. Does the caller hold this duty? has_permission brings the rest: registered session, active, approved, own password.
--    The owner holds every duty.
create or replace function app.has_ops_duty(p_duty text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_duty = any (array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts'])
    and app.has_permission(p_duty),
    false)
$$;

-- 3. Profile write guard: the 043 body plus one rule, marked (045).
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- 043: a salesperson may only move their own dealer's waiting firm login to approved.
    if old.role::text = 'dealer_owner' and old.approval_status::text = 'PENDING' and new.approval_status::text = 'APPROVED'
       and (to_jsonb(new) - array['approval_status','updated_at'])
         = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.salesperson_can_approve_dealers() and app.salesperson_owns_dealer(old.dealer_org_id) then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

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
      -- (045) INDFURN Team accounts and their duties are the owner's alone, in and out of the role.
      if new.role::text = 'ops_staff' or (tg_op = 'UPDATE' and old.role::text = 'ops_staff') then
        raise exception 'Only the owner can add or change INDFURN Team accounts' using errcode = '42501';
      end if;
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
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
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

-- 4. Dealer complaints belong to sales. The 036 body; a Team account never works one, even if a firm still names it as
--    its salesperson from an earlier role. Return pickup (lookup / confirm_complaint_pickup) is unchanged and open to Team.
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and app.role()::text <> 'ops_staff' and not app.is_digital_marketing() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;
-- <<< 045:schema

-- >>> 045:access
revoke all on function app.has_ops_duty(text) from public, anon;
grant execute on function app.has_ops_duty(text) to authenticated, service_role;

-- Colleagues see each other in the staff directory (names and card columns only, see 034). 013 policy plus ops_staff.
drop policy if exists profiles_select_internal on public.profiles;
create policy profiles_select_internal on public.profiles for select to authenticated
  using ((select app.is_internal()) and role::text in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff'));

-- Dealer enquiries are sales conversations: the 032 policy, closed to a Team account named as an old salesperson.
drop policy if exists dealer_enquiries_internal_select on public.dealer_enquiries;
create policy dealer_enquiries_internal_select on public.dealer_enquiries for select to authenticated using (
  app.session_ok() and (
    app.can_approve_dealers()
    or ((select app.role()::text) is distinct from 'ops_staff'
        and exists (select 1 from public.dealer_orgs o
                     where o.id = dealer_enquiries.dealer_org_id and o.salesperson_id = (select auth.uid())))
  )
);

-- Team members carry the same staff ID card. The 014 function with ops_staff in its list: without it, a driver's
-- printed QR would stop resolving the moment the account moves.
create or replace function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         case when l.live then p.employee_code end,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         case when l.live then p.organisation end,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;
-- <<< 045:access

-- ---------------------------------------------------------------------
-- Driver accounts become Team accounts with no duties. Not mirrored: a fresh install has nobody to move, and the
-- update needs the enum value committed above. Safe to run again (it then finds nobody, or a new all-off account).
-- ---------------------------------------------------------------------
update public.profiles p
   set role = 'ops_staff',
       permissions = '{"view_catalogue": true}'::jsonb
 where p.role::text = 'marketing_staff'
   and not exists (select 1 from jsonb_each(app.effective_permissions(p.role::text, p.department, p.permissions)) e
                    where e.value = 'true'::jsonb);

-- Check: one row.
with everything as (
  select jsonb_object_agg(k, true) as flags from unnest(app.permission_keys()) as k
)
select 'migration 045 applied' as status,
       cardinality(app.permission_keys()) as permission_keys_expect_13,
       app.is_price_blocked('ops_staff', null) as ops_price_blocked_expect_true,
       app.effective_permissions('ops_staff', null, '{"view_mrp":true,"view_dp":true,"manage_customers":true}'::jsonb) ->> 'view_mrp' as ops_holds_mrp_expect_false,
       (select count(*) from jsonb_each(app.effective_permissions('ops_staff', 'Sales & Marketing', everything.flags)) e
         where e.value = 'true'::jsonb and e.key <> 'view_catalogue' and e.key not like 'ops%') as ops_other_flags_expect_0,
       (select count(*) from unnest(array['manager','sales_staff','marketing_staff']) r,
               jsonb_each(app.effective_permissions(r, null, everything.flags)) e
         where e.value = 'true'::jsonb and e.key like 'ops%') as duties_outside_team_role_expect_0,
       has_function_privilege('anon', 'app.has_ops_duty(text)', 'execute') as anon_calls_duty_check_expect_false,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card' and pr.prosrc like '%ops_staff%') as team_id_cards_resolve_expect_1,
       (select count(*) from public.profiles pf
         where pf.role::text = 'marketing_staff'
           and not exists (select 1 from jsonb_each(app.effective_permissions(pf.role::text, pf.department, pf.permissions)) e
                            where e.value = 'true'::jsonb)) as drivers_left_to_move_expect_0,
       (select count(*) from public.profiles pf where pf.role::text = 'ops_staff') as team_accounts_now
  from everything;
