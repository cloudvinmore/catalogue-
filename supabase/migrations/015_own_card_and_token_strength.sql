-- =====================================================================
-- INDFURN Smart Catalogue — 015_own_card_and_token_strength.sql
-- Idempotent. Run after 014. 001/002 carry the same `>>> 015:` blocks verbatim.
--   * ID card tokens become 192-bit (48 hex); shorter ones are replaced.
--   * Everyone can change their OWN phone, phone opt-in and photo, and nothing else.
--   * The owner (or a person's direct manager) can replace a card link.
-- =====================================================================

-- >>> 015:schema
-- 192-bit card links. Shorter tokens (an early 014) are replaced, which retires those cards' QR codes.
update public.profiles set id_card_token = encode(extensions.gen_random_bytes(24), 'hex') where length(id_card_token) < 48;
alter table public.profiles alter column id_card_token set default encode(extensions.gen_random_bytes(24), 'hex');
alter table public.profiles drop constraint if exists profiles_id_card_token_format;
alter table public.profiles add constraint profiles_id_card_token_format check (id_card_token ~ '^[0-9a-f]{48}$');

-- Profile write guard (013 body + the own-card-details exception)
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
-- <<< 015:schema

-- >>> 015:access
-- Everyone may keep a photo in their own folder (the 014 leader policies still cover the owner and managers).
drop policy if exists "staff avatars: own insert" on storage.objects;
create policy "staff avatars: own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));
drop policy if exists "staff avatars: own update" on storage.objects;
create policy "staff avatars: own update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()))
  with check (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));
drop policy if exists "staff avatars: own delete" on storage.objects;
create policy "staff avatars: own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and (select app.is_internal()));

-- The ONLY way to change your own row: phone, phone opt-in and photo of auth.uid(). Any other key is refused.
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
     or (p_change - array['phone','show_phone_on_card','avatar_path']) <> '{}'::jsonb then
    raise exception 'Only your phone, photo and card choice can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone              = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    avatar_path        = case when p_change ? 'avatar_path' then p_change->>'avatar_path' else p.avatar_path end,
    -- the owner has no public card
    show_phone_on_card = case when p.role::text = 'super_admin' then false
                              when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                              else p.show_phone_on_card end
   where p.id = v_uid;
end $$;

-- New card link: the old QR stops working at once, the account stays as it is. Owner, or the direct manager.
create or replace function public.rotate_id_card_token(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null or not coalesce(app.can_manage_avatar(p_id::text), false) then
    raise exception 'You cannot renew that card' using errcode = '42501';
  end if;
  update public.profiles set id_card_token = v_token where id = p_id;
  return v_token;
end $$;

revoke all on function public.update_own_card(jsonb) from public, anon;
revoke all on function public.rotate_id_card_token(uuid) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;
grant execute on function public.rotate_id_card_token(uuid) to authenticated;
-- <<< 015:access
