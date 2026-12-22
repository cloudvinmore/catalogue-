-- =====================================================================
-- INDFURN Smart Catalogue: 054_qa_audit_security_and_integrity_fixes.sql (2026-12-19)
-- Idempotent. Run after 053, as one query. Safe before or after deploying the code that goes with it.
-- Run 054 again after re-running 007, 025, 039, 042, 046, 047, 050, 051, 052 or 053 (they restore older bodies of the
-- functions below).
-- Run 060 again after re-running 054 (054 restores the app.product_unorderable that ignores unavailable colours).
-- 001 carries `>>> 054:schema` and 002 carries `>>> 054:access`, verbatim.
--
-- QA audit fixes (docs/qa/audit-antigravity.md, docs/qa/audit-part2.md):
--   * P0-1  Discount limits and out-of-stock are enforced in Postgres: a trigger on order_items and a re-check in
--           finalize_quotation (with the stored totals). order_items.discount_set_by records whose limit a line's
--           discount was given under, so a Manager's discount still survives a salesperson issuing the quotation.
--   * P0-2  products.prices_set_by records who typed a product's current MRP / DP / GST. A media-only caller sees prices in
--           get_product_submission only on an unpublished row whose prices they set. confirm_product_media and
--           resubmit_product_draft no longer hand a priced product to the media person.
--   * P1-13 A colour cannot take a price below zero: unpriced bulk drafts refuse negative colour changes, and a deferred
--           check refuses publishing a product whose price or any active colour price is zero or below.
--   * P1-14 The credit note number check (app.looks_like_amount) catches rupees, a trailing Rs / INR, /- and 2-decimal amounts.
--   * P1-3  ops_list_tasks returns the credit note number (accounts jobs) and the warehouse receipt time.
--   * P1-12 get_public_staff_card no longer returns profile_id to anyone (the app looks it up with the service role).
--   * P1-9  update_own_card refuses switching on the phone / emergency info while the value behind it is empty.
--   * P2-3  The card scan RPCs show a manager only direct reports who are still in a team role.
-- =====================================================================

-- >>> 054:schema
-- ---------------------------------------------------------------------
-- 1. Discount limits on order lines (P0-1)
-- ---------------------------------------------------------------------
alter table public.order_items add column if not exists discount_set_by uuid references public.profiles(id) on delete set null;
create index if not exists order_items_discount_set_by_idx on public.order_items (discount_set_by);

-- A line copied unchanged from the order this one revises (create_order_revision is security invoker, so the copy
-- arrives as the person revising). Returns who gave that line its discount, or null when there is no such line.
create or replace function app.revision_source_line(p_order uuid, p_product uuid, p_variant uuid, p_base numeric,
                                                    p_type text, p_value numeric)
returns table (hit boolean, set_by uuid)
language sql stable security definer set search_path = '' as $$
  select true, i.discount_set_by
    from public.orders_quotes n
    join public.orders_quotes src on src.id = n.revision_of_id and src.customer_id = n.customer_id
    join public.order_items i on i.order_id = src.id
   where n.id = p_order
     and i.product_id is not distinct from p_product
     and i.variant_id is not distinct from p_variant
     and i.base_unit_price = p_base
     and i.discount_type::text is not distinct from p_type
     and i.discount_value = p_value
   limit 1
$$;

