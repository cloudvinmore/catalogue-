-- =====================================================================
-- INDFURN Smart Catalogue - 067_ai_access_requests_and_audit.sql
--
--   * ai_access_requests: a manager asks for AI assistant access, the owner approves or declines, the manager then activates the
--     key on their own screen. A Warehouse manager can only ever hold catalogue_stock.
--   * mcp_access_tokens: who a key belongs to (assigned_to), the request behind it and the assistant it is for. A manager's key
--     stops by itself when their role, switches or account no longer allow it.
--   * ai_activity_logs: append-only record of what each key asked for. Only the owner reads it. No key text is ever stored.
--   * ai_oauth_codes: one-time codes for the ChatGPT sign-in, five minutes at most, hash only.
--   * mcp_*: a third scope (manager_briefing), a second photo, several categories in one search, catalogue health, demand by
--     brand and category. Still read-only and price-free.
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query. Run after 066 and BEFORE deploying the code that goes
-- with it. Run again after re-running 066, or any file that grants every app.* function to authenticated (002, 003, 008-011,
-- 013, 014, 018, 020-022, 025-031). No function of 066 changes its signature, so 002 can still be re-run.
-- Blocks between `-- >>> 067:*` and `-- <<< 067:*` are mirrored verbatim into 001_initial_schema.sql (schema) and
-- 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 067:schema
-- ---------------------------------------------------------------------
-- 1. Requests
-- ---------------------------------------------------------------------
create table if not exists public.ai_access_requests (
  id              uuid primary key default gen_random_uuid(),
  requester_id    uuid not null references public.profiles(id) on delete cascade,
  requested_scope text not null check (requested_scope in ('catalogue_stock','manager_briefing')),
  note            text check (note is null or char_length(note) <= 300),
  status          text not null default 'pending' check (status in ('pending','approved','declined','claimed','revoked')),
  decided_by      uuid references public.profiles(id) on delete set null,
  decided_at      timestamptz,
  decision_note   text check (decision_note is null or char_length(decision_note) <= 300),
  created_at      timestamptz not null default now()
);
-- One request at a time: a new one is possible once the last was declined, activated or revoked.
create unique index if not exists ai_access_requests_one_open on public.ai_access_requests (requester_id) where status in ('pending','approved');
create index if not exists ai_access_requests_requester_idx on public.ai_access_requests (requester_id, created_at desc);
create index if not exists ai_access_requests_status_idx on public.ai_access_requests (status, created_at desc);
create index if not exists ai_access_requests_decided_by_idx on public.ai_access_requests (decided_by) where decided_by is not null;

-- ---------------------------------------------------------------------
-- 2. Keys: the person, the request and the assistant. assigned_to is empty on an owner's own key. It cascades on purpose:
--    emptied instead, a manager's key would turn into an owner's.
-- ---------------------------------------------------------------------
alter table public.mcp_access_tokens add column if not exists assigned_to uuid references public.profiles(id) on delete cascade;
alter table public.mcp_access_tokens add column if not exists request_id uuid references public.ai_access_requests(id) on delete cascade;
alter table public.mcp_access_tokens add column if not exists client_channel text not null default 'mcp';
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_client_channel_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_client_channel_check check (client_channel in ('mcp','chatgpt'));
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_scope_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_scope_check
  check (scope in ('catalogue_stock','manager_briefing','owner_briefing'));
-- A key handed to someone never opens the owner's briefings.
alter table public.mcp_access_tokens drop constraint if exists mcp_access_tokens_assigned_scope_check;
alter table public.mcp_access_tokens add constraint mcp_access_tokens_assigned_scope_check
  check (assigned_to is null or scope <> 'owner_briefing');
create index if not exists mcp_access_tokens_assigned_to_idx on public.mcp_access_tokens (assigned_to) where assigned_to is not null;
create index if not exists mcp_access_tokens_request_id_idx on public.mcp_access_tokens (request_id) where request_id is not null;

-- ---------------------------------------------------------------------
-- 3. Activity log
-- ---------------------------------------------------------------------
create table if not exists public.ai_activity_logs (
  id             bigint generated always as identity primary key,
  token_id       uuid not null references public.mcp_access_tokens(id) on delete cascade,
  actor_id       uuid references public.profiles(id) on delete set null,
  client_channel text not null check (client_channel in ('mcp','chatgpt')),
  tool_name      text not null check (char_length(tool_name) between 1 and 64),
  scope          text not null check (scope in ('catalogue_stock','manager_briefing','owner_briefing')),
  query_summary  text check (query_summary is null or (char_length(query_summary) <= 240 and query_summary !~* 'indf_mcp_[0-9a-f]')),
  result_count   integer check (result_count is null or result_count >= 0),
  outcome        text not null check (outcome in ('ok','denied','rate_limited','error')),
  created_at     timestamptz not null default now()
);
create index if not exists ai_activity_logs_created_idx on public.ai_activity_logs (created_at desc);
create index if not exists ai_activity_logs_actor_idx on public.ai_activity_logs (actor_id, created_at desc);
create index if not exists ai_activity_logs_token_idx on public.ai_activity_logs (token_id);

