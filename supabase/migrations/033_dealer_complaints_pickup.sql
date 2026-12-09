-- =====================================================================
-- INDFURN Smart Catalogue — 033_dealer_complaints_pickup.sql (Phase 2, Batch 4)
-- Idempotent. Run after 032, as one query. 001/002 carry `>>> 033:schema` and `>>> 033:access` verbatim.
-- Run 030 … 033 again, in order, after re-running 029 or any earlier file.
--
--   * Private bucket complaint-media (1 MB; WebP photos, MP4 / WebM voice notes). No video uploads.
--   * dealer_complaints: dealer-safe columns only. complaint_inspections: INTERNAL ONLY (no dealer route at all).
--   * Every write is an RPC. Nobody has insert / update / delete on either table.
--   * confirm_complaint_pickup: any active internal session, even a driver account with every switch off.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('complaint-media', 'complaint-media', false, 1048576, array['image/webp','audio/mp4','audio/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- >>> 033:schema
-- ---------------------------------------------------------------------
-- 1. Complaints. Only what the dealer may see lives here.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_complaints (
  id               uuid primary key default gen_random_uuid(),
  token_no         text not null unique,
  dealer_org_id    uuid not null references public.dealer_orgs(id) on delete cascade,
  raised_by        uuid not null references public.profiles(id) on delete cascade,
  product_id       uuid references public.products(id) on delete set null,
  variant_id       uuid references public.product_variants(id) on delete set null,
  product_text     text check (product_text is null or char_length(product_text) <= 200),
  description      text check (description is null or char_length(description) <= 2000),
  voice_path       text check (voice_path is null or char_length(voice_path) <= 300),
  photos           text[] not null default '{}' check (cardinality(photos) <= 3),
  status           text not null default 'REGISTERED'
                   check (status in ('REGISTERED','AWAITING_INSPECTION','INSPECTED','APPROVED','REJECTED','PICKED_UP','CLOSED')),
  decision         text check (decision is null or decision in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE')),
  dealer_message   text check (dealer_message is null or char_length(dealer_message) <= 500),
  pickup_token     text unique check (pickup_token is null or pickup_token ~ '^[0-9a-f]{48}$'),
  picked_up_at     timestamptz,
  picked_up_by     uuid references public.profiles(id) on delete set null,
  collector_name   text,
  pickup_photo_path text check (pickup_photo_path is null or char_length(pickup_photo_path) <= 300),
  acknowledged_at  timestamptz,
  decided_at       timestamptz,
  closed_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (description is not null or voice_path is not null)
);
create index if not exists dealer_complaints_org_idx on public.dealer_complaints(dealer_org_id, created_at desc);
create index if not exists dealer_complaints_raised_by_idx on public.dealer_complaints(raised_by);
create index if not exists dealer_complaints_status_idx on public.dealer_complaints(status);
create index if not exists dealer_complaints_product_idx on public.dealer_complaints(product_id);
create index if not exists dealer_complaints_variant_idx on public.dealer_complaints(variant_id);
create index if not exists dealer_complaints_picked_up_by_idx on public.dealer_complaints(picked_up_by);

-- ---------------------------------------------------------------------
-- 2. Inspection reports: internal only.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_inspections (
  id             uuid primary key default gen_random_uuid(),
  complaint_id   uuid not null unique references public.dealer_complaints(id) on delete cascade,
  inspector_id   uuid not null references public.profiles(id) on delete cascade,
  recommendation text not null check (recommendation in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE','REJECT')),
  notes          text check (notes is null or char_length(notes) <= 2000),
  photos         text[] not null default '{}' check (cardinality(photos) <= 3),
  created_at     timestamptz not null default now()
);
create index if not exists complaint_inspections_inspector_idx on public.complaint_inspections(inspector_id);

-- ---------------------------------------------------------------------
-- 3. Who may work a complaint: approvers, or the firm's own salesperson.
-- ---------------------------------------------------------------------
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;

-- Media access: the uploader's own folder; a complaint's files for the firm's owner (or the raiser), the salesperson and
-- approvers; an inspection's photos for the salesperson and approvers only (never a dealer).
create or replace function app.can_read_complaint_media(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.session_ok() and (
      (storage.foldername(p_name))[2] = auth.uid()::text
      or exists (
        select 1 from public.dealer_complaints c
         where (c.voice_path = p_name or p_name = any (c.photos) or c.pickup_photo_path = p_name)
           and (
             (c.dealer_org_id = app.dealer_org_id()
                and (app.role()::text = 'dealer_owner' or c.raised_by = auth.uid()))
             or app.can_work_complaint(c.dealer_org_id)
           ))
      or exists (
        select 1 from public.complaint_inspections i
          join public.dealer_complaints c on c.id = i.complaint_id
         where p_name = any (i.photos) and app.can_work_complaint(c.dealer_org_id))
    ), false)
$$;

-- ---------------------------------------------------------------------
-- 4. Dealer: register a complaint.
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- 5. Salesperson / approver: acknowledge, then inspect.
-- ---------------------------------------------------------------------
create or replace function public.sales_acknowledge_complaint(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'AWAITING_INSPECTION', acknowledged_at = now(), updated_at = now()
   where id = p_id and status = 'REGISTERED';
  if not found then
    raise exception 'This complaint is already being worked' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'AWAITING_INSPECTION');
end $$;

create or replace function public.sales_submit_inspection(
  p_id uuid, p_recommendation text, p_notes text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_uid    uuid := auth.uid();
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  if p_recommendation is null or p_recommendation not in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE','REJECT') then
    raise exception 'Pick a recommendation' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^inspections/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;

  update public.dealer_complaints
     set status = 'INSPECTED', updated_at = now(), acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and status in ('REGISTERED','AWAITING_INSPECTION');
  if not found then
    raise exception 'This complaint was already inspected' using errcode = '22023';
  end if;

  insert into public.complaint_inspections (complaint_id, inspector_id, recommendation, notes, photos)
  values (p_id, v_uid, p_recommendation, nullif(left(trim(coalesce(p_notes, '')), 2000), ''), v_photos)
  on conflict (complaint_id) do update
    set inspector_id = excluded.inspector_id, recommendation = excluded.recommendation,
        notes = excluded.notes, photos = excluded.photos;

  return jsonb_build_object('id', p_id, 'status', 'INSPECTED');
end $$;

-- ---------------------------------------------------------------------
-- 6. Office (approvers): decide, then close. p_outcome = 'APPROVE' | 'REJECT'.
--    RETURN / REPLACEMENT / SERVICE mint a single-use 48-hex pickup token. CREDIT_NOTE has no pickup.
-- ---------------------------------------------------------------------
create or replace function public.office_decide_complaint(p_id uuid, p_outcome text, p_decision text, p_message text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_msg   text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_token text;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can decide' using errcode = '42501';
  end if;
  if p_outcome = 'REJECT' then
    update public.dealer_complaints
       set status = 'REJECTED', decision = null, dealer_message = v_msg, pickup_token = null,
           decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  elsif p_outcome = 'APPROVE' then
    if p_decision is null or p_decision not in ('RETURN','REPLACEMENT','SERVICE','CREDIT_NOTE') then
      raise exception 'Pick a decision' using errcode = '22023';
    end if;
    if p_decision <> 'CREDIT_NOTE' then
      v_token := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48);
    end if;
    update public.dealer_complaints
       set status = 'APPROVED', decision = p_decision, dealer_message = v_msg, pickup_token = v_token,
           decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  else
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  if not found then
    raise exception 'Only an inspected complaint can be decided' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', case when p_outcome = 'REJECT' then 'REJECTED' else 'APPROVED' end);
end $$;

create or replace function public.office_close_complaint(p_id uuid, p_message text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can close' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null,
         dealer_message = coalesce(nullif(left(trim(coalesce(p_message, '')), 500), ''), dealer_message)
   where id = p_id
     and (status in ('REJECTED','PICKED_UP') or (status = 'APPROVED' and decision = 'CREDIT_NOTE'));
  if not found then
    raise exception 'This complaint cannot be closed yet' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'CLOSED');
end $$;

-- ---------------------------------------------------------------------
-- 7. Pickup: any active internal session, even a driver account with every switch off. Price-free by construction.
-- ---------------------------------------------------------------------
create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;
  select c.token_no, c.decision, c.status, c.picked_up_at, o.shop_name,
         coalesce(p.name, c.product_text) as item
    into v_row
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.pickup_token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object('token_no', v_row.token_no, 'firm', v_row.shop_name, 'decision', v_row.decision,
                            'item', v_row.item, 'status', v_row.status, 'picked_up_at', v_row.picked_up_at);
end $$;

create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_no   text;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where pickup_token = p_token and status = 'APPROVED' and picked_up_at is null
  returning token_no into v_no;
  if v_no is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;
  return jsonb_build_object('token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- ---------------------------------------------------------------------
-- 8. Internal reads (the join to the firm and the inspection lives here; no dealer policy can reach it).
--    p_scope: 'open' (not CLOSED) | 'closed'. Salesperson: own dealers. Approvers: all.
-- ---------------------------------------------------------------------
create or replace function public.list_complaints_internal(p_scope text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.dealer_org_id, o.shop_name as firm, o.dealer_code,
           coalesce(p.name, c.product_text) as item
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.products p on p.id = c.product_id
     where app.can_work_complaint(c.dealer_org_id)
       and ((p_scope = 'closed' and c.status = 'CLOSED') or (p_scope <> 'closed' and c.status <> 'CLOSED'))
     order by c.created_at desc
     limit 200
  ) t;
  return v_rows;
end $$;

create or replace function public.get_complaint_internal(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_org  uuid;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    return null;
  end if;
  select to_jsonb(t) into v_row from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.description, c.voice_path, c.photos,
           c.product_id, c.variant_id, c.product_text, c.dealer_message, c.picked_up_at, c.collector_name,
           c.pickup_photo_path, c.dealer_org_id, o.shop_name as firm, o.dealer_code, o.mobile as firm_mobile,
           pr.full_name as raised_by_name, p.name as product_name, p.sku_code as product_sku,
           (select to_jsonb(i) from (
               select ci.recommendation, ci.notes, ci.photos, ci.created_at, ip.full_name as inspector_name
                 from public.complaint_inspections ci
                 left join public.profiles ip on ip.id = ci.inspector_id
                where ci.complaint_id = c.id) i) as inspection
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.profiles pr on pr.id = c.raised_by
      left join public.products p on p.id = c.product_id
     where c.id = p_id
  ) t;
  return v_row;
end $$;

-- Queue numbers for the Pending tab and the Home badge.
create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP') or (c.status = 'APPROVED' and c.decision = 'CREDIT_NOTE')) else 0 end);
end $$;
-- <<< 033:schema

-- >>> 033:access
-- ---------------------------------------------------------------------
-- Tables: reads only; every write is an RPC above.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints enable row level security;
revoke all on public.dealer_complaints from public, anon, authenticated;
grant select on public.dealer_complaints to authenticated;
grant select, insert, update, delete on public.dealer_complaints to service_role;

drop policy if exists dealer_complaints_dealer_select on public.dealer_complaints;
create policy dealer_complaints_dealer_select on public.dealer_complaints for select to authenticated using (
  app.session_ok()
  and dealer_org_id = (select app.dealer_org_id())
  and ((select app.role()::text) = 'dealer_owner' or raised_by = (select auth.uid()))
);
drop policy if exists dealer_complaints_internal_select on public.dealer_complaints;
create policy dealer_complaints_internal_select on public.dealer_complaints for select to authenticated using (
  app.session_ok() and app.can_work_complaint(dealer_org_id)
);

alter table public.complaint_inspections enable row level security;
revoke all on public.complaint_inspections from public, anon, authenticated;
grant select on public.complaint_inspections to authenticated;
grant select, insert, update, delete on public.complaint_inspections to service_role;

-- Internal only: a dealer has no policy here, so no route to the recommendation, notes or photos.
drop policy if exists complaint_inspections_internal_select on public.complaint_inspections;
create policy complaint_inspections_internal_select on public.complaint_inspections for select to authenticated using (
  app.session_ok() and app.is_internal()
  and exists (select 1 from public.dealer_complaints c
               where c.id = complaint_inspections.complaint_id and app.can_work_complaint(c.dealer_org_id))
);

-- ---------------------------------------------------------------------
-- complaint-media: dealers upload under complaints/<uid>/, inspectors under inspections/<uid>/, collectors under
-- pickups/<uid>/. Reads go through app.can_read_complaint_media(name).
-- ---------------------------------------------------------------------
drop policy if exists "complaint media: dealer insert" on storage.objects;
create policy "complaint media: dealer insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.dealer_org_id()) is not null
    and (storage.foldername(name))[1] = 'complaints'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: inspector insert" on storage.objects;
create policy "complaint media: inspector insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_manage_customers())
    and (storage.foldername(name))[1] = 'inspections'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.is_internal())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "complaint media: read" on storage.objects;
create policy "complaint media: read" on storage.objects for select to authenticated
  using (bucket_id = 'complaint-media' and (select app.can_read_complaint_media(name)));
drop policy if exists "complaint media: delete own" on storage.objects;
create policy "complaint media: delete own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'complaint-media' and (select app.session_ok())
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.can_work_complaint(uuid) from public, anon, authenticated;
revoke all on function app.can_read_complaint_media(text) from public, anon, authenticated;
grant execute on function app.can_work_complaint(uuid) to authenticated;
grant execute on function app.can_read_complaint_media(text) to authenticated;

revoke all on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.dealer_submit_complaint(uuid, uuid, text, text, text, text[]) to authenticated;
revoke all on function public.sales_acknowledge_complaint(uuid) from public, anon;
grant execute on function public.sales_acknowledge_complaint(uuid) to authenticated;
revoke all on function public.sales_submit_inspection(uuid, text, text, text[]) from public, anon;
grant execute on function public.sales_submit_inspection(uuid, text, text, text[]) to authenticated;
revoke all on function public.office_decide_complaint(uuid, text, text, text) from public, anon;
grant execute on function public.office_decide_complaint(uuid, text, text, text) to authenticated;
revoke all on function public.office_close_complaint(uuid, text) from public, anon;
grant execute on function public.office_close_complaint(uuid, text) to authenticated;
revoke all on function public.lookup_complaint_pickup(text) from public, anon;
grant execute on function public.lookup_complaint_pickup(text) to authenticated;
revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.list_complaints_internal(text) from public, anon;
grant execute on function public.list_complaints_internal(text) to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
-- <<< 033:access

select 'migration 033 applied' as status,
       (select count(*) from storage.buckets where id = 'complaint-media' and not public) as bucket_expect_1,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname in ('dealer_complaints','complaint_inspections') and relrowsecurity) as rls_tables_expect_2,
       (has_table_privilege('authenticated', 'public.dealer_complaints', 'insert')
         or has_table_privilege('authenticated', 'public.dealer_complaints', 'update')
         or has_table_privilege('authenticated', 'public.dealer_complaints', 'delete')
         or has_table_privilege('authenticated', 'public.complaint_inspections', 'insert')
         or has_table_privilege('authenticated', 'public.complaint_inspections', 'update')
         or has_table_privilege('authenticated', 'public.complaint_inspections', 'delete')) as direct_writes_expect_false,
       (select count(*) from pg_policies where tablename = 'complaint_inspections') as inspection_policies_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('dealer_submit_complaint','sales_acknowledge_complaint','sales_submit_inspection',
                             'office_decide_complaint','office_close_complaint','lookup_complaint_pickup',
                             'confirm_complaint_pickup','list_complaints_internal','get_complaint_internal','get_complaint_counts')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0;
