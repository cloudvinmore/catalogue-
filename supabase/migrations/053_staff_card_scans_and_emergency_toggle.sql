-- =====================================================================
-- INDFURN Smart Catalogue: 053_staff_card_scans_and_emergency_toggle.sql (2026-12-18)
-- Idempotent. Run after 052, as one query, BEFORE deploying the app that goes with it.
-- Run 053 again after re-running 002, 014, 015, 018, 034, 045 or 052 (they restore older
-- get_public_staff_card, update_own_card, guard_profile_write, or profiles column sets).
-- 001 carries `>>> 053:schema` and 002 carries `>>> 053:access` verbatim.
--
--   * profiles.show_emergency_on_card (boolean not null default false): opts in to showing
--     blood_group and emergency_phone on the back of ACTIVE public ID cards.
--   * get_public_staff_card(p_token): returns profile_id (server-side scan logging only),
--     blood_group, and emergency_phone (ACTIVE + show_emergency_on_card only).
--   * update_own_card / guard_profile_write / my_profile / staff_profiles updated cleanly.
--   * staff_card_scans: server-only scan & button-click log with RLS and zero direct client
--     policies. Scoped reads via list_staff_card_scans() and staff_card_scan_summary().
-- =====================================================================

-- >>> 053:schema
-- ---------------------------------------------------------------------
-- 1. Emergency info opt-in toggle on profiles
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists show_emergency_on_card boolean not null default false;

-- Refresh select p.* SQL functions after adding a column to public.profiles so their
-- compiled tuple descriptors match the table cleanly.
create or replace function public.my_profile() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.id = (select auth.uid()) and (select app.session_ok())
$$;

create or replace function public.staff_profiles() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where (select app.session_ok())
     and (
       p.id = (select auth.uid())
       or (select app.is_admin())
       or ((select app.is_manager()) and (select app.has_permission('manage_team'))
           and p.manager_id = (select auth.uid()) and app.is_team_role(p.role::text))
     )
$$;

-- Profile write guard: the 045 body plus show_emergency_on_card in the own-card-details allowance.
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015 / 053: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','show_emergency_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','show_emergency_on_card','avatar_path','updated_at']) then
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

-- ---------------------------------------------------------------------
-- 2. Public ID card scan log (service-role writes only; scoped RPC reads)
-- ---------------------------------------------------------------------
create table if not exists public.staff_card_scans (
  id                 bigserial primary key,
  profile_id         uuid not null references public.profiles(id) on delete cascade,
  employee_code      text not null,
  full_name          text not null,
  organisation       text,
  card_status        text not null check (card_status in ('ACTIVE', 'INACTIVE')),
  event_type         text not null default 'VIEW' check (event_type in ('VIEW', 'CALL', 'WHATSAPP', 'VCARD', 'EMERGENCY_CALL', 'FLIP')),
  city               text,
  region             text,
  country            text,
  device_label       text,
  visitor_hash       text,
  scanner_profile_id uuid references public.profiles(id) on delete set null,
  scanner_name       text,
  scanner_code       text,
  created_at         timestamptz not null default now()
);

create index if not exists staff_card_scans_created_idx
  on public.staff_card_scans(created_at desc, id desc);
create index if not exists staff_card_scans_profile_created_idx
  on public.staff_card_scans(profile_id, created_at desc);
create index if not exists staff_card_scans_revoked_idx
  on public.staff_card_scans(created_at desc)
  where card_status = 'INACTIVE';
create index if not exists staff_card_scans_scanner_idx
  on public.staff_card_scans(scanner_profile_id)
  where scanner_profile_id is not null;
-- <<< 053:schema

-- >>> 053:access
-- ---------------------------------------------------------------------
-- 1. RLS & privileges on staff_card_scans (zero direct client policies)
-- ---------------------------------------------------------------------
alter table public.staff_card_scans enable row level security;
revoke all on public.staff_card_scans from public, anon, authenticated;
revoke all on sequence public.staff_card_scans_id_seq from public, anon, authenticated;
grant select, insert, update, delete on public.staff_card_scans to service_role;
grant usage, select on sequence public.staff_card_scans_id_seq to service_role;

-- Directory column grant for the boolean toggle (values of blood_group / emergency_phone remain revoked).
grant select (show_emergency_on_card) on public.profiles to authenticated;

revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;
revoke all on function public.staff_profiles() from public, anon;
grant execute on function public.staff_profiles() to authenticated;

