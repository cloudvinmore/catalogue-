-- =====================================================================
-- INDFURN Smart Catalogue: 055_dealer_catalogue_access_rules.sql (2026-12-21)
-- Idempotent. Run after 054, as one query. Safe before or after deploying the code that goes with it:
-- older code ignores the new columns and RPCs; newer code treats a missing RPC (PGRST202) as defaults.
-- Run 055 again after re-running 002, 030, 031, 033, 043 or 044 (they restore the older views,
-- admin_list_dealers, the app.* execute grant on catalogue_access_count, or the complaint insert path).
-- 001 carries `>>> 055:schema` and 002 carries `>>> 055:access`, verbatim.
--
-- Per-dealer catalogue access (docs/DEC21_DEALER_CATALOGUE_ACCESS_PLAN.md):
--   * Typed rule columns on dealer_orgs (defaults = today's behaviour: all products in allowed_brands).
--   * Pure immutable predicates (app.catalogue_price_ok, app.dealer_product_in_scope, app.dealer_variant_in_scope)
--     shared by both views, the approver-only count helper and the verification row.
--   * Approver RPCs: admin_set_dealer_catalogue_access, admin_dealer_catalogue_index, and admin_list_dealers
--     (031 body preserved verbatim + 'catalogue_access'). Price-limit read/write and count guard respect
--     view_mrp / view_dp so no caller without price access gets a DP or MRP oracle.
--   * Dealer read RPC: my_dealer_catalogue_shape (opaque salted stamp + visible brands from dealer_products).
--   * dealer_products / dealer_variants keep their exact 043 column lists (18 / 11) and select-only grants.
--   * dealer_complaints product_text snapshot trigger + one-time backfill where product_text is null.
-- =====================================================================

-- >>> 055:schema
-- ---------------------------------------------------------------------
-- 1. Columns, FK index and named check constraints on public.dealer_orgs
-- ---------------------------------------------------------------------
alter table public.dealer_orgs
  add column if not exists allowed_categories          text[],                          -- null = all categories
  add column if not exists product_filter_mode         text not null default 'EXCLUDE',
  add column if not exists hidden_product_ids          uuid[] not null default '{}',
  add column if not exists allowed_product_ids         uuid[] not null default '{}',
  add column if not exists hidden_variant_ids          uuid[] not null default '{}',
  add column if not exists min_price                   numeric(12,2),
  add column if not exists max_price                   numeric(12,2),
  add column if not exists price_filter_basis          text not null default 'MRP',
  add column if not exists catalogue_access_updated_at timestamptz,
  add column if not exists catalogue_access_updated_by uuid references public.profiles(id) on delete set null;
create index if not exists dealer_orgs_access_updated_by_idx on public.dealer_orgs(catalogue_access_updated_by);

alter table public.dealer_orgs drop constraint if exists dealer_orgs_filter_mode_check;
alter table public.dealer_orgs add  constraint dealer_orgs_filter_mode_check check (product_filter_mode in ('EXCLUDE','INCLUDE'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_basis_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_basis_check check (price_filter_basis in ('MRP','DP'));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_price_range_check;
alter table public.dealer_orgs add  constraint dealer_orgs_price_range_check check (
  (min_price is null or min_price > 0) and (max_price is null or max_price > 0)
  and (min_price is null or max_price is null or min_price <= max_price));
alter table public.dealer_orgs drop constraint if exists dealer_orgs_access_lists_check;
alter table public.dealer_orgs add  constraint dealer_orgs_access_lists_check check (
  (allowed_categories is null or (cardinality(allowed_categories) between 1 and 100 and array_position(allowed_categories, null) is null))
  and cardinality(hidden_product_ids) <= 2000 and array_position(hidden_product_ids, null) is null
  and cardinality(allowed_product_ids) <= 2000 and array_position(allowed_product_ids, null) is null
  and cardinality(hidden_variant_ids) <= 5000 and array_position(hidden_variant_ids, null) is null);

-- ---------------------------------------------------------------------
-- 2. Pure predicates (no table access; mirrored in TypeScript by src/lib/dealer/catalogue-access.ts)
-- ---------------------------------------------------------------------
create or replace function app.catalogue_price_ok(p_price numeric, p_min numeric, p_max numeric) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (p_min is null and p_max is null)
      or (p_price is not null and (p_min is null or p_price >= p_min) and (p_max is null or p_price <= p_max))
$$;

create or replace function app.dealer_product_in_scope(
  p_product uuid, p_categories text[], p_mrp numeric, p_dp numeric,
  a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select (a_categories is null or coalesce(p_categories, '{}') && a_categories)
     and (case when a_mode = 'INCLUDE' then p_product = any(coalesce(a_allowed, '{}'))
               else not (p_product = any(coalesce(a_hidden, '{}'))) end)
     and app.catalogue_price_ok(case when a_basis = 'DP' then p_dp else p_mrp end, a_min, a_max)
$$;

create or replace function app.dealer_variant_in_scope(
  p_variant uuid, p_delta numeric, p_mrp numeric, p_dp numeric,
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select not (p_variant = any(coalesce(a_hidden_variants, '{}')))
     and app.catalogue_price_ok((case when a_basis = 'DP' then p_dp else p_mrp end) + coalesce(p_delta, 0), a_min, a_max)
$$;

-- Approver-side count (reads prices: never executable by authenticated, see access block).
create or replace function app.catalogue_access_count(
  a_brands public.brand_pool[], a_categories text[], a_mode text, a_hidden uuid[], a_allowed uuid[],
  a_hidden_variants uuid[], a_min numeric, a_max numeric, a_basis text
) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int
    from public.products p
   where p.is_active and p.publish_status::text = 'PUBLISHED' and p.brand = any(a_brands)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
                                     a_categories, a_mode, a_hidden, a_allowed, a_min, a_max, a_basis)
     and (not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)
          or exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active
                       and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
                                                       a_hidden_variants, a_min, a_max, a_basis)))
$$;

-- ---------------------------------------------------------------------
-- 3. Approver write RPC: brands, categories, mode, model/colour lists, price limit
-- ---------------------------------------------------------------------
create or replace function public.admin_set_dealer_catalogue_access(p_org uuid, p_access jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cur             record;
  v_brands          public.brand_pool[];
  v_categories      text[];
  v_mode            text;
  v_hidden_products uuid[];
  v_allowed_products uuid[];
  v_hidden_variants uuid[];
  v_price           jsonb;
  v_min             numeric(12,2);
  v_max             numeric(12,2);
  v_basis           text;
  v_can_stored      boolean;
  v_can_effective   boolean;
  v_has_rule        boolean;
  v_uuid_re         constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_amount_re       constant text := '^\d{1,10}(\.\d{1,2})?$';
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_access is null
     or jsonb_typeof(p_access) <> 'object'
     or (p_access - array['brands','categories','mode','hidden_product_ids','allowed_product_ids','hidden_variant_ids','price']) <> '{}'::jsonb then
    raise exception 'Bad catalogue access' using errcode = '22023';
  end if;

  select o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
         o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis
    into v_cur
    from public.dealer_orgs o
   where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED'
     for update;
  if not found then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;

  -- brands (required): check element types and enum text before casting to public.brand_pool.
  if not (p_access ? 'brands') or jsonb_typeof(p_access->'brands') <> 'array' then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_access->'brands') as el
     where jsonb_typeof(el) <> 'string'
        or not ((el #>> '{}') = any(enum_range(null::public.brand_pool)::text[]))
  ) then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct b::public.brand_pool order by b::public.brand_pool), '{}')
    into v_brands
    from jsonb_array_elements_text(p_access->'brands') as b;
  if cardinality(v_brands) = 0 then
    raise exception 'Choose at least one brand' using errcode = '22023';
  end if;

  -- categories: null (or absent) = all categories; else 1..100 trimmed distinct non-empty strings <= 60 chars.
  if not (p_access ? 'categories') or jsonb_typeof(p_access->'categories') = 'null' then
    v_categories := null;
  elsif jsonb_typeof(p_access->'categories') <> 'array' then
    raise exception 'Choose at least one category, or All categories' using errcode = '22023';
  else
    if exists (select 1 from jsonb_array_elements(p_access->'categories') as el where jsonb_typeof(el) <> 'string') then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements_text(p_access->'categories') as c
       where char_length(btrim(c)) > 60
    ) then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct btrim(c) order by btrim(c)), '{}')
      into v_categories
      from jsonb_array_elements_text(p_access->'categories') as c
     where btrim(c) <> '';
    if cardinality(v_categories) not between 1 and 100 then
      raise exception 'Choose at least one category, or All categories' using errcode = '22023';
    end if;
  end if;

  -- mode: EXCLUDE (default when absent) or INCLUDE.
  if not (p_access ? 'mode') or jsonb_typeof(p_access->'mode') = 'null' then
    v_mode := 'EXCLUDE';
  elsif jsonb_typeof(p_access->'mode') <> 'string' or (p_access->>'mode') not in ('EXCLUDE','INCLUDE') then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    v_mode := p_access->>'mode';
  end if;

  -- hidden_product_ids (cap 2000): validate regex before casting to uuid; keep only existing products.
  if not (p_access ? 'hidden_product_ids') or jsonb_typeof(p_access->'hidden_product_ids') = 'null' then
    v_hidden_products := '{}';
  elsif jsonb_typeof(p_access->'hidden_product_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'hidden_product_ids') > 2000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'hidden_product_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct p.id order by p.id), '{}')
      into v_hidden_products
      from jsonb_array_elements_text(p_access->'hidden_product_ids') as u
      join public.products p on p.id = u::uuid;
  end if;

  -- allowed_product_ids (cap 2000): validate regex before casting to uuid; keep only existing products.
  if not (p_access ? 'allowed_product_ids') or jsonb_typeof(p_access->'allowed_product_ids') = 'null' then
    v_allowed_products := '{}';
  elsif jsonb_typeof(p_access->'allowed_product_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'allowed_product_ids') > 2000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'allowed_product_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct p.id order by p.id), '{}')
      into v_allowed_products
      from jsonb_array_elements_text(p_access->'allowed_product_ids') as u
      join public.products p on p.id = u::uuid;
  end if;

  -- hidden_variant_ids (cap 5000): validate regex before casting to uuid; keep only existing variants.
  if not (p_access ? 'hidden_variant_ids') or jsonb_typeof(p_access->'hidden_variant_ids') = 'null' then
    v_hidden_variants := '{}';
  elsif jsonb_typeof(p_access->'hidden_variant_ids') <> 'array' then
    raise exception 'Bad catalogue access' using errcode = '22023';
  else
    if jsonb_array_length(p_access->'hidden_variant_ids') > 5000 then
      raise exception 'Too many models selected' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_access->'hidden_variant_ids') as el
       where jsonb_typeof(el) <> 'string' or (el #>> '{}') !~ v_uuid_re
    ) then
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct v.id order by v.id), '{}')
      into v_hidden_variants
      from jsonb_array_elements_text(p_access->'hidden_variant_ids') as u
      join public.product_variants v on v.id = u::uuid;
  end if;

  -- price: absent keeps stored bounds untouched; present requires caller to hold the flag for stored and new basis.
  v_min   := v_cur.min_price;
  v_max   := v_cur.max_price;
  v_basis := v_cur.price_filter_basis;

  if p_access ? 'price' then
    v_can_stored := coalesce(
      case v_cur.price_filter_basis
        when 'DP' then app.has_permission('view_dp')
        else app.has_permission('view_mrp')
      end, false);
    if (v_cur.min_price is not null or v_cur.max_price is not null) and not v_can_stored then
      raise exception 'A price limit set by someone with price access applies. Ask the owner to change it' using errcode = '42501';
    end if;

    if jsonb_typeof(p_access->'price') = 'null' then
      v_min   := null;
      v_max   := null;
      v_basis := 'MRP';
    elsif jsonb_typeof(p_access->'price') = 'object' then
      v_price := p_access->'price';
      if (v_price - array['basis','min','max']) <> '{}'::jsonb then
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;
      if not (v_price ? 'basis') or jsonb_typeof(v_price->'basis') <> 'string' or (v_price->>'basis') not in ('MRP','DP') then
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;
      v_basis := v_price->>'basis';
      if v_basis = 'DP' and not coalesce(app.has_permission('view_dp'), false) then
        raise exception 'Only someone with dealer price access can limit by dealer price' using errcode = '42501';
      end if;
      if v_basis = 'MRP' and not coalesce(app.has_permission('view_mrp'), false) then
        raise exception 'You need price access to set a price limit' using errcode = '42501';
      end if;

      if not (v_price ? 'min') or jsonb_typeof(v_price->'min') = 'null' then
        v_min := null;
      elsif jsonb_typeof(v_price->'min') in ('string','number') and (v_price->>'min') ~ v_amount_re then
        v_min := (v_price->>'min')::numeric(12,2);
        if v_min <= 0 then
          raise exception 'Price limit must be above zero' using errcode = '22023';
        end if;
      else
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;

      if not (v_price ? 'max') or jsonb_typeof(v_price->'max') = 'null' then
        v_max := null;
      elsif jsonb_typeof(v_price->'max') in ('string','number') and (v_price->>'max') ~ v_amount_re then
        v_max := (v_price->>'max')::numeric(12,2);
        if v_max <= 0 then
          raise exception 'Price limit must be above zero' using errcode = '22023';
        end if;
      else
        raise exception 'Bad catalogue access' using errcode = '22023';
      end if;

      if v_min is null and v_max is null then
        raise exception 'Enter a minimum or maximum price' using errcode = '22023';
      end if;
      if v_min is not null and v_max is not null and v_min > v_max then
        raise exception 'Minimum price cannot be above maximum price' using errcode = '22023';
      end if;
    else
      raise exception 'Bad catalogue access' using errcode = '22023';
    end if;
  end if;

  -- Zero-visible guard (only when a non-default rule applies). Pass bounds ONLY when the caller may see that basis,
  -- so a caller without price access never gets an oracle for hidden prices.
  v_has_rule := (
    v_categories is not null
    or v_mode = 'INCLUDE'
    or cardinality(v_hidden_products) > 0
    or cardinality(v_allowed_products) > 0
    or cardinality(v_hidden_variants) > 0
    or v_min is not null
    or v_max is not null
  );
  if v_has_rule then
    v_can_effective := coalesce(
      case v_basis
        when 'DP' then app.has_permission('view_dp')
        else app.has_permission('view_mrp')
      end, false);
    if app.catalogue_access_count(
         v_brands, v_categories, v_mode, v_hidden_products, v_allowed_products, v_hidden_variants,
         case when v_can_effective then v_min end,
         case when v_can_effective then v_max end,
         v_basis
       ) = 0 then
      raise exception 'No model would be visible to this dealer. Widen the filter' using errcode = 'P0001';
    end if;
  end if;

  update public.dealer_orgs
     set allowed_brands              = v_brands,
         allowed_categories          = v_categories,
         product_filter_mode         = v_mode,
         hidden_product_ids          = v_hidden_products,
         allowed_product_ids         = v_allowed_products,
         hidden_variant_ids          = v_hidden_variants,
         min_price                   = v_min,
         max_price                   = v_max,
         price_filter_basis          = v_basis,
         catalogue_access_updated_at = now(),
         catalogue_access_updated_by = auth.uid()
   where id = p_org;
