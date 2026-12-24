-- =====================================================================
-- INDFURN Smart Catalogue - 066_mcp_read_only_tokens.sql
--
--   * mcp_access_tokens: the keys an AI assistant uses on /api/mcp. Only the SHA-256 hash and a short prefix are kept.
--     The owner creates and revokes them; nobody can read a hash back, delete a row or bring a revoked key back.
--   * products.visual_tags: optional words describing how a product looks ("curved back, bouclé, brass legs").
--     products_public shows it. No price column is added anywhere.
--   * public.mcp_*: read-only functions for /api/mcp. Only the server (service_role) may call them, and every one checks
--     the key and its scope again by itself, so a mistake in the app cannot open more than the key allows.
--     The single write is mcp_touch_token, which stamps "last used" at most once in five minutes.
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query. Run after 065, and again after re-running any file
-- that grants every app.* function to authenticated (002, 003, 008-011, 013, 014, 018, 020-022, 025-031). Safe before or after the deploy.
-- Blocks between `-- >>> 066:*` and `-- <<< 066:*` are mirrored verbatim into 001_initial_schema.sql (schema) and
-- 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 066:schema
-- ---------------------------------------------------------------------
-- 1. Keys
-- ---------------------------------------------------------------------
create table if not exists public.mcp_access_tokens (
  id           uuid primary key default gen_random_uuid(),
  label        text not null check (char_length(btrim(label)) between 2 and 80),
  scope        text not null check (scope in ('catalogue_stock','owner_briefing')),
  token_prefix text not null check (token_prefix ~ '^indf_mcp_[0-9a-f]{4}$'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by   uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid references public.profiles(id)
);
create index if not exists mcp_access_tokens_live_hash_idx on public.mcp_access_tokens (token_hash) where revoked_at is null;
create index if not exists mcp_access_tokens_created_by_idx on public.mcp_access_tokens (created_by);
create index if not exists mcp_access_tokens_revoked_by_idx on public.mcp_access_tokens (revoked_by) where revoked_by is not null;

-- ---------------------------------------------------------------------
-- 2. How a product looks, in words
-- ---------------------------------------------------------------------
alter table public.products add column if not exists visual_tags text;
alter table public.products drop constraint if exists products_visual_tags_length;
alter table public.products add constraint products_visual_tags_length
  check (visual_tags is null or char_length(visual_tags) <= 500);

-- ---------------------------------------------------------------------
-- 3. The key check. A key works while it is not revoked AND the owner who made it is still an active owner.
-- ---------------------------------------------------------------------
create or replace function app.mcp_scope(p_token_hash text) returns text
language sql stable security definer set search_path = '' as $$
  select t.scope
    from public.mcp_access_tokens t
    join public.profiles p on p.id = t.created_by
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and p.role::text = 'super_admin' and p.is_active and p.approval_status::text = 'APPROVED'
$$;

create or replace function app.mcp_require(p_token_hash text, p_owner_only boolean) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_scope text := app.mcp_scope(p_token_hash);
begin
  if v_scope is null then
    raise exception 'This access key is not valid' using errcode = '28000';
  end if;
  if p_owner_only and v_scope <> 'owner_briefing' then
    raise exception 'This access key cannot open owner briefings' using errcode = '42501';
  end if;
end $$;

create or replace function public.mcp_verify_token(p_token_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'scope', app.mcp_scope(t.token_hash))
    from public.mcp_access_tokens t
   where t.token_hash = p_token_hash and app.mcp_scope(t.token_hash) is not null
$$;

-- The only write. Nothing but the time, and not more than once in five minutes.
create or replace function public.mcp_touch_token(p_token_hash text) returns void
language sql volatile security definer set search_path = '' as $$
  update public.mcp_access_tokens t
     set last_used_at = now()
   where t.token_hash = p_token_hash and t.revoked_at is null
     and (t.last_used_at is null or t.last_used_at < now() - interval '5 minutes')
$$;

-- ---------------------------------------------------------------------
-- 4. Catalogue reads (both scopes). No price, GST, tag, description, maker or person is selected here.
-- ---------------------------------------------------------------------
-- The first recorded value among these spec names. A custom detail spelled "Frame material" counts as frame_material.
create or replace function app.mcp_spec(p_specs jsonb, p_keys text[]) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(d.value), 200)
    from jsonb_each_text(case when jsonb_typeof(p_specs) = 'object' then p_specs else '{}'::jsonb end) as d
   where lower(replace(btrim(d.key), ' ', '_')) = any (p_keys)
     and btrim(coalesce(d.value, '')) <> ''
   order by array_position(p_keys, lower(replace(btrim(d.key), ' ', '_')))
   limit 1
$$;

