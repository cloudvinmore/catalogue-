-- =====================================================================
-- INDFURN Smart Catalogue — 029_single_device_lock.sql
-- Idempotent. Run after 028, as one query. 001/002 carry `>>> 029:schema` and `>>> 029:access` verbatim.
-- Run it again after re-running ANY earlier migration (001 is safe on its own: it ends with this block). 002 to 028
-- bring back app.has_permission(), app.my_permissions, the views and the policies WITHOUT the device check.
--
--   * One personal device per person, plus owner-approved shared showroom tablets.
--   * Lock mode lives in app_settings.device_lock: off (default) | audit | enforce. Nothing changes until the owner
--     switches to enforce on /admin/devices.
--   * In enforce mode the database trusts only sessions the app's own sign-in registered (auth_device_sessions), so
--     signing in straight against Supabase Auth with the public key reads nothing.
--
-- Break-glass (owner locked out; run in the SQL Editor):
--   update public.app_settings set value = '{"mode":"off"}' where key = 'device_lock';
-- =====================================================================

-- >>> 029:schema
-- ---------------------------------------------------------------------
-- 1. Tables. RLS on and NO policies: only the service role and the SECURITY DEFINER functions below touch them.
-- ---------------------------------------------------------------------
create table if not exists public.staff_devices (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,
  profile_id   uuid references public.profiles(id) on delete cascade,
  key_hash     text not null unique,          -- SHA-256 of the device cookie; the key itself is never stored
  label        text,
  ua_summary   text,
  bound_at     timestamptz not null default now(),
  last_seen_at timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  revoked_at   timestamptz
);
-- 'dealer' (030) is listed here too, so a re-run never fails on a dealer's phone.
alter table public.staff_devices drop constraint if exists staff_devices_kind_check;
alter table public.staff_devices add constraint staff_devices_kind_check check (kind in ('personal','shared','dealer'));
alter table public.staff_devices drop constraint if exists staff_devices_owner_check;
alter table public.staff_devices add constraint staff_devices_owner_check
  check ((kind <> 'personal' or profile_id is not null) and (kind <> 'shared' or profile_id is null));
-- One live personal device per person, structurally.
create unique index if not exists staff_devices_one_personal on public.staff_devices(profile_id)
  where kind = 'personal' and revoked_at is null;
create index if not exists staff_devices_profile_idx on public.staff_devices(profile_id);
create index if not exists staff_devices_created_by_idx on public.staff_devices(created_by);

-- No row = the lock is on for that person.
create table if not exists public.staff_device_settings (
  profile_id   uuid primary key references public.profiles(id) on delete cascade,
  lock_enabled boolean not null default true
);

create table if not exists public.auth_device_sessions (
  session_id   uuid primary key,              -- the session_id claim of the Supabase access token
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  device_id    uuid references public.staff_devices(id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists auth_device_sessions_profile_idx on public.auth_device_sessions(profile_id);
create index if not exists auth_device_sessions_device_idx on public.auth_device_sessions(device_id);

create table if not exists public.device_block_events (
  id            bigserial primary key,
  profile_id    uuid references public.profiles(id) on delete set null,
  employee_code text,
  reason        text not null check (reason in ('other_device','no_key','unregistered_session','shared_not_allowed')),
  portal        text,
  ua_summary    text,
  ip_hint       text,
  created_at    timestamptz not null default now()
);
create index if not exists device_block_events_created_idx on public.device_block_events(created_at desc);
create index if not exists device_block_events_profile_idx on public.device_block_events(profile_id);

create table if not exists public.device_pairing_codes (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique,
  label      text not null,
  created_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null,
  used_at    timestamptz
);
create index if not exists device_pairing_codes_created_by_idx on public.device_pairing_codes(created_by);

insert into public.app_settings (key, value) values ('device_lock', '{"mode":"off"}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. The session check
-- ---------------------------------------------------------------------
create or replace function app.device_lock_mode() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case when s.value ->> 'mode' in ('audit','enforce') then s.value ->> 'mode' end
       from public.app_settings s where s.key = 'device_lock'),
    'off')
$$;

create or replace function app.current_session_id() returns uuid
language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid
$$;

-- off / audit: every session passes. enforce: only a session the app's sign-in registered for this very person.
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.device_lock_mode() <> 'enforce'
      or exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
$$;

-- Registered AND sitting on a device that person may use (their own or a shared tablet), or their lock is switched off.
create or replace function app.session_bound(p_session uuid, p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.auth_device_sessions s
      left join public.staff_devices d on d.id = s.device_id
     where s.session_id = p_session and s.profile_id = p_profile
       and (
         exists (select 1 from public.staff_device_settings t where t.profile_id = p_profile and not t.lock_enabled)
         or (d.id is not null and d.revoked_at is null and (d.kind = 'shared' or d.profile_id = p_profile))
       )
  )
$$;

-- ---------------------------------------------------------------------
-- 3. The RLS roots, now behind the session check (001 / 008 bodies plus app.session_ok()).
-- ---------------------------------------------------------------------
create or replace function app.role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and app.session_ok()
$$;

create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions) -> p_permission = 'true'::jsonb
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and app.session_ok()
  ), false)
