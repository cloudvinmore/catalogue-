-- =====================================================================
-- INDFURN Smart Catalogue — 023_media_rights_staff_photos.sql
-- Idempotent. Run after 022, as one query. 001/002 carry `>>> 023:schema` and `>>> 023:access` verbatim.
-- If 016 is ever re-run, run 022 then 023 again; after 022, run 023 (they bring back the narrower rule).
-- If 018 is ever re-run, run 021, 022, 023 and 024 again (018 alone also brings back older permission rules).
--
-- Fix: a staff photo that was pending showed for the owner but not for Digital Marketing. 018 tied the staff photo
-- queue to app.is_graphics() = media rights WITHOUT manage_products. A marketing person who also edits the catalogue
-- (Manage products on) therefore got a 0 count, no queue and "You cannot open staff photos".
--   * New rule app.can_work_staff_photos(): the owner, or anyone with media rights (app.can_manage_media():
--     manage_media, or manage_products which includes it). Warehouse and production can hold neither.
--   * The staff-avatars folder rule, list_staff_for_media, update_staff_media_profile and the badge counts use it.
--     Managers without media rights keep the 022 rule (their own direct reports only).
--   * New-staff requests (submit_staff_request, list_active_managers) are unchanged: Graphics and the owner.
-- No price column is read by anything here.
-- =====================================================================

-- >>> 023:schema
-- May see who is waiting for an ID photo and add it: the owner, or anyone with media rights.
create or replace function app.can_work_staff_photos() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.is_admin() or app.can_manage_media(), false)
$$;

-- 022 body; the Graphics branch now follows media rights.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.can_work_staff_photos() and (
        p_folder = 'requests'
        or exists (
          select 1 from public.profiles p
           where p.id::text = p_folder
             and p.role::text <> 'super_admin'
             and app.is_internal_role(p.role::text)
        )
      ))
      or (app.is_manager() and app.has_permission('manage_team') and exists (
        select 1 from public.profiles p
         where p.id::text = p_folder
           and p.manager_id = (select auth.uid())
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text)
      ))
$$;

-- 022 body with the new gate. Dropped first so this file also runs over the 018 return type.
drop function if exists public.list_staff_for_media();
create function public.list_staff_for_media()
returns table (
  id uuid,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  role text,
  is_active boolean,
  phone text,
  show_phone_on_card boolean,
  avatar_path text,
  id_card_token text,
  manager_name text
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id,
           p.employee_code,
           p.full_name,
           p.designation,
           p.department,
           p.organisation,
           p.role::text,
           p.is_active,
           p.phone,
           p.show_phone_on_card,
           p.avatar_path,
           p.id_card_token,
           mgr.full_name::text as manager_name
      from public.profiles p
      left join public.profiles mgr on mgr.id = p.manager_id
     where p.role::text <> 'super_admin'
       and app.is_internal_role(p.role::text)
     order by p.created_at desc, p.employee_code;
end $$;

-- 018 body with the new gate: six card columns of a non-owner person, nothing else.
create or replace function public.update_staff_media_profile(
  p_target_id uuid, p_full_name text, p_designation text, p_organisation text, p_phone text,
  p_show_phone_on_card boolean, p_avatar_path text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old   public.profiles%rowtype;
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
  v_org   text := nullif(btrim(coalesce(p_organisation, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot change staff photos' using errcode = '42501';
  end if;
  select * into v_old from public.profiles p where p.id = p_target_id for update;
  if not found or v_old.role::text = 'super_admin' or not app.is_internal_role(v_old.role::text) then
    raise exception 'That person cannot be changed here' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if length(coalesce(v_desig, '')) > 60 then
    raise exception 'Designation is too long' using errcode = '22023';
  end if;
  -- an older value already on the row may stay as it is; a new one must be valid
  if v_org is distinct from v_old.organisation and v_org is not null and v_org not in ('Indfurn', 'Vinmore') then
    raise exception 'Organisation must be Indfurn or Vinmore' using errcode = '22023';
  end if;
  if v_phone is distinct from v_old.phone and v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_avatar_path is not null and p_avatar_path is distinct from v_old.avatar_path
     and p_avatar_path !~ ('^' || p_target_id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;

  perform set_config('app.staff_media_target', p_target_id::text, true);
  update public.profiles p set
    full_name          = v_name,
    designation        = v_desig,
    organisation       = v_org,
    phone              = v_phone,
    show_phone_on_card = coalesce(p_show_phone_on_card, false),
    avatar_path        = p_avatar_path
   where p.id = p_target_id;
  perform set_config('app.staff_media_target', '', true);
  return v_old.avatar_path;
end $$;

-- 022 body: media and staff-photo numbers for everyone with media rights. A manager who has them counts the team's
-- missing photos inside staffNeedPhoto, so teamStaffNeedPhoto stays 0 for them (nothing is counted twice).
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();
    if v_photos then
      -- sent-back drafts are photo work too
      select count(*) into v_media
        from public.products p
       where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing
        from public.products p
       where p.publish_status = 'PENDING_PRICING';
    end if;

    if app.is_admin() then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify
        from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo
          from public.profiles p
         where p.is_active
           and p.avatar_path is null
           and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo
  );
end $$;
-- <<< 023:schema

-- >>> 023:access
revoke all on function app.can_work_staff_photos() from public, anon;
grant execute on function app.can_work_staff_photos() to authenticated, service_role;
revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;
revoke all on function public.list_staff_for_media() from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 023:access

select 'migration 023 applied' as status,
       (select count(*) from public.profiles p
         where p.is_active and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_media' = 'true'::jsonb) as people_with_media_rights,
       (select count(*) from public.profiles where is_active and avatar_path is null and role::text <> 'super_admin') as active_staff_without_photo;