-- ---------------------------------------------------------------------
-- 4. ChatGPT sign-in codes
-- ---------------------------------------------------------------------
create table if not exists public.ai_oauth_codes (
  code_hash      text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  request_id     uuid references public.ai_access_requests(id) on delete cascade,
  scope          text not null check (scope in ('catalogue_stock','manager_briefing','owner_briefing')),
  client_id      text not null check (client_id ~ '^https://chatgpt\.com/oauth/' and char_length(client_id) <= 300),
  redirect_uri   text not null check (redirect_uri ~ '^https://chatgpt\.com/connector' and char_length(redirect_uri) <= 300),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource       text not null check (char_length(resource) <= 300),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '5 minutes',
  used_at        timestamptz
);
create index if not exists ai_oauth_codes_profile_idx on public.ai_oauth_codes (profile_id);
create index if not exists ai_oauth_codes_request_idx on public.ai_oauth_codes (request_id) where request_id is not null;

-- ---------------------------------------------------------------------
-- 5. Who may hold what (mirrored by src/lib/mcp/access.ts)
--    catalogue_stock : a manager, or an Operations login that runs the warehouse desk (ops_warehouse).
--    manager_briefing: a manager who handles customers. The ceilings of 045 already take that switch away from anyone in a
--                      Warehouse or Production department, so a Warehouse manager can never have it.
--    owner_briefing  : nobody but the owner.
-- ---------------------------------------------------------------------
create or replace function app.ai_access_allows(p_profile uuid, p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p_scope
             when 'catalogue_stock' then f.flags -> 'view_catalogue' = 'true'::jsonb
               and (p.role::text = 'manager' or (p.role::text = 'ops_staff' and f.flags -> 'ops_warehouse' = 'true'::jsonb))
             when 'manager_briefing' then f.flags -> 'view_catalogue' = 'true'::jsonb
               and p.role::text = 'manager' and f.flags -> 'manage_customers' = 'true'::jsonb
             else false
           end
      from public.profiles p
     cross join lateral (select app.effective_permissions(p.role::text, p.department, p.permissions) as flags) f
     where p.id = p_profile and p.is_active and p.approval_status::text = 'APPROVED' and not p.must_change_password
  ), false)
$$;

-- The same question for the signed-in person. Used by the insert policy, so authenticated may call it.
create or replace function app.can_request_ai_access(p_scope text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.session_ok() and app.ai_access_allows(auth.uid(), p_scope), false)
$$;

-- A manager's key also needs that manager to be allowed the scope today.
create or replace function app.mcp_scope(p_token_hash text) returns text
language sql stable security definer set search_path = '' as $$
  select t.scope
    from public.mcp_access_tokens t
    join public.profiles p on p.id = t.created_by
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED'
     and (t.assigned_to is null or app.ai_access_allows(t.assigned_to, t.scope))
$$;