$$;

create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and p.role in ('dealer_owner','dealer_staff')
    and app.session_ok()
$$;

create or replace function public.my_permissions() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions)
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and app.session_ok()
  ), app.default_permissions(null))
$$;

-- ---------------------------------------------------------------------
-- 4. Each request: is this session on an allowed device? 'ok' | 'blocked' | 'off'
-- ---------------------------------------------------------------------
create or replace function public.my_device_status(p_key_hash text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_session uuid := app.current_session_id();
  v_mode    text := app.device_lock_mode();
  v_found   boolean;
  v_row     record;
begin
  if v_uid is null then
    return 'blocked';
  end if;

  select s.last_seen_at, s.device_id, d.key_hash, d.kind, d.profile_id as owner_id, d.revoked_at
    into v_row
    from public.auth_device_sessions s
    left join public.staff_devices d on d.id = s.device_id
   where s.session_id = v_session and s.profile_id = v_uid;
  v_found := found;

  -- "Last seen" is written at most every 5 minutes.
  if v_found and v_row.last_seen_at < now() - interval '5 minutes' then
    update public.auth_device_sessions set last_seen_at = now() where session_id = v_session;
    update public.staff_devices set last_seen_at = now() where id = v_row.device_id and key_hash = p_key_hash;
  end if;

  if v_mode = 'off' then
    return 'off';
  end if;
  if v_mode = 'audit' then
    return 'ok';
  end if;
  if not v_found then
    return 'blocked';
  end if;
  if exists (select 1 from public.staff_device_settings t where t.profile_id = v_uid and not t.lock_enabled) then
    return 'ok';
  end if;
  if v_row.device_id is not null and v_row.revoked_at is null and v_row.key_hash = p_key_hash
     and (v_row.kind = 'shared' or v_row.owner_id = v_uid) then
    return 'ok';
  end if;
  return 'blocked';
end $$;

-- ---------------------------------------------------------------------
-- 5. Owner controls. Every one starts with app.is_admin() (which itself needs a trusted session in enforce mode).
-- ---------------------------------------------------------------------
create or replace function public.admin_list_staff_devices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', app.device_lock_mode(),
    'devices', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'kind', d.kind, 'profile_id', d.profile_id, 'label', d.label,
               'ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at
             ) order by d.bound_at desc), '[]'::jsonb)
        from public.staff_devices d where d.revoked_at is null),
    'unlocked', (
      select coalesce(jsonb_agg(t.profile_id), '[]'::jsonb)
        from public.staff_device_settings t where not t.lock_enabled)
  );
end $$;

create or replace function public.admin_list_device_blocks(p_days int default 30)
returns table (id bigint, profile_id uuid, employee_code text, full_name text, reason text, portal text,
               ua_summary text, ip_hint text, created_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.device_block_events e where e.created_at < now() - interval '90 days';
  return query
    select e.id, e.profile_id, e.employee_code, p.full_name::text, e.reason, e.portal, e.ua_summary, e.ip_hint, e.created_at
      from public.device_block_events e
      left join public.profiles p on p.id = e.profile_id
     where e.created_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90))
     order by e.created_at desc
     limit 200;
end $$;

