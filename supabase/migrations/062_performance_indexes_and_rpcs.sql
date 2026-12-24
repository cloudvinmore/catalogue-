-- =====================================================================
-- INDFURN Smart Catalogue - 062_performance_indexes_and_rpcs.sql
-- Composite indexes for hot list/filter/sort paths + narrow
-- SECURITY INVOKER RPCs eliminating full-table JS scans and multi-head
-- count storms (zero security changes, zero price exposure).
--
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query.
-- Run after 061. Needs 048, 055 and 057 in place (their functions and views are read here).
-- Blocks between `-- >>> 062:*` and `-- <<< 062:*` are mirrored verbatim
-- into 001_initial_schema.sql (indexes) and 002_rls_policies.sql (RPCs).
-- =====================================================================

-- >>> 062:indexes
-- ---------------------------------------------------------------------
-- 1. Composite & partial indexes for hot filter/sort queries
-- ---------------------------------------------------------------------
create index if not exists products_live_created_idx
  on public.products (is_active, publish_status, created_at desc, name, id);

create index if not exists products_live_updated_idx
  on public.products (is_active, publish_status, updated_at desc, created_at desc);

create index if not exists orders_scope_status_updated_idx
  on public.orders_quotes (created_by, status, updated_at desc);

create index if not exists orders_status_updated_idx
  on public.orders_quotes (status, updated_at desc);

create index if not exists customers_created_by_last_visit_idx
  on public.customers (created_by, last_visited_at desc);

create index if not exists customers_salesman_last_visit_idx
  on public.customers (assigned_salesman_id, last_visited_at desc);

create index if not exists customer_followups_open_due_idx
  on public.customer_followups (due_date, assigned_to)
  where status = 'OPEN';

create index if not exists product_variants_color_lower_idx
  on public.product_variants (lower(color_name), product_id)
  where is_active;
-- <<< 062:indexes

-- >>> 062:rpcs
-- ---------------------------------------------------------------------
-- 2. Narrow SECURITY INVOKER RPCs (price-free / RLS-enforced)
-- ---------------------------------------------------------------------

