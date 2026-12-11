-- =====================================================================
-- INDFURN Smart Catalogue: 038_dealer_branding_and_staff_approval.sql (2026-12-11)
-- Idempotent. Run after 037, as one query, BEFORE deploying the app that goes with it.
-- Run 038 again after re-running ANY of 014 to 031: they bring back the older staff-avatars read rule, the older
-- my_dealer_context / dealer_list_team, and the dealer_decide_staff that let a firm approve its own team.
--
--   * A dealer firm gets a logo, city and address. INDFURN media people (and the owner) set them; nothing else about the
--     firm is theirs: no price, price policy, status, brand, mobile or contact.
--   * A firm's team logins may have a photo, uploaded by the firm's own login or by that person.
--   * Team logins are approved by INDFURN (the owner, or a manager with customers), no longer by the firm's owner.
--   * Files live in the private staff-avatars bucket (500 KB):
--       dealer-logos/<firm id>/<file>                       written by media people and the owner, read by that firm
--       dealer-staff-avatars/<firm id>/<profile id>/<file>  written and read by that firm only
-- 001/002 carry `>>> 038:schema` and `>>> 038:access` verbatim.
-- =====================================================================

-- >>> 038:schema
-- ---------------------------------------------------------------------
-- 1. Firm branding, and the team photos table (RLS on and NO policies: only the functions below read or write it).
-- ---------------------------------------------------------------------
alter table public.dealer_orgs add column if not exists logo_path text;
alter table public.dealer_orgs add column if not exists city      text;
alter table public.dealer_orgs add column if not exists address   text;

alter table public.dealer_orgs drop constraint if exists dealer_orgs_branding_check;
alter table public.dealer_orgs add constraint dealer_orgs_branding_check check (
  (logo_path is null or starts_with(logo_path, 'dealer-logos/' || id::text || '/'))
  and (city is null or length(city) <= 80)
  and (address is null or length(address) <= 300)
);

create table if not exists public.dealer_staff_photos (
  profile_id    uuid primary key references public.profiles(id) on delete cascade,
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  avatar_path   text,
  updated_at    timestamptz not null default now()
);
create index if not exists dealer_staff_photos_org_idx on public.dealer_staff_photos(dealer_org_id);

-- ---------------------------------------------------------------------
-- 2. Who may do what with these files
-- ---------------------------------------------------------------------
-- Media rights (which manage_products includes) or the owner. Never a dealer.
create or replace function app.can_brand_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_internal() and (app.is_admin() or app.can_manage_media()), false)
$$;

-- The second folder of a logo path must be a firm that is open for branding.
create or replace function app.dealer_logo_folder(p_org text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_orgs o
                  where o.id::text = p_org and o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED'))
$$;

-- A team photo: the signed-in firm's own folder, for one of its team logins, by the firm's login or that person.
-- app.dealer_org_id() is null without a registered session, an approved login and an ACTIVE firm.
create or replace function app.can_edit_dealer_photo(p_org text, p_profile text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_org = app.dealer_org_id()::text
    and (app.role()::text = 'dealer_owner' or p_profile = (select auth.uid())::text)
    and exists (select 1 from public.profiles p
                 where p.id::text = p_profile and p.dealer_org_id::text = p_org
                   and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED'),
    false)
$$;

-- ---------------------------------------------------------------------
-- 3. Dealer logos for INDFURN media people
-- ---------------------------------------------------------------------
-- Branding fields only. Add nothing here without checking that Digital Marketing may see it.
create or replace function public.marketing_list_dealer_firms() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_brand_dealers() then
    raise exception 'You cannot manage dealer logos' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'dealer_code', o.dealer_code, 'name', o.shop_name, 'city', o.city, 'address', o.address,
             'logo_path', o.logo_path, 'status', o.status, 'allowed_brands', to_jsonb(o.allowed_brands),
             'created_at', o.created_at) order by o.shop_name), '[]'::jsonb)
      from public.dealer_orgs o
     where o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED'));
end $$;