-- What the catalogue shows: out of stock also when every live colour is marked out.
create or replace function app.mcp_availability(p_product uuid, p_specs jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select case
           when lower(s.stored) = 'out of stock' or (c.live > 0 and c.gone = c.live) then 'Out of stock'
           when lower(s.stored) = 'ready stock' then 'Ready stock'
           when lower(s.stored) = 'limited stock' then 'Limited stock'
           when lower(s.stored) = 'made to order' then 'Made to order'
         end
    from (select app.mcp_spec(p_specs, array['availability']) as stored) s
   cross join (
     select count(*) as live,
            count(*) filter (where coalesce(p_specs -> 'out_of_stock_variants', '[]'::jsonb) ? v.id::text) as gone
       from public.product_variants v
      where v.product_id = p_product and v.is_active
   ) c
$$;

-- One product as the server needs it. `photo` values are Storage paths: the app turns them into small pictures and never sends them on.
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
                      'photo', v.images[1]) order by v.is_hero desc, v.variant_sku)
               from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
    from public.products p
    left join public.product_extras e on e.product_id = p.id
   where p.id = p_product and p.publish_status = 'PUBLISHED'
$$;

create or replace function public.mcp_catalogue_taxonomy(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, false);
  return (
    with pool as (
      select p.id, p.brand::text as brand, p.categories, p.is_active, app.mcp_availability(p.id, p.specs) as availability
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ),
    cats as (
      select btrim(c.name) as name, count(*) filter (where pool.is_active) as live, count(*) filter (where not pool.is_active) as hidden
        from pool cross join lateral unnest(pool.categories) as c(name)
       where btrim(c.name) <> ''
       group by btrim(c.name)
    ),
    colours as (
      select min(btrim(v.color_name)) as name, count(distinct v.product_id) as products
        from public.product_variants v
        join pool on pool.id = v.product_id and pool.is_active
       where v.is_active and btrim(v.color_name) <> ''
       group by lower(btrim(v.color_name))
       order by count(distinct v.product_id) desc, 1
       limit 200
    )
    select jsonb_build_object(
      'live', (select count(*) from pool where is_active),
      'hidden', (select count(*) from pool where not is_active),
      'brands', (select coalesce(jsonb_agg(jsonb_build_object('name', b.brand, 'live', b.live, 'hidden', b.hidden) order by b.brand), '[]'::jsonb)
                   from (select brand, count(*) filter (where is_active) as live, count(*) filter (where not is_active) as hidden
                           from pool group by brand) b),
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'live', c.live, 'hidden', c.hidden) order by c.live desc, c.name), '[]'::jsonb) from cats c),
      'colours', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'products', c.products) order by c.products desc, c.name), '[]'::jsonb) from colours c),
      'availability', (select coalesce(jsonb_agg(jsonb_build_object('name', a.availability, 'products', a.n) order by a.n desc), '[]'::jsonb)
                         from (select availability, count(*) as n from pool where is_active group by availability) a)));
end $$;

-- Any word may match; more matching words come first. p_code is the typed text as letters and digits only.
create or replace function public.mcp_catalogue_search(
  p_token_hash text, p_words text[] default '{}', p_code text default null, p_brand text default null, p_category text default null,
  p_availability text default null, p_colour text default null, p_include_hidden boolean default false,
  p_limit int default 15, p_offset int default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_words    text[] := coalesce(p_words[1:12], '{}');
  v_code     text := case when char_length(coalesce(p_code, '')) >= 4 then upper(p_code) end;
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_colour   text := nullif(lower(btrim(coalesce(p_colour, ''))), '');
  v_limit    int := least(greatest(coalesce(p_limit, 15), 1), 30);
  v_offset   int := least(greatest(coalesce(p_offset, 0), 0), 5000);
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
         and (v_category is null or exists (select 1 from unnest(p.categories) as x(name) where position(v_category in lower(x.name)) > 0))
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

-- By id (up to 8, in the order asked), or the one product behind a product or colour code, typed with or without its dashes.
create or replace function public.mcp_catalogue_products(p_token_hash text, p_ids uuid[] default null, p_code text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids  uuid[] := p_ids[1:8];
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_bare text := regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
begin
  perform app.mcp_require(p_token_hash, false);
  if v_ids is null and char_length(v_bare) >= 2 then
    select array[f.id] into v_ids from (
      select p.id,
             case when p.sku_code = v_code then 1
                  when exists (select 1 from public.product_variants v where v.product_id = p.id and v.variant_sku = v_code) then 2
                  when regexp_replace(p.sku_code, '[^A-Z0-9]', '', 'g') = v_bare then 3
                  when exists (select 1 from public.product_variants v
                                where v.product_id = p.id and regexp_replace(v.variant_sku, '[^A-Z0-9]', '', 'g') = v_bare) then 4
             end as rank
        from public.products p
       where p.publish_status = 'PUBLISHED'
    ) f
    where f.rank is not null
    order by f.rank, f.id
    limit 1;
  end if;
  return (
    select coalesce(jsonb_agg(x.item order by x.place), '[]'::jsonb)
      from (select app.mcp_product(i.id) as item, min(i.place) as place
              from unnest(coalesce(v_ids, '{}'::uuid[])) with ordinality as i(id, place)
             group by i.id) x
     where x.item is not null);
end $$;

-- ---------------------------------------------------------------------
-- 5. Owner briefings (scope owner_briefing only). Counts, product names, firm names and staff names. No amount, phone,
--    address, customer, note or document.
-- ---------------------------------------------------------------------
-- The same rules as the scoreboard (026): visits by their time, quotations by the day they were issued, cancelled ones left out.
create or replace function public.mcp_sales_briefing(p_token_hash text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  perform app.mcp_require(p_token_hash, true);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then
    raise exception 'Choose a period of up to one month' using errcode = '22023';
  end if;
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
          select p.name, p.sku_code, p.brand::text as brand, q.pieces, q.quotations
            from quoted q join public.products p on p.id = q.product_id
           order by q.pieces desc, q.quotations desc, p.name limit 10) t),
      'active_staff', (select count(*) from team where visits + quotations > 0),
      'team', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.visits + t.quotations desc, t.name), '[]'::jsonb) from (
          select name, visits, quotations from team where visits + quotations > 0
           order by visits + quotations desc, name limit 20) t)));