-- Out of stock, switched off, not live, or gone: such a product cannot be added or have its quantity raised.
create or replace function app.product_unorderable(p_product uuid, p_variant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_product is null
      or not exists (
           select 1 from public.products p
            where p.id = p_product and p.is_active and p.publish_status::text = 'PUBLISHED'
              and coalesce(p.specs ->> 'availability', '') <> 'Out of stock')
      or (p_variant is not null and not exists (
           select 1 from public.product_variants v where v.id = p_variant and v.product_id = p_product and v.is_active))
$$;

create or replace function app.guard_item_discount_cap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_new     numeric;
  v_old     numeric;
  v_typed   numeric;
  v_src     record;
  o         public.orders_quotes%rowtype;
begin
  -- SQL editor, service role and security definer functions owned by postgres write what they write.
  if current_user not in ('authenticated', 'anon') or v_uid is null then
    return new;
  end if;
  if coalesce(new.discount_value, 0) > 0 and new.discount_type is null then
    raise exception 'Choose percent or rupees for the discount' using errcode = '22023';
  end if;

  -- (054) out of stock: nothing new, and no more of it (lowering, removing and repricing stay possible)
  if (tg_op = 'INSERT' or new.requested_qty > old.requested_qty
      or new.product_id is distinct from old.product_id or new.variant_id is distinct from old.variant_id)
     and app.product_unorderable(new.product_id, new.variant_id) then
    -- a revision may carry a line over unchanged; quoting it is refused later (finalize_quotation)
    if not (tg_op = 'INSERT' and exists (
              select 1 from app.revision_source_line(new.order_id, new.product_id, new.variant_id, new.base_unit_price,
                                                     new.discount_type::text, new.discount_value))) then
      raise exception 'This product is out of stock and cannot be added to a quote.' using errcode = 'P0001';
    end if;
  end if;

  v_new := app.line_discount_pct(new.base_unit_price, new.net_unit_price, new.discount_type::text, new.discount_value);

  if tg_op = 'UPDATE' then
    v_old := app.line_discount_pct(old.base_unit_price, old.net_unit_price, old.discount_type::text, old.discount_value);
    if new.discount_type is not distinct from old.discount_type and new.discount_value = old.discount_value then
      -- the agreed discount is unchanged (a quantity change, or today's rate on a FIXED amount): the net price must still
      -- be what that discount gives
      v_typed := app.line_discount_pct(new.base_unit_price, new.base_unit_price, new.discount_type::text, new.discount_value);
      if v_new <= greatest(v_typed, v_old) + 0.01 then
        new.discount_set_by := old.discount_set_by;
        return new;
      end if;
    elsif v_new <= v_old + 0.01 then
      -- an earlier, higher discount may stay or come down; it stays under the limit it was given with
      new.discount_set_by := old.discount_set_by;
      return new;
    end if;
  else
    select * into v_src
      from app.revision_source_line(new.order_id, new.product_id, new.variant_id, new.base_unit_price,
                                    new.discount_type::text, new.discount_value);
    if coalesce(v_src.hit, false) and app.line_discount_pct(new.base_unit_price, new.base_unit_price, new.discount_type::text, new.discount_value) + 0.01 >= v_new then
      new.discount_set_by := v_src.set_by;
      return new;
    end if;
  end if;

  if v_new <= 0 then
    new.discount_set_by := null;
    return new;
  end if;
  if v_new > app.discount_cap_of(v_uid) then
    select * into o from public.orders_quotes q where q.id = new.order_id;
    if not (o.discount_approval_status::text = 'APPROVED' and v_new <= coalesce(o.discount_max_pct_snapshot, -1)) then
      raise exception 'The most you can discount is % percent. Ask your manager or the owner for anything above that.',
        trim_scale(app.discount_cap_of(v_uid)) using errcode = '42501';
    end if;
  end if;
  new.discount_set_by := v_uid;
  return new;
end $$;
drop trigger if exists order_items_zz_discount_cap on public.order_items;
create trigger order_items_zz_discount_cap before insert or update on public.order_items
  for each row execute function app.guard_item_discount_cap();

-- The first reason a draft cannot become a quotation, or null. Definer: an MRP-only salesperson cannot read products.
create or replace function app.quote_blockers(p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  o       public.orders_quotes%rowtype;
  i       record;
  v_pct   numeric;
  v_total numeric := 0;
  v_lines int := 0;
begin
  select * into o from public.orders_quotes q where q.id = p_order;
  if not found then
    return 'Order not found';
  end if;
  for i in select * from public.order_items x where x.order_id = p_order loop
    v_lines := v_lines + 1;
    if app.product_unorderable(i.product_id, i.variant_id) then
      return format('%s is out of stock or no longer in the catalogue. Remove it first.', i.name_snapshot);
    end if;
    if coalesce(i.discount_value, 0) > 0 and i.discount_type is null then
      return format('Choose percent or rupees for the discount on %s.', i.name_snapshot);
    end if;
    v_pct := app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value);
    if v_pct > 0 and i.discount_set_by is not null and v_pct > app.discount_cap_of(i.discount_set_by)
       and not (o.discount_approval_status::text = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1)) then
      return format('The discount on %s is above the allowed limit. Ask your manager or the owner.', i.name_snapshot);
    end if;
    -- MRP lines carry GST inside the rate; dealer price lines add it on top
    v_total := v_total + case when o.pricing_tier::text = 'MRP'
                                then round(i.net_unit_price * i.requested_qty, 2)
                              else round(i.net_unit_price * i.requested_qty, 2)
                                   + round(round(i.net_unit_price * i.requested_qty, 2) * i.gst_rate / 100, 2) end;
  end loop;
  if abs(coalesce(o.grand_total, 0) - v_total) > greatest(1, v_lines * 0.02) then
    return 'The quotation total does not match its items. Change a quantity to recalculate, then try again.';
  end if;
  return null;
end $$;

-- 007 body + (054) the lines are checked again before a number is given.
create or replace function public.finalize_quotation(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
  v_problem text;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can become a quotation' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  v_problem := app.quote_blockers(p_order);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  n := public.next_doc_number('QT');
  update public.orders_quotes set doc_type = 'QUOTATION', doc_number = n, status = 'QUOTATION_SENT' where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- ---------------------------------------------------------------------
-- 2. Who typed a product's prices (P0-2)
-- ---------------------------------------------------------------------
alter table public.products add column if not exists prices_set_by uuid references public.profiles(id) on delete set null;
create index if not exists products_prices_set_by_idx on public.products (prices_set_by);

-- One-time backfill, BEFORE the trigger exists on a first run: an unpublished product's prices are its submitter's.
update public.products
   set prices_set_by = submitted_by
 where prices_set_by is null and submitted_by is not null and publish_status::text <> 'PUBLISHED';

create or replace function app.stamp_price_author() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  -- no signed-in person (SQL editor, service role, a backfill): keep what was written
  if v_uid is null then
    return new;
  end if;
  if tg_op = 'INSERT'
     or new.mrp_price is distinct from old.mrp_price
     or new.dp_price is distinct from old.dp_price
     or new.gst_rate is distinct from old.gst_rate then
    new.prices_set_by := v_uid;
  else
    new.prices_set_by := old.prices_set_by;
  end if;
  return new;
end $$;
drop trigger if exists products_aa_price_author on public.products;
create trigger products_aa_price_author before insert or update on public.products
  for each row execute function app.stamp_price_author();

-- 042 body; (054) a caller who needs approval sees prices only where they typed them, on an unpublished product.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_gated boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  v_gated := app.needs_product_approval();
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', case when s.show then p.mrp_price end,
             'dp_price', case when s.show then p.dp_price end,
             'gst_rate', case when s.show then p.gst_rate end,
             'prices_visible', s.show,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', case when s.show then v.price_delta end,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     cross join lateral (
       select (not v_gated or (p.publish_status::text <> 'PUBLISHED' and p.prices_set_by = v_uid)) as show
     ) s
     where p.id = p_product_id
       and (not v_gated
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 051 body; (054) adding photos never makes the photo person the submitter of someone else's product.
create or replace function public.confirm_product_media(p_product_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_mrp    numeric;
  v_dp     numeric;
  v_gst    numeric;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to publish product photos' using errcode = '42501';
  end if;
  select p.publish_status, p.mrp_price, p.dp_price, p.gst_rate into v_status, v_mrp, v_dp, v_gst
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
    update public.products
       set publish_status = 'PENDING_PRICING', is_active = false, review_note = null,
           submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_product_id;
  elsif app.needs_product_approval() then
    perform app.assert_product_prices(v_mrp, v_dp, v_gst);
    update public.products set publish_status = 'PENDING_APPROVAL', is_active = false, review_note = null,
           submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;

-- 042 body; (054) a caller who needs approval never becomes the submitter of a priced product.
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
    review_note = null,
    submitted_by = case
                     when app.needs_product_approval()
                       then coalesce(submitted_by, case when coalesce(mrp_price, 0) = 0 and coalesce(dp_price, 0) = 0 then auth.uid() end)
                     else auth.uid()
                   end
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED'
     and (not app.needs_product_approval() or submitted_by is null or submitted_by = auth.uid());
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Price floor (P1-13)
-- ---------------------------------------------------------------------
-- Checked at commit (deferred), so a save that writes the product and then its colours is judged as a whole. Only rows
-- being written are checked: an older live product does not block an unrelated change until its price is touched.
create or replace function app.check_publish_floor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  p         record;
begin
  if tg_table_name = 'products' then
    v_product := new.id;
  else
    v_product := new.product_id;
  end if;
  select x.id, x.mrp_price, x.dp_price, x.is_active, x.publish_status::text as status into p
    from public.products x where x.id = v_product;
  if not found or p.status <> 'PUBLISHED' or not p.is_active then
    return null;
  end if;
  if not (coalesce(p.mrp_price, 0) > 0 and coalesce(p.dp_price, 0) > 0) then
    raise exception 'A live product needs an MRP and a dealer price above zero' using errcode = '23514';
  end if;
  if exists (select 1 from public.product_variants v
              where v.product_id = v_product and v.is_active
                and least(p.mrp_price, p.dp_price) + coalesce(v.price_delta, 0) <= 0) then
    raise exception 'A colour price change brings a price to zero or below' using errcode = '23514';
  end if;
  return null;
end $$;
drop trigger if exists products_publish_floor on public.products;
create constraint trigger products_publish_floor
  after insert or update of publish_status, is_active, mrp_price, dp_price on public.products
  deferrable initially deferred
  for each row execute function app.check_publish_floor();
drop trigger if exists product_variants_publish_floor on public.product_variants;
create constraint trigger product_variants_publish_floor
  after insert or update of price_delta, is_active, product_id on public.product_variants
  deferrable initially deferred
  for each row execute function app.check_publish_floor();

-- 051 body; (054) a colour on a draft with no prices yet can only add to a price.
create or replace function public.bulk_submit_product_drafts(p_products jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid      uuid := auth.uid();
  v_item     jsonb;
  v_ord      bigint;
  v_results  jsonb := '[]'::jsonb;
  v_created  int := 0;
  v_failed   int := 0;
  v_sku      text;
  v_id       uuid;
  v_mrp      numeric;
  v_dp       numeric;
  v_gst      numeric;
  v_pieces   int;
  v_priced   boolean;
  v_variants jsonb;
  v_var      jsonb;
  v_vord     bigint;
  v_vsku     text;
  v_delta    numeric;
  v_heroes   int;
  v_hero     boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot submit products' using errcode = '42501';
  end if;
  if coalesce(jsonb_typeof(p_products), '') <> 'array' or jsonb_array_length(p_products) not between 1 and 100 then
    raise exception 'Send 1 to 100 products at a time' using errcode = '22023';
  end if;

  for v_item, v_ord in select t.value, t.ordinality from jsonb_array_elements(p_products) with ordinality as t loop
    v_sku := case when jsonb_typeof(v_item) = 'object' then upper(btrim(coalesce(v_item->>'sku_code', ''))) else '' end;
    begin
      if jsonb_typeof(v_item) <> 'object' then
        raise exception 'Product % is not in the expected form', v_ord using errcode = '22023';
      end if;
      perform app.assert_product_details(v_item);
      perform app.assert_product_tags(v_item);
      if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
        raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
      end if;
      -- a live or waiting product is never overwritten from a sheet
      if exists (select 1 from public.products p where p.sku_code = v_sku) then
        raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
      end if;

      -- prices are proposals and optional: both, or neither (stored as 0 and 0)
      v_mrp := case when nullif(v_item->'mrp_price', 'null'::jsonb) is null then 0 else app.json_amount(v_item->'mrp_price') end;
      v_dp  := case when nullif(v_item->'dp_price',  'null'::jsonb) is null then 0 else app.json_amount(v_item->'dp_price') end;
      v_gst := case when nullif(v_item->'gst_rate',  'null'::jsonb) is null then 18 else app.json_amount(v_item->'gst_rate') end;
      if v_mrp < 0 or v_dp < 0 then
        raise exception 'Prices cannot be negative' using errcode = '22023';
      end if;
      if v_gst < 0 or v_gst > 28 then
        raise exception 'Choose a GST rate' using errcode = '22023';
      end if;
      v_priced := v_mrp > 0 or v_dp > 0;
      if v_priced then
        if not (v_mrp > 0 and v_dp > 0) then
          raise exception 'Enter both MRP and DP, or leave both blank' using errcode = '22023';
        end if;
        perform app.assert_product_prices(v_mrp, v_dp, v_gst);
      end if;

      v_pieces := coalesce((v_item->>'pieces_per_set')::int, 1);
      if v_pieces not between 1 and 500 or length(coalesce(v_item->>'sub_brand', '')) > 60
         or length(coalesce(v_item->>'manufacturer_info', '')) > 1000 then
        raise exception 'Check pieces per set, sub-brand and manufacturer' using errcode = '22023';
      end if;

      v_variants := v_item->'variants';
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

      -- hidden and waiting for photos, whoever sends it: the 039 trigger refuses anything else from a caller who needs approval
      insert into public.products (sku_code, name, brand, sub_brand, categories, tags, description, specs, manufacturer_info,
                                   mrp_price, dp_price, gst_rate, pieces_per_set, is_active, publish_status, submitted_by)
      values (v_sku, btrim(v_item->>'name'), (v_item->>'brand')::public.brand_pool,
              nullif(btrim(coalesce(v_item->>'sub_brand', '')), ''),
              array(select jsonb_array_elements_text(v_item->'categories')),
              array(select jsonb_array_elements_text(coalesce(v_item->'tags', '[]'::jsonb))),
              nullif(btrim(coalesce(v_item->>'description', '')), ''), coalesce(v_item->'specs', '{}'::jsonb),
              nullif(btrim(coalesce(v_item->>'manufacturer_info', '')), ''),
              v_mrp, v_dp, v_gst, v_pieces, false, 'PENDING_MEDIA', v_uid)
      returning id into v_id;

      for v_var, v_vord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
        if jsonb_typeof(v_var) <> 'object' then
          raise exception 'A colour is not in the expected form' using errcode = '22023';
        end if;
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
        v_delta := case when nullif(v_var->'price_delta', 'null'::jsonb) is null then 0 else app.json_amount(v_var->'price_delta') end;
        if abs(v_delta) > 9999999 or (v_priced and least(v_mrp, v_dp) + v_delta <= 0) then
          raise exception 'A colour price change brings a price to zero or below' using errcode = '22023';
        end if;
        -- (054) with no price yet, a negative change could only be checked once the price exists: refuse it now
        if not v_priced and v_delta < 0 then
          raise exception 'A colour can only add to a price before the product has one' using errcode = '22023';
        end if;
        if exists (select 1 from public.product_variants x where x.variant_sku = v_vsku) then
          raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
        end if;
        v_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) or (v_heroes = 0 and v_vord = 1);
        insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
        values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), v_delta, '{}', v_hero, true);
      end loop;

      v_created := v_created + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object('sku', v_sku, 'ok', true, 'id', v_id));
    exception when others then
      -- the sub-transaction rolled this one product back; the others in the sheet are untouched
      v_failed := v_failed + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'sku', v_sku, 'ok', false,
        'error', case
                   when sqlstate in ('22023','42501','P0002') then sqlerrm
                   when sqlstate = '23505' and sqlerrm not like 'duplicate key%' then sqlerrm
                   else 'This product could not be saved' end));
    end;
  end loop;

  return jsonb_build_object('created', v_created, 'failed', v_failed, 'results', v_results);
