-- 059: dealer wishlist, what dealers are saving, and anonymous product view counts.
-- Run after 058, as ONE query. Safe to run again. Safe before or after the matching deploy.
-- After pasting: npm run dealer:probe

-- >>> 059:schema
-- One row per saved design per dealer login. A dealer reads their own rows only (002); every write goes through
-- dealer_set_wishlist. INDFURN reads demand through list_wishlist_demand, never the table.
create table if not exists public.dealer_wishlists (
  profile_id    uuid not null references public.profiles(id) on delete cascade,
  product_id    uuid not null references public.products(id) on delete cascade,
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (profile_id, product_id)
);
create index if not exists dealer_wishlists_product_idx on public.dealer_wishlists (product_id, created_at desc);
create index if not exists dealer_wishlists_org_idx on public.dealer_wishlists (dealer_org_id, created_at desc);

-- Product page opens, counted per product, day (IST) and audience. No person, profile, customer or firm is recorded.
create table if not exists public.product_view_daily (
  product_id uuid not null references public.products(id) on delete cascade,
  day        date not null default (now() at time zone 'Asia/Kolkata')::date,
  audience   text not null check (audience in ('STAFF','DEALER')),
  views      integer not null default 1 check (views > 0),
  primary key (product_id, day, audience)
);
-- <<< 059:schema

-- >>> 059:access
alter table public.dealer_wishlists enable row level security;
alter table public.product_view_daily enable row level security;
revoke all on public.dealer_wishlists, public.product_view_daily from public, anon, authenticated;
grant select on public.dealer_wishlists to authenticated;
grant all on public.dealer_wishlists, public.product_view_daily to service_role;

-- Your own hearts, never a colleague's or another firm's. No write policy and no write grant.
drop policy if exists dealer_wishlists_own_select on public.dealer_wishlists;
create policy dealer_wishlists_own_select on public.dealer_wishlists for select to authenticated
  using (profile_id = (select auth.uid()) and (select app.session_ok()));

-- Save or unsave one design. Saving needs the product in this login's dealer_products (055 rules included).
create or replace function public.dealer_set_wishlist(p_product_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid := app.dealer_org_id();
begin
  if v_uid is null or v_org is null or coalesce(app.role()::text, '') not in ('dealer_owner','dealer_staff') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_product_id is null or p_on is null then
    raise exception 'Nothing to save' using errcode = '22023';
  end if;

  if p_on then
    if not exists (select 1 from public.dealer_products d where d.id = p_product_id) then
      raise exception 'This product is not in your catalogue' using errcode = 'P0002';
    end if;
    -- One save at a time per login, so the limit holds.
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 59));
    if not exists (select 1 from public.dealer_wishlists w where w.profile_id = v_uid and w.product_id = p_product_id)
       and (select count(*) from public.dealer_wishlists w where w.profile_id = v_uid) >= 200 then
      raise exception 'Your wishlist is full (200 designs). Remove one to add another.' using errcode = '54000';
    end if;
    insert into public.dealer_wishlists (profile_id, product_id, dealer_org_id)
    values (v_uid, p_product_id, v_org)
    on conflict (profile_id, product_id) do nothing;
  else
    delete from public.dealer_wishlists w where w.profile_id = v_uid and w.product_id = p_product_id;
  end if;

  return jsonb_build_object('saved', p_on,
    'total', (select count(*) from public.dealer_wishlists w where w.profile_id = v_uid));
end $$;
revoke all on function public.dealer_set_wishlist(uuid, boolean) from public, anon;
grant execute on function public.dealer_set_wishlist(uuid, boolean) to authenticated;

