-- =====================================================================
-- INDFURN Smart Catalogue: 051_bulk_product_drafts_for_media.sql (2026-12-18)
-- Idempotent. Run after 050, as one query, BEFORE deploying the app that goes with it (the bulk import screen calls
-- bulk_submit_product_drafts, and the photo screen reads the status confirm_product_media now leaves).
-- Run 051 again after re-running 018 or 039: they bring back the stricter price constraint and the older confirm function.
-- 001 carries `>>> 051:schema` and 002 carries `>>> 051:access`, verbatim.
--
--   * Digital Marketing (and Graphics, Managers and the owner) can enter many NEW products from one Excel sheet. A product in a
--     sheet has no photo, so it is saved hidden as PENDING_MEDIA: it waits in Pending > Needs Photos, exactly like a product
--     a Manager saved without photos. Nothing here can publish or activate (is_active is always false, the status is always
--     PENDING_MEDIA), and the 039 triggers still judge every row as it is stored.
--   * Prices on such a draft are PROPOSED figures and optional. A draft with no prices stores 0 and 0. Until now the
--     constraint products_prices_vs_status allowed a 0 price only on PENDING_PRICING / CHANGES_REQUESTED, so a hidden
--     PENDING_MEDIA draft with 0 prices needs that one rule widened (still hidden-only: never a live row).
--   * An SKU that already exists is refused. A live product's changes go through submit_product_update_request (change
--     requests, 039) or, for a Manager, admin_upsert_products.
--   * One bad product does not stop the other 99: each is saved in its own sub-transaction and the answer lists every SKU.
--   * confirm_product_media (039 body, one change): photos on a draft WITHOUT prices send it to PENDING_PRICING (a Manager
--     sets the price on To Price) instead of refusing. With prices, Digital Marketing still lands on PENDING_APPROVAL and only
--     a Manager or the owner reaches PUBLISHED, exactly as in 039. Nobody who needs approval can publish by this path.
-- =====================================================================

-- >>> 051:schema
-- ---------------------------------------------------------------------
-- 1. A hidden draft waiting for photos may carry 0 prices (proposed prices are optional)
-- ---------------------------------------------------------------------
alter table public.products drop constraint if exists products_prices_vs_status;
alter table public.products add constraint products_prices_vs_status check (
  (mrp_price > 0 and dp_price > 0)
  or (publish_status in ('PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED') and not is_active)
);

-- ---------------------------------------------------------------------
-- 2. Up to 100 new products from one sheet, hidden, waiting for photos
-- ---------------------------------------------------------------------
-- p_products: [{ sku_code, name, brand, sub_brand?, categories[], tags[]?, description?, specs{}?, manufacturer_info?,
--                pieces_per_set?, mrp_price?, dp_price?, gst_rate?, variants: [{ variant_sku, color_name, color_hex?,
--                price_delta?, is_hero? }] }]
-- Photos are not accepted here (every colour starts with none). Returns
-- { created, failed, results: [{ sku, ok: true, id } | { sku, ok: false, error }] }.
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
-- 3. Photos confirmed on a draft: 039 body, plus "no price yet" goes to pricing instead of an error
-- ---------------------------------------------------------------------
-- Priced + a Manager or the owner -> PUBLISHED. Priced + anyone who needs approval -> PENDING_APPROVAL (hidden). Not priced ->
-- PENDING_PRICING (hidden): a Manager sets the price on To Price and publishes it. Never PUBLISHED for a caller who needs approval.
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
    update public.products set publish_status = 'PENDING_APPROVAL', is_active = false, review_note = null, submitted_by = auth.uid()
     where id = p_product_id;
  else
    update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
  end if;
end $$;
-- <<< 051:schema

-- >>> 051:access
revoke all on function public.bulk_submit_product_drafts(jsonb) from public, anon;
grant execute on function public.bulk_submit_product_drafts(jsonb) to authenticated;
revoke all on function public.confirm_product_media(uuid) from public, anon;
grant execute on function public.confirm_product_media(uuid) to authenticated;
-- <<< 051:access

-- Check: one row. Read each column as its name says.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'bulk_submit_product_drafts')                                  as bulk_drafts_function_expect_1,
  (select pg_get_constraintdef(c.oid) like '%PENDING_MEDIA%' from pg_constraint c
    where c.conname = 'products_prices_vs_status' and c.conrelid = 'public.products'::regclass)               as hidden_media_drafts_may_carry_0_price_expect_true,
  (select p.prosrc like '%PENDING_PRICING%' and p.prosrc like '%needs_product_approval%'
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'confirm_product_media')                                      as confirm_routes_unpriced_to_pricing_expect_true,
  has_function_privilege('anon', 'public.bulk_submit_product_drafts(jsonb)', 'execute')                      as anon_can_run_expect_false,
  has_function_privilege('authenticated', 'public.bulk_submit_product_drafts(jsonb)', 'execute')             as authenticated_can_run_expect_true,
  (select count(*) from pg_trigger
    where tgname in ('products_zz_approval_guard','product_variants_zz_approval_guard') and not tgisinternal) as approval_guard_triggers_expect_2;