end $$;

-- ---------------------------------------------------------------------
-- 4. Credit note number: no amounts (P1-14)
-- ---------------------------------------------------------------------
-- True when the text reads like a rupee amount rather than a document number. Mirrored in src/lib/ops/credit-note.ts.
create or replace function app.looks_like_amount(p text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
       p ~* '(^|[^a-z])(rs|inr)\.?\s*[0-9]'            -- Rs45000, Rs. 45000, INR 45000
    or p ~* '(^|[^a-z])rupees?([^a-z]|$)'               -- Rupees 45000, 45000 rupee
    or p ~* '[0-9]\s*(rs|inr)\.?([^a-z]|$)'             -- 45000 Rs, 45000INR
    or p ~  '[0-9]\s*/-'                                -- 45000/-, CN-45000/-
    or p ~  '(^|[^0-9])[0-9]+\.[0-9]{2}([^0-9]|$)'      -- 45000.00, CN-45000.50
    or p ~  '^[0-9]+\s*\.\s*[0-9]+\s*(/-?)?$'           -- 45000.5, 45000 . 5/
    or p ~  '^[0-9]+\s*/$',                             -- 45000/
    false)
$$;

-- 050 body; (054) the amount check is app.looks_like_amount.
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$' or app.looks_like_amount(v_ref) then
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;