-- p_owner_only is the 066 name; since 067 it means "a briefing": the owner's and the manager's scope both pass.
create or replace function app.mcp_require(p_token_hash text, p_owner_only boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_scope text := app.mcp_scope(p_token_hash);
begin
  if v_scope is null then
    raise exception 'This access key is not valid' using errcode = '28000';
  end if;
  if p_owner_only and v_scope not in ('owner_briefing','manager_briefing') then
    raise exception 'This access key cannot open briefings' using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. The life of a request
-- ---------------------------------------------------------------------
create or replace function app.guard_ai_access_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.requester_id <> old.requester_id or new.requested_scope <> old.requested_scope
     or new.note is distinct from old.note or new.created_at <> old.created_at then
    raise exception 'A sent request cannot be changed.' using errcode = '22023';
  end if;
  if new.status <> old.status then
    if not ((old.status = 'pending' and new.status in ('approved','declined'))
         or (old.status = 'approved' and new.status in ('claimed','revoked'))
         or (old.status = 'claimed' and new.status = 'revoked')) then
      raise exception 'This request has already been decided. Refresh the page.' using errcode = '22023';
    end if;
    if new.status = 'approved' and not app.ai_access_allows(new.requester_id, new.requested_scope) then
      raise exception 'This person''s role or switches no longer allow this access.' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ai_access_requests_guard on public.ai_access_requests;
create trigger ai_access_requests_guard before update on public.ai_access_requests
  for each row execute function app.guard_ai_access_request();

-- One approval is one access. Ending the approval ends every key that came from it, and revoking a key ends the approval, so the
-- person cannot connect again without asking. A key replaced by its own person (ChatGPT signed in again) ends nothing.
create or replace function app.ai_request_revoked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.mcp_access_tokens t
     set revoked_at = now(), revoked_by = coalesce(auth.uid(), new.decided_by)
   where t.request_id = new.id and t.revoked_at is null;
  return null;
end $$;
drop trigger if exists ai_access_requests_revoked on public.ai_access_requests;
create trigger ai_access_requests_revoked after update of status on public.ai_access_requests
  for each row when (new.status = 'revoked' and old.status <> 'revoked') execute function app.ai_request_revoked();

create or replace function app.mcp_token_revoked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_access_requests r set status = 'revoked'
   where r.id = new.request_id and r.status in ('approved','claimed');
  return null;
end $$;
drop trigger if exists mcp_access_tokens_revoked on public.mcp_access_tokens;
create trigger mcp_access_tokens_revoked after update of revoked_at on public.mcp_access_tokens
  for each row when (old.revoked_at is null and new.revoked_at is not null and new.request_id is not null
                     and new.revoked_by is distinct from new.assigned_to)
  execute function app.mcp_token_revoked();

-- The owner gives access without waiting for a request. It is an approved request: the manager still activates it on their screen.
create or replace function public.grant_ai_access(p_profile uuid, p_scope text, p_note text default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if app.role()::text is distinct from 'super_admin' then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not app.ai_access_allows(p_profile, p_scope) then
    raise exception 'This person''s role or switches do not allow this access.' using errcode = '22023';
  end if;
  insert into public.ai_access_requests (requester_id, requested_scope, note, status, decided_by, decided_at)
  values (p_profile, p_scope, nullif(left(btrim(coalesce(p_note, '')), 300), ''), 'approved', auth.uid(), now())
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'This person already has a request open. Decide that one first.' using errcode = '22023';
  end if;
  return v_id;
end $$;

-- The manager activates an approved request. The key was made on the server for this one screen; only its hash arrives here.
create or replace function public.claim_approved_ai_request(p_request_id uuid, p_token_prefix text, p_token_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  r     public.ai_access_requests%rowtype;
begin
  if v_uid is null or not app.session_ok() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.ai_access_requests q set status = 'claimed'
   where q.id = p_request_id and q.requester_id = v_uid and q.status = 'approved'
     and app.ai_access_allows(v_uid, q.requested_scope)
     and exists (select 1 from public.profiles o where o.id = q.decided_by and o.role::text = 'super_admin' and o.is_active)
  returning * into r;
  if r.id is null then
    raise exception 'This access is no longer available. Send a new request.' using errcode = '22023';
  end if;
  insert into public.mcp_access_tokens (label, scope, token_prefix, token_hash, created_by, assigned_to, request_id, client_channel)
  values ('Access key', r.requested_scope, p_token_prefix, p_token_hash, r.decided_by, v_uid, r.id, 'mcp');
  return jsonb_build_object('scope', r.requested_scope);
end $$;

-- What a manager sees: their own requests and the keys that came from them. Never another person's, never a hash.
create or replace function public.my_ai_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'catalogue_stock', app.can_request_ai_access('catalogue_stock'),
    'manager_briefing', app.can_request_ai_access('manager_briefing'),
    'requests', case when app.session_ok() then coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
        select r.id, r.requested_scope as scope, r.note, r.status, r.decided_at, r.decision_note, r.created_at,
               (select coalesce(jsonb_agg(jsonb_build_object(
                         'id', t.id, 'prefix', t.token_prefix, 'channel', t.client_channel, 'created_at', t.created_at,
                         'last_used_at', t.last_used_at) order by t.created_at desc), '[]'::jsonb)
                  from public.mcp_access_tokens t
                 where t.request_id = r.id and t.assigned_to = r.requester_id and t.revoked_at is null) as keys
          from public.ai_access_requests r
         where r.requester_id = auth.uid()
         order by r.created_at desc
         limit 10) x), '[]'::jsonb) else '[]'::jsonb end)
$$;

