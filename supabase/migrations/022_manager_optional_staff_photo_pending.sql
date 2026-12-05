-- =====================================================================
-- INDFURN Smart Catalogue — 022_manager_optional_staff_photo_pending.sql
-- Idempotent. Run after 021, as one query. 001/002 carry `>>> 022:schema` and `>>> 022:access` verbatim.
--   * Managers may OPTIONALLY upload/update ID photos for their OWN direct reports
--     (manager_id = auth.uid(), never Owner, never other departments).
--   * Regular staff remain strictly blocked from self-uploading photos on /account.
--   * list_staff_for_media() includes reporting manager name for Graphics Pending Queue.
--   * get_pending_verification_counts() includes teamStaffNeedPhoto for Managers so Home,
--     Dock badges, /team, and /pending?tab=waiting highlight pending team photo requests live.
-- =====================================================================

-- >>> 022:schema
-- Folder of staff-avatars a caller may write:
--   1. Owner (super_admin): any folder
--   2. Graphics / Digital Marketing (app.is_graphics()): any non-owner internal profile folder or requests/
--   3. Active Manager: direct reports ONLY (manager_id = auth.uid(), never Owner, never self/other teams)
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.is_graphics() and (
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

-- Card field guard: managers may set avatar_path for direct reports on INSERT or UPDATE; regular staff remain blocked.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;

  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' and new.avatar_path is not null then
      if not (
        app.is_admin()
        or (
          app.is_manager()
          and app.has_permission('manage_team')
          and new.manager_id = auth.uid()
          and app.is_team_role(new.role::text)
        )
      ) then
        raise exception 'ID photos can only be added by your manager, the owner, or the Graphics team' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path then
      if not app.can_edit_avatar(new.id::text) then
        raise exception 'ID photos can only be changed by your manager, the owner, or the Graphics team' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;

-- Recreate list_staff_for_media with reporting manager name for Graphics Staff Photo Queue & Studio.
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
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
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

-- Pending counts: include teamStaffNeedPhoto so Managers immediately see missing ID photo requests on Home, /team, & Dock.
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    if app.is_admin() or app.is_graphics() then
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
      select count(*) into v_team_photo
        from public.profiles p
       where p.is_active
         and p.avatar_path is null
         and p.manager_id = v_uid
         and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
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
-- <<< 022:schema

-- >>> 022:access
-- Reaffirm staff-avatars policies using updated app.can_edit_avatar(folder).
drop policy if exists "staff avatars: editor insert" on storage.objects;
create policy "staff avatars: editor insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

drop policy if exists "staff avatars: editor update" on storage.objects;
create policy "staff avatars: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

drop policy if exists "staff avatars: editor delete" on storage.objects;
create policy "staff avatars: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;

revoke all on function public.list_staff_for_media() from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;

revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 022:access

select 'migration 022 applied' as status,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'staff avatars: editor%') as avatar_policies_expect_3,
       (select count(*) from public.profiles where is_active and avatar_path is null and role::text <> 'super_admin') as active_staff_without_photo;