-- What dealers have saved. No price column. Owner and dealer approvers see every firm; a salesperson sees the firms
-- assigned to them (the 032 rule); everyone else is refused. One entry per firm and product, however many of its
-- logins saved it.
create or replace function public.list_wishlist_demand(
  p_org_id uuid default null, p_search text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_all    boolean := coalesce(app.session_ok() and (app.is_admin() or app.can_approve_dealers()), false);
  v_sales  boolean := coalesce(app.role()::text in ('sales_staff','manager') and app.has_permission('manage_customers'), false);
  v_term   text := lower(btrim(coalesce(p_search, '')));
  v_limit  int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  if not (v_all or v_sales) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  with firms as (
    select o.id, o.shop_name, o.dealer_code
      from public.dealer_orgs o
     where o.status::text <> 'REVOKED' and (v_all or o.salesperson_id = v_uid)
  ),
  saved as (
    select w.dealer_org_id as org_id, w.product_id, max(w.created_at) as saved_at
      from public.dealer_wishlists w
      join firms f on f.id = w.dealer_org_id
     group by w.dealer_org_id, w.product_id
  ),
  demand as (
    select s.product_id, count(*)::int as dealers, max(s.saved_at) as latest
      from saved s group by s.product_id
  ),
  info as (
    select p.id, p.name, p.sku_code, p.brand::text as brand, p.is_active,
           p.specs ->> 'availability' as availability,
           p.specs -> 'out_of_stock_variants' as out_ids,
           coalesce((select jsonb_agg(v.id) from public.product_variants v where v.product_id = p.id and v.is_active), '[]'::jsonb) as variant_ids,
           (select v.images[1] from public.product_variants v
             where v.product_id = p.id and v.is_active and cardinality(v.images) > 0
             order by v.is_hero desc, v.variant_sku limit 1) as hero_path
      from public.products p
     where p.id in (select d.product_id from demand d)
  ),
  matching as (
    select s.org_id, s.product_id, s.saved_at
      from saved s
      join info i on i.id = s.product_id
     where (p_org_id is null or s.org_id = p_org_id)
       and (v_term = '' or position(v_term in lower(i.name)) > 0 or position(v_term in lower(i.sku_code)) > 0)
  ),
  page as (
    select * from matching order by saved_at desc, product_id, org_id limit v_limit offset v_offset
  ),
  top as (
    select * from demand order by dealers desc, latest desc, product_id limit 8
  )
  select jsonb_build_object(
    'entries', (select count(*) from saved),
    'matching', (select count(*) from matching),
    'firms', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.shop_name, 'code', f.dealer_code) order by f.shop_name, f.id)
        from firms f where exists (select 1 from saved s where s.org_id = f.id)), '[]'::jsonb),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
               'product_id', i.id, 'name', i.name, 'sku_code', i.sku_code, 'brand', i.brand, 'hidden', not i.is_active,
               'availability', i.availability, 'out_ids', i.out_ids, 'variant_ids', i.variant_ids, 'hero_path', i.hero_path,
               'dealers', t.dealers) order by t.dealers desc, t.latest desc, i.id)
        from top t join info i on i.id = t.product_id), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'org_id', f.id, 'firm', f.shop_name, 'firm_code', f.dealer_code, 'saved_at', g.saved_at,
               'product_id', i.id, 'name', i.name, 'sku_code', i.sku_code, 'brand', i.brand, 'hidden', not i.is_active,
               'availability', i.availability, 'out_ids', i.out_ids, 'variant_ids', i.variant_ids, 'hero_path', i.hero_path,
               'dealers', d.dealers) order by g.saved_at desc, i.id, f.id)
        from page g
        join info i on i.id = g.product_id
        join firms f on f.id = g.org_id
        join demand d on d.product_id = g.product_id), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;
revoke all on function public.list_wishlist_demand(uuid, text, int, int) from public, anon;
grant execute on function public.list_wishlist_demand(uuid, text, int, int) to authenticated;

-- One more view of a product today. The audience comes from the caller's role, never from the caller; anything else is ignored.
create or replace function public.bump_product_view(p_product_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_role     text := app.role()::text;
  v_audience text;
begin
  if v_role in ('dealer_owner','dealer_staff') then
    if exists (select 1 from public.dealer_products d where d.id = p_product_id) then v_audience := 'DEALER'; end if;
  elsif v_role in ('super_admin','manager','sales_staff','marketing_staff','ops_staff') then
    if exists (select 1 from public.products p where p.id = p_product_id and p.is_active and p.publish_status::text = 'PUBLISHED') then
      v_audience := 'STAFF';
    end if;
  end if;
  if v_audience is null then return; end if;

  insert into public.product_view_daily as t (product_id, audience)
  values (p_product_id, v_audience)
  on conflict (product_id, day, audience) do update set views = t.views + 1;
end $$;
revoke all on function public.bump_product_view(uuid) from public, anon;
grant execute on function public.bump_product_view(uuid) to authenticated;
-- <<< 059:access

-- Check: one row. Read each column as its name says.
select 'migration 059 applied' as status,
       (select count(*) from information_schema.tables
         where table_schema = 'public' and table_name in ('dealer_wishlists','product_view_daily'))  as tables_expect_2,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'dealer_wishlists') as wishlist_policies_expect_1,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'product_view_daily') as view_policies_expect_0,
       has_table_privilege('authenticated', 'public.dealer_wishlists', 'insert, update, delete')     as wishlist_writable_expect_false,
       has_table_privilege('authenticated', 'public.product_view_daily', 'select, insert, update, delete') as views_open_expect_false,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname in ('dealer_set_wishlist','list_wishlist_demand','bump_product_view')) as functions_expect_3,
       has_function_privilege('anon', 'public.list_wishlist_demand(uuid, text, int, int)', 'execute') as anon_demand_expect_false;
