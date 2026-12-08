-- =====================================================================
-- INDFURN Smart Catalogue — 030_dealer_onboarding.sql (Phase 2, Batch 1)
-- Idempotent. Run after 029, as one query. 001/002 carry `>>> 030:schema` and `>>> 030:access` verbatim.
-- Run it again after re-running ANY earlier migration: 002 to 029 bring back the products_dealer view, the
-- dealer_orgs_owner_update policy, the dealer branch of the product-images policy and the older app.session_ok().
--
--   * Closes three placeholder leaks (raw dealer price in products_dealer, a dealer writing their own org row,
--     a dealer reading every brand's photos from Storage).
--   * Dealer identity (Dealer ID DL1001), one-time invites, approval by the owner or a manager with customers.
--   * The device lock is ALWAYS enforced for dealers, whatever app_settings.device_lock says for staff.
-- =====================================================================

-- >>> 030:schema
-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
-- dealer_orgs: shop_name = firm name. assigned_brand and default_markup_* stay from 001, unused.
alter table public.dealer_orgs add column if not exists dealer_code       text;
alter table public.dealer_orgs add column if not exists status            text not null default 'PENDING';
alter table public.dealer_orgs add column if not exists contact_name      text;
alter table public.dealer_orgs add column if not exists mobile            text;
alter table public.dealer_orgs add column if not exists allowed_brands    public.brand_pool[] not null default '{}';
alter table public.dealer_orgs add column if not exists salesperson_id    uuid references public.profiles(id) on delete set null;
alter table public.dealer_orgs add column if not exists customer_id       uuid references public.customers(id) on delete set null;
alter table public.dealer_orgs add column if not exists max_sub_users     int not null default 2;
alter table public.dealer_orgs add column if not exists seats_requested   int;
alter table public.dealer_orgs add column if not exists seats_requested_at timestamptz;
alter table public.dealer_orgs add column if not exists approved_by       uuid references public.profiles(id) on delete set null;
alter table public.dealer_orgs add column if not exists approved_at       timestamptz;
alter table public.dealer_orgs add column if not exists status_changed_at timestamptz;
alter table public.dealer_orgs add column if not exists created_by        uuid references public.profiles(id) on delete set null;

alter table public.dealer_orgs drop constraint if exists dealer_orgs_status_check;
alter table public.dealer_orgs add constraint dealer_orgs_status_check check (status in ('PENDING','ACTIVE','SUSPENDED','REVOKED'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_code_check;
alter table public.dealer_orgs add constraint dealer_orgs_code_check check (dealer_code is null or dealer_code ~ '^DL[0-9]{4,6}$');
alter table public.dealer_orgs drop constraint if exists dealer_orgs_mobile_check;
alter table public.dealer_orgs add constraint dealer_orgs_mobile_check check (mobile is null or mobile ~ '^[6-9][0-9]{9}$');
alter table public.dealer_orgs drop constraint if exists dealer_orgs_seats_check;
alter table public.dealer_orgs add constraint dealer_orgs_seats_check check (max_sub_users between 0 and 20);

create unique index if not exists dealer_orgs_code_key on public.dealer_orgs(dealer_code);
create index if not exists dealer_orgs_salesperson_idx on public.dealer_orgs(salesperson_id);
create index if not exists dealer_orgs_customer_idx on public.dealer_orgs(customer_id);
create index if not exists dealer_orgs_approved_by_idx on public.dealer_orgs(approved_by);
create index if not exists dealer_orgs_created_by_idx on public.dealer_orgs(created_by);

alter table public.profiles add column if not exists terms_version     int;
alter table public.profiles add column if not exists terms_accepted_at timestamptz;
alter table public.profiles add column if not exists activated_at      timestamptz;

-- ---------------------------------------------------------------------
-- 2. Invites. RLS on and NO policies: only the service role and the SECURITY DEFINER functions below touch them.
--    Only HMAC hashes of the invite code and the registration token are stored.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_invites (
  id               uuid primary key default gen_random_uuid(),
  code_hash        text not null unique,
  token_hash       text not null,
  kind             text not null check (kind in ('OWNER','STAFF','REINSTALL')),
  dealer_org_id    uuid references public.dealer_orgs(id) on delete cascade,
  profile_id       uuid references public.profiles(id) on delete cascade,
  firm_name        text,
  contact_name     text,
  mobile           text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  suggested_brands public.brand_pool[] not null default '{}',
  customer_id      uuid references public.customers(id) on delete set null,
  failed_attempts  int not null default 0,
  expires_at       timestamptz not null,
  used_at          timestamptz,
  revoked_at       timestamptz,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index if not exists dealer_invites_mobile_idx on public.dealer_invites(mobile) where used_at is null and revoked_at is null;
create index if not exists dealer_invites_org_idx on public.dealer_invites(dealer_org_id);
create index if not exists dealer_invites_profile_idx on public.dealer_invites(profile_id);
create index if not exists dealer_invites_customer_idx on public.dealer_invites(customer_id);
create index if not exists dealer_invites_created_by_idx on public.dealer_invites(created_by);

-- ---------------------------------------------------------------------
-- 3. Numbering and devices
-- ---------------------------------------------------------------------
alter table public.doc_sequences drop constraint if exists doc_sequences_prefix_check;
alter table public.doc_sequences add constraint doc_sequences_prefix_check check (prefix in ('QT','PI','GP','DL','CMP','LB'));

-- Numbering for definer functions that run for dealers or the service role (public.next_doc_number is staff only).
create or replace function app.next_internal_number(p_prefix text, p_year int) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_next int;
begin
  insert into public.doc_sequences as s (prefix, year, last_value)
  values (p_prefix, p_year, 1)
  on conflict (prefix, year) do update set last_value = s.last_value + 1
  returning s.last_value into v_next;
  return v_next;
end $$;

alter table public.staff_devices drop constraint if exists staff_devices_kind_check;
alter table public.staff_devices add constraint staff_devices_kind_check check (kind in ('personal','shared','dealer'));
alter table public.staff_devices drop constraint if exists staff_devices_dealer_owner_check;
alter table public.staff_devices add constraint staff_devices_dealer_owner_check check (kind <> 'dealer' or profile_id is not null);
-- One live dealer device per dealer login, structurally.
create unique index if not exists staff_devices_one_dealer on public.staff_devices(profile_id)
  where kind = 'dealer' and revoked_at is null;

-- ---------------------------------------------------------------------
-- 4. The device lock for dealers: always on
-- ---------------------------------------------------------------------
create or replace function app.is_dealer_uid() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role::text in ('dealer_owner','dealer_staff'))
$$;

-- A registered session passes. An unregistered one passes only for a non-dealer while the staff lock is not enforced.
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
      or (app.device_lock_mode() <> 'enforce' and not app.is_dealer_uid())
$$;

-- Staff: their own device, a shared tablet, or the lock switched off for them. Dealers: their own dealer device only.
create or replace function app.session_bound(p_session uuid, p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.auth_device_sessions s
      left join public.staff_devices d on d.id = s.device_id
     where s.session_id = p_session and s.profile_id = p_profile
       and case
             when exists (select 1 from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff'))
               then coalesce(d.kind = 'dealer' and d.revoked_at is null and d.profile_id = p_profile, false)
             else
               exists (select 1 from public.staff_device_settings t where t.profile_id = p_profile and not t.lock_enabled)
               or coalesce(d.id is not null and d.revoked_at is null and (d.kind = 'shared' or d.profile_id = p_profile), false)
           end
  )
$$;

-- 029 body plus the dealer branch: whatever the staff mode, no per-person switch, never a shared tablet.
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

  if app.is_dealer_uid() then
    if v_found and v_row.device_id is not null and v_row.revoked_at is null and v_row.key_hash = p_key_hash
       and v_row.kind = 'dealer' and v_row.owner_id = v_uid then
      return 'ok';
    end if;
    return 'blocked';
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

-- 029 body plus: the organisation itself must be ACTIVE.
create or replace function app.dealer_org_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.dealer_org_id
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
     and p.role::text in ('dealer_owner','dealer_staff')
     and o.status = 'ACTIVE'
     and app.session_ok()
$$;

-- ---------------------------------------------------------------------
-- 5. Who may approve dealers, and who may be a dealer's INDFURN salesperson
-- ---------------------------------------------------------------------
create or replace function app.can_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.role()::text = 'super_admin'
    or (app.role()::text = 'manager' and app.has_permission('manage_customers')),
    false)
$$;

create or replace function app.is_dealer_salesperson(p_profile uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.is_active and p.approval_status = 'APPROVED'
       and p.role::text in ('super_admin','manager','sales_staff')
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb
  )
$$;

-- ---------------------------------------------------------------------
-- 6. Profile write guard: the 016 body plus two narrow dealer paths. Both work only while a function below has named
--    its one target in app.dealer_target (a client cannot set it, and no policy lets a dealer or a manager update a
--    dealer's row directly).
-- ---------------------------------------------------------------------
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
  if tg_op = 'UPDATE' and old.id = v_uid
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

  -- 030: a dealer approval (admin_decide_dealer) or a dealer accepting the terms (dealer_accept_terms).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    if (to_jsonb(new) - array['approval_status','updated_at']) = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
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
-- 7. Invites and registration
-- ---------------------------------------------------------------------
-- OWNER = a new firm (anyone with manage_customers). REINSTALL = the same login on a new or re-installed phone
-- (approvers). STAFF (a dealer's own team) arrives in Batch 2. The server mints the code and token and passes hashes.
create or replace function public.create_dealer_invite(
  p_kind text, p_code_hash text, p_token_hash text,
  p_firm text default null, p_name text default null, p_mobile text default null,
  p_brands text[] default null, p_customer uuid default null, p_profile uuid default null, p_hours int default 4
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
                                     suggested_brands, customer_id, expires_at, created_by)
  values (p_code_hash, p_token_hash, p_kind, v_org, v_profile, v_firm, v_name, v_mobile,
          v_brands, case when p_kind = 'OWNER' then p_customer end, now() + make_interval(hours => p_hours), v_uid)
  returning expires_at into v_expires;
  return v_expires;
end $$;

-- Service role only. Checks the token and mobile under a row lock and counts a wrong try; five burn the invite.
-- Never raises for a wrong try (that would roll the count back).
create or replace function public.dealer_invite_check(p_code_hash text, p_token_hash text, p_mobile text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.dealer_invites%rowtype;
begin
  select * into v from public.dealer_invites i where i.code_hash = p_code_hash for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v.failed_attempts >= 5 then
    return jsonb_build_object('status', 'locked');
  end if;
  if v.used_at is not null or v.revoked_at is not null then
    return jsonb_build_object('status', 'used');
  end if;
  if v.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if v.token_hash is distinct from p_token_hash or v.mobile is distinct from p_mobile then
    update public.dealer_invites set failed_attempts = failed_attempts + 1 where id = v.id;
    return jsonb_build_object('status', case when v.failed_attempts + 1 >= 5 then 'locked' else 'wrong' end,
                              'left', greatest(4 - v.failed_attempts, 0));
  end if;
  return jsonb_build_object('status', 'ok', 'id', v.id, 'kind', v.kind, 'profile_id', v.profile_id,
                            'firm_name', v.firm_name, 'contact_name', v.contact_name);
end $$;

-- Service role only. Reserved before the Auth user is made (its sign-in address carries the code). Gaps are fine.
create or replace function public.dealer_reserve_code() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  loop
    v_code := 'DL' || (1000 + app.next_internal_number('DL', 0))::text;
    exit when not exists (select 1 from public.profiles p where p.employee_code = v_code)
          and not exists (select 1 from public.dealer_orgs o where o.dealer_code = v_code);
  end loop;
  return v_code;
end $$;

-- Service role only (public, not app: the Data API cannot call the app schema). Burns the invite, creates or re-opens
-- the login and binds the registering phone, in one transaction.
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
    if exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                where p.phone = v.mobile and p.role::text in ('dealer_owner','dealer_staff') and o.status <> 'REVOKED') then
      raise exception 'This mobile number already has a dealer account' using errcode = 'P0001';
    end if;
    select c.assigned_salesman_id into v_sales from public.customers c where c.id = v.customer_id;
    if not app.is_dealer_salesperson(v_sales) then
      v_sales := case when app.is_dealer_salesperson(v.created_by) then v.created_by end;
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
  elsif v.kind = 'REINSTALL' then
    select p.id, p.dealer_org_id, p.employee_code, o.status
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
-- 8. Approver controls (owner, or a manager with customers)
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
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1)
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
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

-- Approve or reject a PENDING registration. Rejection ends access at once.
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_brands public.brand_pool[];
  v_person uuid;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status into v_status from public.dealer_orgs o where o.id = p_org for update;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if not app.is_dealer_salesperson(p_salesperson) then
      raise exception 'Choose an INDFURN salesperson' using errcode = '22023';
    end if;
    if p_seats is null or p_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = p_salesperson, max_sub_users = p_seats,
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

-- Suspend, resume or revoke. Suspending or revoking deletes EVERY session of the firm's logins (owner and staff), so the
-- next request of each of them reads nothing.
create or replace function public.admin_set_dealer_status(p_org uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  select o.status into v_status from public.dealer_orgs o where o.id = p_org for update;
  if p_status is null or not (
       (v_status = 'ACTIVE' and p_status in ('SUSPENDED','REVOKED'))
    or (v_status = 'SUSPENDED' and p_status in ('ACTIVE','REVOKED'))) then
    raise exception 'That change is not possible for this dealer' using errcode = 'P0001';
  end if;
  update public.dealer_orgs set status = p_status, status_changed_at = now() where id = p_org;

  if p_status <> 'ACTIVE' then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
  end if;
  if p_status = 'REVOKED' then
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
    update public.dealer_invites set revoked_at = now()
     where dealer_org_id = p_org and used_at is null and revoked_at is null;
  end if;
end $$;

-- Unbinds the phone and ends its sessions. The dealer then needs a re-install code.
create or replace function public.admin_reset_dealer_device(p_profile uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff')) then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  update public.staff_devices set revoked_at = now()
   where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
end $$;

-- ---------------------------------------------------------------------
-- 9. The signed-in dealer
-- ---------------------------------------------------------------------
create or replace function public.dealer_accept_terms(p_version int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or app.dealer_org_id() is null then
    raise exception 'Sign in again' using errcode = '42501';
  end if;
  if p_version is null or p_version not between 1 and 1000 then
    raise exception 'Unknown terms' using errcode = '22023';
  end if;
  perform set_config('app.dealer_target', v_uid::text, true);
  update public.profiles
     set terms_version = p_version, terms_accepted_at = now(), activated_at = coalesce(activated_at, now())
   where id = v_uid;
  perform set_config('app.dealer_target', '', true);
end $$;

-- The only thing a dealer reads about their own firm: no markup, no internal ids. Null unless the firm is ACTIVE.
create or replace function public.my_dealer_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'me', jsonb_build_object('code', me.employee_code, 'full_name', me.full_name, 'mobile', me.phone, 'role', me.role,
                                    'terms_version', me.terms_version, 'terms_accepted_at', me.terms_accepted_at,
                                    'activated_at', me.activated_at),
           'org', jsonb_build_object('dealer_code', o.dealer_code, 'firm', o.shop_name,
                                     'allowed_brands', to_jsonb(o.allowed_brands), 'max_sub_users', o.max_sub_users),
           'salesperson', (select jsonb_build_object('name', s.full_name, 'phone', s.phone)
                             from public.profiles s where s.id = o.salesperson_id and s.is_active))
    from public.profiles me
    join public.dealer_orgs o on o.id = me.dealer_org_id
   where me.id = auth.uid() and o.id = app.dealer_org_id()
$$;
-- <<< 030:schema

-- >>> 030:access
-- ---------------------------------------------------------------------
-- Placeholder leaks from 001 / 002, closed
-- ---------------------------------------------------------------------
-- Returned raw dp_price to every dealer owner, and a marked-up price computed from it.
drop view if exists public.products_dealer;
-- Let a dealer owner rewrite their own firm's row (brand pool, markup). All dealer writes are functions now.
drop policy if exists dealer_orgs_owner_update on public.dealer_orgs;
-- Replaced by my_dealer_context(), which returns only safe fields.
drop policy if exists dealer_orgs_member_select on public.dealer_orgs;
-- Let a dealer list and sign every brand's photos through the Storage API. Dealer photos are signed on the server.
drop policy if exists "product images: internal read" on storage.objects;
create policy "product images: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and (select app.is_internal()));

alter table public.dealer_invites enable row level security;
revoke all on public.dealer_invites from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_invites to service_role;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function app.next_internal_number(text, int) from authenticated;

revoke all on function public.my_device_status(text) from public, anon;
grant execute on function public.my_device_status(text) to authenticated;

-- Registration happens before anyone is signed in: the app server only.
revoke all on function public.dealer_invite_check(text, text, text) from public, anon, authenticated;
grant execute on function public.dealer_invite_check(text, text, text) to service_role;
revoke all on function public.dealer_reserve_code() from public, anon, authenticated;
grant execute on function public.dealer_reserve_code() to service_role;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;

revoke all on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int) from public, anon;
grant execute on function public.create_dealer_invite(text, text, text, text, text, text, text[], uuid, uuid, int) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int) to authenticated;
revoke all on function public.admin_set_dealer_status(uuid, text) from public, anon;
grant execute on function public.admin_set_dealer_status(uuid, text) to authenticated;
revoke all on function public.admin_reset_dealer_device(uuid) from public, anon;
grant execute on function public.admin_reset_dealer_device(uuid) to authenticated;
revoke all on function public.dealer_accept_terms(int) from public, anon;
grant execute on function public.dealer_accept_terms(int) to authenticated;
revoke all on function public.my_dealer_context() from public, anon;
grant execute on function public.my_dealer_context() to authenticated;
-- <<< 030:access

select 'migration 030 applied' as status,
       (select pg_get_constraintdef(oid) like '%dealer%' from pg_constraint where conname = 'staff_devices_kind_check') as device_kind_has_dealer_expect_true,
       (select count(*) from pg_views where schemaname = 'public' and viewname = 'products_dealer') as products_dealer_expect_0,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_orgs'
         and policyname in ('dealer_orgs_owner_update','dealer_orgs_member_select')) as dealer_org_policies_expect_0,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
         and policyname = 'product images: internal read' and qual like '%dealer_org_id%') as dealer_photo_read_expect_0,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_invites') as invite_policies_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname in ('role','has_permission','dealer_org_id') and p.prosrc like '%session_ok%') as guarded_roots_expect_3,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = 'session_ok' and p.prosrc like '%is_dealer_uid%') as dealer_always_locked_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('register_dealer_from_invite','dealer_invite_check','dealer_reserve_code')
           and has_function_privilege('authenticated', p.oid, 'execute')) as server_only_functions_callable_expect_0;
