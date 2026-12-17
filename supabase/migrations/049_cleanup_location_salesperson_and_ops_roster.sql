-- =====================================================================
-- INDFURN Smart Catalogue — 049_cleanup_location_salesperson_and_ops_roster.sql (2026-12-17)
-- Idempotent. Run after 048, as one query, BEFORE deploying the app that goes with it.
-- Run again after re-running 030, 031, 043, 045 or 046 (they bring back older versions of what is redefined here;
-- 030 also brings back the ten-argument create_dealer_invite, which makes a call ambiguous).
-- 001 carries `>>> 049:schema` and 002 carries `>>> 049:access`, verbatim.
--
--   * Complaint location is no longer asked for or shown: every visit and pickup is at the dealer's premises. The columns
--     stay (nullable), with 'DEALER_POINT' as their default.
--   * A dealer's salesperson is an active Sales Staff member, never a manager or the owner. The invite carries the choice,
--     approval and reassignment check it, and a trigger on dealer_orgs holds it for every other write path.
--   * owner_activate_as_team(): the owner brings a retired roster account back as ops_staff with chosen duties. Staff ID,
--     name, photo and ID card token are not touched.
--   * ops_list_drivers() says who is a dedicated driver and lists them first.
-- =====================================================================

-- >>> 049:schema
-- ---------------------------------------------------------------------
-- 1. Complaint location: kept for the records, no longer asked for.
-- ---------------------------------------------------------------------
alter table public.complaint_inspections alter column service_location set default 'DEALER_POINT';
alter table public.complaint_decisions   alter column service_location set default 'DEALER_POINT';

-- The assessment and decision functions name the column in their insert, so a call without a location would store null
-- and never reach the default.
create or replace function app.default_service_location() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.service_location := coalesce(new.service_location, 'DEALER_POINT');
  return new;
end $$;
drop trigger if exists complaint_inspections_default_location on public.complaint_inspections;
create trigger complaint_inspections_default_location before insert on public.complaint_inspections
  for each row execute function app.default_service_location();
drop trigger if exists complaint_decisions_default_location on public.complaint_decisions;
create trigger complaint_decisions_default_location before insert on public.complaint_decisions
  for each row execute function app.default_service_location();

-- ---------------------------------------------------------------------
-- 2. Who may be a dealer's salesperson: the 030 rule narrowed to sales_staff. The other conditions are unchanged
--    (active, approved, handles customers). Every reader of this function follows: the pickers, registration, approval
--    and the complaint alerts.
-- ---------------------------------------------------------------------
create or replace function app.is_dealer_salesperson(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and p.role::text = 'sales_staff'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb
  )
$$;

-- Every write of the column, whichever function makes it. A value that is not being changed is left alone, so a firm
-- whose salesperson has since left can still be suspended or edited.
create or replace function app.guard_dealer_salesperson() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.salesperson_id is not distinct from old.salesperson_id then
    return new;
  end if;
  if new.salesperson_id is not null and not coalesce(app.is_dealer_salesperson(new.salesperson_id), false) then
    raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists dealer_orgs_guard_salesperson on public.dealer_orgs;
create trigger dealer_orgs_guard_salesperson before insert or update of salesperson_id on public.dealer_orgs
  for each row execute function app.guard_dealer_salesperson();

-- ---------------------------------------------------------------------
-- 3. The invite carries the salesperson. dealer_invites has no client grant or policy, so only the functions write it.
-- ---------------------------------------------------------------------
alter table public.dealer_invites add column if not exists salesperson_id uuid references public.profiles(id) on delete set null;
create index if not exists dealer_invites_salesperson_idx on public.dealer_invites(salesperson_id) where salesperson_id is not null;