-- ---------------------------------------------------------------------
-- 7. ChatGPT sign-in. ai_oauth_issue_code runs as the person who tapped Allow; ai_oauth_exchange is the server's, for one code once.
-- ---------------------------------------------------------------------
create or replace function public.ai_oauth_issue_code(
  p_code_hash text, p_scope text, p_client_id text, p_redirect_uri text, p_code_challenge text, p_resource text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_scope   text;
  v_request uuid;
begin
  if app.role()::text = 'super_admin' then
    if p_scope is null or p_scope not in ('catalogue_stock','owner_briefing') then
      raise exception 'Choose what ChatGPT may read.' using errcode = '22023';
    end if;
    v_scope := p_scope;
  else
    -- The person's own approval decides the scope, never what the page sent.
    select r.id, r.requested_scope into v_request, v_scope
      from public.ai_access_requests r
     where r.requester_id = v_uid and r.status in ('approved','claimed') and app.can_request_ai_access(r.requested_scope)
     order by r.created_at desc
     limit 1;
    if v_request is null then
      raise exception 'Your AI assistant access is not approved yet.' using errcode = '42501';
    end if;
  end if;
  delete from public.ai_oauth_codes c where c.expires_at < now() - interval '1 day' or (c.profile_id = v_uid and c.used_at is null);
  insert into public.ai_oauth_codes (code_hash, profile_id, request_id, scope, client_id, redirect_uri, code_challenge, resource)
  values (p_code_hash, v_uid, v_request, v_scope, p_client_id, p_redirect_uri, p_code_challenge, p_resource);
  return jsonb_build_object('scope', v_scope);
end $$;

-- Null = refused, whatever the reason. The code is spent by the first call that names it with the right client and address.
create or replace function public.ai_oauth_exchange(
  p_code_hash text, p_client_id text, p_redirect_uri text, p_code_challenge text, p_resource text, p_token_prefix text, p_token_hash text
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c         public.ai_oauth_codes%rowtype;
  v_creator uuid;
begin
  update public.ai_oauth_codes k set used_at = now()
   where k.code_hash = p_code_hash and k.used_at is null and k.expires_at > now()
     and k.client_id = p_client_id and k.redirect_uri = p_redirect_uri
     and k.code_challenge = p_code_challenge and k.resource = p_resource
  returning * into c;
  if c.code_hash is null then
    return null;
  end if;
  if c.request_id is null then
    select p.id into v_creator from public.profiles p
     where p.id = c.profile_id and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED';
  else
    select o.id into v_creator
      from public.ai_access_requests r join public.profiles o on o.id = r.decided_by
     where r.id = c.request_id and r.requester_id = c.profile_id and r.status in ('approved','claimed') and r.requested_scope = c.scope
       and o.role::text = 'super_admin' and o.is_active and app.ai_access_allows(c.profile_id, c.scope);
  end if;
  if v_creator is null then
    return null;
  end if;
  -- Signing in again replaces the earlier ChatGPT key of the same person.
  update public.mcp_access_tokens t set revoked_at = now(), revoked_by = c.profile_id
   where t.client_channel = 'chatgpt' and t.revoked_at is null
     and coalesce(t.assigned_to, t.created_by) = c.profile_id;
  insert into public.mcp_access_tokens (label, scope, token_prefix, token_hash, created_by, assigned_to, request_id, client_channel)
  values ('ChatGPT sign-in', c.scope, p_token_prefix, p_token_hash, v_creator,
          case when c.request_id is null then null else c.profile_id end, c.request_id, 'chatgpt');
  return jsonb_build_object('scope', c.scope);
end $$;

-- ---------------------------------------------------------------------
-- 8. Writing the log. The person, scope and assistant come from the key itself, never from the caller.
-- ---------------------------------------------------------------------
create or replace function app.log_ai_activity(p_token_hash text, p_tool text, p_summary text, p_result_count integer, p_outcome text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_text text := coalesce(p_summary, '');
begin
  v_text := regexp_replace(v_text, 'indf_mcp_\S*', '[key]', 'gi');
  v_text := regexp_replace(v_text, 'bearer\s+\S+', '[key]', 'gi');
  v_text := regexp_replace(v_text, '[0-9a-fA-F]{32,}', '[key]', 'g');
  v_text := left(btrim(regexp_replace(v_text, '\s+', ' ', 'g')), 240);
  insert into public.ai_activity_logs (token_id, actor_id, client_channel, tool_name, scope, query_summary, result_count, outcome)
  select t.id, coalesce(t.assigned_to, t.created_by), t.client_channel, left(p_tool, 64), t.scope, nullif(v_text, ''),
         case when p_result_count >= 0 then p_result_count end, p_outcome
    from public.mcp_access_tokens t
   where t.token_hash = p_token_hash and t.revoked_at is null;
end $$;

-- The door PostgREST can reach: it only passes the call on.
create or replace function public.mcp_log_activity(p_token_hash text, p_tool text, p_summary text, p_result_count integer, p_outcome text) returns void
language sql volatile security definer set search_path = '' as $$
  select app.log_ai_activity(p_token_hash, p_tool, p_summary, p_result_count, p_outcome)
$$;

-- ---------------------------------------------------------------------
-- 9. Catalogue reads: how many photos a colour has, its second photo, and several categories in one search
-- ---------------------------------------------------------------------
create or replace function app.mcp_product(p_product uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand::text,
           'categories', to_jsonb(p.categories), 'is_active', p.is_active, 'visual_tags', p.visual_tags,
           'availability', app.mcp_availability(p.id, p.specs),
           'specs', jsonb_strip_nulls(jsonb_build_object(
             'dimensions', app.mcp_spec(p.specs, array['dimensions','product_dimensions']),
             'seat_height', app.mcp_spec(p.specs, array['seat_height']),
             'material', app.mcp_spec(p.specs, array['frame_material','material']),
             'legs', app.mcp_spec(p.specs, array['leg_base']),
             'finish', app.mcp_spec(p.specs, array['finish']),
             'moq', coalesce(e.moq_qty::text, app.mcp_spec(p.specs, array['moq'])),
             'packing', coalesce(e.pack_qty::text || ' per carton', app.mcp_spec(p.specs, array['packing'])))),
           'variants', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'color_name', v.color_name, 'variant_sku', v.variant_sku, 'is_active', v.is_active, 'is_main', v.is_hero,
                      'out', coalesce(p.specs -> 'out_of_stock_variants', '[]'::jsonb) ? v.id::text,
                      'photo', v.images[1], 'photo_2', v.images[2], 'photo_count', coalesce(cardinality(v.images), 0))
                      order by v.is_hero desc, v.variant_sku)
               from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
    from public.products p
    left join public.product_extras e on e.product_id = p.id
   where p.id = p_product and p.publish_status = 'PUBLISHED'
$$;

-- The 066 body; p_category may name several categories, one per line. A product in any of them matches.
create or replace function public.mcp_catalogue_search(
  p_token_hash text, p_words text[] default '{}', p_code text default null, p_brand text default null, p_category text default null,
  p_availability text default null, p_colour text default null, p_include_hidden boolean default false,
  p_limit int default 15, p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_words      text[] := coalesce(p_words[1:12], '{}');
  v_code       text := case when char_length(coalesce(p_code, '')) >= 4 then upper(p_code) end;
  v_categories text[] := (select array_agg(lower(btrim(x.line))) from unnest(string_to_array(coalesce(p_category, ''), chr(10))) as x(line) where btrim(x.line) <> '');
  v_colour     text := nullif(lower(btrim(coalesce(p_colour, ''))), '');
  v_limit      int := least(greatest(coalesce(p_limit, 15), 1), 30);
  v_offset     int := least(greatest(coalesce(p_offset, 0), 0), 5000);
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.name, p.is_active,
             lower(concat_ws(' ', p.name, array_to_string(p.categories, ' '))) as head,
             lower(concat_ws(' ', p.name, p.sku_code, array_to_string(p.categories, ' '), p.visual_tags,
               app.mcp_spec(p.specs, array['dimensions','product_dimensions']), app.mcp_spec(p.specs, array['frame_material','material']),
               app.mcp_spec(p.specs, array['leg_base']), app.mcp_spec(p.specs, array['finish']), c.words)) as hay,
             (v_code is not null and (
               position(v_code in upper(regexp_replace(p.sku_code, '[^A-Za-z0-9]', '', 'g'))) > 0
               or exists (select 1 from public.product_variants k
                           where k.product_id = p.id and k.is_active
                             and position(v_code in upper(regexp_replace(k.variant_sku, '[^A-Za-z0-9]', '', 'g'))) > 0))) as code_hit
        from public.products p
       cross join lateral (
         select string_agg(v.color_name || ' ' || v.variant_sku, ' ') as words
           from public.product_variants v where v.product_id = p.id and v.is_active
       ) c
       where p.publish_status = 'PUBLISHED'
         and (p.is_active or coalesce(p_include_hidden, false))
         and (p_brand is null or p.brand::text = p_brand)
         and (v_categories is null or exists (select 1 from unnest(p.categories) as x(name) cross join unnest(v_categories) as y(wanted)
                                               where position(y.wanted in lower(x.name)) > 0))
         and (v_colour is null or exists (select 1 from public.product_variants k
                                           where k.product_id = p.id and k.is_active and position(v_colour in lower(k.color_name)) > 0))
         and (p_availability is null or app.mcp_availability(p.id, p.specs) = p_availability)
    ),
    scored as (
      select pool.id, pool.name, pool.is_active, pool.code_hit,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.hay) > 0) as hits,
             (select count(*) from unnest(v_words) as w(word) where position(w.word in pool.head) > 0) as head_hits
        from pool
    ),
    matched as (
      select * from scored where cardinality(v_words) = 0 or hits > 0 or code_hit
    ),
    page as (
      select *, row_number() over (order by code_hit desc, hits desc, head_hits desc, is_active desc, name, id) as place
        from matched
       order by place
       limit v_limit offset v_offset
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'items', (select coalesce(jsonb_agg(app.mcp_product(page.id) || jsonb_build_object('words_matched', page.hits) order by page.place), '[]'::jsonb) from page)));
end $$;