-- Distinct colours for the staff catalogue toolbar (price-free public views).
create or replace function public.catalogue_colours(
  p_brands text[] default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.products_public p
      join public.product_variants_public v on v.product_id = p.id
     where (p_brands is null or p.brand::text = any (p_brands))
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (
    select * from raw_colours where clean_name <> ''
  ),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (
    select ckey, count(distinct product_id) as products
      from non_empty
     group by ckey
  )
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;
revoke all on function public.catalogue_colours(text[], text) from public, anon;
grant execute on function public.catalogue_colours(text[], text) to authenticated;

-- Distinct colours for the dealer catalogue toolbar (055 dealer views automatic).
create or replace function public.dealer_catalogue_colours(
  p_brand text default null,
  p_category text default null
)
returns table (name text, hex text, products bigint)
language sql stable security invoker set search_path = '' as $$
  with raw_colours as (
    select v.product_id,
           btrim(regexp_replace(v.color_name, '\s+', ' ', 'g')) as clean_name,
           lower(btrim(regexp_replace(v.color_name, '\s+', ' ', 'g'))) as ckey,
           nullif(btrim(v.color_hex), '') as clean_hex
      from public.dealer_products p
      join public.dealer_variants v on v.product_id = p.id
     where (p_brand is null or p.brand::text = p_brand)
       and (p_category is null or p.categories @> array[p_category])
       and v.color_name is not null
  ),
  non_empty as (
    select * from raw_colours where clean_name <> ''
  ),
  spellings as (
    select ckey, clean_name, count(*) as n,
           (array_agg(clean_hex order by clean_hex is null, clean_name))[1] as hex
      from non_empty
     group by ckey, clean_name
  ),
  best_spelling as (
    select distinct on (ckey) ckey, clean_name as name, hex
      from spellings
     order by ckey, n desc, clean_name asc
  ),
  counts as (
    select ckey, count(distinct product_id) as products
      from non_empty
     group by ckey
  )
  select b.name, b.hex, c.products
    from counts c
    join best_spelling b on b.ckey = c.ckey
   order by c.products desc, b.name asc
$$;
revoke all on function public.dealer_catalogue_colours(text, text) from public, anon;
grant execute on function public.dealer_catalogue_colours(text, text) to authenticated;

-- Categories visible to this dealer login (055 dealer views automatic).
create or replace function public.dealer_catalogue_categories(p_brand text default null)
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.dealer_products p, unnest(p.categories) as c
   where p_brand is null or p.brand::text = p_brand
   group by c
   order by count(*) desc, c asc
$$;
revoke all on function public.dealer_catalogue_categories(text) from public, anon;
grant execute on function public.dealer_catalogue_categories(text) to authenticated;

-- Brand counts visible to this dealer login (055 dealer views automatic).
create or replace function public.dealer_brand_counts()
returns table (brand text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select p.brand::text as brand, count(*) as products
    from public.dealer_products p
   group by p.brand::text
$$;
revoke all on function public.dealer_brand_counts() from public, anon;
grant execute on function public.dealer_brand_counts() to authenticated;

-- Distinct starting letters (A–Z / '#') for staff catalogue A–Z jump strip (price-free).
create or replace function public.catalogue_letters(
  p_brands text[] default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.products_public p
   where (p_brands is null or p.brand::text = any (p_brands))
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.product_variants_public v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;
revoke all on function public.catalogue_letters(text[], text, text, boolean) from public, anon;
grant execute on function public.catalogue_letters(text[], text, text, boolean) to authenticated;

-- Distinct starting letters (A–Z / '#') for dealer catalogue A–Z jump strip (055 dealer views automatic).
create or replace function public.dealer_catalogue_letters(
  p_brand text default null,
  p_category text default null,
  p_colour text default null,
  p_in_stock boolean default false
)
returns table (letter text)
language sql stable security invoker set search_path = '' as $$
  select distinct
         case
           when upper(left(btrim(p.name), 1)) ~ '^[A-Z]$' then upper(left(btrim(p.name), 1))
           else '#'
         end as letter
    from public.dealer_products p
   where (p_brand is null or p.brand::text = p_brand)
     and (p_category is null or p.categories @> array[p_category])
     and (not coalesce(p_in_stock, false) or not (coalesce(p.specs, '{}'::jsonb) @> '{"availability":"Out of stock"}'::jsonb))
     and (
       p_colour is null
       or exists (
         select 1
           from public.dealer_variants v
          where v.product_id = p.id
            and lower(v.color_name) = lower(p_colour)
       )
     )
   order by letter asc
$$;
revoke all on function public.dealer_catalogue_letters(text, text, text, boolean) from public, anon;
grant execute on function public.dealer_catalogue_letters(text, text, text, boolean) to authenticated;

-- Single-pass order status counts (replaces 5 head queries; RLS + 048 own-scope preserved).
create or replace function public.order_status_counts(
  p_customer_id uuid default null,
  p_expiring_from timestamptz default null,
  p_expiring_to timestamptz default null
)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'draft', count(*) filter (where o.status::text in ('DRAFT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED')),
    'quotation', count(*) filter (where o.status::text = 'QUOTATION_SENT'),
    'pi', count(*) filter (where o.status::text in ('PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID')),
    'expiring', count(*) filter (
      where o.status::text = 'QUOTATION_SENT'
        and p_expiring_from is not null
        and p_expiring_to is not null
        and o.quoted_at >= p_expiring_from
        and o.quoted_at <= p_expiring_to
    ),
    'cancelled', count(*) filter (where o.status::text = 'CANCELLED')
  )
    from public.orders_quotes o
   where ((select app.sees_all_sales_data()) or o.created_by = (select auth.uid()))
     and (p_customer_id is null or o.customer_id = p_customer_id)
$$;
revoke all on function public.order_status_counts(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.order_status_counts(uuid, timestamptz, timestamptz) to authenticated;

-- Single-pass customer pill counts (replaces 3 head queries). RLS is the gate; the 048 own-customer rule is repeated here, word
-- for word as in the policy customers_sales_select, so a salesperson's figures stay their own whatever happens to the policy.
create or replace function public.customer_pill_counts(p_week_from timestamptz)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'total', count(*),
    'newThisWeek', count(*) filter (where c.created_at >= p_week_from),
    'incomplete', count(*) filter (where not c.profile_complete)
  )
    from public.customers c
   where (select app.sees_all_sales_data())
      or c.created_by = (select auth.uid())
      or c.assigned_salesman_id = (select auth.uid())
      or c.id = any ((select app.my_customer_ids())::uuid[])
$$;
revoke all on function public.customer_pill_counts(timestamptz) from public, anon;
grant execute on function public.customer_pill_counts(timestamptz) to authenticated;

-- Single-pass count of live products missing colour photos, MOQ, packing, or availability (price-free views only). A detail
-- counts under its field name in any capitalisation ("MOQ" as a custom detail too), as readMissingDetails() in the app does.
create or replace function public.count_products_missing_details()
returns bigint
language sql stable security invoker set search_path = '' as $$
  select count(*)
    from public.products_public p
    left join public.product_extras_public e on e.product_id = p.id
   cross join lateral (
     select coalesce(bool_or(lower(btrim(d.key)) = 'moq'), false)          as moq,
            coalesce(bool_or(lower(btrim(d.key)) = 'packing'), false)      as packing,
            coalesce(bool_or(lower(btrim(d.key)) = 'availability'), false) as availability
       from jsonb_each_text(case when jsonb_typeof(p.specs) = 'object' then p.specs else '{}'::jsonb end) as d
      where btrim(coalesce(d.value, '')) <> ''
   ) has
   where exists (
           select 1
             from public.product_variants_public v
            where v.product_id = p.id
              and coalesce(array_length(v.images, 1), 0) = 0
         )
      or (not has.moq and coalesce(e.moq_qty, 0) = 0)
      or (not has.packing and coalesce(e.pack_qty, 0) = 0)
      or not has.availability
$$;
revoke all on function public.count_products_missing_details() from public, anon;
grant execute on function public.count_products_missing_details() to authenticated;
-- <<< 062:rpcs

-- Check: one row. Every column should read as its name says.
select 'migration 062 applied' as status,
       (select count(*) from pg_indexes
         where schemaname = 'public'
           and indexname in (
             'products_live_created_idx',
             'products_live_updated_idx',
             'orders_scope_status_updated_idx',
             'orders_status_updated_idx',
             'customers_created_by_last_visit_idx',
             'customers_salesman_last_visit_idx',
             'customer_followups_open_due_idx',
             'product_variants_color_lower_idx'
           ))                                                                                                 as indexes_expect_8,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public'
           and not pr.prosecdef
           and pr.proname in (
             'catalogue_colours',
             'dealer_catalogue_colours',
             'dealer_catalogue_categories',
             'dealer_brand_counts',
             'catalogue_letters',
             'dealer_catalogue_letters',
             'order_status_counts',
             'customer_pill_counts',
             'count_products_missing_details'
           ))                                                                                                 as invoker_rpcs_expect_9,
       (has_function_privilege('anon', 'public.catalogue_colours(text[], text)', 'execute')
         or has_function_privilege('anon', 'public.dealer_catalogue_colours(text, text)', 'execute')
         or has_function_privilege('anon', 'public.dealer_catalogue_categories(text)', 'execute')
         or has_function_privilege('anon', 'public.dealer_brand_counts()', 'execute')
         or has_function_privilege('anon', 'public.catalogue_letters(text[], text, text, boolean)', 'execute')
         or has_function_privilege('anon', 'public.dealer_catalogue_letters(text, text, text, boolean)', 'execute')
         or has_function_privilege('anon', 'public.order_status_counts(uuid, timestamptz, timestamptz)', 'execute')
         or has_function_privilege('anon', 'public.customer_pill_counts(timestamptz)', 'execute')
         or has_function_privilege('anon', 'public.count_products_missing_details()', 'execute'))             as anon_execute_expect_false,
       (has_function_privilege('authenticated', 'public.catalogue_colours(text[], text)', 'execute')
         and has_function_privilege('authenticated', 'public.dealer_catalogue_colours(text, text)', 'execute')
         and has_function_privilege('authenticated', 'public.dealer_catalogue_categories(text)', 'execute')
         and has_function_privilege('authenticated', 'public.dealer_brand_counts()', 'execute')
         and has_function_privilege('authenticated', 'public.catalogue_letters(text[], text, text, boolean)', 'execute')
         and has_function_privilege('authenticated', 'public.dealer_catalogue_letters(text, text, text, boolean)', 'execute')
         and has_function_privilege('authenticated', 'public.order_status_counts(uuid, timestamptz, timestamptz)', 'execute')
         and has_function_privilege('authenticated', 'public.customer_pill_counts(timestamptz)', 'execute')
         and has_function_privilege('authenticated', 'public.count_products_missing_details()', 'execute'))   as auth_execute_expect_true,
       (pg_get_functiondef('public.customer_pill_counts(timestamptz)'::regprocedure) like '%my_customer_ids%'
         and pg_get_functiondef('public.order_status_counts(uuid, timestamptz, timestamptz)'::regprocedure) like '%sees_all_sales_data%')
                                                                                                              as own_scope_expect_true;