-- 030 body plus p_salesperson_id. The ten-argument form is dropped in 049:access.
create or replace function public.create_dealer_invite(
  p_kind text, p_code_hash text, p_token_hash text,
  p_firm text default null, p_name text default null, p_mobile text default null,
  p_brands text[] default null, p_customer uuid default null, p_profile uuid default null, p_hours int default 4,
  p_salesperson_id uuid default null
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_firm    text := btrim(coalesce(p_firm, ''));
  v_name    text := btrim(coalesce(p_name, ''));
  v_mobile  text := btrim(coalesce(p_mobile, ''));
  v_brands  public.brand_pool[] := '{}';
  v_org     uuid;
  v_profile uuid;
  v_sales   uuid;
  v_expires timestamptz;
begin
  if v_uid is null or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot invite dealers' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 48 then
    raise exception 'An invite lasts 1 to 48 hours' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Bad invite' using errcode = '22023';
  end if;

  if p_kind = 'OWNER' then
    if not coalesce(app.has_permission('manage_customers'), false) then
      raise exception 'You cannot invite dealers' using errcode = '42501';
    end if;
    -- A salesperson's invite is their own. The owner and managers must name a Sales Staff member; neither is ever the
    -- fallback.
    if coalesce(app.role()::text = 'sales_staff', false) then
      if p_salesperson_id is not null and p_salesperson_id <> v_uid then
        raise exception 'Only a manager or the owner can invite a dealer for another salesperson' using errcode = '42501';
      end if;
      v_sales := v_uid;
    elsif p_salesperson_id is null then
      raise exception 'Choose the assigned salesperson' using errcode = '22023';
    else
      v_sales := p_salesperson_id;
    end if;
    if not coalesce(app.is_dealer_salesperson(v_sales), false) then
      raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
    end if;
    if length(v_firm) not between 2 and 120 then
      raise exception 'Enter the firm name' using errcode = '22023';
    end if;
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter the contact name' using errcode = '22023';
    end if;
    if v_mobile !~ '^[6-9][0-9]{9}$' then
      raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
    end if;
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if p_customer is not null and not exists (
         select 1 from public.customers c where c.id = p_customer and c.segment::text in ('B2B_REGISTERED','B2B_UNREGISTERED')) then
      raise exception 'Only B2B customers can be invited as dealers' using errcode = '22023';
    end if;
    if exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                where p.phone = v_mobile and p.role::text in ('dealer_owner','dealer_staff') and o.status <> 'REVOKED') then
      raise exception 'This mobile number already has a dealer account' using errcode = '23505';
    end if;
  elsif p_kind = 'REINSTALL' then
    if not app.can_approve_dealers() then
      raise exception 'Only the owner or a manager with customers can issue a re-install code' using errcode = '42501';
    end if;
    select p.id, p.dealer_org_id, p.full_name, p.phone, o.shop_name
      into v_profile, v_org, v_name, v_mobile, v_firm
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That dealer login is not open for a re-install code' using errcode = '22023';
    end if;
  else
    raise exception 'Unknown invite type' using errcode = '22023';
  end if;

  -- One live invite per mobile number: a new one replaces the old.
  update public.dealer_invites set revoked_at = now()
   where mobile = v_mobile and kind = p_kind and used_at is null and revoked_at is null;

  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, profile_id, firm_name, contact_name, mobile,
                                     suggested_brands, customer_id, expires_at, created_by, salesperson_id)
  values (p_code_hash, p_token_hash, p_kind, v_org, v_profile, v_firm, v_name, v_mobile,
          v_brands, case when p_kind = 'OWNER' then p_customer end, now() + make_interval(hours => p_hours), v_uid, v_sales)
  returning expires_at into v_expires;
  return v_expires;
end $$;

