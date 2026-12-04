-- =====================================================================
-- INDFURN Smart Catalogue — 017_restrict_avatar_uploads.sql
-- Idempotent. Run after 016, as one query. 001/002 carry the same `>>> 017:` blocks verbatim.
-- If 002, 014, 015 or 016 are ever re-run, run 017 again (they bring back the older write rules).
--   * Profile photos: only the owner, managers (self + direct team) and media rights holders (never the owner's).
--   * Everyone keeps their own phone number and card choice (update_own_card is unchanged).
-- =====================================================================

-- >>> 017:schema
-- Who may add, replace or remove the portrait of the person whose folder this is:
--   the owner (any); media rights (anyone but the owner, themselves included);
--   an active manager for themselves, and (with manage_team) for a direct report.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or exists (
    select 1 from public.profiles p
     where p.id::text = p_folder
       and (
         (app.can_manage_media() and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
         or (app.is_manager() and (
               p.id = (select auth.uid())
               or (p.manager_id = (select auth.uid()) and app.has_permission('manage_team') and app.is_team_role(p.role::text))
         ))
       )
  )
$$;
revoke all on function app.can_edit_avatar(text) from public, anon;
grant execute on function app.can_edit_avatar(text) to authenticated, service_role;

-- 014 body + the photo rule. A trigger covers every way in: update_own_card, update_staff_media_profile and direct updates.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Direct writes by a signed-in caller. rotate_id_card_token (015) runs as its definer and may replace the token.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;
  -- 017: checked by the signed-in person (auth.uid survives SECURITY DEFINER); SQL editor and service role pass.
  if tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path
     and auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role'
     and not app.can_edit_avatar(new.id::text) then
    raise exception 'Profile photos are updated by your manager or the digital marketing team' using errcode = '42501';
  end if;
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;
-- <<< 017:schema

-- >>> 017:access
-- One write rule for staff-avatars. Replaces the 014 (leader), 015 (own folder) and 016 (media) write policies.
-- Reading stays as in 014 (every internal person).
drop policy if exists "staff avatars: leader insert" on storage.objects;
drop policy if exists "staff avatars: leader update" on storage.objects;
drop policy if exists "staff avatars: leader delete" on storage.objects;
drop policy if exists "staff avatars: own insert" on storage.objects;
drop policy if exists "staff avatars: own update" on storage.objects;
drop policy if exists "staff avatars: own delete" on storage.objects;
drop policy if exists "staff avatars: media insert" on storage.objects;
drop policy if exists "staff avatars: media update" on storage.objects;
drop policy if exists "staff avatars: media delete" on storage.objects;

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
-- <<< 017:access