-- How complete and how available the live catalogue is, by brand and by category. A product in two categories counts in both.
create or replace function public.mcp_catalogue_health(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.brand::text as brand, p.categories, p.is_active,
             coalesce(app.mcp_availability(p.id, p.specs), 'Not recorded') as availability,
             (not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)
               or exists (select 1 from public.product_variants v
                           where v.product_id = p.id and v.is_active and coalesce(cardinality(v.images), 0) = 0)) as no_photo,
             app.mcp_spec(p.specs, array['dimensions','product_dimensions']) is null as no_dimensions,
             (btrim(coalesce(p.description, '')) = '' and btrim(coalesce(p.manufacturer_info, '')) = ''
               and not exists (select 1 from jsonb_each_text(case when jsonb_typeof(p.specs) = 'object' then p.specs else '{}'::jsonb end) as d
                                where lower(replace(btrim(d.key), ' ', '_')) not in ('availability','out_of_stock_variants')
                                  and btrim(coalesce(d.value, '')) <> '')) as no_specs
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ),
    grouped as (
      select 'all' as kind, 'All products' as name, pool.* from pool
      union all
      select 'brand', pool.brand, pool.* from pool
      union all
      select 'category', c.name, pool.*
        from pool cross join lateral (select distinct btrim(u.name) as name from unnest(pool.categories) as u(name) where btrim(u.name) <> '') c
    ),
    counted as (
      select g.kind, g.name,
             count(*) filter (where g.is_active) as live,
             count(*) filter (where g.is_active and g.availability = 'Ready stock') as ready,
             count(*) filter (where g.is_active and g.availability = 'Limited stock') as limited,
             count(*) filter (where g.is_active and g.availability = 'Made to order') as made_to_order,
             count(*) filter (where g.is_active and g.availability = 'Out of stock') as out_of_stock,
             count(*) filter (where g.is_active and g.availability = 'Not recorded') as not_recorded,
             count(*) filter (where not g.is_active) as hidden,
             count(*) filter (where g.is_active and g.no_photo) as missing_photos,
             count(*) filter (where g.is_active and g.no_dimensions) as missing_dimensions,
             count(*) filter (where g.is_active and g.no_specs) as missing_specs
        from grouped g
       group by g.kind, g.name
    )
    select jsonb_build_object(
      'total', (select to_jsonb(c) - 'kind' from counted c where c.kind = 'all'),
      'brands', (select coalesce(jsonb_agg(to_jsonb(c) - 'kind' order by c.live desc, c.name), '[]'::jsonb) from counted c where c.kind = 'brand'),
      'categories', (select coalesce(jsonb_agg(to_jsonb(c) - 'kind' order by c.live desc, c.name), '[]'::jsonb) from counted c where c.kind = 'category')));