-- 031 body. Only the choice of salesperson changes: the invite's, else the customer's, else the inviter, and each only
-- while that person is a Sales Staff member. Otherwise the firm waits unassigned for the approver to choose.
create or replace function public.register_dealer_from_invite(
  p_invite uuid, p_token_hash text, p_user uuid, p_dealer_code text, p_firm text, p_name text, p_key_hash text, p_ua text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v           public.dealer_invites%rowtype;
  v_org       uuid;
  v_profile   uuid;
  v_code      text;
  v_status    text;
  v_firm      text := btrim(coalesce(p_firm, ''));
  v_name      text := btrim(coalesce(p_name, ''));
  v_sales     uuid;
  v_device    uuid;
  v_seats     int;
  v_firm_code text;
begin
  select * into v from public.dealer_invites i where i.id = p_invite for update;
  if not found or v.used_at is not null or v.revoked_at is not null or v.expires_at <= now()
     or v.failed_attempts >= 5 or v.token_hash is distinct from p_token_hash then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad device' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_devices d
              where d.key_hash = p_key_hash and d.revoked_at is null
                and not (d.kind = 'dealer' and d.profile_id is not distinct from v.profile_id)) then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  if v.kind = 'OWNER' then
    if length(v_firm) not between 2 and 120 or length(v_name) not between 2 and 100 then
      raise exception 'Enter the firm name and your name' using errcode = '22023';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    v_sales := v.salesperson_id;
    if not coalesce(app.is_dealer_salesperson(v_sales), false) then
      select c.assigned_salesman_id into v_sales from public.customers c where c.id = v.customer_id;
      if not coalesce(app.is_dealer_salesperson(v_sales), false) then
        v_sales := case when app.is_dealer_salesperson(v.created_by) then v.created_by end;
      end if;
    end if;

    insert into public.dealer_orgs (shop_name, dealer_code, status, contact_name, mobile, allowed_brands, salesperson_id,
                                    customer_id, created_by, status_changed_at)
    values (v_firm, p_dealer_code, 'PENDING', v_name, v.mobile, v.suggested_brands, v_sales, v.customer_id, v.created_by, now())
    returning id into v_org;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_owner', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'STAFF' then
    if length(v_name) not between 2 and 100 then
      raise exception 'Enter your name' using errcode = '22023';
    end if;
    select o.id, o.status, o.max_sub_users, o.dealer_code into v_org, v_status, v_seats, v_firm_code
      from public.dealer_orgs o where o.id = v.dealer_org_id for update;
    if v_status is distinct from 'ACTIVE' or coalesce(p_dealer_code, '') !~ ('^' || v_firm_code || '-S[0-9]{1,2}$') then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    if app.dealer_mobile_taken(v.mobile) then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    if app.dealer_seats_used(v_org) >= v_seats then
      raise exception 'Your firm has no free team login' using errcode = 'P0001';
    end if;

    insert into public.profiles (id, employee_code, full_name, phone, organisation, role, dealer_org_id, approval_status, is_active)
    values (p_user, p_dealer_code, v_name, v.mobile, null, 'dealer_staff', v_org, 'PENDING', true);

    v_profile := p_user;
    v_code := p_dealer_code;
    v_status := 'PENDING';
  elsif v.kind = 'REINSTALL' then
    select p.id, p.dealer_org_id, p.employee_code, case when p.approval_status::text = 'APPROVED' then o.status else 'PENDING' end
      into v_profile, v_org, v_code, v_status
      from public.profiles p
      join public.dealer_orgs o on o.id = p.dealer_org_id
     where p.id = v.profile_id and p.role::text in ('dealer_owner','dealer_staff') and o.status in ('PENDING','ACTIVE');
    if v_profile is null then
      raise exception 'That invite can no longer be used' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s where s.profile_id = v_profile;
    update public.staff_devices set revoked_at = now() where profile_id = v_profile and kind = 'dealer' and revoked_at is null;
    -- The new phone sets a new password on the activation screen (this also covers a forgotten one).
    update public.profiles set activated_at = null where id = v_profile;
  else
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;

  insert into public.staff_devices as d (kind, profile_id, key_hash, ua_summary, last_seen_at, created_by)
  values ('dealer', v_profile, p_key_hash, left(p_ua, 120), now(), v_profile)
  on conflict (key_hash) do update
     set revoked_at = null, bound_at = now(), last_seen_at = now(), ua_summary = excluded.ua_summary
   where d.kind = 'dealer' and d.profile_id = excluded.profile_id
  returning d.id into v_device;
  if v_device is null then
    raise exception 'This phone is already registered to another account' using errcode = 'P0001';
  end if;

  update public.dealer_invites set used_at = now(), profile_id = v_profile, dealer_org_id = v_org where id = v.id;
  return jsonb_build_object('dealer_code', v_code, 'org_status', v_status);
end $$;

-- ---------------------------------------------------------------------
-- 4. Approval: the 043 body with the salesperson check worded for people. A salesperson approving their own dealer keeps
--    the firm's salesperson while that person still qualifies, else takes it themselves.
-- ---------------------------------------------------------------------
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2,
  p_pricing_policy text default null, p_markup numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_approver    boolean := coalesce(app.can_approve_dealers(), false);
  v_status      text;
  v_current     uuid;
  v_brands      public.brand_pool[];
  v_person      uuid;
  v_salesperson uuid := p_salesperson;
  v_seats       int := p_seats;
