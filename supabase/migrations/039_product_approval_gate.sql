-- =====================================================================
-- INDFURN Smart Catalogue: 039_product_approval_gate.sql (2026-12-14)
-- Idempotent. Run after 038, as one query, BEFORE deploying the app that goes with it.
-- Run 039 again after re-running 013, 018, 026 or 036: they bring back the older confirm / resubmit / counts functions.
-- (The hard lock itself is two triggers, so it holds even then.)
--
--   * Digital Marketing (media rights WITHOUT manage_products) may enter complete products, prices included. Nothing it
--     sends is live until a Manager (manage_products) or the owner approves it.
--   * New product statuses: PENDING_APPROVAL (waiting for that approval) and REJECTED. Both are hidden (018 constraint
--     products_pending_is_hidden), so every catalogue, search, kiosk and dealer read already leaves them out.
--   * Price or detail changes to a LIVE product go through public.product_update_requests; the live row is untouched
--     until a Manager or the owner approves. Photos and colour names stay a direct media edit, as before.
--   * The lock is in the database: triggers on products and product_variants refuse such a caller any publish, any
--     activation, and any change to a live product's details or prices, whichever function it comes through.
-- 001/002 carry `>>> 039:schema` and `>>> 039:access` verbatim.
-- =====================================================================

-- >>> 039:schema
-- ---------------------------------------------------------------------
-- 1. Statuses
-- ---------------------------------------------------------------------
alter table public.products drop constraint if exists products_publish_status_check;
alter table public.products add constraint products_publish_status_check
  check (publish_status in ('PUBLISHED','PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED','PENDING_APPROVAL','REJECTED'));

-- ---------------------------------------------------------------------
-- 2. The hard lock
-- ---------------------------------------------------------------------
-- True for a signed-in caller who may not publish or price by themselves. Migrations and the service role (no user) are
-- not gated.
create or replace function app.needs_product_approval() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
     and not app.is_admin()
     and not app.has_permission('manage_products')
$$;

-- Runs last among the BEFORE triggers (the name sorts after them), so it judges the row as it will be stored.
create or replace function app.guard_product_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_skip text[] := array['updated_at','search_text','categories','tags'];
begin
  if not app.needs_product_approval() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.publish_status = 'PUBLISHED' then
      raise exception 'A live product can only be deleted by a Manager' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.publish_status = 'PUBLISHED' or new.is_active then
      raise exception 'A Manager has to approve this product before it goes live' using errcode = '42501';
    end if;
    return new;
  end if;

  if (new.publish_status = 'PUBLISHED' and old.publish_status <> 'PUBLISHED') or (new.is_active and not old.is_active) then
    raise exception 'A Manager has to approve this product before it goes live' using errcode = '42501';
  end if;

  if old.publish_status = 'PUBLISHED' then
    -- categories and tags are compared as sets: the normalise trigger may return them in another order
    if (to_jsonb(new) - v_skip) is distinct from (to_jsonb(old) - v_skip)
       or array(select u from unnest(new.categories) u order by u) is distinct from array(select u from unnest(old.categories) u order by u)
       or array(select u from unnest(new.tags) u order by u) is distinct from array(select u from unnest(old.tags) u order by u) then
      raise exception 'Changes to a live product need Manager approval. Send a change request.' using errcode = '42501';
    end if;
  elsif old.publish_status in ('PENDING_APPROVAL','REJECTED') then
    -- only submit_product_for_approval sets this flag, for the one product it is writing
    if coalesce(current_setting('app.product_submission', true), '') <> old.id::text then
      raise exception 'This product is waiting for a Manager. Edit and resubmit it instead.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists products_zz_approval_guard on public.products;
create trigger products_zz_approval_guard before insert or update or delete on public.products
  for each row execute function app.guard_product_approval();