end $$;

-- ---------------------------------------------------------------------
-- 10. Briefings (owner_briefing and manager_briefing). Still no amount, phone, address, customer, note or document.
-- ---------------------------------------------------------------------
-- The 066 body plus categories and brands. A manager reads names only of themself and the people who report to them.
create or replace function public.mcp_sales_briefing(p_token_hash text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from   timestamptz;
  v_to     timestamptz;
  v_person uuid;
begin
  perform app.mcp_require(p_token_hash, true);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then
    raise exception 'Choose a period of up to one month' using errcode = '22023';
  end if;
  select t.assigned_to into v_person from public.mcp_access_tokens t where t.token_hash = p_token_hash;
  v_from := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with visits as (
      select cv.handled_by, cv.channel::text as channel
        from public.customer_visits cv
       where cv.visited_at >= v_from and cv.visited_at < v_to
    ),
    quotes as (
      select o.id, o.created_by
        from public.orders_quotes o
       where o.doc_type::text = 'QUOTATION' and o.status::text <> 'CANCELLED'
         and coalesce(o.quoted_at, o.updated_at) >= v_from and coalesce(o.quoted_at, o.updated_at) < v_to
    ),
    quoted as (
      select i.product_id, sum(coalesce(i.verified_qty, i.requested_qty)) as pieces, count(distinct i.order_id) as quotations
        from public.order_items i
        join quotes q on q.id = i.order_id
       where i.product_id is not null
       group by i.product_id
    ),
    team as (
      select p.full_name as name,
             (select count(*) from visits v where v.handled_by = p.id) as visits,
             (select count(*) from quotes q where q.created_by = p.id) as quotations
        from public.profiles p
       where p.is_active and p.approval_status::text = 'APPROVED' and p.role::text in ('sales_staff','manager')
         and (v_person is null or p.id = v_person or p.manager_id = v_person)
    )
    select jsonb_build_object(
      'visits', jsonb_build_object(
        'total', (select count(*) from visits),
        'showroom', (select count(*) from visits where channel = 'SHOWROOM'),
        'expo', (select count(*) from visits where channel = 'EXPO'),
        'phone', (select count(*) from visits where channel = 'PHONE'),
        'field', (select count(*) from visits where channel = 'FIELD')),
      'quotations', (select count(*) from quotes),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.quotations desc, t.name), '[]'::jsonb) from (
          select p.name, p.sku_code, p.brand::text as brand, q.pieces, q.quotations, app.mcp_availability(p.id, p.specs) as availability
            from quoted q join public.products p on p.id = q.product_id
           order by q.pieces desc, q.quotations desc, p.name limit 10) t),
      'top_categories', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.name), '[]'::jsonb) from (
          select btrim(c.name) as name, sum(q.pieces) as pieces, count(distinct q.product_id) as products
            from quoted q join public.products p on p.id = q.product_id cross join lateral unnest(p.categories) as c(name)
           where btrim(c.name) <> ''
           group by btrim(c.name)
           order by sum(q.pieces) desc, btrim(c.name) limit 10) t),
      'by_brand', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.pieces desc, t.name), '[]'::jsonb) from (
          select p.brand::text as name, sum(q.pieces) as pieces, count(distinct q.product_id) as products
            from quoted q join public.products p on p.id = q.product_id
           group by p.brand) t),
      'team_only', v_person is not null,
      'active_staff', (select count(*) from team where visits + quotations > 0),
      'team', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.visits + t.quotations desc, t.name), '[]'::jsonb) from (
          select name, visits, quotations from team where visits + quotations > 0
           order by visits + quotations desc, name limit 20) t)));
end $$;

