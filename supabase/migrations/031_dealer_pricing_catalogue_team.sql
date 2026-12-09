-- =====================================================================
-- INDFURN Smart Catalogue — 031_dealer_pricing_catalogue_team.sql (Phase 2, Batch 2)
-- Idempotent. Run after 030, as one query. 001/002 carry `>>> 031:schema` and `>>> 031:access` verbatim.
-- Run it again after re-running ANY earlier migration: 030 brings back the older profile guard, registration and
-- dealer list; 002 to 028 bring back the dealer_rules_owner_select policy.
--
--   * Dealer price policies in a CLOSED table: no dealer can read a policy row, a markup or a dealer price rule.
--   * Dealer catalogue = two views that carry only a display price (never dp / mrp / markup / delta columns).
--   * Dealer sub-team (seats, invites, approval, price option, deactivate, phone reset).
-- =====================================================================

-- >>> 031:schema
-- ---------------------------------------------------------------------
-- 1. Pricing: one row for the firm (profile_id null) and one per team login. RLS on and NO policies.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_pricing (
  id            uuid primary key default gen_random_uuid(),
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  profile_id    uuid references public.profiles(id) on delete cascade,
  policy        text not null default 'NO_PRICE' check (policy in ('NO_PRICE','SRP','DP','MARKUP')),
  markup_pct    numeric(6,2) check (markup_pct is null or markup_pct between 1 and 500),
  updated_by    uuid references public.profiles(id) on delete set null,
  updated_at    timestamptz not null default now(),
  constraint dealer_pricing_markup_check check ((policy = 'MARKUP') = (markup_pct is not null))
);
create unique index if not exists dealer_pricing_one_firm on public.dealer_pricing(dealer_org_id) where profile_id is null;
create unique index if not exists dealer_pricing_one_person on public.dealer_pricing(profile_id) where profile_id is not null;
create index if not exists dealer_pricing_org_idx on public.dealer_pricing(dealer_org_id);
create index if not exists dealer_pricing_updated_by_idx on public.dealer_pricing(updated_by);

