-- INDFURN Smart Catalogue · Migration 044 · Owner gate for dealer complaints
--
--   * app_settings 'dealer_complaints' = {"enabled": false, "pilot_org_ids": []}. Seeded closed; only the owner writes it.
--   * Complaints are open for a firm when `enabled` is true or the firm's id is in `pilot_org_ids`.
--   * dealer_submit_complaint refuses a closed firm, so the gate does not depend on the app hiding the screens.
--   * my_dealer_complaints_open() is how the dealer app asks, with the dealer's own session (a dealer cannot read app_settings).
--   * Nothing else changes: existing complaints stay, and every staff complaint function is untouched.
--
-- Run after 043, and again after re-running 033 (it restores the ungated dealer_submit_complaint).
-- 001/002 carry `>>> 044:schema` and `>>> 044:access` verbatim.

-- >>> 044:schema
-- ---------------------------------------------------------------------
-- 044: owner gate for dealer complaints
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value) values ('dealer_complaints', '{"enabled": false, "pilot_org_ids": []}'::jsonb)
on conflict (key) do nothing;

-- Closed unless the stored value says otherwise: a missing row, a null firm or a malformed value all answer false.
create or replace function app.dealer_complaints_open(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_org is not null and (
      select coalesce(s.value -> 'enabled' = 'true'::jsonb, false)
          or (jsonb_typeof(s.value -> 'pilot_org_ids') = 'array' and (s.value -> 'pilot_org_ids') ? p_org::text)
        from public.app_settings s
       where s.key = 'dealer_complaints'),
    false)
$$;

-- For the dealer app: is it open for the caller's own firm? False for anyone without a usable dealer login.
create or replace function public.my_dealer_complaints_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.dealer_complaints_open(app.dealer_org_id())
$$;

-- 033 body plus one check: the owner's gate. (044)
create or replace function public.dealer_submit_complaint(
  p_product_id uuid, p_variant_id uuid, p_product_text text, p_description text, p_voice_path text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.dealer_org_id();
  v_role  text := app.role()::text;
  v_uid   uuid := auth.uid();
  v_year  int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_desc  text := nullif(left(trim(coalesce(p_description, '')), 2000), '');
  v_text  text := nullif(left(trim(coalesce(p_product_text, '')), 200), '');
  v_photos text[] := coalesce(p_photos, '{}');
  v_path  text;
  v_n     int;
  v_no    text;
  v_id    uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  -- (044)
  if not app.dealer_complaints_open(v_org) then
    raise exception 'Complaints are not open yet' using errcode = '42501';
  end if;
  if v_desc is null and p_voice_path is null then
    raise exception 'Describe the problem in words or record a voice note' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  if p_voice_path is not null and p_voice_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.(m4a|webm)$') then
    raise exception 'The voice note is not valid' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from public.dealer_complaints
       where dealer_org_id = v_org and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many complaints today. Call your INDFURN salesperson.' using errcode = '22023';
  end if;

  if p_product_id is not null then
    if not exists (select 1 from public.dealer_products p where p.id = p_product_id) then
      raise exception 'That product is not in your catalogue. Type its name instead.' using errcode = '22023';
    end if;
    if p_variant_id is not null and not exists (
         select 1 from public.dealer_variants v where v.id = p_variant_id and v.product_id = p_product_id) then
      raise exception 'That colour is not in your catalogue' using errcode = '22023';
    end if;
  elsif p_variant_id is not null then
    raise exception 'Pick the product first' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('CMP', v_year);
  v_no := 'CMP-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.dealer_complaints (token_no, dealer_org_id, raised_by, product_id, variant_id, product_text,
                                        description, voice_path, photos)
  values (v_no, v_org, v_uid, p_product_id, p_variant_id, v_text, v_desc, p_voice_path, v_photos)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token_no', v_no);
end $$;
-- <<< 044:schema

-- >>> 044:access
-- Only the owner writes the gate. Restrictive, so no permissive policy added later for another key can open it.
drop policy if exists settings_dealer_complaints_owner_insert on public.app_settings;
create policy settings_dealer_complaints_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'dealer_complaints' or (select app.is_admin()));
drop policy if exists settings_dealer_complaints_owner_update on public.app_settings;
create policy settings_dealer_complaints_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'dealer_complaints' or (select app.is_admin()))
  with check (key <> 'dealer_complaints' or (select app.is_admin()));
drop policy if exists settings_dealer_complaints_owner_delete on public.app_settings;
create policy settings_dealer_complaints_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'dealer_complaints' or (select app.is_admin()));

-- Used only inside the definer functions above.
revoke all on function app.dealer_complaints_open(uuid) from public, anon, authenticated;

revoke all on function public.my_dealer_complaints_open() from public, anon;
grant execute on function public.my_dealer_complaints_open() to authenticated;
revoke all on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) to authenticated;
-- <<< 044:access

-- Check: one row.
select 'migration 044 applied' as status,
       (select count(*) from public.app_settings where key = 'dealer_complaints') as setting_present_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'dealer_submit_complaint'
           and p.prosrc like '%(044)%' and p.prosrc like '%app.dealer_complaints_open(v_org)%') as gated_submit_function_expect_1,
       (select count(*) from pg_policies
         where schemaname = 'public' and tablename = 'app_settings' and permissive = 'RESTRICTIVE'
           and policyname like 'settings_dealer_complaints_owner_%') as owner_only_policies_expect_3,
       has_function_privilege('authenticated', 'app.dealer_complaints_open(uuid)', 'execute') as signed_in_calls_helper_expect_false,
       (has_function_privilege('anon', 'public.my_dealer_complaints_open()', 'execute')
         or has_function_privilege('anon', 'public.dealer_submit_complaint(uuid,uuid,text,text,text,text[])', 'execute')) as anon_can_call_expect_false,
       (select value ->> 'enabled' from public.app_settings where key = 'dealer_complaints') as complaints_switch,
       (select value -> 'pilot_org_ids' from public.app_settings where key = 'dealer_complaints') as pilot_firms;
