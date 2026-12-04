-- =====================================================================
-- INDFURN Smart Catalogue — 014_public_staff_card.sql
-- Idempotent. Safe to re-run after 001-013. 001/002 carry the same `>>> 014:` blocks verbatim.
--   * profiles: id_card_token (random, unguessable), avatar_path, show_phone_on_card (off by default).
--   * Bucket staff-avatars (private): internal staff read; the owner or the person's direct manager writes.
--   * get_public_staff_card(token): the ONE thing anon may call. Returns only what is printed on a public ID card.
-- =====================================================================

-- >>> 014:schema
alter table public.profiles add column if not exists id_card_token text not null default encode(extensions.gen_random_bytes(24), 'hex');
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists show_phone_on_card boolean not null default false;
create unique index if not exists profiles_id_card_token_key on public.profiles (id_card_token);
alter table public.profiles drop constraint if exists profiles_id_card_token_format;
alter table public.profiles add constraint profiles_id_card_token_format check (id_card_token ~ '^([0-9a-f]{24}){1,2}$');  -- 015 tightens this to 48

-- The token is chosen by the database only (a signed-in caller can neither pick nor change it), and a portrait must sit in
-- that person's own folder, so a card can never be pointed at another object.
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
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_card_fields on public.profiles;
create trigger profiles_guard_card_fields before insert or update on public.profiles
  for each row execute function app.guard_card_fields();
-- <<< 014:schema

-- >>> 014:access
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('staff-avatars', 'staff-avatars', false, 512000, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Objects are <profile id>/<file>. Writing needs the owner, or a manage_team manager whose direct report that folder is.
create or replace function app.can_manage_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id::text = p_folder
       and (app.role()::text = 'super_admin'
            or (p.manager_id = auth.uid() and app.has_permission('manage_team') and app.is_team_role(p.role::text)))
  )
$$;

drop policy if exists "staff avatars: internal read" on storage.objects;
create policy "staff avatars: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'staff-avatars' and (select app.is_internal()));
drop policy if exists "staff avatars: leader insert" on storage.objects;
create policy "staff avatars: leader insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: leader update" on storage.objects;
create policy "staff avatars: leader update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: leader delete" on storage.objects;
create policy "staff avatars: leader delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_manage_avatar((storage.foldername(name))[1]));

-- Public ID card check. Exact token only; the owner and unknown tokens give no row; a switched-off or unapproved person
-- gives the status alone, so a card is revoked the moment the account is.
create or replace function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         case when l.live then p.employee_code end,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         case when l.live then p.organisation end,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 014:access