end $$;

-- The owner's own Pending figures (043, 062, 065), read without a signed-in session.
create or replace function public.mcp_pending_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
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
         where o.status::text = 'ACTIVE' and o.dealer_code is not null and o.logo_path is null)));
end $$;

create or replace function public.mcp_complaints_summary(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.mcp_require(p_token_hash, true);
  return (
    with open_tickets as (
      select c.id, c.token_no, c.status, c.created_at, o.shop_name as firm, coalesce(p.name, c.product_text) as product,
             coalesce(d.priority, i.priority, 'NORMAL') as priority,
             greatest((now() at time zone 'Asia/Kolkata')::date - (c.created_at at time zone 'Asia/Kolkata')::date, 0) as age_days
        from public.dealer_complaints c
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions d on d.complaint_id = c.id
        left join public.complaint_inspections i on i.complaint_id = c.id
       where c.status not in ('CLOSED','REJECTED')
    )
    select jsonb_build_object(
      'open', (select count(*) from open_tickets),
      'high_priority', (select count(*) from open_tickets where priority = 'HIGH'),
      'by_status', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
                      from (select status, count(*) as n from open_tickets group by status) s),
      'tickets', (
        select coalesce(jsonb_agg(to_jsonb(t) order by (t.priority = 'HIGH') desc, t.age_days desc, t.ticket_no), '[]'::jsonb) from (
          select k.token_no as ticket_no, k.firm, k.product, k.status, k.priority, k.age_days,
                 (select coalesce(jsonb_agg(distinct w.duty), '[]'::jsonb) from public.complaint_tasks w
                   where w.complaint_id = k.id and w.role = 'OWNER' and w.status = 'OPEN') as open_with
            from open_tickets k
           order by (k.priority = 'HIGH') desc, k.age_days desc, k.token_no
           limit 40) t)));
end $$;

-- How many dealer firms saved each product (059). One firm counts once per product; no firm is named.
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
    )
    select jsonb_build_object(
      'saves', (select count(*) from saved),
      'products', (select count(distinct product_id) from saved),
      'dealers', (select count(distinct dealer_org_id) from saved),
      'top_products', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.saves desc, t.name), '[]'::jsonb) from (
          select p.name, p.sku_code, p.brand::text as brand, p.is_active, app.mcp_availability(p.id, p.specs) as availability, count(*) as saves
            from saved s join public.products p on p.id = s.product_id
           group by p.id
           order by count(*) desc, p.name
           limit 15) t)));
end $$;
-- <<< 066:schema

-- >>> 066:access
-- Same columns and rules as 018, visual_tags appended (CREATE OR REPLACE may only append).
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());
revoke all on public.products_public from public, anon, authenticated;
grant select on public.products_public to authenticated;

-- The owner sees, creates and revokes keys. Nobody reads a hash through the API, nobody deletes a row.
alter table public.mcp_access_tokens enable row level security;
revoke all on public.mcp_access_tokens from public, anon, authenticated, service_role;
grant select (id, label, scope, token_prefix, created_by, created_at, last_used_at, revoked_at, revoked_by)
  on public.mcp_access_tokens to authenticated;