-- The 066 body. The two staff figures are the owner's: a manager's key does not get them.
create or replace function public.mcp_pending_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_all jsonb;
begin
  perform app.mcp_require(p_token_hash, true);
  with gaps as (
    select exists (select 1 from public.product_variants v
                    where v.product_id = p.id and v.is_active and coalesce(cardinality(v.images), 0) = 0) as photo,
           app.mcp_spec(p.specs, array['moq']) is null and coalesce(e.moq_qty, 0) = 0 as moq,
           app.mcp_spec(p.specs, array['packing']) is null and coalesce(e.pack_qty, 0) = 0 as packing,
           app.mcp_spec(p.specs, array['availability']) is null as availability
      from public.products p
      left join public.product_extras e on e.product_id = p.id
     where p.publish_status = 'PUBLISHED' and p.is_active
  )
  select jsonb_build_object(
    'products_to_approve', (select count(*) from public.products p where p.publish_status = 'PENDING_APPROVAL'),
    'product_changes_to_approve', (select count(*) from public.product_update_requests r where r.status = 'PENDING'),
    'products_waiting_for_pricing', (select count(*) from public.products p where p.publish_status = 'PENDING_PRICING'),
    'new_products_waiting_for_photos', (select count(*) from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null)),
    'new_staff_to_verify', (select count(*) from public.staff_requests r where r.status = 'PENDING'),
    'dealers_to_approve', (select count(*) from public.dealer_orgs o where o.status::text = 'PENDING'),
    'dealer_team_logins_to_approve', (select count(*) from public.profiles s join public.dealer_orgs o on o.id = s.dealer_org_id
       where o.status::text = 'ACTIVE' and s.role::text = 'dealer_staff' and s.approval_status::text = 'PENDING' and s.is_active),
    'dealer_seat_requests', (select count(*) from public.dealer_orgs o where o.seats_requested is not null and o.status::text <> 'REVOKED'),
    'complaints_awaiting_decision', (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED'),
    'complaints_without_salesperson', (select count(*) from public.dealer_complaints c join public.dealer_orgs o on o.id = c.dealer_org_id
       where c.status in ('REGISTERED','AWAITING_INSPECTION') and not coalesce(app.is_dealer_salesperson(o.salesperson_id), false)),
    'live_products_missing', jsonb_build_object(
      'colour_photos', (select count(*) from gaps where photo),
      'moq', (select count(*) from gaps where moq),
      'packing', (select count(*) from gaps where packing),
      'availability', (select count(*) from gaps where availability)),
    'staff_without_id_photo', (select count(*) from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)),
    'dealers_without_logo', (select count(*) from public.dealer_orgs o
       where o.status::text = 'ACTIVE' and o.dealer_code is not null and o.logo_path is null))
    into v_all;
  if app.mcp_scope(p_token_hash) <> 'owner_briefing' then
    v_all := v_all - array['new_staff_to_verify','staff_without_id_photo'];
  end if;
  return v_all;
end $$;

-- The 066 body plus demand by brand and category. One firm counts once per product; no firm is named.
create or replace function public.mcp_demand_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with saved as (
      select distinct w.dealer_org_id, w.product_id
        from public.dealer_wishlists w
        join public.dealer_orgs o on o.id = w.dealer_org_id
       where o.status::text <> 'REVOKED'
    ),
    wanted as (
      select p.id, p.name, p.sku_code, p.brand::text as brand, p.categories, p.is_active,
             app.mcp_availability(p.id, p.specs) as availability, s.saves
        from (select product_id, count(*) as saves from saved group by product_id) s
        join public.products p on p.id = s.product_id
    )
    select jsonb_build_object(
      'saves', (select count(*) from saved),
      'products', (select count(distinct product_id) from saved),
      'dealers', (select count(distinct dealer_org_id) from saved),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select w.name, w.sku_code, w.brand, w.is_active, w.availability, w.saves
            from wanted w order by w.saves desc, w.name limit 15) t),
      'by_brand', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select w.brand as name, sum(w.saves) as saves, count(*) as products,
                 count(*) filter (where w.availability = 'Out of stock') as out_of_stock
            from wanted w group by w.brand) t),
      'by_category', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select btrim(c.name) as name, sum(w.saves) as saves, count(distinct w.id) as products,
                 count(distinct w.id) filter (where w.availability = 'Out of stock') as out_of_stock
            from wanted w cross join lateral unnest(w.categories) as c(name)
           where btrim(c.name) <> ''
           group by btrim(c.name)
           order by sum(w.saves) desc, btrim(c.name) limit 15) t)));
end $$;
-- <<< 067:schema

-- >>> 067:access
-- Requests: a person reads and sends their own, the owner reads and decides all. Everything else goes through the functions.
alter table public.ai_access_requests enable row level security;
revoke all on public.ai_access_requests from public, anon, authenticated, service_role;
grant select on public.ai_access_requests to authenticated;
grant insert (requester_id, requested_scope, note) on public.ai_access_requests to authenticated;
grant update (status, decided_by, decided_at, decision_note) on public.ai_access_requests to authenticated;

drop policy if exists ai_access_requests_select on public.ai_access_requests;
create policy ai_access_requests_select on public.ai_access_requests for select to authenticated
  using ((select app.role())::text = 'super_admin'
         or (requester_id = (select auth.uid()) and (select app.can_request_ai_access('catalogue_stock'))));
drop policy if exists ai_access_requests_insert on public.ai_access_requests;
create policy ai_access_requests_insert on public.ai_access_requests for insert to authenticated
  with check (requester_id = (select auth.uid()) and status = 'pending' and decided_by is null and decided_at is null
              and app.can_request_ai_access(requested_scope));
drop policy if exists ai_access_requests_decide on public.ai_access_requests;
create policy ai_access_requests_decide on public.ai_access_requests for update to authenticated
  using ((select app.role())::text = 'super_admin' and status in ('pending','approved'))
  with check ((select app.role())::text = 'super_admin' and status in ('approved','declined','revoked')
              and decided_by = (select auth.uid()) and decided_at is not null);