create or replace function app.guard_variant_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  v_status  text;
begin
  if not app.needs_product_approval() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    v_product := old.product_id;
  else
    v_product := new.product_id;
  end if;
  if tg_op = 'UPDATE' then
    if new.product_id is distinct from old.product_id then
      raise exception 'A colour cannot move to another product' using errcode = '42501';
    end if;
  end if;
  select p.publish_status into v_status from public.products p where p.id = v_product;

  if v_status = 'PUBLISHED' then
    if tg_op = 'DELETE' then
      raise exception 'A colour of a live product can only be removed by a Manager' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      if new.price_delta <> 0 then
        raise exception 'A new colour starts at the product price. Ask a Manager to change it.' using errcode = '42501';
      end if;
    elsif new.price_delta is distinct from old.price_delta
          or new.variant_sku is distinct from old.variant_sku
          or new.is_active is distinct from old.is_active then
      raise exception 'Changes to a live product need Manager approval. Send a change request.' using errcode = '42501';
    end if;
  elsif v_status in ('PENDING_APPROVAL','REJECTED') then
    if coalesce(current_setting('app.product_submission', true), '') <> v_product::text then
      raise exception 'This product is waiting for a Manager. Edit and resubmit it instead.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists product_variants_zz_approval_guard on public.product_variants;
create trigger product_variants_zz_approval_guard before insert or update or delete on public.product_variants
  for each row execute function app.guard_variant_approval();

-- ---------------------------------------------------------------------
-- 3. Change requests for live products (writes only through the functions below)
-- ---------------------------------------------------------------------
create table if not exists public.product_update_requests (
  id               uuid primary key default gen_random_uuid(),
  product_id       uuid not null references public.products(id) on delete cascade,
  proposed_changes jsonb not null check (jsonb_typeof(proposed_changes) = 'object'),
  note             text check (note is null or length(note) <= 500),
  status           text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  submitted_by     uuid references public.profiles(id) on delete set null,
  reviewed_by      uuid references public.profiles(id) on delete set null,
  review_note      text check (review_note is null or length(review_note) <= 500),
  created_at       timestamptz not null default now(),
  reviewed_at      timestamptz
);
create unique index if not exists product_update_requests_one_pending
  on public.product_update_requests (product_id) where status = 'PENDING';
create index if not exists product_update_requests_product_idx on public.product_update_requests (product_id);
create index if not exists product_update_requests_submitted_by_idx
  on public.product_update_requests (submitted_by, created_at desc);
create index if not exists product_update_requests_reviewed_by_idx
  on public.product_update_requests (reviewed_by) where reviewed_by is not null;
alter table public.product_update_requests enable row level security;