-- Unbinds the personal device and drops its sessions (and any session that is on no device at all).
create or replace function public.admin_reset_staff_device(p_profile uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s
   where s.profile_id = p_profile
     and (s.device_id is null
          or s.device_id in (select d.id from public.staff_devices d where d.profile_id = p_profile and d.kind = 'personal'));
  update public.staff_devices set revoked_at = now()
   where profile_id = p_profile and kind = 'personal' and revoked_at is null;
end $$;

create or replace function public.admin_set_device_lock(p_profile uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if p_enabled is null or not exists (select 1 from public.profiles p where p.id = p_profile) then
    raise exception 'Unknown staff member' using errcode = '22023';
  end if;
  insert into public.staff_device_settings (profile_id, lock_enabled) values (p_profile, p_enabled)
  on conflict (profile_id) do update set lock_enabled = excluded.lock_enabled;

  if p_enabled and app.device_lock_mode() = 'enforce' then
    -- Switching your own lock on from a browser that is not your device would lock you out: refuse (rolls back).
    if p_profile = auth.uid() and not app.session_bound(v_session, p_profile) then
      raise exception 'This browser is not your registered device, so your own lock stays off' using errcode = 'P0001';
    end if;
    delete from public.auth_device_sessions s
     where s.profile_id = p_profile and s.session_id is distinct from v_session
       and not app.session_bound(s.session_id, s.profile_id);
  end if;
end $$;

create or replace function public.admin_create_pairing_code(p_label text, p_code_hash text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_label   text := btrim(coalesce(p_label, ''));
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if length(v_label) not between 2 and 60 then
    raise exception 'Name the tablet (2 to 60 characters)' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad pairing code' using errcode = '22023';
  end if;
  delete from public.device_pairing_codes c where c.expires_at < now() - interval '1 day';
  insert into public.device_pairing_codes (code_hash, label, created_by, expires_at)
  values (p_code_hash, v_label, auth.uid(), v_expires);
  return v_expires;
end $$;

create or replace function public.admin_revoke_shared_device(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  update public.staff_devices set revoked_at = now() where id = p_id and kind = 'shared' and revoked_at is null;
  if not found then
    raise exception 'That tablet is not registered' using errcode = '22023';
  end if;
  delete from public.auth_device_sessions s where s.device_id = p_id;
end $$;

-- Self-lockout guard: enforce is refused unless the owner's CURRENT session is registered on a device they may use.
create or replace function public.admin_set_device_lock_mode(p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_session uuid := app.current_session_id();
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off','audit','enforce') then
    raise exception 'Unknown lock mode' using errcode = '22023';
  end if;
  if p_mode = 'enforce' then
    if v_session is null or not exists (select 1 from public.auth_device_sessions s
                                         where s.session_id = v_session and s.profile_id = v_uid) then
      raise exception 'Sign out and sign in again first, then switch to Enforce' using errcode = 'P0001';
    end if;
    if not app.session_bound(v_session, v_uid) then
      raise exception 'This browser is not your registered device. Reset your device, sign in again, then switch to Enforce' using errcode = 'P0001';
    end if;
    -- Sessions let in while the lock was off or auditing, on a device that is not allowed, end now.
    delete from public.auth_device_sessions s
     where s.session_id <> v_session and not app.session_bound(s.session_id, s.profile_id);
  end if;
  insert into public.app_settings (key, value) values ('device_lock', jsonb_build_object('mode', p_mode))
  on conflict (key) do update set value = excluded.value;
end $$;

-- The kill switch keeps the caller signed in. It signs people out only while the mode is enforce.
create or replace function public.admin_sign_out_everyone() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := app.current_session_id();
  v_count   int;
begin
  if not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can manage devices' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s where s.session_id is distinct from v_session;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
-- <<< 029:schema

-- >>> 029:access
-- ---------------------------------------------------------------------
-- Device tables: closed to the Data API. The service role (sign-in flow, pairing, break-glass script) reads and writes.
-- ---------------------------------------------------------------------
alter table public.staff_devices         enable row level security;
alter table public.staff_device_settings enable row level security;
alter table public.auth_device_sessions  enable row level security;
alter table public.device_block_events   enable row level security;
alter table public.device_pairing_codes  enable row level security;

revoke all on public.staff_devices, public.staff_device_settings, public.auth_device_sessions,
              public.device_block_events, public.device_pairing_codes from anon, authenticated;
grant select, insert, update, delete on public.staff_devices, public.staff_device_settings, public.auth_device_sessions,
              public.device_block_events, public.device_pairing_codes to service_role;
revoke all on sequence public.device_block_events_id_seq from anon, authenticated;
grant usage, select on sequence public.device_block_events_id_seq to service_role;

-- app_settings.device_lock is written only by admin_set_device_lock_mode (so the self-lockout guard cannot be skipped).
drop policy if exists settings_device_lock_no_insert on public.app_settings;
create policy settings_device_lock_no_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'device_lock');
drop policy if exists settings_device_lock_no_update on public.app_settings;
create policy settings_device_lock_no_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'device_lock') with check (key <> 'device_lock');
drop policy if exists settings_device_lock_no_delete on public.app_settings;
create policy settings_device_lock_no_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'device_lock');

-- ---------------------------------------------------------------------
-- Policies and views that read auth.uid() without going through app.role() / app.has_permission()
-- ---------------------------------------------------------------------
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()) and (select app.session_ok()));