-- ---------------------------------------------------------------------
-- 2. Own card update: phone, phone opt-in, emergency info opt-in
-- ---------------------------------------------------------------------
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card','show_emergency_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choices can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  if p_change ? 'show_emergency_on_card' and jsonb_typeof(p_change->'show_emergency_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone                  = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card
    show_phone_on_card     = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                                  else p.show_phone_on_card end,
    show_emergency_on_card = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_emergency_on_card' then (p_change->>'show_emergency_on_card')::boolean
                                  else p.show_emergency_on_card end
   where p.id = v_uid;
end $$;
revoke all on function public.update_own_card(jsonb) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Public staff card resolver: adds profile_id (server-side logging),
--    blood_group and emergency_phone (ACTIVE + show_emergency_on_card only)
-- ---------------------------------------------------------------------
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (
  profile_id uuid,
  status text,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  avatar_path text,
  public_phone text,
  doj date,
  desk_phone text,
  blood_group text,
  emergency_phone text
)
language sql stable security definer set search_path = '' as $$
  select p.id,
         case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile'),
         case when l.live and p.show_emergency_on_card then p.blood_group end,
         case when l.live and p.show_emergency_on_card then p.emergency_phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Role-scoped scan log & summary RPCs (Owner all; Team managers own + direct reports)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_card_scans(int, boolean);
create function public.list_staff_card_scans(p_limit int default 120, p_only_revoked boolean default false)
returns table (
  id bigint,
  profile_id uuid,
  employee_code text,
  full_name text,
  organisation text,
  card_status text,
  event_type text,
  city text,
  region text,
  country text,
  device_label text,
  scanner_name text,
  scanner_code text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_limit      int := least(greatest(coalesce(p_limit, 120), 1), 300);
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  select s.id,
         s.profile_id,
         s.employee_code,
         s.full_name,
         s.organisation,
         s.card_status,
         s.event_type,
         s.city,
         s.region,
         s.country,
         s.device_label,
         s.scanner_name,
         s.scanner_code,
         s.created_at
    from public.staff_card_scans s
   where (not coalesce(p_only_revoked, false) or s.card_status = 'INACTIVE')
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     )
   order by s.created_at desc, s.id desc
   limit v_limit;
end $$;
revoke all on function public.list_staff_card_scans(int, boolean) from public, anon;
grant execute on function public.list_staff_card_scans(int, boolean) to authenticated;

create or replace function public.staff_card_scan_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_total_30d  int := 0;
  v_unique_30d int := 0;
  v_revoked_7d int := 0;
  v_rev_at     timestamptz;
  v_rev_code   text;
  v_rev_name   text;
  v_rev_city   text;
  v_rev_device text;
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int,
         count(distinct s.visitor_hash) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days' and s.visitor_hash is not null)::int,
         count(*) filter (where s.card_status = 'INACTIVE' and s.event_type = 'VIEW' and s.created_at >= now() - interval '7 days')::int
    into v_total_30d, v_unique_30d, v_revoked_7d
    from public.staff_card_scans s
   where s.created_at >= now() - interval '30 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     );

  select s.created_at, s.employee_code, s.full_name, s.city, s.device_label
    into v_rev_at, v_rev_code, v_rev_name, v_rev_city, v_rev_device
    from public.staff_card_scans s
   where s.card_status = 'INACTIVE'
     and s.event_type = 'VIEW'
     and s.created_at >= now() - interval '7 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid)
     )
   order by s.created_at desc, s.id desc
   limit 1;

  return jsonb_build_object(
    'total_30d', coalesce(v_total_30d, 0),
    'unique_30d', coalesce(v_unique_30d, 0),
    'revoked_7d', coalesce(v_revoked_7d, 0),
    'latest_revoked_at', v_rev_at,
    'latest_revoked_code', v_rev_code,
    'latest_revoked_name', v_rev_name,
    'latest_revoked_city', v_rev_city,
    'latest_revoked_device', v_rev_device
  );
end $$;
revoke all on function public.staff_card_scan_summary() from public, anon;
grant execute on function public.staff_card_scan_summary() to authenticated;
-- <<< 053:access

-- Check: one row. Read each column as its name says.
select 'migration 053 applied' as status,
       exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_emergency_on_card'
       ) as show_emergency_column_expect_true,
       (select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'staff_card_scans') as scans_rls_expect_true,
       (has_table_privilege('anon', 'public.staff_card_scans', 'select')
         or has_table_privilege('authenticated', 'public.staff_card_scans', 'select')
         or has_table_privilege('authenticated', 'public.staff_card_scans', 'insert')) as direct_scans_access_expect_false,
       has_column_privilege('authenticated', 'public.profiles', 'show_emergency_on_card', 'select') as toggle_readable_expect_true,
       (has_column_privilege('authenticated', 'public.profiles', 'blood_group', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'emergency_phone', 'select')) as private_emergency_values_expect_false,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card'
           and pg_get_function_result(pr.oid) like '%profile_id uuid%'
           and pg_get_function_result(pr.oid) like '%blood_group text%'
           and pg_get_function_result(pr.oid) like '%emergency_phone text%'
           and pr.prosrc like '%ops_staff%') as card_rpc_updated_expect_1,
       has_function_privilege('anon', 'public.get_public_staff_card(text)', 'execute') as anon_can_check_card_expect_true,
       (not has_function_privilege('anon', 'public.list_staff_card_scans(int, boolean)', 'execute')
         and has_function_privilege('authenticated', 'public.list_staff_card_scans(int, boolean)', 'execute')
         and not has_function_privilege('anon', 'public.staff_card_scan_summary()', 'execute')
         and has_function_privilege('authenticated', 'public.staff_card_scan_summary()', 'execute')) as scan_rpcs_privileges_expect_true,
       (select count(*) from public.profiles pf
         cross join lateral public.get_public_staff_card(pf.id_card_token) c
        where c.status = 'INACTIVE'
          and (c.full_name is not null or c.designation is not null or c.department is not null
               or c.avatar_path is not null or c.public_phone is not null or c.doj is not null
               or c.blood_group is not null or c.emergency_phone is not null)) as inactive_cards_leaking_expect_0,
       (select count(*) from public.profiles pf
         cross join lateral public.get_public_staff_card(pf.id_card_token) c
        where c.status = 'ACTIVE' and not pf.show_emergency_on_card
          and (c.blood_group is not null or c.emergency_phone is not null)) as active_hidden_emergency_leaking_expect_0;