end $$;

-- ---------------------------------------------------------------------
-- 4. admin_list_dealers: exact 031 body (latest live definition across 031..054) + catalogue_access
-- ---------------------------------------------------------------------
create or replace function public.admin_list_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dealers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'status', o.status,
               'contact_name', o.contact_name, 'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
               'salesperson_id', o.salesperson_id, 'max_sub_users', o.max_sub_users,
               'seats_requested', o.seats_requested,
               'created_at', o.created_at, 'approved_at', o.approved_at, 'status_changed_at', o.status_changed_at,
               'pricing', (select jsonb_build_object('policy', r.policy, 'markup_pct', r.markup_pct)
                             from public.dealer_pricing r where r.dealer_org_id = o.id and r.profile_id is null),
               'catalogue_access', jsonb_build_object(
                 'categories', to_jsonb(o.allowed_categories),
                 'mode', o.product_filter_mode,
                 'hidden_product_ids', to_jsonb(o.hidden_product_ids),
                 'allowed_product_ids', to_jsonb(o.allowed_product_ids),
                 'hidden_variant_ids', to_jsonb(o.hidden_variant_ids),
                 'price', case
                   when o.min_price is null and o.max_price is null then null
                   when coalesce(case o.price_filter_basis when 'DP' then app.has_permission('view_dp') else app.has_permission('view_mrp') end, false)
                     then jsonb_build_object('basis', o.price_filter_basis, 'min', o.min_price, 'max', o.max_price)
                   else jsonb_build_object('locked', true)
                 end,
                 'updated_at', o.catalogue_access_updated_at),
               'owner', (
                 select jsonb_build_object(
                          'id', p.id, 'approval_status', p.approval_status, 'activated_at', p.activated_at,
                          'is_active', p.is_active,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null))
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_owner'
                  order by p.created_at
                  limit 1),
               'staff', (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', p.id, 'code', p.employee_code, 'name', p.full_name, 'mobile', p.phone,
                          'approval_status', p.approval_status, 'is_active', p.is_active, 'activated_at', p.activated_at,
                          'device', (select jsonb_build_object('ua_summary', d.ua_summary, 'bound_at', d.bound_at, 'last_seen_at', d.last_seen_at)
                                       from public.staff_devices d
                                      where d.profile_id = p.id and d.kind = 'dealer' and d.revoked_at is null)
                        ) order by p.created_at), '[]'::jsonb)
                   from public.profiles p
                  where p.dealer_org_id = o.id and p.role::text = 'dealer_staff' and p.approval_status::text <> 'REJECTED')
             ) order by o.created_at desc), '[]'::jsonb)
        from public.dealer_orgs o
       where o.dealer_code is not null),
    'salespeople', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
        from public.profiles p
       where app.is_dealer_salesperson(p.id)),
    'blocks', (
      select coalesce(jsonb_agg(to_jsonb(b) order by b.created_at desc), '[]'::jsonb)
        from (
          select e.id, e.employee_code, p.full_name, o.shop_name as firm, e.reason, e.ua_summary, e.ip_hint, e.created_at
            from public.device_block_events e
            join public.profiles p on p.id = e.profile_id
            left join public.dealer_orgs o on o.id = p.dealer_org_id
           where p.role::text in ('dealer_owner','dealer_staff') and e.created_at >= now() - interval '30 days'
           order by e.created_at desc
           limit 100
        ) b)
  );