-- Writes logo_path, city and address, nothing else. Returns the logo it replaced, so the app can delete that file.
create or replace function public.marketing_update_dealer_branding(
  p_org_id uuid, p_logo_path text, p_city text, p_address text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old     text;
  v_city    text := nullif(btrim(coalesce(p_city, '')), '');
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
begin
  if not app.can_brand_dealers() then
    raise exception 'You cannot manage dealer logos' using errcode = '42501';
  end if;
  select o.logo_path into v_old from public.dealer_orgs o
   where o.id = p_org_id and o.dealer_code is not null and o.status in ('ACTIVE','SUSPENDED') for update;
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  if p_logo_path is not null and p_logo_path !~ ('^dealer-logos/' || p_org_id::text || '/[0-9A-Za-z_-]+\.(webp|jpg|png)$') then
    raise exception 'That logo file is not valid' using errcode = '22023';
  end if;
  if length(v_city) > 80 or length(v_address) > 300 then
    raise exception 'Use at most 80 characters for the city and 300 for the address' using errcode = '22023';
  end if;
  update public.dealer_orgs set logo_path = p_logo_path, city = v_city, address = v_address where id = p_org_id;
  return v_old;
end $$;

-- ---------------------------------------------------------------------
-- 4. Team photos, by the firm itself. Returns the photo it replaced.
-- ---------------------------------------------------------------------
create or replace function public.dealer_update_staff_avatar(p_profile_id uuid, p_avatar_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := app.dealer_org_id();
  v_old text;
begin
  if v_org is null or not app.can_edit_dealer_photo(v_org::text, p_profile_id::text) then
    raise exception 'You cannot change that photo' using errcode = '42501';
  end if;
  if p_avatar_path is not null and p_avatar_path !~
       ('^dealer-staff-avatars/' || v_org::text || '/' || p_profile_id::text || '/[0-9A-Za-z_-]+\.(webp|jpg|png)$') then
    raise exception 'That photo is not valid' using errcode = '22023';
  end if;
  select s.avatar_path into v_old from public.dealer_staff_photos s where s.profile_id = p_profile_id for update;
  insert into public.dealer_staff_photos (profile_id, dealer_org_id, avatar_path, updated_at)
  values (p_profile_id, v_org, p_avatar_path, now())
  on conflict (profile_id) do update
     set avatar_path = excluded.avatar_path, dealer_org_id = excluded.dealer_org_id, updated_at = now();
  return v_old;
end $$;

-- ---------------------------------------------------------------------
-- 5. Team logins are approved by INDFURN
-- ---------------------------------------------------------------------
-- Kept so an older app gets words, not "function not found". Nobody can approve through it.
create or replace function public.dealer_decide_staff(p_profile uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Dealer staff approvals are handled by INDFURN' using errcode = '42501';
end $$;

create or replace function public.admin_decide_dealer_staff(p_profile_id uuid, p_decision text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_status text;
  v_seats  int;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('APPROVE','REJECT') then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select p.dealer_org_id into v_org from public.profiles p
   where p.id = p_profile_id and p.role::text = 'dealer_staff';
  if v_org is null then
    raise exception 'Unknown dealer login' using errcode = '22023';
  end if;
  -- The firm row is the lock the other seat checks take, so two approvals cannot both use the last seat.
  select o.status, o.max_sub_users into v_status, v_seats from public.dealer_orgs o where o.id = v_org for update;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id and p.approval_status::text = 'PENDING') then
    raise exception 'That request has already been decided' using errcode = 'P0001';
  end if;
  if p_decision = 'APPROVE' then
    if v_status is distinct from 'ACTIVE' then
      raise exception 'Resume this firm before approving its team' using errcode = 'P0001';
    end if;
    if app.dealer_seats_used(v_org, p_profile_id) >= v_seats then
      raise exception 'This dealer has no free team login' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('app.dealer_target', p_profile_id::text, true);
  if p_decision = 'APPROVE' then
    update public.profiles set approval_status = 'APPROVED', is_active = true, dealer_blocked = false where id = p_profile_id;
  else
    update public.profiles set approval_status = 'REJECTED', is_active = false where id = p_profile_id;
  end if;
  perform set_config('app.dealer_target', '', true);

  if p_decision = 'APPROVE' then
    -- No prices until the firm's login chooses otherwise; a choice it already made stays (still capped by the firm's own).
    insert into public.dealer_pricing (dealer_org_id, profile_id, policy, updated_by)
    values (v_org, p_profile_id, 'NO_PRICE', auth.uid())
    on conflict (profile_id) where profile_id is not null do nothing;
  else
    delete from public.auth_device_sessions s where s.profile_id = p_profile_id;
    update public.staff_devices set revoked_at = now()
     where profile_id = p_profile_id and kind = 'dealer' and revoked_at is null;
    update public.dealer_invites set revoked_at = now()
     where profile_id = p_profile_id and used_at is null and revoked_at is null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. The two dealer reads, now with the logo and photos. Bodies as in 030 / 031 otherwise.
-- ---------------------------------------------------------------------
-- avatar_url, firm_logo_path and avatar_path are Storage paths, signed by the app with the dealer's own session.
-- photo_folder is where that person's photo goes.
create or replace function public.my_dealer_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'me', jsonb_build_object('code', me.employee_code, 'full_name', me.full_name, 'mobile', me.phone, 'role', me.role,
                                    'terms_version', me.terms_version, 'terms_accepted_at', me.terms_accepted_at,
                                    'activated_at', me.activated_at,
                                    'avatar_url', (select s.avatar_path from public.dealer_staff_photos s where s.profile_id = me.id),
                                    'photo_folder', 'dealer-staff-avatars/' || o.id::text || '/' || me.id::text),
           'org', jsonb_build_object('dealer_code', o.dealer_code, 'firm', o.shop_name,
                                     'allowed_brands', to_jsonb(o.allowed_brands), 'max_sub_users', o.max_sub_users,
                                     'firm_logo_path', o.logo_path, 'firm_city', o.city, 'firm_address', o.address),
           'salesperson', (select jsonb_build_object('name', s.full_name, 'phone', s.phone)
                             from public.profiles s where s.id = o.salesperson_id and s.is_active))
    from public.profiles me
    join public.dealer_orgs o on o.id = me.dealer_org_id
   where me.id = auth.uid() and o.id = app.dealer_org_id()
$$;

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
               'avatar_path', (select f.avatar_path from public.dealer_staff_photos f where f.profile_id = p.id),
               'photo_folder', 'dealer-staff-avatars/' || v_org::text || '/' || p.id::text,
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
-- <<< 038:schema

-- >>> 038:access
-- ---------------------------------------------------------------------
-- Closed table
-- ---------------------------------------------------------------------
alter table public.dealer_staff_photos enable row level security;
revoke all on public.dealer_staff_photos from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_staff_photos to service_role;

-- ---------------------------------------------------------------------
-- Storage (bucket staff-avatars). A dealer can never write or delete under dealer-logos/.
-- ---------------------------------------------------------------------
-- 014's rule plus: a dealer team's personal photos are the firm's, not for INDFURN staff.
drop policy if exists "staff avatars: internal read" on storage.objects;
create policy "staff avatars: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'staff-avatars' and (select app.is_internal())
         and (storage.foldername(name))[1] is distinct from 'dealer-staff-avatars');