-- Set only by INDFURN: a login it switched off cannot be switched on again by the dealer.
alter table public.profiles add column if not exists dealer_blocked boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. The price rule
-- ---------------------------------------------------------------------
-- A team login is never shown more than the firm's own login.
create or replace function app.dealer_staff_options(p_firm text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_firm
    when 'SRP'    then array['NO_PRICE','SRP']
    when 'DP'     then array['NO_PRICE','SRP','DP','MARKUP']
    when 'MARKUP' then array['NO_PRICE','SRP','MARKUP']
    else array['NO_PRICE']
  end
$$;

-- No row unless the caller is a usable dealer login of an ACTIVE firm on a registered session. Read only by the two
-- views below (the app schema is not exposed by the Data API). factor multiplies the dealer price for MARKUP.
create or replace function app.dealer_price_rule()
returns table (org_id uuid, brands public.brand_pool[], policy text, factor numeric)
language sql stable security definer set search_path = '' as $$
  select o.id, o.allowed_brands, x.policy,
         case when x.policy = 'MARKUP' then
           (case when f.policy = 'MARKUP' then 1 + f.markup_pct / 100 else 1 end)
           * (case when p.role::text = 'dealer_staff' then 1 + s.markup_pct / 100 else 1 end)
         else 1 end
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
    left join public.dealer_pricing f on f.dealer_org_id = o.id and f.profile_id is null
    left join public.dealer_pricing s on s.dealer_org_id = o.id and s.profile_id = p.id
   cross join lateral (
     select case
       when p.role::text = 'dealer_owner' then coalesce(f.policy, 'NO_PRICE')
       when coalesce(s.policy, 'NO_PRICE') = any(app.dealer_staff_options(coalesce(f.policy, 'NO_PRICE')))
         then coalesce(s.policy, 'NO_PRICE')
       else 'NO_PRICE'
     end as policy
   ) x
   where p.id = auth.uid() and o.id = app.dealer_org_id() and app.session_ok()
$$;

-- ---------------------------------------------------------------------
-- 3. Seats and the firm's own login
-- ---------------------------------------------------------------------
-- The firm a signed-in dealer OWNER may manage, else null.
create or replace function app.owned_dealer_org() returns uuid
language sql stable security definer set search_path = '' as $$
  select app.dealer_org_id() where app.role()::text = 'dealer_owner'
$$;

-- Team logins that hold a seat: switched on and approved or waiting.
create or replace function app.dealer_seats_used(p_org uuid, p_except uuid default null) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.profiles p
   where p.dealer_org_id = p_org and p.role::text = 'dealer_staff' and p.is_active
     and p.approval_status::text in ('APPROVED','PENDING') and p.id is distinct from p_except
$$;

create or replace function app.dealer_mobile_taken(p_mobile text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p join public.dealer_orgs o on o.id = p.dealer_org_id
                  where p.phone = p_mobile and p.role::text in ('dealer_owner','dealer_staff')
                    and p.approval_status::text <> 'REJECTED' and o.status <> 'REVOKED')
$$;

-- ---------------------------------------------------------------------
-- 4. Profile write guard: the 030 body with the dealer path widened to switching a login on and off.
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
-- 5. Registration: the 030 body plus the STAFF invite (a dealer's team login, approved by the dealer).
-- ---------------------------------------------------------------------
-- Service role only. DL1001-S1, -S2 …, reserved before the Auth user is made.
create or replace function public.dealer_reserve_staff_code(p_invite uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_firm text;
  v_next int;
begin
  select o.dealer_code into v_firm
    from public.dealer_invites i
    join public.dealer_orgs o on o.id = i.dealer_org_id
   where i.id = p_invite and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null;
  if v_firm is null then
    raise exception 'That invite can no longer be used' using errcode = 'P0001';
  end if;
  select coalesce(max((substring(p.employee_code from '-S([0-9]+)$'))::int), 0) + 1 into v_next
    from public.profiles p where p.employee_code like v_firm || '-S%';
  if v_next > 99 then
    raise exception 'Your firm has used every team login number. Contact INDFURN' using errcode = 'P0001';
  end if;
  return v_firm || '-S' || v_next::text;
end $$;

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
-- 6. INDFURN controls
-- ---------------------------------------------------------------------
-- The firm's price policy. Approvers (owner, or a manager with customers); dealer price is granted by the owner only.
create or replace function public.admin_set_dealer_pricing(p_org uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_policy is null or p_policy not in ('NO_PRICE','SRP','DP','MARKUP') then
    raise exception 'Choose a price option' using errcode = '22023';
  end if;
  if p_policy = 'DP' and not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can give a dealer the dealer price' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  if not exists (select 1 from public.dealer_orgs o where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED') then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (p_org, null, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (dealer_org_id) where profile_id is null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.admin_decide_seat_request(p_org uuid, p_approve boolean, p_seats int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_requested int;
  v_seats     int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or decline' using errcode = '22023';
  end if;
  select o.seats_requested into v_requested from public.dealer_orgs o where o.id = p_org for update;
  if v_requested is null then
    raise exception 'There is no open seat request for this dealer' using errcode = 'P0001';
  end if;
  v_seats := coalesce(p_seats, v_requested);
  if p_approve and v_seats not between 0 and 20 then
    raise exception 'Team seats are 0 to 20' using errcode = '22023';
  end if;
  update public.dealer_orgs
     set max_sub_users = case when p_approve then v_seats else max_sub_users end,
         seats_requested = null, seats_requested_at = null
   where id = p_org;
end $$;

-- Switch any dealer login off (its sessions end at once) or on again.
create or replace function public.admin_set_dealer_person_active(p_profile uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid;
  v_role  text;
  v_seats int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  select p.dealer_org_id, p.role::text into v_org, v_role
    from public.profiles p where p.id = p_profile and p.role::text in ('dealer_owner','dealer_staff');
  if v_org is null or p_active is null then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  if p_active and v_role = 'dealer_staff' and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'This dealer has no free team login' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  update public.profiles set is_active = p_active, dealer_blocked = not p_active where id = p_profile;
  perform set_config('app.dealer_target', '', true);
  if not p_active then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
  end if;
end $$;

-- 030 body plus pricing, seat requests and the firm's team.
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
               'seats_requested', o.seats_requested,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'pricing', (select jsonb_build_object('policy', r.policy, 'markup_pct', r.markup_pct)
                             from public.dealer_pricing r where r.dealer_org_id = o.id and r.profile_id is null),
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

-- ---------------------------------------------------------------------
-- 7. The dealer's own team (the firm's login only)
-- ---------------------------------------------------------------------
create or replace function public.dealer_list_team() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_options text[];
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  -- Which options may be given, never the firm's own policy row or its markup.
  v_options := app.dealer_staff_options(coalesce(
    (select r.policy from public.dealer_pricing r where r.dealer_org_id = v_org and r.profile_id is null), 'NO_PRICE'));
  return jsonb_build_object(
    'options', to_jsonb(v_options),
    'max_sub_users', (select o.max_sub_users from public.dealer_orgs o where o.id = v_org),
    'seats_used', app.dealer_seats_used(v_org),
    'seats_requested', (select o.seats_requested from public.dealer_orgs o where o.id = v_org),
    'staff', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
               'approval_status', p.approval_status, 'is_active', p.is_active, 'blocked', p.dealer_blocked,
               'activated_at', p.activated_at,
               'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at)
                            from public.staff_devices d
                           where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null),
               'policy', case when s.policy = any(v_options) then s.policy else 'NO_PRICE' end,
               'markup_pct', case when s.policy = any(v_options) then s.markup_pct end
             ) order by p.created_at), '[]'::jsonb)
        from public.profiles p
        left join public.dealer_pricing s on s.profile_id = p.id
       where p.dealer_org_id = v_org and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED'),
    'invites', (
      select coalesce(jsonb_agg(jsonb_build_object('name', i.contact_name, 'mobile', i.mobile, 'expires_at', i.expires_at)
                                order by i.created_at desc), '[]'::jsonb)
        from public.dealer_invites i
       where i.dealer_org_id = v_org and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null
         and i.expires_at > now() and i.failed_attempts < 5)
  );
end $$;

-- Invite one team member. Logins that hold a seat plus open invites must stay below max_sub_users.
create or replace function public.dealer_invite_staff(
  p_code_hash text, p_token_hash text, p_name text, p_mobile text, p_hours int default 4
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_firm    text;
  v_seats   int;
  v_open    int;
  v_name    text := btrim(coalesce(p_name, ''));
  v_mobile  text := btrim(coalesce(p_mobile, ''));
  v_expires timestamptz;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if p_hours is null or p_hours not between 1 and 48 then
    raise exception 'An invite lasts 1 to 48 hours' using errcode = '22023';
  end if;
  if coalesce(p_code_hash, '') !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Bad invite' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 80 then
    raise exception 'Enter their name' using errcode = '22023';
  end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  select o.shop_name, o.max_sub_users into v_firm, v_seats from public.dealer_orgs o where o.id = v_org for update;
  if app.dealer_mobile_taken(v_mobile) then
    raise exception 'This mobile number already has a dealer account' using errcode = '23505';
  end if;

  -- A new invite for the same number replaces the earlier one.
  update public.dealer_invites set revoked_at = now()
   where dealer_org_id = v_org and kind = 'STAFF' and mobile = v_mobile and used_at is null and revoked_at is null;

  select count(*) into v_open from public.dealer_invites i
   where i.dealer_org_id = v_org and i.kind = 'STAFF' and i.used_at is null and i.revoked_at is null
     and i.expires_at > now() and i.failed_attempts < 5;
  if app.dealer_seats_used(v_org) + v_open >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;

  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, firm_name, contact_name, mobile, expires_at, created_by)
  values (p_code_hash, p_token_hash, 'STAFF', v_org, v_firm, v_name, v_mobile, now() + make_interval(hours => p_hours), auth.uid())
  returning expires_at into v_expires;
  return v_expires;
end $$;

create or replace function public.dealer_decide_staff(p_profile uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.owned_dealer_org();
  v_seats int;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
                    and p.approval_status::text = 'PENDING' and not p.dealer_blocked) then
    raise exception 'That request has already been decided' using errcode = 'P0001';
  end if;
  if p_approve and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  if p_approve then
    update public.profiles set approval_status = 'APPROVED' where id = p_profile;
  else
    update public.profiles set approval_status = 'REJECTED', is_active = false where id = p_profile;
  end if;
  perform set_config('app.dealer_target', '', true);
  if not p_approve then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
    update public.staff_devices set revoked_at = now() where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
  end if;
end $$;

-- The price option for one team login. Nothing more revealing than the firm's own can be stored.
create or replace function public.dealer_set_staff_pricing(p_profile uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org  uuid := app.owned_dealer_org();
  v_firm text;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
                    and p.approval_status::text <> 'REJECTED') then
    raise exception 'That is not one of your team logins' using errcode = '42501';
  end if;
  select r.policy into v_firm from public.dealer_pricing r where r.dealer_org_id = v_org and r.profile_id is null;
  if p_policy is null or not (p_policy = any(app.dealer_staff_options(coalesce(v_firm, 'NO_PRICE')))) then
    raise exception 'That price option is not open to your team' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (v_org, p_profile, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (profile_id) where profile_id is not null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Switching a team login off deletes its sessions, so its next request reads nothing.
create or replace function public.dealer_set_staff_active(p_profile uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_seats   int;
  v_blocked boolean;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select o.max_sub_users into v_seats from public.dealer_orgs o where o.id = v_org for update;
  select p.dealer_blocked into v_blocked from public.profiles p
   where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff' and p.approval_status::text = 'APPROVED';
  if v_blocked is null or p_active is null then
    raise exception 'That is not one of your team logins' using errcode = '42501';
  end if;
  if v_blocked then
    raise exception 'INDFURN has switched this login off. Contact your salesperson' using errcode = 'P0001';
  end if;
  if p_active and app.dealer_seats_used(v_org, p_profile) >= v_seats then
    raise exception 'All your team logins are taken. Request more seats' using errcode = 'P0001';
  end if;
  perform set_config('app.dealer_target', p_profile::text, true);
  update public.profiles set is_active = p_active where id = p_profile;
  perform set_config('app.dealer_target', '', true);
  if not p_active then
    delete from public.auth_device_sessions s where s.profile_id = p_profile;
  end if;
end $$;

-- Unbinds a team member's phone. With the two hashes it also opens a re-install invite for that same login.
create or replace function public.dealer_reset_staff_device(
  p_profile uuid, p_code_hash text default null, p_token_hash text default null, p_hours int default 4
) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.owned_dealer_org();
  v_name    text;
  v_mobile  text;
  v_firm    text;
  v_expires timestamptz;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select p.full_name, p.phone, o.shop_name into v_name, v_mobile, v_firm
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = p_profile and p.dealer_org_id = v_org and p.role::text = 'dealer_staff'
     and p.approval_status::text <> 'REJECTED' and p.is_active;
  if v_mobile is null then
    raise exception 'That is not one of your active team logins' using errcode = '42501';
  end if;
  delete from public.auth_device_sessions s where s.profile_id = p_profile;
  update public.staff_devices set revoked_at = now() where profile_id = p_profile and kind = 'dealer' and revoked_at is null;
  if p_code_hash is null then
    return null;
  end if;
  if p_code_hash !~ '^[A-Za-z0-9_-]{43}$' or coalesce(p_token_hash, '') !~ '^[A-Za-z0-9_-]{43}$'
     or p_hours is null or p_hours not between 1 and 48 then
    raise exception 'Bad invite' using errcode = '22023';
  end if;
  update public.dealer_invites set revoked_at = now()
   where mobile = v_mobile and kind = 'REINSTALL' and used_at is null and revoked_at is null;
  insert into public.dealer_invites (code_hash, token_hash, kind, dealer_org_id, profile_id, firm_name, contact_name, mobile, expires_at, created_by)
  values (p_code_hash, p_token_hash, 'REINSTALL', v_org, p_profile, v_firm, v_name, v_mobile, now() + make_interval(hours => p_hours), auth.uid())
  returning expires_at into v_expires;
  return v_expires;
end $$;

create or replace function public.dealer_request_seats(p_seats int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.owned_dealer_org();
  v_max int;
begin
  if v_org is null then
    raise exception 'Only the firm''s own login can manage the team' using errcode = '42501';
  end if;
  select o.max_sub_users into v_max from public.dealer_orgs o where o.id = v_org for update;
  if p_seats is null or p_seats <= v_max or p_seats > 20 then
    raise exception 'Ask for more than you have now, up to 20' using errcode = '22023';
  end if;
  update public.dealer_orgs set seats_requested = p_seats, seats_requested_at = now() where id = v_org;
end $$;
-- <<< 031:schema

-- >>> 031:access
-- ---------------------------------------------------------------------
-- Closed pricing table
-- ---------------------------------------------------------------------
alter table public.dealer_pricing enable row level security;
revoke all on public.dealer_pricing from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_pricing to service_role;

-- A 002 placeholder: it let a dealer owner read custom_markup_override.
drop policy if exists dealer_rules_owner_select on public.dealer_catalogue_rules;

-- ---------------------------------------------------------------------
-- The only product reads a dealer has. The WHERE clause is the access check: usable dealer login, ACTIVE firm,
-- registered session (app.dealer_price_rule), published active product, an assigned brand, not hidden for the firm.
-- price is null for NO_PRICE. No dp, mrp, markup, delta or tax-rate column exists here.
-- ---------------------------------------------------------------------
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

-- Read only: default privileges would otherwise leave write access on a view that bypasses RLS.
revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
revoke all on function app.next_internal_number(text, int) from authenticated;

revoke all on function public.dealer_reserve_staff_code(uuid) from public, anon, authenticated;
grant execute on function public.dealer_reserve_staff_code(uuid) to service_role;
revoke all on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.register_dealer_from_invite(uuid, text, uuid, text, text, text, text, text) to service_role;

revoke all on function public.admin_set_dealer_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.admin_set_dealer_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.admin_decide_seat_request(uuid, boolean, int) from public, anon;
grant execute on function public.admin_decide_seat_request(uuid, boolean, int) to authenticated;
revoke all on function public.admin_set_dealer_person_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_dealer_person_active(uuid, boolean) to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.dealer_list_team() from public, anon;
grant execute on function public.dealer_list_team() to authenticated;
revoke all on function public.dealer_invite_staff(text, text, text, text, int) from public, anon;
grant execute on function public.dealer_invite_staff(text, text, text, text, int) to authenticated;
revoke all on function public.dealer_decide_staff(uuid, boolean) from public, anon;
grant execute on function public.dealer_decide_staff(uuid, boolean) to authenticated;
revoke all on function public.dealer_set_staff_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.dealer_set_staff_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.dealer_set_staff_active(uuid, boolean) from public, anon;
grant execute on function public.dealer_set_staff_active(uuid, boolean) to authenticated;
revoke all on function public.dealer_reset_staff_device(uuid, text, text, int) from public, anon;
grant execute on function public.dealer_reset_staff_device(uuid, text, text, int) to authenticated;
revoke all on function public.dealer_request_seats(int) from public, anon;
grant execute on function public.dealer_request_seats(int) to authenticated;
-- <<< 031:access

select 'migration 031 applied' as status,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_pricing') as pricing_policies_expect_0,
       has_table_privilege('authenticated', 'public.dealer_pricing', 'select') as authenticated_reads_pricing_expect_false,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('dealer_products','dealer_variants')
           and column_name ~ '(dp|mrp|markup|delta|rate)') as hidden_price_columns_expect_0,
       (has_table_privilege('authenticated', 'public.dealer_products', 'update')
         or has_table_privilege('authenticated', 'public.dealer_variants', 'update')
         or has_table_privilege('authenticated', 'public.dealer_products', 'delete')) as dealer_views_writable_expect_false,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_catalogue_rules'
         and policyname = 'dealer_rules_owner_select') as dealer_rule_read_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = 'dealer_price_rule' and p.prosrc like '%session_ok%') as price_rule_locked_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('register_dealer_from_invite','dealer_reserve_staff_code')
           and has_function_privilege('authenticated', p.oid, 'execute')) as server_only_functions_callable_expect_0;
