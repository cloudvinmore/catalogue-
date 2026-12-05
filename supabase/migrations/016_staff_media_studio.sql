-- =====================================================================
-- INDFURN Smart Catalogue — 016_staff_media_studio.sql
-- Idempotent. Run after 015. 001/002 carry the same `>>> 016:` blocks verbatim.
-- If 008, 013 or 015 are ever re-run, run 016 again (they redefine the profile write guard).
--   * Media rights (manage_media / manage_products) and the owner: list non-owner staff, edit six card columns,
--     upload / replace / remove their portraits.
--   * Never: the owner's account, roles, flags, IDs, departments, active state, passwords or card tokens.
-- =====================================================================

-- >>> 016:schema
-- Profile write guard (015 body + the staff media exception)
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

-- Directory for the Staff photos & IDs studio: every internal person except the owner, card fields only.
-- Dropped first: 022 adds a column, and `create or replace` cannot change a return type (re-runs, cloud_setup/03).
drop function if exists public.list_staff_for_media();
create or replace function public.list_staff_for_media()
returns table (id uuid, employee_code text, full_name text, designation text, department text, organisation text, role text,
               is_active boolean, phone text, show_phone_on_card boolean, avatar_path text, id_card_token text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.can_manage_media() or coalesce(app.role()::text = 'super_admin', false))
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.employee_code, p.full_name, p.designation, p.department, p.organisation, p.role::text,
           p.is_active, p.phone, p.show_phone_on_card, p.avatar_path, p.id_card_token
      from public.profiles p
     where p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
     order by p.employee_code;
end $$;

-- The ONLY way media people change somebody else's row: six display columns of one non-owner. Returns the previous
-- photo path so the caller can delete that file.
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
  if auth.uid() is null or not (app.can_manage_media() or coalesce(app.role()::text = 'super_admin', false))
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
-- <<< 016:schema

-- >>> 016:access
-- Media people may write portraits in any non-owner staff folder. The owner's folder stays with the owner (014 / 015).
create or replace function app.can_media_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can_manage_media() and exists (
    select 1 from public.profiles p
     where p.id::text = p_folder and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
  )
$$;

drop policy if exists "staff avatars: media insert" on storage.objects;
create policy "staff avatars: media insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: media update" on storage.objects;
create policy "staff avatars: media update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: media delete" on storage.objects;
create policy "staff avatars: media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_media_avatar((storage.foldername(name))[1]));

revoke all on function app.can_media_avatar(text) from public, anon;
grant execute on function app.can_media_avatar(text) to authenticated, service_role;
revoke all on function public.list_staff_for_media() from public, anon;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.list_staff_for_media() to authenticated;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
-- <<< 016:access
