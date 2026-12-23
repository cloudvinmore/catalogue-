-- =====================================================================
-- INDFURN Smart Catalogue - 061_permanent_staff_cards.sql
-- Permanent 5-to-6+ year Staff ID card registry, export audit log, and
-- owner-controlled print-details setting.
--
-- Keeps `profiles.id_card_token` synced as the active mirror (zero
-- breaking changes to existing routes, scanners, or RLS).
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query.
--
-- Run after 060. Run 061 again after re-running 002, 014, 015, 045,
-- 052, 053, or 054 (they restore older `get_public_staff_card` or
-- `rotate_id_card_token`).
-- Blocks between `-- >>> 061:*` and `-- <<< 061:*` are mirrored verbatim
-- into 001_initial_schema.sql (schema) and 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 061:schema
-- ---------------------------------------------------------------------
-- 1. Permanent card registry (decoupled from mutable profile fields)
-- ---------------------------------------------------------------------
create table if not exists public.staff_cards (
  token             text primary key check (token ~ '^[0-9a-f]{48}$'),
  profile_id        uuid references public.profiles(id) on delete set null,
  status            text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'REVOKED')),
  batch_label       text check (batch_label is null or length(batch_label) <= 120),
  redirect_url      text check (redirect_url is null or (length(redirect_url) <= 500 and redirect_url ~ '^https://[A-Za-z0-9.-]+(/[^\s]*)?$')),
  custom_meta       jsonb not null default '{}'::jsonb check (jsonb_typeof(custom_meta) = 'object'),
  issued_at         timestamptz not null default now(),
  issued_by         uuid references public.profiles(id) on delete set null,
  paused_at         timestamptz,
  pause_note        text check (pause_note is null or length(pause_note) <= 240),
  revoked_at        timestamptz,
  revoked_by        uuid references public.profiles(id) on delete set null,
  revoked_reason    text check (revoked_reason is null or revoked_reason in ('LOST', 'STOLEN', 'DAMAGED', 'REPLACED', 'OTHER')),
  revoked_note      text check (revoked_note is null or length(revoked_note) <= 240),
  replaced_by_token text references public.staff_cards(token) on delete set null,
  updated_at        timestamptz not null default now()
);

create index if not exists staff_cards_profile_idx
  on public.staff_cards (profile_id) where profile_id is not null;
create index if not exists staff_cards_status_idx
  on public.staff_cards (status, issued_at desc);
create unique index if not exists staff_cards_one_live_per_profile_idx
  on public.staff_cards (profile_id) where profile_id is not null and status in ('ACTIVE', 'PAUSED');

-- Keep staff_cards updated whenever a profile is created or its token changes outside the card RPCs.
create or replace function app.sync_staff_card_from_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.staff_card_op', true), '') = 'rpc' then
    return new;
  end if;
  if not app.is_internal_role(new.role::text) or new.role::text = 'super_admin' then
    return new;
  end if;
  if new.id_card_token is null or new.id_card_token !~ '^[0-9a-f]{48}$' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.id_card_token is distinct from new.id_card_token then
    update public.staff_cards
       set status = 'REVOKED',
           revoked_at = coalesce(revoked_at, now()),
           revoked_reason = coalesce(revoked_reason, 'REPLACED'),
           revoked_note = coalesce(revoked_note, 'Token updated on profile'),
           updated_at = now()
     where token = old.id_card_token
       and profile_id = new.id
       and status in ('ACTIVE', 'PAUSED');
  end if;

  if tg_op = 'INSERT' or old.id_card_token is distinct from new.id_card_token then
    insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
    values (new.id_card_token, new.id, 'ACTIVE', 'Initial card', now(), auth.uid())
    on conflict (token) do nothing;

    if tg_op = 'UPDATE' and old.id_card_token is distinct from new.id_card_token then
      update public.staff_cards
         set replaced_by_token = new.id_card_token,
             updated_at = now()
       where token = old.id_card_token
         and profile_id = new.id
         and replaced_by_token is null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists profiles_sync_staff_cards on public.profiles;
create trigger profiles_sync_staff_cards
  after insert or update of id_card_token on public.profiles
  for each row execute function app.sync_staff_card_from_profile();