grant insert (label, scope, token_prefix, token_hash, created_by) on public.mcp_access_tokens to authenticated;
grant update (revoked_at, revoked_by) on public.mcp_access_tokens to authenticated;

drop policy if exists mcp_access_tokens_owner_select on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_select on public.mcp_access_tokens for select to authenticated
  using ((select app.role())::text = 'super_admin');
drop policy if exists mcp_access_tokens_owner_insert on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_insert on public.mcp_access_tokens for insert to authenticated
  with check ((select app.role())::text = 'super_admin' and created_by = (select auth.uid()) and revoked_at is null);
-- Revoke only: a live key can be stamped, a revoked one can never be touched again.
drop policy if exists mcp_access_tokens_owner_revoke on public.mcp_access_tokens;
create policy mcp_access_tokens_owner_revoke on public.mcp_access_tokens for update to authenticated
  using ((select app.role())::text = 'super_admin' and revoked_at is null)
  with check ((select app.role())::text = 'super_admin' and revoked_at is not null and revoked_by = (select auth.uid()));

revoke all on function app.mcp_scope(text) from public, anon, authenticated;
revoke all on function app.mcp_require(text, boolean) from public, anon, authenticated;
revoke all on function app.mcp_spec(jsonb, text[]) from public, anon, authenticated;
revoke all on function app.mcp_availability(uuid, jsonb) from public, anon, authenticated;
revoke all on function app.mcp_product(uuid) from public, anon, authenticated;

revoke all on function public.mcp_verify_token(text) from public, anon, authenticated;
revoke all on function public.mcp_touch_token(text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_taxonomy(text) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_search(text, text[], text, text, text, text, text, boolean, int, int) from public, anon, authenticated;
revoke all on function public.mcp_catalogue_products(text, uuid[], text) from public, anon, authenticated;
revoke all on function public.mcp_sales_briefing(text, date, date) from public, anon, authenticated;
revoke all on function public.mcp_pending_summary(text) from public, anon, authenticated;
revoke all on function public.mcp_complaints_summary(text) from public, anon, authenticated;
revoke all on function public.mcp_demand_summary(text) from public, anon, authenticated;
grant execute on function public.mcp_verify_token(text) to service_role;
grant execute on function public.mcp_touch_token(text) to service_role;
grant execute on function public.mcp_catalogue_taxonomy(text) to service_role;
grant execute on function public.mcp_catalogue_search(text, text[], text, text, text, text, text, boolean, int, int) to service_role;
grant execute on function public.mcp_catalogue_products(text, uuid[], text) to service_role;
grant execute on function public.mcp_sales_briefing(text, date, date) to service_role;
grant execute on function public.mcp_pending_summary(text) to service_role;
grant execute on function public.mcp_complaints_summary(text) to service_role;
grant execute on function public.mcp_demand_summary(text) to service_role;
-- <<< 066:access

-- ---------------------------------------------------------------------
-- Check row.
-- ---------------------------------------------------------------------
select 'migration 066 applied' as status,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'products_public' and column_name = 'visual_tags')            as visual_tags_in_view_expect_1,
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'products_public' and column_name ~ '(price|dp_|mrp|delta|gst)') as price_columns_in_view_expect_0,
  (select c.relrowsecurity from pg_class c where c.oid = 'public.mcp_access_tokens'::regclass)                    as keys_rls_on_expect_true,
  (select string_agg(p.cmd, ',' order by p.cmd) from pg_policies p
    where p.schemaname = 'public' and p.tablename = 'mcp_access_tokens')                                          as key_policies_expect_insert_select_update,
  (has_any_column_privilege('anon', 'public.mcp_access_tokens', 'select')
    or has_column_privilege('authenticated', 'public.mcp_access_tokens', 'token_hash', 'select')
    or has_table_privilege('authenticated', 'public.mcp_access_tokens', 'delete')
    or has_table_privilege('service_role', 'public.mcp_access_tokens', 'select'))                                 as hash_or_delete_open_expect_false,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'mcp\_%'
      and has_function_privilege('service_role', p.oid, 'execute'))                                               as server_functions_expect_9,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.proname like 'mcp\_%'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
                                                                                                                  as functions_open_to_people_expect_0,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.proname like 'mcp\_%'
      and p.prosrc ~ '(mrp_price|dp_price|price_delta|gst_rate|approved_cost|estimated_cost|grand_total|line_total|\.phone|mobile|gstin)')
                                                                                                                  as functions_reading_prices_or_contacts_expect_0,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','app') and p.proname like 'mcp\_%' and p.provolatile = 'v')                       as functions_that_can_write_expect_1;