end $$;

-- ---------------------------------------------------------------------
-- 5. Approver catalogue index (price keys stripped completely when caller lacks view_mrp / view_dp)
-- ---------------------------------------------------------------------
create or replace function public.admin_dealer_catalogue_index() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mrp boolean := coalesce(app.has_permission('view_mrp'), false);
  v_dp  boolean := coalesce(app.has_permission('view_dp'), false);
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'can', jsonb_build_object('mrp', v_mrp, 'dp', v_dp),
    'products', coalesce((
      select jsonb_agg(
               jsonb_strip_nulls(jsonb_build_object(
                 'id', p.id,
                 'sku_code', p.sku_code,
                 'name', p.name,
                 'brand', p.brand,
                 'categories', to_jsonb(p.categories),
                 'availability', p.specs ->> 'availability',
                 'hero_path', (
                   select v.images[1]
                     from public.product_variants v
                    where v.product_id = p.id and v.is_active and cardinality(v.images) > 0
                    order by v.is_hero desc, v.variant_sku
                    limit 1
                 ),
                 'mrp_price', case when v_mrp then p.mrp_price end,
                 'dp_price', case when v_dp then p.dp_price end,
                 'variants', coalesce((
                   select jsonb_agg(
                            jsonb_strip_nulls(jsonb_build_object(
                              'id', v.id,
                              'variant_sku', v.variant_sku,
                              'color_name', v.color_name,
                              'color_hex', v.color_hex,
                              'price_delta', case when v_mrp then v.price_delta end
                            )) order by v.is_hero desc, v.variant_sku
                          )
                     from public.product_variants v
                    where v.product_id = p.id and v.is_active
                 ), '[]'::jsonb)
               )) order by p.name, p.sku_code
             )
        from public.products p
       where p.is_active and p.publish_status::text = 'PUBLISHED'
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------
-- 6. Complaint product name snapshot trigger + approved one-time backfill
-- ---------------------------------------------------------------------
create or replace function app.dealer_complaint_product_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is not null and new.product_text is null then
    select left(p.name, 200) into new.product_text from public.products p where p.id = new.product_id;
  end if;
  return new;
end $$;
drop trigger if exists dealer_complaints_aa_product_name on public.dealer_complaints;
create trigger dealer_complaints_aa_product_name before insert on public.dealer_complaints
  for each row execute function app.dealer_complaint_product_name();

-- One-time fill (idempotent: only rows still null). The only update trigger on dealer_complaints is `after update of status`.
update public.dealer_complaints c set product_text = left(p.name, 200)
  from public.products p where p.id = c.product_id and c.product_text is null;
-- <<< 055:schema

-- >>> 055:access
-- ---------------------------------------------------------------------
-- 7. Dealer catalogue views: exact 043 column lists (18 / 11) in the same order + dealer_orgs access rules
-- ---------------------------------------------------------------------
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'MRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and (not exists (select 1 from public.product_variants v0 where v0.product_id = p.id and v0.is_active)
          or exists (select 1 from public.product_variants v1 where v1.product_id = p.id and v1.is_active
                       and app.dealer_variant_in_scope(v1.id, v1.price_delta, p.mrp_price, p.dp_price,
                             o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis)));

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'MRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.dealer_orgs o on o.id = r.org_id
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status::text = 'PUBLISHED' and coalesce(c.is_visible, true)
     and app.dealer_product_in_scope(p.id, p.categories, p.mrp_price, p.dp_price,
           o.allowed_categories, o.product_filter_mode, o.hidden_product_ids, o.allowed_product_ids,
           o.min_price, o.max_price, o.price_filter_basis)
     and app.dealer_variant_in_scope(v.id, v.price_delta, p.mrp_price, p.dp_price,
           o.hidden_variant_ids, o.min_price, o.max_price, o.price_filter_basis);

revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- The only new dealer-callable RPC. Placed after dealer_products so fresh 001 -> 002 installs validate the view cleanly.
create or replace function public.my_dealer_catalogue_shape() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'stamp', left(md5(o.id::text || ':' || coalesce(o.catalogue_access_updated_at::text, '') || ':' || array_to_string(o.allowed_brands, ',')), 12),
    'brands', coalesce((select jsonb_agg(distinct d.brand order by d.brand) from public.dealer_products d), '[]'::jsonb))
    from public.dealer_orgs o
   where o.id = app.dealer_org_id() and app.session_ok() and app.role()::text in ('dealer_owner','dealer_staff')