-- Idempotent backfill for every existing non-owner internal profile.
insert into public.staff_cards (token, profile_id, status, batch_label, issued_at)
select p.id_card_token, p.id, 'ACTIVE', 'Initial card', p.created_at
  from public.profiles p
 where p.id_card_token ~ '^[0-9a-f]{48}$'
   and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
on conflict (token) do nothing;

-- ---------------------------------------------------------------------
-- 2. Print export audit log
-- ---------------------------------------------------------------------
create table if not exists public.staff_card_print_exports (
  id                 bigserial primary key,
  exported_by        uuid references public.profiles(id) on delete set null,
  exported_by_name   text not null,
  exported_by_code   text,
  export_kind        text not null check (export_kind in ('BULK_PDF', 'DESIGNER_PACK')),
  layout             text check (layout is null or length(layout) <= 60),
  card_count         integer not null check (card_count between 1 and 1000),
  included_sensitive boolean not null default false,
  employee_codes     text[] not null default '{}'::text[],
  created_at         timestamptz not null default now()
);

create index if not exists staff_card_print_exports_created_idx
  on public.staff_card_print_exports (created_at desc, id desc);

-- Owner switch for whether Digital Marketing may export DOJ, blood group, and emergency phone for physical PVC printing.
insert into public.app_settings (key, value)
values ('allow_media_print_card_details', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;
-- <<< 061:schema

-- >>> 061:access
-- ---------------------------------------------------------------------
-- 1. RLS & privileges (zero direct client table access)
-- ---------------------------------------------------------------------
alter table public.staff_cards enable row level security;
revoke all on public.staff_cards from public, anon, authenticated;
grant select, insert, update, delete on public.staff_cards to service_role;

alter table public.staff_card_print_exports enable row level security;
revoke all on public.staff_card_print_exports from public, anon, authenticated;
revoke all on sequence public.staff_card_print_exports_id_seq from public, anon, authenticated;
grant select, insert, update, delete on public.staff_card_print_exports to service_role;
grant usage, select on sequence public.staff_card_print_exports_id_seq to service_role;

revoke all on function app.sync_staff_card_from_profile() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Public card resolver: checks staff_cards status (ACTIVE/PAUSED/REVOKED)
--    with the exact 054 return signature (no internal profile_id).
-- ---------------------------------------------------------------------
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (
  status text,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  avatar_path text,
  public_phone text,
  doj date,
  desk_phone text,
  blood_group text,
  emergency_phone text
)
language sql stable security definer set search_path = '' as $$
  with card_hit as (
    select sc.token, sc.profile_id, sc.status as card_status
      from public.staff_cards sc
     where sc.token = p_token
     union all
    select p.id_card_token, p.id, 'ACTIVE'::text
      from public.profiles p
     where p.id_card_token = p_token
       and not exists (select 1 from public.staff_cards sc2 where sc2.token = p_token)
     limit 1
  )
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile'),
         case when l.live and p.show_emergency_on_card then p.blood_group end,
         case when l.live and p.show_emergency_on_card then p.emergency_phone end
    from card_hit ch
    join public.profiles p on p.id = ch.profile_id
   cross join lateral (
     select (ch.card_status = 'ACTIVE' and p.is_active and p.approval_status::text = 'APPROVED') as live
   ) l
   where p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- Optional future redirect URL (ACTIVE card + live profile only; https:// enforced by constraint).
create or replace function public.get_staff_card_redirect(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select sc.redirect_url
    from public.staff_cards sc
    join public.profiles p on p.id = sc.profile_id
   where sc.token = p_token
     and sc.status = 'ACTIVE'
     and sc.redirect_url is not null
     and p.is_active
     and p.approval_status::text = 'APPROVED'
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_staff_card_redirect(text) from public;
grant execute on function public.get_staff_card_redirect(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. Owner-only card lifecycle RPCs
-- ---------------------------------------------------------------------
create or replace function public.owner_list_staff_cards() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(row_data) order by
             case row_data.status when 'ACTIVE' then 0 when 'PAUSED' then 1 else 2 end,
             row_data.employee_code nulls last,
             row_data.issued_at desc)
      from (
        select sc.token,
               sc.profile_id,
               p.employee_code,
               p.full_name,
               p.designation,
               p.department,
               p.organisation,
               p.role::text as role,
               coalesce(p.is_active, false) as profile_active,
               sc.status,
               sc.batch_label,
               sc.redirect_url,
               sc.custom_meta,
               sc.issued_at,
               sc.paused_at,
               sc.pause_note,
               sc.revoked_at,
               sc.revoked_reason,
               sc.revoked_note,
               sc.replaced_by_token,
               coalesce(scans.total_30d, 0) as scans_30d,
               scans.last_scan_at,
               scans.last_scan_city
          from public.staff_cards sc
          left join public.profiles p on p.id = sc.profile_id
          left join lateral (
            select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int as total_30d,
                   max(s.created_at) as last_scan_at,
                   (select s2.city from public.staff_card_scans s2
                     where s2.profile_id = sc.profile_id
                     order by s2.created_at desc, s2.id desc limit 1) as last_scan_city
              from public.staff_card_scans s
             where s.profile_id = sc.profile_id
          ) scans on sc.profile_id is not null
         where p.id is null or (p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
      ) row_data
  ), '[]'::jsonb);
end $$;
revoke all on function public.owner_list_staff_cards() from public, anon;
grant execute on function public.owner_list_staff_cards() to authenticated;

create or replace function public.owner_set_staff_card_status(
  p_token text,
  p_status text,
  p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card public.staff_cards%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if p_status not in ('ACTIVE', 'PAUSED') then
    raise exception 'Use Replace for permanently revoking a card' using errcode = '22023';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  if v_card.status = 'REVOKED' then
    raise exception 'Restore this revoked card first before changing its status' using errcode = '22023';
  end if;

  update public.staff_cards
     set status = p_status,
         paused_at = case when p_status = 'PAUSED' then now() else null end,
         pause_note = case when p_status = 'PAUSED' then left(v_note, 240) else null end,
         updated_at = now()
   where token = v_card.token;
end $$;
revoke all on function public.owner_set_staff_card_status(text, text, text) from public, anon;
grant execute on function public.owner_set_staff_card_status(text, text, text) to authenticated;

create or replace function public.owner_replace_staff_card(
  p_profile_id uuid,
  p_reason text default 'LOST',
  p_note text default null,
  p_batch_label text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_prof   public.profiles%rowtype;
  v_reason text := upper(btrim(coalesce(p_reason, 'LOST')));
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_batch  text := nullif(btrim(coalesce(p_batch_label, '')), '');
  v_new    text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if v_reason not in ('LOST', 'STOLEN', 'DAMAGED', 'REPLACED', 'OTHER') then
    raise exception 'Choose a valid replacement reason' using errcode = '22023';
  end if;
  select * into v_prof from public.profiles where id = p_profile_id for update;
  if not found or v_prof.role::text = 'super_admin' or not app.is_internal_role(v_prof.role::text) then
    raise exception 'That person has no permanent staff card' using errcode = '42501';
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = v_reason,
         revoked_note = left(v_note, 240),
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = p_profile_id
     and status in ('ACTIVE', 'PAUSED');

  insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
  values (v_new, p_profile_id, 'ACTIVE', left(v_batch, 120), now(), auth.uid());

  update public.staff_cards
     set replaced_by_token = v_new,
         updated_at = now()
   where profile_id = p_profile_id
     and status = 'REVOKED'
     and token <> v_new
     and replaced_by_token is null;

  update public.profiles
     set id_card_token = v_new
   where id = p_profile_id;

  perform set_config('app.staff_card_op', '', true);
  return v_new;
end $$;
revoke all on function public.owner_replace_staff_card(uuid, text, text, text) from public, anon;
grant execute on function public.owner_replace_staff_card(uuid, text, text, text) to authenticated;

-- Undo/restore a mistakenly revoked physical card back to ACTIVE on its profile.
create or replace function public.owner_restore_staff_card(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card public.staff_cards%rowtype;
  v_prof public.profiles%rowtype;
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  if v_card.profile_id is null then
    raise exception 'Assign this card to a staff member first' using errcode = '22023';
  end if;
  select * into v_prof from public.profiles where id = v_card.profile_id for update;
  if not found or v_prof.role::text = 'super_admin' or not app.is_internal_role(v_prof.role::text) then
    raise exception 'That staff profile is unavailable' using errcode = '42501';
  end if;
  if v_card.status = 'ACTIVE' and v_prof.id_card_token = v_card.token then
    return;
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = 'REPLACED',
         revoked_note = 'Replaced when previous card was restored',
         replaced_by_token = v_card.token,
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = v_card.profile_id
     and status in ('ACTIVE', 'PAUSED')
     and token <> v_card.token;

  update public.staff_cards
     set status = 'ACTIVE',
         paused_at = null,
         pause_note = null,
         revoked_at = null,
         revoked_by = null,
         revoked_reason = null,
         revoked_note = null,
         replaced_by_token = null,
         updated_at = now()
   where token = v_card.token;

  update public.profiles
     set id_card_token = v_card.token
   where id = v_card.profile_id;

  perform set_config('app.staff_card_op', '', true);
end $$;
revoke all on function public.owner_restore_staff_card(text) from public, anon;
grant execute on function public.owner_restore_staff_card(text) to authenticated;

-- Reassign a physical card token to another non-owner internal profile (e.g., recreated account).
create or replace function public.owner_reassign_staff_card(
  p_token text,
  p_new_profile_id uuid,
  p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_card    public.staff_cards%rowtype;
  v_target  public.profiles%rowtype;
  v_old_id  uuid;
  v_standby text;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  select * into v_card from public.staff_cards where token = lower(btrim(coalesce(p_token, ''))) for update;
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
  select * into v_target from public.profiles where id = p_new_profile_id for update;
  if not found or v_target.role::text = 'super_admin' or not app.is_internal_role(v_target.role::text) then
    raise exception 'Choose an internal staff member' using errcode = '42501';
  end if;

  v_old_id := v_card.profile_id;
  if v_old_id = p_new_profile_id and v_card.status = 'ACTIVE' and v_target.id_card_token = v_card.token then
    return;
  end if;

  perform set_config('app.staff_card_op', 'rpc', true);

  -- Detach temporarily so partial unique index never collides during swap/standby creation.
  update public.staff_cards
     set profile_id = null,
         status = 'PAUSED',
         updated_at = now()
   where token = v_card.token;

  if v_old_id is not null and v_old_id <> p_new_profile_id then
    if exists (select 1 from public.profiles where id = v_old_id and id_card_token = v_card.token) then
      v_standby := encode(extensions.gen_random_bytes(24), 'hex');
      insert into public.staff_cards (token, profile_id, status, batch_label, issued_at, issued_by)
      values (v_standby, v_old_id, 'ACTIVE', 'Auto-issued after card reassignment', now(), auth.uid());
      update public.profiles set id_card_token = v_standby where id = v_old_id;
    end if;
  end if;

  update public.staff_cards
     set status = 'REVOKED',
         revoked_at = now(),
         revoked_by = auth.uid(),
         revoked_reason = 'REPLACED',
         revoked_note = coalesce(left(v_note, 240), 'Replaced by reassigned physical card'),
         replaced_by_token = v_card.token,
         paused_at = null,
         pause_note = null,
         updated_at = now()
   where profile_id = p_new_profile_id
     and status in ('ACTIVE', 'PAUSED')
     and token <> v_card.token;

  update public.staff_cards
     set profile_id = p_new_profile_id,
         status = 'ACTIVE',
         paused_at = null,
         pause_note = null,
         revoked_at = null,
         revoked_by = null,
         revoked_reason = null,
         revoked_note = null,
         replaced_by_token = null,
         updated_at = now()
   where token = v_card.token;

  update public.profiles
     set id_card_token = v_card.token
   where id = p_new_profile_id;

  perform set_config('app.staff_card_op', '', true);
end $$;
revoke all on function public.owner_reassign_staff_card(text, uuid, text) from public, anon;
grant execute on function public.owner_reassign_staff_card(text, uuid, text) to authenticated;

create or replace function public.owner_update_staff_card_meta(
  p_token text,
  p_batch_label text default null,
  p_redirect_url text default null,
  p_custom_meta jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_batch    text := nullif(btrim(coalesce(p_batch_label, '')), '');
  v_redirect text := nullif(btrim(coalesce(p_redirect_url, '')), '');
  v_meta     jsonb := coalesce(p_custom_meta, '{}'::jsonb);
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if v_redirect is not null and v_redirect !~ '^https://[A-Za-z0-9.-]+(/[^\s]*)?$' then
    raise exception 'Redirect link must start with https://' using errcode = '22023';
  end if;
  if jsonb_typeof(v_meta) <> 'object' then
    raise exception 'Custom fields must be a JSON object' using errcode = '22023';
  end if;
  if pg_column_size(v_meta) > 8192 then
    raise exception 'Custom fields are too large' using errcode = '22023';
  end if;

  update public.staff_cards
     set batch_label = left(v_batch, 120),
         redirect_url = left(v_redirect, 500),
         custom_meta = v_meta,
         updated_at = now()
   where token = lower(btrim(coalesce(p_token, '')));
  if not found then
    raise exception 'Card not found' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.owner_update_staff_card_meta(text, text, text, jsonb) from public, anon;
grant execute on function public.owner_update_staff_card_meta(text, text, text, jsonb) to authenticated;

-- 015 replacement: OWNER ONLY now (managers can no longer accidentally break a 5-year PVC card).
create or replace function public.rotate_id_card_token(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can replace a permanent ID card QR' using errcode = '42501';
  end if;
  return public.owner_replace_staff_card(p_id, 'OTHER', 'Replaced from Staff settings', null);
end $$;
revoke all on function public.rotate_id_card_token(uuid) from public, anon;
grant execute on function public.rotate_id_card_token(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Scoped print-export directory & audit log RPCs (Owner + Media rights)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_for_card_print();
create function public.list_staff_for_card_print()
returns table (
  id uuid,
  employee_code text,
  full_name text,
  designation text,
  department text,
  organisation text,
  role text,
  is_active boolean,
  avatar_path text,
  id_card_token text,
  card_status text,
  card_batch_label text,
  work_phone text,
  show_phone_on_card boolean,
  show_emergency_on_card boolean,
  doj date,
  blood_group text,
  emergency_phone text,
  desk_phone text,
  sensitive_allowed boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_owner     boolean := coalesce(app.is_admin(), false);
  v_sensitive boolean := false;
  v_desk      text;
begin
  if auth.uid() is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot export staff ID cards' using errcode = '42501';
  end if;

  v_sensitive := v_owner or coalesce((
    select (s.value ->> 'enabled')::boolean
      from public.app_settings s
     where s.key = 'allow_media_print_card_details'
       and jsonb_typeof(s.value -> 'enabled') = 'boolean'
  ), false);

  select nullif(btrim(s.value ->> 'phone'), '') into v_desk
    from public.app_settings s
   where s.key = 'company_profile';

  return query
    select p.id,
           p.employee_code,
           p.full_name,
           p.designation,
           p.department,
           p.organisation,
           p.role::text,
           p.is_active,
           p.avatar_path,
           p.id_card_token,
           coalesce(sc.status, 'ACTIVE')::text as card_status,
           sc.batch_label as card_batch_label,
           -- Hidden personal numbers NEVER leave this RPC.
           case when p.show_phone_on_card then p.phone else null end as work_phone,
           p.show_phone_on_card,
           p.show_emergency_on_card,
           case when v_sensitive then p.doj else null end as doj,
           case when v_sensitive then p.blood_group else null end as blood_group,
           case when v_sensitive then p.emergency_phone else null end as emergency_phone,
           v_desk as desk_phone,
           v_sensitive as sensitive_allowed
      from public.profiles p
      left join public.staff_cards sc on sc.token = p.id_card_token
     where p.role::text <> 'super_admin'
       and app.is_internal_role(p.role::text)
     order by p.is_active desc, p.employee_code;
end $$;
revoke all on function public.list_staff_for_card_print() from public, anon;
grant execute on function public.list_staff_for_card_print() to authenticated;

create or replace function public.log_staff_card_print_export(
  p_export_kind text,
  p_layout text,
  p_employee_codes text[],
  p_included_sensitive boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_me    public.profiles%rowtype;
  v_codes text[];
  v_count int;
begin
  if v_uid is null or not app.can_work_staff_photos()
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot export staff ID cards' using errcode = '42501';
  end if;
  if p_export_kind not in ('BULK_PDF', 'DESIGNER_PACK') then
    raise exception 'Invalid export type' using errcode = '22023';
  end if;

  select coalesce(array_agg(left(btrim(c), 32)), '{}'::text[]) into v_codes
    from unnest(coalesce(p_employee_codes, '{}'::text[])) c
   where nullif(btrim(c), '') is not null;
  v_count := least(greatest(coalesce(array_length(v_codes, 1), 0), 1), 1000);
  v_codes := v_codes[1:1000];

  select * into v_me from public.profiles where id = v_uid;

  insert into public.staff_card_print_exports (
    exported_by, exported_by_name, exported_by_code,
    export_kind, layout, card_count, included_sensitive, employee_codes
  )
  values (
    v_uid,
    coalesce(v_me.full_name, 'Staff'),
    v_me.employee_code,
    p_export_kind,
    left(nullif(btrim(coalesce(p_layout, '')), ''), 60),
    v_count,
    coalesce(p_included_sensitive, false),
    v_codes
  );
end $$;
revoke all on function public.log_staff_card_print_export(text, text, text[], boolean) from public, anon;
grant execute on function public.log_staff_card_print_export(text, text, text[], boolean) to authenticated;

create or replace function public.owner_list_card_print_exports(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if auth.uid() is null or not coalesce(app.is_admin(), false) then
    raise exception 'Owner access required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(e) order by e.created_at desc, e.id desc)
      from (
        select id, exported_by_name, exported_by_code, export_kind, layout,
               card_count, included_sensitive, employee_codes, created_at
          from public.staff_card_print_exports
         order by created_at desc, id desc
         limit v_limit
      ) e
  ), '[]'::jsonb);
end $$;
revoke all on function public.owner_list_card_print_exports(int) from public, anon;
grant execute on function public.owner_list_card_print_exports(int) to authenticated;
-- <<< 061:access

-- Check: one row. Read each column as its name says.
select 'migration 061 applied' as status,
       (select count(*) from pg_tables where schemaname = 'public' and rowsecurity
         and tablename in ('staff_cards', 'staff_card_print_exports'))                                           as new_tables_rls_expect_2,
       (has_table_privilege('anon', 'public.staff_cards', 'select')
         or has_table_privilege('authenticated', 'public.staff_cards', 'select')
         or has_table_privilege('authenticated', 'public.staff_card_print_exports', 'select'))                   as direct_client_access_expect_false,
       (select count(*) from public.profiles p
         where p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
           and not exists (select 1 from public.staff_cards sc where sc.token = p.id_card_token))                as unbackfilled_profiles_expect_0,
       (select count(*) from public.app_settings where key = 'allow_media_print_card_details')                   as print_setting_seeded_expect_1,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card'
           and pg_get_function_result(pr.oid) not like '%profile_id%'
           and pr.prosrc like '%staff_cards%')                                                                   as card_rpc_uses_registry_no_id_expect_1,
       has_function_privilege('anon', 'public.get_public_staff_card(text)', 'execute')                           as anon_checks_card_expect_true,
       has_function_privilege('anon', 'public.get_staff_card_redirect(text)', 'execute')                         as anon_checks_redirect_expect_true,
       has_function_privilege('anon', 'public.list_staff_for_card_print()', 'execute')                           as anon_lists_print_expect_false,
       has_function_privilege('authenticated', 'public.list_staff_for_card_print()', 'execute')                  as auth_lists_print_expect_true,
       (select pr.prosrc like '%app.is_admin()%' from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'rotate_id_card_token')                                     as rotate_owner_only_expect_true,
       (select count(*) from pg_trigger where tgname = 'profiles_sync_staff_cards' and not tgisinternal)         as sync_trigger_expect_1;