-- ---------------------------------------------------------------------
-- 5. Team jobs: credit note number and warehouse receipt (P1-3)
-- ---------------------------------------------------------------------
-- 046 body + received_at and (accounts jobs only) credit_note_ref; both are dealer-visible and carry no amount.
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location,
             c.received_at,
             case when k.kind = 'ACCOUNTS' then c.credit_note_ref end as credit_note_ref
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;
-- <<< 054:schema

-- >>> 054:access
-- ---------------------------------------------------------------------
-- 6. Helpers are not callable from the Data API
-- ---------------------------------------------------------------------
revoke all on function app.revision_source_line(uuid, uuid, uuid, numeric, text, numeric) from public, anon, authenticated;
revoke all on function app.product_unorderable(uuid, uuid) from public, anon, authenticated;
revoke all on function app.guard_item_discount_cap() from public, anon, authenticated;
revoke all on function app.quote_blockers(uuid) from public, anon;
revoke all on function app.stamp_price_author() from public, anon, authenticated;
revoke all on function app.check_publish_floor() from public, anon, authenticated;
revoke all on function public.finalize_quotation(uuid) from public, anon;
grant execute on function public.finalize_quotation(uuid) to authenticated, service_role;
revoke all on function public.get_product_submission(uuid) from public, anon;
grant execute on function public.get_product_submission(uuid) to authenticated;
revoke all on function public.confirm_product_media(uuid) from public, anon;
grant execute on function public.confirm_product_media(uuid) to authenticated;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
revoke all on function public.bulk_submit_product_drafts(jsonb) from public, anon;
grant execute on function public.bulk_submit_product_drafts(jsonb) to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Own card: a choice can be switched on only with the value behind it (P1-9)
-- ---------------------------------------------------------------------
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_me    public.profiles%rowtype;
  v_phone text;
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card','show_emergency_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choices can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  if p_change ? 'show_emergency_on_card' and jsonb_typeof(p_change->'show_emergency_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  select * into v_me from public.profiles where id = v_uid;
  v_phone := nullif(btrim(case when p_change ? 'phone' then p_change->>'phone' else v_me.phone end), '');
  -- (054) switching on needs the value behind it; switching off always works
  if (p_change->'show_phone_on_card') = 'true'::jsonb and v_phone is null then
    raise exception 'Save a mobile number before showing it on your card' using errcode = '22023';
  end if;
  if (p_change->'show_emergency_on_card') = 'true'::jsonb
     and nullif(btrim(coalesce(v_me.blood_group, '')), '') is null
     and nullif(btrim(coalesce(v_me.emergency_phone, '')), '') is null then
    raise exception 'Ask your manager or admin to add your blood group or emergency phone first' using errcode = '22023';
  end if;
  update public.profiles p set
    phone                  = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card; a cleared phone is no longer shown
    show_phone_on_card     = case when p.role::text = 'super_admin' or v_phone is null then false
                                  when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                                  else p.show_phone_on_card end,
    show_emergency_on_card = case when p.role::text = 'super_admin' then false
                                  when p_change ? 'show_emergency_on_card' then (p_change->>'show_emergency_on_card')::boolean
                                  else p.show_emergency_on_card end
   where p.id = v_uid;
end $$;
revoke all on function public.update_own_card(jsonb) from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Public staff card resolver: 053 body without profile_id (P1-12)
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
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 9. Card scans: a manager sees only direct reports still in a team role (P2-3)
-- ---------------------------------------------------------------------
drop function if exists public.list_staff_card_scans(int, boolean);
create function public.list_staff_card_scans(p_limit int default 120, p_only_revoked boolean default false)
returns table (
  id bigint,
  profile_id uuid,
  employee_code text,
  full_name text,
  organisation text,
  card_status text,
  event_type text,
  city text,
  region text,
  country text,
  device_label text,
  scanner_name text,
  scanner_code text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_limit      int := least(greatest(coalesce(p_limit, 120), 1), 300);
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  return query
  select s.id,
         s.profile_id,
         s.employee_code,
         s.full_name,
         s.organisation,
         s.card_status,
         s.event_type,
         s.city,
         s.region,
         s.country,
         s.device_label,
         s.scanner_name,
         s.scanner_code,
         s.created_at
    from public.staff_card_scans s
   where (not coalesce(p_only_revoked, false) or s.card_status = 'INACTIVE')
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     )
   order by s.created_at desc, s.id desc
   limit v_limit;
end $$;
revoke all on function public.list_staff_card_scans(int, boolean) from public, anon;
grant execute on function public.list_staff_card_scans(int, boolean) to authenticated;

create or replace function public.staff_card_scan_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_is_owner   boolean := coalesce(app.is_admin(), false);
  v_is_manager boolean := coalesce(app.is_manager() and app.has_permission('manage_team'), false);
  v_total_30d  int := 0;
  v_unique_30d int := 0;
  v_revoked_7d int := 0;
  v_rev_at     timestamptz;
  v_rev_code   text;
  v_rev_name   text;
  v_rev_city   text;
  v_rev_device text;
begin
  if v_uid is null or not (v_is_owner or v_is_manager) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select count(*) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days')::int,
         count(distinct s.visitor_hash) filter (where s.event_type = 'VIEW' and s.created_at >= now() - interval '30 days' and s.visitor_hash is not null)::int,
         count(*) filter (where s.card_status = 'INACTIVE' and s.event_type = 'VIEW' and s.created_at >= now() - interval '7 days')::int
    into v_total_30d, v_unique_30d, v_revoked_7d
    from public.staff_card_scans s
   where s.created_at >= now() - interval '30 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     );

  select s.created_at, s.employee_code, s.full_name, s.city, s.device_label
    into v_rev_at, v_rev_code, v_rev_name, v_rev_city, v_rev_device
    from public.staff_card_scans s
   where s.card_status = 'INACTIVE'
     and s.event_type = 'VIEW'
     and s.created_at >= now() - interval '7 days'
     and (
       v_is_owner
       or s.profile_id = v_uid
       or exists (select 1 from public.profiles p where p.id = s.profile_id and p.manager_id = v_uid and app.is_team_role(p.role::text))
     )
   order by s.created_at desc, s.id desc
   limit 1;

  return jsonb_build_object(
    'total_30d', coalesce(v_total_30d, 0),
    'unique_30d', coalesce(v_unique_30d, 0),
    'revoked_7d', coalesce(v_revoked_7d, 0),
    'latest_revoked_at', v_rev_at,
    'latest_revoked_code', v_rev_code,
    'latest_revoked_name', v_rev_name,
    'latest_revoked_city', v_rev_city,
    'latest_revoked_device', v_rev_device
  );
end $$;
revoke all on function public.staff_card_scan_summary() from public, anon;
grant execute on function public.staff_card_scan_summary() to authenticated;
-- <<< 054:access

-- Check: one row. Read each column as its name says.
select 'migration 054 applied' as status,
       (select count(*) from pg_trigger
         where tgname in ('order_items_zz_discount_cap','products_aa_price_author') and not tgisinternal)          as guard_triggers_expect_2,
       (select count(*) from pg_trigger
         where tgname in ('products_publish_floor','product_variants_publish_floor') and tgdeferrable)            as floor_triggers_expect_2,
       (exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'products' and column_name = 'prices_set_by')
        and exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'order_items' and column_name = 'discount_set_by'))  as author_columns_expect_true,
       (select pr.prosrc like '%prices_visible%' from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_product_submission')                                   as submission_masks_by_author_expect_true,
       (select pr.prosrc like '%quote_blockers%' from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'finalize_quotation')                                       as quote_rechecks_lines_expect_true,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card'
           and pg_get_function_result(pr.oid) like '%profile_id%')                                                as card_rpc_profile_id_expect_0,
       has_function_privilege('anon', 'public.get_public_staff_card(text)', 'execute')                            as anon_can_check_card_expect_true,
       (app.looks_like_amount('CN-2026-001') or app.looks_like_amount('QA-CN-001')
         or app.looks_like_amount('CR/26-27/104'))                                                                 as valid_refs_refused_expect_false,
       (app.looks_like_amount('Rupees 45000') and app.looks_like_amount('45000 Rs') and app.looks_like_amount('45000 INR')
         and app.looks_like_amount('CN-45000/-') and app.looks_like_amount('CN-45000.00')
         and app.looks_like_amount('Rs. 45000') and app.looks_like_amount('45000/'))                               as amounts_refused_expect_true,
       (select count(*) from public.products p
         where p.publish_status::text = 'PUBLISHED' and p.is_active
           and (not (p.mrp_price > 0 and p.dp_price > 0)
                or exists (select 1 from public.product_variants v
                            where v.product_id = p.id and v.is_active
                              and least(p.mrp_price, p.dp_price) + coalesce(v.price_delta, 0) <= 0)))           as live_products_below_floor_expect_0;