$$;

-- ---------------------------------------------------------------------
-- 8. Function privileges
-- ---------------------------------------------------------------------
-- Pure predicates stay executable for the view's caller (no table access).
revoke all on function app.catalogue_price_ok(numeric, numeric, numeric) from public, anon;
grant execute on function app.catalogue_price_ok(numeric, numeric, numeric) to authenticated, service_role;
revoke all on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_product_in_scope(uuid, text[], numeric, numeric, text[], text, uuid[], uuid[], numeric, numeric, text) to authenticated, service_role;
revoke all on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) from public, anon;
grant execute on function app.dealer_variant_in_scope(uuid, numeric, numeric, numeric, uuid[], numeric, numeric, text) to authenticated, service_role;
-- Count reads prices (never callable by signed-in users: a direct call would be a DP oracle).
revoke all on function app.catalogue_access_count(public.brand_pool[], text[], text, uuid[], uuid[], uuid[], numeric, numeric, text) from public, anon, authenticated;
revoke all on function app.dealer_complaint_product_name() from public, anon, authenticated;

revoke all on function public.admin_set_dealer_catalogue_access(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_dealer_catalogue_access(uuid, jsonb) to authenticated;
revoke all on function public.admin_dealer_catalogue_index() from public, anon;
grant execute on function public.admin_dealer_catalogue_index() to authenticated;
revoke all on function public.admin_list_dealers() from public, anon;
grant execute on function public.admin_list_dealers() to authenticated;
revoke all on function public.my_dealer_catalogue_shape() from public, anon;
grant execute on function public.my_dealer_catalogue_shape() to authenticated;
-- <<< 055:access

-- Verification: one row.
select 'migration 055 applied' as status,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_orgs'
           and column_name in (
             'allowed_categories','product_filter_mode','hidden_product_ids','allowed_product_ids',
             'hidden_variant_ids','min_price','max_price','price_filter_basis',
             'catalogue_access_updated_at','catalogue_access_updated_by'
           )) as access_columns_expect_10,
       (select count(*) from pg_constraint
         where conrelid = 'public.dealer_orgs'::regclass
           and conname in (
             'dealer_orgs_filter_mode_check','dealer_orgs_price_basis_check',
             'dealer_orgs_price_range_check','dealer_orgs_access_lists_check'
           )) as access_checks_expect_4,
       (select count(*) from public.dealer_orgs
         where allowed_categories is not null
            or product_filter_mode <> 'EXCLUDE'
            or cardinality(hidden_product_ids) > 0
            or cardinality(allowed_product_ids) > 0
            or cardinality(hidden_variant_ids) > 0
            or min_price is not null
            or max_price is not null) as firms_with_custom_rules,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_products') as dealer_products_columns_expect_18,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_variants') as dealer_variants_columns_expect_11,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('dealer_products','dealer_variants')
           and column_name ~ '(dp|mrp|markup|delta|rate)') as hidden_price_columns_expect_0,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('dealer_products','dealer_variants')
           and column_name ~ '(categor(y|ies)_|filter|basis|hidden|allowed_|min_price|max_price)') as access_columns_in_views_expect_0,
       (has_table_privilege('authenticated', 'public.dealer_products', 'insert')
         or has_table_privilege('authenticated', 'public.dealer_products', 'update')
         or has_table_privilege('authenticated', 'public.dealer_products', 'delete')
         or has_table_privilege('authenticated', 'public.dealer_variants', 'insert')
         or has_table_privilege('authenticated', 'public.dealer_variants', 'update')
         or has_table_privilege('authenticated', 'public.dealer_variants', 'delete')) as dealer_views_writable_expect_false,
       has_function_privilege(
         'authenticated',
         'app.catalogue_access_count(public.brand_pool[],text[],text,uuid[],uuid[],uuid[],numeric,numeric,text)',
         'execute'
       ) as count_helper_callable_expect_false,
       (has_function_privilege('anon', 'public.admin_set_dealer_catalogue_access(uuid,jsonb)', 'execute')
         or has_function_privilege('anon', 'public.admin_dealer_catalogue_index()', 'execute')
         or has_function_privilege('anon', 'public.admin_list_dealers()', 'execute')
         or has_function_privilege('anon', 'public.my_dealer_catalogue_shape()', 'execute')) as anon_can_call_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('admin_set_dealer_catalogue_access','admin_dealer_catalogue_index')
           and p.prosrc like '%can_approve_dealers%') as writers_gated_expect_2,
       app.dealer_product_in_scope(
         '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
         null::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, null::numeric, 'MRP'
       ) as defaults_allow_expect_true,
       (not app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
              array['Bed']::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, null::numeric, 'MRP')
         and not app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
              null::text[], 'INCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, null::numeric, 'MRP')
         and not app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
              null::text[], 'EXCLUDE', array['00000000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], null::numeric, null::numeric, 'MRP')
         and not app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 30000::numeric, 15000::numeric,
              null::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, 25000::numeric, 'MRP')
         and not app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
              null::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], 16000::numeric, null::numeric, 'DP')
         and not app.dealer_variant_in_scope(
              '00000000-0000-0000-0000-000000000011'::uuid, 0::numeric, 20000::numeric, 15000::numeric,
              array['00000000-0000-0000-0000-000000000011'::uuid], null::numeric, null::numeric, 'MRP')
         and not app.dealer_variant_in_scope(
              '00000000-0000-0000-0000-000000000011'::uuid, 6000::numeric, 20000::numeric, 15000::numeric,
              '{}'::uuid[], null::numeric, 25000::numeric, 'MRP')) is distinct from true as each_rule_refuses_expect_false,
       (app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Chair','Table']::text[], 20000::numeric, 15000::numeric,
              array['Sofa','Chair']::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, null::numeric, 'MRP')
         and app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 20000::numeric, 15000::numeric,
              null::text[], 'INCLUDE', '{}'::uuid[], array['00000000-0000-0000-0000-000000000001'::uuid], null::numeric, null::numeric, 'MRP')
         and app.dealer_product_in_scope(
              '00000000-0000-0000-0000-000000000001'::uuid, array['Sofa']::text[], 30000::numeric, 15000::numeric,
              null::text[], 'EXCLUDE', '{}'::uuid[], '{}'::uuid[], null::numeric, 25000::numeric, 'DP')
         and app.dealer_variant_in_scope(
              '00000000-0000-0000-0000-000000000011'::uuid, -1000::numeric, 20000::numeric, 15000::numeric,
              '{}'::uuid[], 16000::numeric, 25000::numeric, 'MRP')) as rules_allow_expect_true,
       (select count(*) from pg_trigger
         where tgrelid = 'public.dealer_complaints'::regclass
           and tgname = 'dealer_complaints_aa_product_name'
           and not tgisinternal) as complaint_snapshot_trigger_expect_1;