-- ---------------------------------------------------------------------
-- 4. Shared checks (called only by the functions below)
-- ---------------------------------------------------------------------
create or replace function app.assert_product_tags(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if not (p ? 'tags') then
    return;
  end if;
  if coalesce(jsonb_typeof(p->'tags'), '') <> 'array' then
    raise exception 'Tags are not in the expected form' using errcode = '22023';
  end if;
  if jsonb_array_length(p->'tags') > 20
     or exists (select 1 from jsonb_array_elements(p->'tags') t
                 where jsonb_typeof(t) <> 'string' or length(btrim(t #>> '{}')) not between 1 and 40
                    or (t #>> '{}') like '%₹%') then
    raise exception 'Use at most 20 short tags, without prices' using errcode = '22023';
  end if;
end $$;

-- MRP and DP above zero, DP not above MRP, GST between 0 and 28.
create or replace function app.assert_product_prices(p_mrp numeric, p_dp numeric, p_gst numeric) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_mrp is null or p_dp is null or p_mrp <= 0 or p_dp <= 0 or p_mrp > 9999999 or p_dp > 9999999 then
    raise exception 'Enter an MRP and a DP above zero' using errcode = '22023';
  end if;
  if p_dp > p_mrp then
    raise exception 'DP cannot be above MRP' using errcode = '22023';
  end if;
  if p_gst is null or p_gst < 0 or p_gst > 28 then
    raise exception 'Choose a GST rate' using errcode = '22023';
  end if;
end $$;

-- A jsonb number, or an error. Text such as "1200" is refused.
create or replace function app.json_amount(p jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p), '') <> 'number' then
    raise exception 'Enter an amount' using errcode = '22023';
  end if;
  return (p #>> '{}')::numeric;
end $$;

-- The keys a change (request or Manager edit) may carry, checked against the product as it is now.
create or replace function app.check_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_row  public.products%rowtype;
  v_item jsonb;
  v_mrp  numeric;
  v_dp   numeric;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'The changes are not in the expected form' using errcode = '22023';
  end if;
  if (p_changes - array['name','brand','categories','tags','description','specs','mrp_price','dp_price','gst_rate','variant_deltas']) <> '{}'::jsonb then
    raise exception 'Only details and prices can be changed here' using errcode = '42501';
  end if;
  select * into v_row from public.products p where p.id = p_product_id;
  if v_row.id is null then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  -- only what is changing is checked: older catalogue rows need not meet every rule to take a new price
  perform app.assert_product_details(
    jsonb_build_object('name', 'x', 'brand', v_row.brand, 'categories', jsonb_build_array('x'))
    || (p_changes - array['tags','mrp_price','dp_price','gst_rate','variant_deltas']));
  perform app.assert_product_tags(p_changes);
  if not (p_changes ?| array['mrp_price','dp_price','gst_rate','variant_deltas']) then
    return;
  end if;

  v_mrp := case when p_changes ? 'mrp_price' then app.json_amount(p_changes->'mrp_price') else v_row.mrp_price end;
  v_dp  := case when p_changes ? 'dp_price'  then app.json_amount(p_changes->'dp_price')  else v_row.dp_price end;
  perform app.assert_product_prices(v_mrp, v_dp,
    case when p_changes ? 'gst_rate' then app.json_amount(p_changes->'gst_rate') else v_row.gst_rate end);

  if p_changes ? 'variant_deltas' then
    if coalesce(jsonb_typeof(p_changes->'variant_deltas'), '') <> 'array' or jsonb_array_length(p_changes->'variant_deltas') > 60 then
      raise exception 'The colour prices are not in the expected form' using errcode = '22023';
    end if;
    for v_item in select * from jsonb_array_elements(p_changes->'variant_deltas') loop
      if not exists (select 1 from public.product_variants x
                      where x.id = (v_item->>'variant_id')::uuid and x.product_id = p_product_id) then
        raise exception 'That colour is not part of this product' using errcode = '22023';
      end if;
      if abs(app.json_amount(v_item->'price_delta')) > 9999999 then
        raise exception 'A colour price change is too large' using errcode = '22023';
      end if;
    end loop;
  end if;

  if exists (
    select 1
      from public.product_variants x
      left join jsonb_array_elements(coalesce(p_changes->'variant_deltas', '[]'::jsonb)) d
        on (d->>'variant_id')::uuid = x.id
     where x.product_id = p_product_id and x.is_active
       and least(v_mrp, v_dp) + coalesce((d->>'price_delta')::numeric, x.price_delta) <= 0
  ) then
    raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
  end if;
end $$;

create or replace function app.apply_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  perform app.check_product_changes(p_product_id, p_changes);
  update public.products p set
    name        = case when p_changes ? 'name' then btrim(p_changes->>'name') else p.name end,
    brand       = case when p_changes ? 'brand' then (p_changes->>'brand')::public.brand_pool else p.brand end,
    categories  = case when p_changes ? 'categories' then array(select jsonb_array_elements_text(p_changes->'categories')) else p.categories end,
    tags        = case when p_changes ? 'tags' then array(select jsonb_array_elements_text(p_changes->'tags')) else p.tags end,
    description = case when p_changes ? 'description' then nullif(btrim(coalesce(p_changes->>'description', '')), '') else p.description end,
    specs       = case when p_changes ? 'specs' then coalesce(p_changes->'specs', '{}'::jsonb) else p.specs end,
    mrp_price   = case when p_changes ? 'mrp_price' then (p_changes->>'mrp_price')::numeric else p.mrp_price end,
    dp_price    = case when p_changes ? 'dp_price' then (p_changes->>'dp_price')::numeric else p.dp_price end,
    gst_rate    = case when p_changes ? 'gst_rate' then (p_changes->>'gst_rate')::numeric else p.gst_rate end
   where p.id = p_product_id;
  update public.product_variants x set price_delta = (d->>'price_delta')::numeric
    from jsonb_array_elements(coalesce(p_changes->'variant_deltas', '[]'::jsonb)) d
   where x.product_id = p_product_id and x.id = (d->>'variant_id')::uuid
     and x.price_delta is distinct from (d->>'price_delta')::numeric;
end $$;

-- ---------------------------------------------------------------------
-- 5. Submit, resubmit and read a product under preparation
-- ---------------------------------------------------------------------
-- A new product (no id) or an edit of one that is not live yet. It always ends hidden and PENDING_APPROVAL.
-- Returns {id, orphans}: photos no colour uses any more, for the caller to delete from storage.
create or replace function public.submit_product_for_approval(p_product jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_id       uuid;
  v_row      public.products%rowtype;
  v_sku      text;
  v_mrp      numeric;
  v_dp       numeric;
  v_gst      numeric;
  v_pieces   int;
  v_variants jsonb;
  v_var      jsonb;
  v_vid      uuid;
  v_vsku     text;
  v_images   text[];
  v_delta    numeric;
  v_photos   int := 0;
  v_heroes   int;
  v_hero     boolean;
  v_ord      bigint;
  v_keep     uuid[] := '{}';
  v_own      text[] := '{}';
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot submit products' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_product);
  perform app.assert_product_tags(p_product);
  v_sku := upper(btrim(coalesce(p_product->>'sku_code', '')));
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
    raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  v_mrp := app.json_amount(p_product->'mrp_price');
  v_dp  := app.json_amount(p_product->'dp_price');
  v_gst := case when p_product ? 'gst_rate' then app.json_amount(p_product->'gst_rate') else 18 end;
  perform app.assert_product_prices(v_mrp, v_dp, v_gst);
  v_pieces := coalesce((p_product->>'pieces_per_set')::int, 1);
  if v_pieces not between 1 and 500 or length(coalesce(p_product->>'sub_brand', '')) > 60
     or length(coalesce(p_product->>'manufacturer_info', '')) > 1000 then
    raise exception 'Check pieces per set, sub-brand and manufacturer' using errcode = '22023';
  end if;
  v_variants := p_product->'variants';
  if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
    raise exception 'Add at least one colour' using errcode = '22023';
  end if;
  if jsonb_array_length(v_variants) not between 1 and 30 then
    raise exception 'Add 1 to 30 colours' using errcode = '22023';
  end if;
  select count(*) into v_heroes from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb;
  if v_heroes > 1 then
    raise exception 'Only one colour can be the main colour' using errcode = '22023';
  end if;

  v_id := nullif(p_product->>'id', '')::uuid;
  if v_id is not null then
    select * into v_row from public.products p where p.id = v_id for update;
    if v_row.id is null then
      raise exception 'Product not found' using errcode = 'P0002';
    end if;
    if v_row.publish_status not in ('PENDING_APPROVAL','CHANGES_REQUESTED','PENDING_PRICING') then
      raise exception 'This product can no longer be edited here' using errcode = '22023';
    end if;
    -- someone else's submission is theirs (or a Manager's) to edit
    if app.needs_product_approval() and v_row.submitted_by is not null and v_row.submitted_by <> v_uid then
      raise exception 'This product was submitted by someone else' using errcode = '42501';
    end if;
    select coalesce(array_agg(i), '{}') into v_own
      from public.product_variants x cross join lateral unnest(x.images) i where x.product_id = v_id;
  end if;
  if exists (select 1 from public.products p where p.sku_code = v_sku and p.id is distinct from v_id) then
    raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
  end if;

  if v_id is null then
    insert into public.products (sku_code, name, brand, sub_brand, categories, tags, description, specs, manufacturer_info,
                                 mrp_price, dp_price, gst_rate, pieces_per_set, is_active, publish_status, submitted_by)
    values (v_sku, btrim(p_product->>'name'), (p_product->>'brand')::public.brand_pool,
            nullif(btrim(coalesce(p_product->>'sub_brand', '')), ''),
            array(select jsonb_array_elements_text(p_product->'categories')),
            array(select jsonb_array_elements_text(coalesce(p_product->'tags', '[]'::jsonb))),
            nullif(btrim(coalesce(p_product->>'description', '')), ''), coalesce(p_product->'specs', '{}'::jsonb),
            nullif(btrim(coalesce(p_product->>'manufacturer_info', '')), ''),
            v_mrp, v_dp, v_gst, v_pieces, false, 'PENDING_APPROVAL', v_uid)
    returning id into v_id;
    perform set_config('app.product_submission', v_id::text, true);
  else
    perform set_config('app.product_submission', v_id::text, true);
    update public.products p set
      sku_code = v_sku,
      name = btrim(p_product->>'name'),
      brand = (p_product->>'brand')::public.brand_pool,
      sub_brand = case when p_product ? 'sub_brand' then nullif(btrim(coalesce(p_product->>'sub_brand', '')), '') else p.sub_brand end,
      categories = array(select jsonb_array_elements_text(p_product->'categories')),
      tags = case when p_product ? 'tags' then array(select jsonb_array_elements_text(p_product->'tags')) else p.tags end,
      description = nullif(btrim(coalesce(p_product->>'description', '')), ''),
      specs = coalesce(p_product->'specs', '{}'::jsonb),
      manufacturer_info = case when p_product ? 'manufacturer_info'
                               then nullif(btrim(coalesce(p_product->>'manufacturer_info', '')), '') else p.manufacturer_info end,
      mrp_price = v_mrp, dp_price = v_dp, gst_rate = v_gst, pieces_per_set = v_pieces,
      is_active = false, publish_status = 'PENDING_APPROVAL', review_note = null, submitted_by = v_uid
     where p.id = v_id;
  end if;

  -- colours not in the payload are removed (the product was never live); then the main colour is set afresh
  select coalesce(array_agg(x.id), '{}') into v_keep
    from public.product_variants x
   where x.product_id = v_id
     and x.id in (select nullif(e->>'id', '')::uuid from jsonb_array_elements(v_variants) e);
  delete from public.product_variants x where x.product_id = v_id and not (x.id = any (v_keep));
  update public.product_variants set is_hero = false where product_id = v_id and is_hero;

  for v_var, v_ord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
    v_vid  := nullif(v_var->>'id', '')::uuid;
    v_vsku := upper(btrim(coalesce(v_var->>'variant_sku', '')));
    if v_vsku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
      raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
    end if;
    if length(btrim(coalesce(v_var->>'color_name', ''))) not between 1 and 60 then
      raise exception 'Enter each colour name' using errcode = '22023';
    end if;
    if coalesce(v_var->>'color_hex', '') !~ '^(#[0-9A-Fa-f]{6})?$' then
      raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
    end if;
    v_delta := case when v_var ? 'price_delta' then app.json_amount(v_var->'price_delta') else 0 end;
    if abs(v_delta) > 9999999 or least(v_mrp, v_dp) + v_delta <= 0 then
      raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(v_var->'images'), 'array') <> 'array' then
      raise exception 'Photos are not in the expected form' using errcode = '22023';
    end if;
    v_images := array(select jsonb_array_elements_text(coalesce(v_var->'images', '[]'::jsonb)));
    -- this product's own photos, or new uploads nobody else uses
    if cardinality(v_images) > 10
       or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
       or exists (select 1 from unnest(v_images) i
                   where i is null or length(i) > 300 or position('..' in i) > 0
                      or (not (i = any (v_own))
                          and (i !~ '^products/[A-Z0-9._-]+/[A-Z0-9._-]+/[A-Za-z0-9-]+[.]webp$'
                               or exists (select 1 from public.product_variants x where x.product_id <> v_id and i = any (x.images))))) then
      raise exception 'Photos must be this product''s own uploads, at most 10 per colour' using errcode = '22023';
    end if;
    if exists (select 1 from public.product_variants x where x.variant_sku = v_vsku and x.id is distinct from v_vid) then
      raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
    end if;
    v_photos := v_photos + cardinality(v_images);
    v_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) or (v_heroes = 0 and v_ord = 1);

    if v_vid is not null and v_vid = any (v_keep) then
      update public.product_variants set
        variant_sku = v_vsku, color_name = btrim(v_var->>'color_name'), color_hex = nullif(v_var->>'color_hex', ''),
        price_delta = v_delta, images = v_images, is_hero = v_hero,
        is_active = coalesce((v_var->>'is_active')::boolean, true)
       where id = v_vid;
    else
      insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
      values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), v_delta, v_images, v_hero,
              coalesce((v_var->>'is_active')::boolean, true));
    end if;
  end loop;

  if v_photos = 0 then
    raise exception 'Add at least one photo' using errcode = '22023';
  end if;
  perform set_config('app.product_submission', '', true);

  return jsonb_build_object('id', v_id, 'orphans', to_jsonb(array(
    select o from unnest(v_own) o
     where not exists (select 1 from public.product_variants x where o = any (x.images)))));
end $$;

-- Everything about one product, prices included, for the submission and change-request forms. Without manage_products
-- that is: a live product (to ask for a change), or an unpublished one that is the caller's own or nobody's.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', p.mrp_price, 'dp_price', p.dp_price, 'gst_rate', p.gst_rate,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', v.price_delta, 'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     where p.id = p_product_id
       and (not app.needs_product_approval()
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 018 body; without manage_products the photos now send the product to a Manager instead of publishing it.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price into v_status, v_mrp, v_dp
    from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PENDING_MEDIA' then
    raise exception 'This product is not waiting for photos' using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  if not (v_mrp > 0 and v_dp > 0) then
    raise exception 'This product has no price yet. Ask a manager to set it.' using errcode = '22023';
  end if;
  if app.needs_product_approval() then
    update public.products set publish_status = 'PENDING_APPROVAL', review_note = null, submitted_by = auth.uid()
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;

-- 018 body; a sent-back product that already carries prices goes back to approval, one without to pricing.
create or replace function public.resubmit_product_draft(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to resubmit products' using errcode = '42501';
  end if;
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set
    publish_status = case when mrp_price > 0 and dp_price > 0 then 'PENDING_APPROVAL' else 'PENDING_PRICING' end,
    review_note = null, submitted_by = auth.uid()
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED';
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Manager / owner decisions on a submitted product
-- ---------------------------------------------------------------------
-- p_seen is the updated_at the reviewer was looking at: a product resubmitted since then is not published unseen.
create or replace function public.approve_product_submission(p_product_id uuid, p_seen timestamptz default null,
                                                             p_edits jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.products%rowtype;
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can approve products' using errcode = '42501';
  end if;
  select * into v_row from public.products p where p.id = p_product_id for update;
  if v_row.id is null then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_row.publish_status <> 'PENDING_APPROVAL' then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
  if p_seen is not null and v_row.updated_at <> p_seen then
    raise exception 'This product changed since you opened it. Check it again.' using errcode = '22023';
  end if;
  perform app.apply_product_changes(p_product_id, coalesce(p_edits, '{}'::jsonb));
  select * into v_row from public.products p where p.id = p_product_id;
  perform app.assert_product_prices(v_row.mrp_price, v_row.dp_price, v_row.gst_rate);
  if not exists (select 1 from public.product_variants v
                  where v.product_id = p_product_id and v.is_active and cardinality(v.images) > 0) then
    raise exception 'Add at least one photo first' using errcode = '22023';
  end if;
  update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
end $$;

create or replace function public.request_product_changes(p_product_id uuid, p_review_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := btrim(coalesce(p_review_note, ''));
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can send products back' using errcode = '42501';
  end if;
  if length(v_note) not between 1 and 500 then
    raise exception 'Say what needs changing, in 500 characters at most' using errcode = '22023';
  end if;
  update public.products set publish_status = 'CHANGES_REQUESTED', is_active = false, review_note = v_note
   where id = p_product_id and publish_status = 'PENDING_APPROVAL';
  if not found then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
end $$;

create or replace function public.reject_product_submission(p_product_id uuid, p_review_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can reject products' using errcode = '42501';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  update public.products set publish_status = 'REJECTED', is_active = false, review_note = v_note
   where id = p_product_id and publish_status = 'PENDING_APPROVAL';
  if not found then
    raise exception 'This product is not waiting for approval' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. Change requests for a live product
-- ---------------------------------------------------------------------
-- One waiting request per product. Sending again replaces your own; another person's has to be decided first.
create or replace function public.submit_product_update_request(p_product_id uuid, p_changes jsonb, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_status text;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_id     uuid;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot ask for product changes' using errcode = '42501';
  end if;
  select p.publish_status into v_status from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if v_status <> 'PUBLISHED' then
    raise exception 'Only a live product takes a change request' using errcode = '22023';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if p_changes = '{}'::jsonb then
    raise exception 'Nothing has changed yet' using errcode = '22023';
  end if;
  perform app.check_product_changes(p_product_id, p_changes);
  if exists (select 1 from public.product_update_requests r
              where r.product_id = p_product_id and r.status = 'PENDING' and r.submitted_by is distinct from v_uid) then
    raise exception 'Another change request for this product is waiting for a Manager' using errcode = '22023';
  end if;
  delete from public.product_update_requests r
   where r.product_id = p_product_id and r.status = 'PENDING' and r.submitted_by = v_uid;
  insert into public.product_update_requests (product_id, proposed_changes, note, submitted_by)
  values (p_product_id, p_changes, v_note, v_uid)
  returning id into v_id;
  return v_id;
end $$;

-- p_overrides: the Manager's own corrections, laid over what was asked.
create or replace function public.approve_product_update_request(p_request_id uuid, p_overrides jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row    public.product_update_requests%rowtype;
  v_status text;
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can approve changes' using errcode = '42501';
  end if;
  select * into v_row from public.product_update_requests r where r.id = p_request_id for update;
  if v_row.id is null then
    raise exception 'Change request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'PENDING' then
    raise exception 'This request has already been decided' using errcode = '22023';
  end if;
  select p.publish_status into v_status from public.products p where p.id = v_row.product_id for update;
  if v_status <> 'PUBLISHED' then
    raise exception 'This product is no longer live. Reject the request.' using errcode = '22023';
  end if;
  perform app.apply_product_changes(v_row.product_id, v_row.proposed_changes || coalesce(p_overrides, '{}'::jsonb));
  update public.product_update_requests
     set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now(), review_note = null
   where id = p_request_id;
end $$;

create or replace function public.reject_product_update_request(p_request_id uuid, p_review_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(btrim(coalesce(p_review_note, '')), '');
begin
  if auth.uid() is null or not (app.is_admin() or app.has_permission('manage_products')) then
    raise exception 'Only a Manager or the owner can reject changes' using errcode = '42501';
  end if;
  if length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  update public.product_update_requests
     set status = 'REJECTED', reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
   where id = p_request_id and status = 'PENDING';
  if not found then
    raise exception 'This request has already been decided' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 8. Badge numbers: the 026 body without the modules retired in 028, plus approvals and what was sent back to you.
-- ---------------------------------------------------------------------
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_approval   int := 0;
  v_updates    int := 0;
  v_mine       int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();

    if v_photos then
      -- a sent-back product is its submitter's job; only one with nobody behind it is in the shared queue
      select count(*) into v_media from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null);
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
      select count(*) into v_approval from public.products p where p.publish_status = 'PENDING_APPROVAL';
      select count(*) into v_updates from public.product_update_requests r where r.status = 'PENDING';
    end if;

    if app.can_work_product_media() then
      select count(*) into v_mine from public.products p
       where p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by = v_uid;
    end if;

    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo from public.profiles p
         where p.is_active and p.avatar_path is null and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'productsAwaitingApproval', v_approval,
    'productUpdateRequests', v_updates,
    'myChangesRequested', v_mine,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_approval + v_updates + v_mine
  );
end $$;
-- <<< 039:schema

-- >>> 039:access
alter table public.product_update_requests enable row level security;
drop policy if exists product_update_requests_select on public.product_update_requests;
create policy product_update_requests_select on public.product_update_requests for select to authenticated
  using (
    (submitted_by = (select auth.uid()) and (select app.can_manage_media()))
    or (select app.has_permission('manage_products'))
    or (select app.is_admin())
  );
-- no insert / update / delete for anyone signed in: the functions above are the only writers
revoke all on public.product_update_requests from anon, authenticated;
grant select on public.product_update_requests to authenticated;

revoke all on function app.needs_product_approval() from public, anon, authenticated;
revoke all on function app.guard_product_approval() from public, anon, authenticated;
revoke all on function app.guard_variant_approval() from public, anon, authenticated;
revoke all on function app.assert_product_tags(jsonb) from public, anon, authenticated;
revoke all on function app.assert_product_prices(numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function app.json_amount(jsonb) from public, anon, authenticated;
revoke all on function app.check_product_changes(uuid, jsonb) from public, anon, authenticated;
revoke all on function app.apply_product_changes(uuid, jsonb) from public, anon, authenticated;

revoke all on function public.submit_product_for_approval(jsonb) from public, anon;
revoke all on function public.get_product_submission(uuid) from public, anon;
revoke all on function public.confirm_product_media(uuid) from public, anon;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
revoke all on function public.approve_product_submission(uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.request_product_changes(uuid, text) from public, anon;
revoke all on function public.reject_product_submission(uuid, text) from public, anon;
revoke all on function public.submit_product_update_request(uuid, jsonb, text) from public, anon;
revoke all on function public.approve_product_update_request(uuid, jsonb) from public, anon;
revoke all on function public.reject_product_update_request(uuid, text) from public, anon;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.submit_product_for_approval(jsonb) to authenticated;
grant execute on function public.get_product_submission(uuid) to authenticated;
grant execute on function public.confirm_product_media(uuid) to authenticated;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
grant execute on function public.approve_product_submission(uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.request_product_changes(uuid, text) to authenticated;
grant execute on function public.reject_product_submission(uuid, text) to authenticated;
grant execute on function public.submit_product_update_request(uuid, jsonb, text) to authenticated;
grant execute on function public.approve_product_update_request(uuid, jsonb) to authenticated;
grant execute on function public.reject_product_update_request(uuid, text) to authenticated;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 039:access

-- Check: the two approval triggers are in place.
select count(*) as approval_guard_triggers_expect_2
  from pg_trigger
 where tgname in ('products_zz_approval_guard','product_variants_zz_approval_guard') and not tgisinternal;