begin
  if not v_approver then
    if not app.salesperson_can_approve_dealers() then
      raise exception 'You cannot manage dealers' using errcode = '42501';
    end if;
    if p_approve is distinct from true then
      raise exception 'Only a manager or the owner can reject a registration' using errcode = '42501';
    end if;
    if p_pricing_policy is distinct from 'MRP' then
      raise exception 'A salesperson can approve with MRP only' using errcode = '42501';
    end if;
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status, o.salesperson_id into v_status, v_current from public.dealer_orgs o where o.id = p_org for update;
  -- Before the status check, so another firm's state is never told.
  if not v_approver and not app.salesperson_owns_dealer(p_org) then
    raise exception 'You can approve only the dealers you invited' using errcode = '42501';
  end if;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;
  if not v_approver then
    v_salesperson := case when app.is_dealer_salesperson(v_current) then v_current else auth.uid() end;
    v_seats := 2;
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if v_salesperson is null then
      raise exception 'Choose the assigned salesperson' using errcode = '22023';
    end if;
    if not coalesce(app.is_dealer_salesperson(v_salesperson), false) then
      raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
    end if;
    if v_seats is null or v_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    if not v_approver then
      insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
      values (p_org, null, 'MRP', null, auth.uid(), now())
      on conflict (dealer_org_id) where profile_id is null do update
         set policy = 'MRP', markup_pct = null, updated_by = excluded.updated_by, updated_at = now();
    elsif p_pricing_policy is not null then
      perform public.admin_set_dealer_pricing(p_org, p_pricing_policy, p_markup);
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = v_salesperson, max_sub_users = v_seats,
           approved_by = auth.uid(), approved_at = now(), status_changed_at = now()
     where id = p_org;
  else
    update public.dealer_orgs set status = 'REVOKED', status_changed_at = now() where id = p_org;
  end if;

  for v_person in select p.id from public.profiles p
                   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.approval_status = 'PENDING' loop
    perform set_config('app.dealer_target', v_person::text, true);
    if p_approve then
      update public.profiles set approval_status = 'APPROVED' where id = v_person;
    else
      update public.profiles set approval_status = 'REJECTED' where id = v_person;
    end if;
  end loop;
  perform set_config('app.dealer_target', '', true);

  if not p_approve then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
  end if;
end $$;

-- Give a firm another salesperson after it was approved. Approvers only; the salesperson is the one thing it changes.
create or replace function public.admin_update_dealer_org(p_org uuid, p_salesperson_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_salesperson_id is null then
    raise exception 'Choose the assigned salesperson' using errcode = '22023';
  end if;
  if not coalesce(app.is_dealer_salesperson(p_salesperson_id), false) then
    raise exception 'Assigned salesperson must be a Sales Staff member' using errcode = '22023';
  end if;
  update public.dealer_orgs
     set salesperson_id = p_salesperson_id
   where id = p_org and dealer_code is not null and status <> 'REVOKED';
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. A retired roster account comes back as INDFURN Team. Owner only, in one transaction: role, duties and the Active
--    switch together (profiles_retired_roles_inactive would refuse the switch on its own). app.guard_profile_write runs as
--    for any owner write and applies the ops_staff ceiling. Returns the Staff ID.
-- ---------------------------------------------------------------------
create or replace function public.owner_activate_as_team(p_profile uuid, p_duties text[]) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v        record;
  v_duties text[] := coalesce(p_duties, '{}');
begin
  if not coalesce(app.role()::text = 'super_admin', false) then
    raise exception 'Only the owner can activate Team accounts' using errcode = '42501';
  end if;
  if not (v_duties <@ array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) then
    raise exception 'Unknown Team duty' using errcode = '22023';
  end if;
  select p.role::text as role, p.department, p.is_active, p.employee_code into v
    from public.profiles p where p.id = p_profile for update;
  if not found or v.is_active or not (
       v.role in ('warehouse_staff','production_staff','accounts_staff','security_staff')
    or (v.role = 'manager' and coalesce(v.department, '') ~* '(warehouse|production|account|security)')) then
    raise exception 'This is not a retired account. Change its role from the staff list instead' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles r where r.manager_id = p_profile and r.is_active) then
    raise exception 'Active staff still report to this person. Move them to another manager first' using errcode = '22023';
  end if;

  update public.profiles set manager_id = null where manager_id = p_profile;
  update public.profiles
     set role = 'ops_staff',
         is_active = true,
         approval_status = 'APPROVED',
         manager_id = null,
         permissions = jsonb_build_object(
           'view_catalogue', true,
           'ops_dispatch',   'ops_dispatch'  = any (v_duties),
           'ops_receiving',  'ops_receiving' = any (v_duties),
           'ops_warehouse',  'ops_warehouse' = any (v_duties),
           'ops_service',    'ops_service'   = any (v_duties),
           'ops_accounts',   'ops_accounts'  = any (v_duties))
   where id = p_profile;
  -- A session left over from before the account was retired must not come back with it.
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  return v.employee_code;
end $$;