-- The log: the owner reads. Nobody writes, changes or deletes a row through the API, the server included.
alter table public.ai_activity_logs enable row level security;
revoke all on public.ai_activity_logs from public, anon, authenticated, service_role;
grant select on public.ai_activity_logs to authenticated;
drop policy if exists ai_activity_logs_owner_select on public.ai_activity_logs;
create policy ai_activity_logs_owner_select on public.ai_activity_logs for select to authenticated
  using ((select app.role())::text = 'super_admin');

-- Sign-in codes: no policy and no grant. Only the two functions touch them.
alter table public.ai_oauth_codes enable row level security;
revoke all on public.ai_oauth_codes from public, anon, authenticated, service_role;

-- Keys: the owner's screen shows whose each one is. assigned_to, request_id and client_channel are never written through the API.
grant select (assigned_to, request_id, client_channel) on public.mcp_access_tokens to authenticated;

revoke all on function app.ai_access_allows(uuid, text) from public, anon, authenticated;
revoke all on function app.mcp_scope(text) from public, anon, authenticated;
revoke all on function app.mcp_require(text, boolean) from public, anon, authenticated;
revoke all on function app.mcp_product(uuid) from public, anon, authenticated;
revoke all on function app.log_ai_activity(text, text, text, integer, text) from public, anon, authenticated;
revoke all on function app.guard_ai_access_request() from public, anon, authenticated;
revoke all on function app.ai_request_revoked() from public, anon, authenticated;
revoke all on function app.mcp_token_revoked() from public, anon, authenticated;
revoke all on function app.can_request_ai_access(text) from public, anon;
grant execute on function app.can_request_ai_access(text) to authenticated;

-- For signed-in people. Each checks the caller itself.
revoke all on function public.grant_ai_access(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.claim_approved_ai_request(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.my_ai_access() from public, anon, authenticated, service_role;
revoke all on function public.ai_oauth_issue_code(text, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.grant_ai_access(uuid, text, text) to authenticated;
grant execute on function public.claim_approved_ai_request(uuid, text, text) to authenticated;
grant execute on function public.my_ai_access() to authenticated;
grant execute on function public.ai_oauth_issue_code(text, text, text, text, text, text) to authenticated;

-- For the server only.
revoke all on function public.ai_oauth_exchange(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.mcp_log_activity(text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_health(text) from public, anon, authenticated;
grant execute on function public.ai_oauth_exchange(text, text, text, text, text, text, text) to service_role;
grant execute on function public.mcp_log_activity(text, text, text, integer, text) to service_role;
grant execute on function public.mcp_catalogue_health(text) to service_role;
-- <<< 067:access

-- ---------------------------------------------------------------------
-- Check row.
-- ---------------------------------------------------------------------
select 'migration 067 applied' as status,
  (select count(*) from pg_class c where c.relrowsecurity
      and c.oid in ('public.ai_access_requests'::regclass, 'public.ai_activity_logs'::regclass, 'public.ai_oauth_codes'::regclass)) as tables_with_rls_expect_3,
  (select string_agg(p.tablename || ':' || p.cmd, ',' order by p.tablename, p.cmd) from pg_policies p
    where p.schemaname = 'public' and p.tablename in ('ai_access_requests','ai_activity_logs','ai_oauth_codes'))
                                                                                                                  as policies_expect_requests_insert_select_update_logs_select,
  (has_any_column_privilege('anon', 'public.ai_access_requests', 'select')
    or has_any_column_privilege('anon', 'public.ai_activity_logs', 'select')
    or has_any_column_privilege('authenticated', 'public.ai_activity_logs', 'insert')
    or has_any_column_privilege('authenticated', 'public.ai_activity_logs', 'update')
    or has_table_privilege('authenticated', 'public.ai_activity_logs', 'delete')
    or has_table_privilege('service_role', 'public.ai_activity_logs', 'delete')
    or has_any_column_privilege('service_role', 'public.ai_activity_logs', 'update')
    or has_any_column_privilege('authenticated', 'public.ai_oauth_codes', 'select')
    or has_column_privilege('authenticated', 'public.mcp_access_tokens', 'token_hash', 'select')
    or has_column_privilege('authenticated', 'public.mcp_access_tokens', 'assigned_to', 'insert'))                as anything_left_open_expect_false,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'mcp\_%'
      and has_function_privilege('service_role', p.oid, 'execute'))                                               as server_functions_expect_11,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where ((n.nspname in ('public','app') and p.proname like 'mcp\_%')
        or p.proname in ('ai_oauth_exchange','log_ai_activity','ai_access_allows'))
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
                                                                                                                  as functions_open_to_people_expect_0,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.proname like 'mcp\_%'
      and p.prosrc ~ '(mrp_price|dp_price|price_delta|gst_rate|approved_cost|estimated_cost|grand_total|line_total|\.phone|mobile|gstin)')
                                                                                                                  as functions_reading_prices_or_contacts_expect_0,
  (select count(*) from public.profiles p
    where p.role::text not in ('manager','ops_staff')
      and (app.ai_access_allows(p.id, 'catalogue_stock') or app.ai_access_allows(p.id, 'manager_briefing')))       as other_roles_allowed_expect_0,
  (select count(*) from public.profiles p
    where app.is_price_blocked(p.role::text, p.department) and p.role::text <> 'super_admin'
      and app.ai_access_allows(p.id, 'manager_briefing'))                                                         as warehouse_people_with_briefings_expect_0;