drop policy if exists passkeys_select_own on public.user_passkeys;
create policy passkeys_select_own on public.user_passkeys for select to authenticated
  using (user_id = (select auth.uid()) and (select app.session_ok()));
drop policy if exists passkeys_delete_own on public.user_passkeys;
create policy passkeys_delete_own on public.user_passkeys for delete to authenticated
  using (user_id = (select auth.uid()) and (select app.session_ok()));

drop policy if exists share_logs_dealer_insert on public.share_logs;
create policy share_logs_dealer_insert on public.share_logs for insert to authenticated
  with check (
    dealer_user_id = (select auth.uid())
    and (select app.dealer_org_id()) is not null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.can_share)
  );
drop policy if exists share_logs_select on public.share_logs;
create policy share_logs_select on public.share_logs for select to authenticated
  using ((dealer_user_id = (select auth.uid()) and (select app.session_ok())) or (select app.is_admin()));

drop policy if exists "claim photos: read own or admin" on storage.objects;
create policy "claim photos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-photos' and ((select app.is_admin()) or (owner_id = (select auth.uid())::text and (select app.session_ok()))));
drop policy if exists "claim videos: read own or admin" on storage.objects;
create policy "claim videos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-videos' and ((select app.is_admin()) or (owner_id = (select auth.uid())::text and (select app.session_ok()))));

-- 018 body plus the session check.
create or replace view public.products_dealer with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags,
         case when me.role = 'dealer_owner' then p.dp_price end as dp_price,
         round(case o.default_markup_type
                 when 'PERCENT' then p.dp_price * (1 + coalesce(r.custom_markup_override, o.default_markup_value) / 100)
                 else p.dp_price + coalesce(r.custom_markup_override, o.default_markup_value)
               end, 2) as marked_up_price
    from public.products p
    join public.profiles me on me.id = (select auth.uid())
    join public.dealer_orgs o on o.id = me.dealer_org_id
    left join public.dealer_catalogue_rules r on r.dealer_org_id = o.id and r.product_id = p.id
   where (select auth.uid()) is not null
     and (select app.session_ok())
     and me.role in ('dealer_owner','dealer_staff')
     and me.is_active and me.approval_status = 'APPROVED'
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and coalesce(r.is_visible, true)
     and (p.brand = 'GENERAL' or o.assigned_brand = 'BOTH' or p.brand::text = o.assigned_brand::text);

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated, service_role;
revoke all on function public.my_device_status(text) from public, anon;
grant execute on function public.my_device_status(text) to authenticated;
revoke all on function public.admin_list_staff_devices() from public, anon;
grant execute on function public.admin_list_staff_devices() to authenticated;
revoke all on function public.admin_list_device_blocks(int) from public, anon;
grant execute on function public.admin_list_device_blocks(int) to authenticated;
revoke all on function public.admin_reset_staff_device(uuid) from public, anon;
grant execute on function public.admin_reset_staff_device(uuid) to authenticated;
revoke all on function public.admin_set_device_lock(uuid, boolean) from public, anon;
grant execute on function public.admin_set_device_lock(uuid, boolean) to authenticated;
revoke all on function public.admin_create_pairing_code(text, text) from public, anon;
grant execute on function public.admin_create_pairing_code(text, text) to authenticated;
revoke all on function public.admin_revoke_shared_device(uuid) from public, anon;
grant execute on function public.admin_revoke_shared_device(uuid) to authenticated;
revoke all on function public.admin_set_device_lock_mode(text) from public, anon;
grant execute on function public.admin_set_device_lock_mode(text) to authenticated;
revoke all on function public.admin_sign_out_everyone() from public, anon;
grant execute on function public.admin_sign_out_everyone() to authenticated;
-- <<< 029:access

select 'migration 029 applied' as status,
       (select count(*) from pg_tables where schemaname = 'public' and rowsecurity
         and tablename in ('staff_devices','staff_device_settings','auth_device_sessions','device_block_events','device_pairing_codes')) as device_tables_expect_5,
       (select count(*) from pg_policies where schemaname = 'public'
         and tablename in ('staff_devices','staff_device_settings','auth_device_sessions','device_block_events','device_pairing_codes')) as device_table_policies_expect_0,
       (select value ->> 'mode' from public.app_settings where key = 'device_lock') as device_lock_mode,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname in ('role','has_permission','dealer_org_id') and p.prosrc like '%session_ok%') as guarded_roots_expect_3;