-- ---------------------------------------------------------------------
-- 6. Who dispatch can assign: every active Team member, dedicated drivers first (no desk duty, or a driver / delivery
--    designation). The 046 function plus the `driver` mark and the order.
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
               (not exists (select 1
                              from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) k
                             where app.effective_permissions(p.role::text, p.department, p.permissions) -> k = 'true'::jsonb)
                or coalesce(p.designation, '') ~* '(driver|delivery)') as driver
          from public.profiles p
         where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED') d);
end $$;
-- <<< 049:schema

-- >>> 049:access
-- The older signature goes: the earlier part of 002 still grants on it, and beside the new one a call would be ambiguous.
drop function if exists public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int);

revoke all on function app.guard_dealer_salesperson() from public, anon, authenticated;
revoke all on function app.default_service_location() from public, anon, authenticated;

revoke all on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int, uuid) from public, anon;
grant execute on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int, uuid) to authenticated;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;
revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) to authenticated;
revoke all on function public.admin_update_dealer_org(uuid, uuid) from public, anon;
grant execute on function public.admin_update_dealer_org(uuid, uuid) to authenticated;
revoke all on function public.owner_activate_as_team(uuid, text[]) from public, anon;
grant execute on function public.owner_activate_as_team(uuid, text[]) to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
-- <<< 049:access

-- ---------------------------------------------------------------------
-- Firms that still name a manager or the owner as their salesperson lose that assignment, and show "No salesperson
-- assigned" on /admin/dealers until one is chosen. Not mirrored: a fresh install has none. Safe to run again. A
-- salesperson who is only switched off keeps their firms.
-- ---------------------------------------------------------------------
update public.dealer_orgs o
   set salesperson_id = null
  from public.profiles p
 where p.id = o.salesperson_id and p.role::text <> 'sales_staff';

-- Check: one row.
select 'migration 049 applied' as status,
       (select count(*) from public.dealer_orgs o join public.profiles p on p.id = o.salesperson_id
         where p.role::text <> 'sales_staff') as firms_with_non_sales_salesperson_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = 'is_dealer_salesperson' and p.prosrc like '%super_admin%') as manager_or_owner_qualifies_expect_0,
       (select count(*) from pg_trigger where tgname = 'dealer_orgs_guard_salesperson' and not tgisinternal) as salesperson_guard_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'create_dealer_invite') as create_invite_signatures_expect_1,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_invites' and column_name = 'salesperson_id') as invite_salesperson_column_expect_1,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('complaint_inspections','complaint_decisions')
           and column_name = 'service_location' and is_nullable = 'YES' and column_default like '%DEALER_POINT%') as location_defaults_expect_2,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'ops_list_drivers' and p.prosrc like '%''driver''%') as drivers_listed_first_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('create_dealer_invite','admin_decide_dealer','admin_update_dealer_org','owner_activate_as_team','ops_list_drivers','register_dealer_from_invite')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0,
       has_function_privilege('authenticated', 'public.register_dealer_from_invite(uuid,text,uuid,text,text,text,text,text)', 'execute') as client_registers_expect_false,
       (select count(*) from public.profiles p
         where not p.is_active and p.role::text in ('warehouse_staff','production_staff','accounts_staff','security_staff')) as retired_accounts_to_activate;