drop policy if exists "dealer logos: brand insert" on storage.objects;
create policy "dealer logos: brand insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos'
    and (select app.can_brand_dealers()) and app.dealer_logo_folder((storage.foldername(name))[2])
  );
drop policy if exists "dealer logos: brand delete" on storage.objects;
create policy "dealer logos: brand delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos' and (select app.can_brand_dealers()));
drop policy if exists "dealer logos: own firm read" on storage.objects;
create policy "dealer logos: own firm read" on storage.objects for select to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-logos'
    and (storage.foldername(name))[2] = (select app.dealer_org_id())::text
  );

drop policy if exists "dealer photos: own firm read" on storage.objects;
create policy "dealer photos: own firm read" on storage.objects for select to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );
drop policy if exists "dealer photos: own firm insert" on storage.objects;
create policy "dealer photos: own firm insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );
drop policy if exists "dealer photos: own firm delete" on storage.objects;
create policy "dealer photos: own firm delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = 'dealer-staff-avatars'
    and app.can_edit_dealer_photo((storage.foldername(name))[2], (storage.foldername(name))[3])
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.can_brand_dealers() from public, anon;
grant execute on function app.can_brand_dealers() to authenticated, service_role;
revoke all on function app.dealer_logo_folder(text) from public, anon;
grant execute on function app.dealer_logo_folder(text) to authenticated, service_role;
revoke all on function app.can_edit_dealer_photo(text, text) from public, anon;
grant execute on function app.can_edit_dealer_photo(text, text) to authenticated, service_role;

revoke all on function public.marketing_list_dealer_firms() from public, anon;
grant execute on function public.marketing_list_dealer_firms() to authenticated;
revoke all on function public.marketing_update_dealer_branding(uuid, text, text, text) from public, anon;
grant execute on function public.marketing_update_dealer_branding(uuid, text, text, text) to authenticated;
revoke all on function public.dealer_update_staff_avatar(uuid, text) from public, anon;
grant execute on function public.dealer_update_staff_avatar(uuid, text) to authenticated;
revoke all on function public.admin_decide_dealer_staff(uuid, text) from public, anon;
grant execute on function public.admin_decide_dealer_staff(uuid, text) to authenticated;
revoke all on function public.dealer_decide_staff(uuid, boolean) from public, anon;
grant execute on function public.dealer_decide_staff(uuid, boolean) to authenticated;
revoke all on function public.my_dealer_context() from public, anon;
grant execute on function public.my_dealer_context() to authenticated;
revoke all on function public.dealer_list_team() from public, anon;
grant execute on function public.dealer_list_team() to authenticated;
-- <<< 038:access

select 'migration 038 applied' as status,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_orgs' and column_name in ('logo_path','city','address')) as firm_columns_expect_3,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_staff_photos') as photo_table_policies_expect_0,
       has_table_privilege('authenticated', 'public.dealer_staff_photos', 'select') as authenticated_reads_photo_table_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('marketing_list_dealer_firms','marketing_update_dealer_branding',
               'dealer_update_staff_avatar','admin_decide_dealer_staff')) as new_functions_expect_4,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'dealer_decide_staff' and p.prosrc like '%handled by INDFURN%') as firm_cannot_approve_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('my_dealer_context','dealer_list_team') and p.prosrc like '%dealer_staff_photos%') as dealer_reads_updated_expect_2,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
         and (policyname like 'dealer logos:%' or policyname like 'dealer photos:%')) as dealer_file_policies_expect_6,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_orgs'
         and policyname in ('dealer_orgs_owner_update','dealer_orgs_member_select')) as dealer_org_policies_expect_0;
