-- INDFURN Smart Catalogue · Migration 042 · Price read lockdown (pre-Expo audit fixes)
--
--   * A media-only person (039) no longer reads the MRP, DP or colour price change of a LIVE product through
--     get_product_submission. They propose new figures without seeing the current ones.
--   * The change-request checks no longer compare a media-only person's figures with hidden ones, so an error message
--     cannot be used to work a price out: MRP and DP go together, and the colour cross-check waits for the Manager's approval.
--   * resubmit_product_draft takes only the caller's own (or nobody's) sent-back product from a media-only person.
--   * push_subscriptions is written only through save_push_subscription (the 10-browser cap cannot be skipped).
--
-- Run after 041, and again after re-running 039 or 040 (they restore the older functions and the write grant).
-- 001/002 carry `>>> 042:schema` and `>>> 042:access` verbatim.

-- >>> 042:schema
-- ---------------------------------------------------------------------
-- 042: price read lockdown
-- ---------------------------------------------------------------------
-- 039 body; a media-only caller gets no price for a live product.
create or replace function public.get_product_submission(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_gated boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot open products' using errcode = '42501';
  end if;
  -- (042) without manage_products: a live product's figures are null, what they propose is theirs to type
  v_gated := app.needs_product_approval();
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'description', p.description, 'specs', p.specs,
             'manufacturer_info', p.manufacturer_info, 'pieces_per_set', p.pieces_per_set,
             'mrp_price', case when not (v_gated and p.publish_status = 'PUBLISHED') then p.mrp_price end,
             'dp_price', case when not (v_gated and p.publish_status = 'PUBLISHED') then p.dp_price end,
             'gst_rate', p.gst_rate,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by, 'updated_at', p.updated_at,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'price_delta', case when not (v_gated and p.publish_status = 'PUBLISHED') then v.price_delta end,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p
     where p.id = p_product_id
       and (not v_gated
            or p.publish_status = 'PUBLISHED'
            or p.submitted_by = v_uid
            or (p.submitted_by is null and p.publish_status in ('PENDING_PRICING','CHANGES_REQUESTED')))
  );
end $$;

-- 039 body; nothing a media-only caller sends is compared with a figure they cannot see.
create or replace function app.check_product_changes(p_product_id uuid, p_changes jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_row   public.products%rowtype;
  v_item  jsonb;
  v_mrp   numeric;
  v_dp    numeric;
  v_gated boolean;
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

  -- (042) one price alone would be compared with the hidden other one, and the answer would give it away
  v_gated := app.needs_product_approval();
  if v_gated and (p_changes ? 'mrp_price') <> (p_changes ? 'dp_price') then
    raise exception 'Enter both MRP and DP to change a price' using errcode = '22023';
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

  -- (042) reads the current colour figures, so it runs for a Manager only: approving checks the request again
  if not v_gated and exists (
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

-- 039 body; a media-only caller takes back only their own, or nobody's, sent-back product.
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
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED'
     -- (042) becoming the submitter also opens the product's prices
     and (not app.needs_product_approval() or submitted_by is null or submitted_by = auth.uid());
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;
-- <<< 042:schema

-- >>> 042:access
-- a browser is saved only through save_push_subscription, which keeps the per-person cap; reading and removing stay
revoke insert, update on public.push_subscriptions from authenticated;
-- <<< 042:access

-- Check: the three functions carry this migration, and a signed-in browser can no longer write a push row directly.
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname::text, p.proname::text) in (('public','get_product_submission'), ('app','check_product_changes'), ('public','resubmit_product_draft'))
      and p.prosrc like '%(042)%') as guarded_functions_expect_3,
  has_table_privilege('authenticated', 'public.push_subscriptions', 'INSERT, UPDATE') as push_direct_write_expect_false,
  has_table_privilege('authenticated', 'public.push_subscriptions', 'DELETE') as push_delete_expect_true;
