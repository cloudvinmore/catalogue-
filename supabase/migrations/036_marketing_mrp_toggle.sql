-- =====================================================================
-- INDFURN Smart Catalogue: 036_marketing_mrp_toggle.sql
-- Digital Marketing workspace.
--   * view_mrp: marketing_staff may hold it (off by default); only the owner switches it. Never dealer price.
--   * products_mrp returns no GST rate to marketing_staff.
--   * Dealer complaints and return pickup are closed to Digital Marketing (the all-off driver account keeps pickup).
--   * Media editing gains search tags, colour names / swatches and new colours. No price in or out.
-- Idempotent. Run after 035, as one query. Run it again after re-running any earlier file.
-- 001/002 carry `>>> 036:schema` and `>>> 036:access` verbatim.
-- =====================================================================

-- >>> 036:schema
-- ---------------------------------------------------------------------
-- 1. Ceilings. Digital Marketing may now hold view_mrp (off by default, the owner's switch), and still never dealer
--    price, customers, orders, product pricing or team. TS twin: effectivePermissions() in src/lib/auth/permissions.ts.
-- ---------------------------------------------------------------------
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp and not mkt;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp and not mkt, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- A Digital Marketing login: marketing_staff with at least one switch on. With every switch off it is the driver account
-- (return pickup only), which keeps pickup. TS twin: isDigitalMarketing().
create or replace function app.is_digital_marketing() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.role::text = 'marketing_staff'
       and exists (select 1 from jsonb_each(app.effective_permissions(p.role::text, p.department, p.permissions)) e
                    where e.value = 'true'::jsonb)
      from public.profiles p
     where p.id = (select auth.uid())
  ), false)
$$;

-- ---------------------------------------------------------------------
-- 2. Profile write guard: the 031 body plus the owner-only "Show MRP" rule.
-- ---------------------------------------------------------------------
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

  if new.permissions is null then
    new.permissions := '{}'::jsonb;
  end if;
  if jsonb_typeof(new.permissions) <> 'object' then
    raise exception 'permissions must be a JSON object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(new.permissions) loop
    if not (v_key = any(app.permission_keys())) then
      raise exception 'Unknown permission "%"', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(new.permissions -> v_key) <> 'boolean' then
      raise exception 'Permission "%" must be true or false', v_key using errcode = '22023';
    end if;
  end loop;

  if tg_op = 'INSERT' then
    if new.permissions = '{}'::jsonb then
      new.permissions := app.default_permissions(new.role::text);
    end if;
  elsif new.role is distinct from old.role and new.permissions = old.permissions then
    new.permissions := app.default_permissions(new.role::text);
  end if;

  if new.manager_id is not null and (tg_op = 'INSERT' or new.manager_id is distinct from old.manager_id) then
    if new.manager_id = new.id then
      raise exception 'A person cannot be their own manager' using errcode = '22023';
    end if;
    select p.role::text into v_mgr from public.profiles p where p.id = new.manager_id;
    if v_mgr is null or v_mgr not in ('manager','super_admin') then
      raise exception 'manager_id must point at a manager or the owner' using errcode = '22023';
    end if;
  end if;
  if new.role::text = 'super_admin' and new.manager_id is not null then
    raise exception 'The owner account has no manager' using errcode = '22023';
  end if;

  if v_uid is not null and coalesce(auth.role(), '') <> 'service_role' then
    v_caller := app.role()::text;
    if v_caller = 'super_admin' then
      null; -- the owner may set anything; the ceilings below still apply
    elsif v_caller = 'manager' then
      if not app.is_team_role(new.role::text) then
        raise exception 'Managers can only add sales, warehouse, accounts or production staff' using errcode = '42501';
      end if;
      if new.manager_id is distinct from v_uid then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and (old.manager_id is distinct from v_uid or not app.is_team_role(old.role::text)) then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if new.dealer_org_id is not null then
        raise exception 'Managers cannot attach dealer organisations' using errcode = '42501';
      end if;
      v_prev := case when tg_op = 'UPDATE' then app.effective_permissions(old.role::text, old.department, old.permissions) else '{}'::jsonb end;
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
          raise exception 'You cannot grant "%" because you do not have it yourself', v_key using errcode = '42501';
        end if;
      end loop;
    else
      raise exception 'Only the owner or a manager can change staff accounts' using errcode = '42501';
    end if;
  end if;

  new.permissions := app.effective_permissions(new.role::text, new.department, new.permissions);
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Dealer complaints and return pickup: closed to Digital Marketing (a former salesperson included).
-- ---------------------------------------------------------------------
create or replace function app.can_work_complaint(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.can_approve_dealers()
    or (app.is_internal() and not app.is_digital_marketing() and exists (
          select 1 from public.dealer_orgs o where o.id = p_org and o.salesperson_id = auth.uid())),
    false)
$$;

create or replace function public.lookup_complaint_pickup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row record;
begin
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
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
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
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
-- 4. Media editing: search tags and colour names, still without any write policy on the product tables and without a
--    single price in or out.
-- ---------------------------------------------------------------------
create or replace function public.update_product_details(p_product_id uuid, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit product details' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_details);
  if (p_details - array['name','brand','categories','description','specs','tags']) <> '{}'::jsonb then
    raise exception 'Only name, brand, categories, tags, description and specifications can be changed here' using errcode = '42501';
  end if;
  if p_details ? 'tags' then
    if coalesce(jsonb_typeof(p_details->'tags'), '') <> 'array' then
      raise exception 'Tags are not in the expected form' using errcode = '22023';
    end if;
    if jsonb_array_length(p_details->'tags') > 20
       or exists (select 1 from jsonb_array_elements(p_details->'tags') t
                   where jsonb_typeof(t) <> 'string' or length(btrim(t #>> '{}')) not between 1 and 40
                      or (t #>> '{}') like '%₹%') then
      raise exception 'Use at most 20 short tags, without prices' using errcode = '22023';
    end if;
  end if;
  update public.products set
    name        = btrim(p_details->>'name'),
    brand       = (p_details->>'brand')::public.brand_pool,
    categories  = array(select jsonb_array_elements_text(p_details->'categories')),
    description = nullif(btrim(coalesce(p_details->>'description', '')), ''),
    specs       = coalesce(p_details->'specs', '{}'::jsonb),
    tags        = case when p_details ? 'tags' then array(select jsonb_array_elements_text(p_details->'tags')) else tags end
   where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.get_product_for_media(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'tags', p.tags, 'pieces_per_set', p.pieces_per_set,
             'description', p.description, 'specs', p.specs,
             'publish_status', p.publish_status, 'is_active', p.is_active, 'review_note', p.review_note,
             'submitted_by', p.submitted_by,
             'variants', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', v.id, 'variant_sku', v.variant_sku, 'color_name', v.color_name, 'color_hex', v.color_hex,
                        'images', v.images, 'is_hero', v.is_hero, 'is_active', v.is_active)
                      order by v.is_hero desc, v.variant_sku)
                 from public.product_variants v where v.product_id = p.id), '[]'::jsonb))
      from public.products p where p.id = p_product_id
  );
end $$;

create or replace function public.update_variant_details(p_variant_id uuid, p_color_name text, p_color_hex text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit colours' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_color_name, ''))) not between 1 and 60 then
    raise exception 'Enter each colour name' using errcode = '22023';
  end if;
  if coalesce(p_color_hex, '') !~ '^(#[0-9A-Fa-f]{6})?$' then
    raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
  end if;
  update public.product_variants
     set color_name = btrim(p_color_name), color_hex = nullif(p_color_hex, '')
   where id = p_variant_id;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
end $$;

-- A new colour starts at the product's own price (delta 0); whoever manages prices can change that.
create or replace function public.add_product_colour(p_product_id uuid, p_variant_sku text, p_color_name text, p_color_hex text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sku text := upper(btrim(coalesce(p_variant_sku, '')));
  v_id  uuid;
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to add colours' using errcode = '42501';
  end if;
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,49}$' then
    raise exception 'Enter a colour SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_color_name, ''))) not between 1 and 60 then
    raise exception 'Enter each colour name' using errcode = '22023';
  end if;
  if coalesce(p_color_hex, '') !~ '^(#[0-9A-Fa-f]{6})?$' then
    raise exception 'Use #RRGGBB for the swatch' using errcode = '22023';
  end if;
  -- one colour change at a time per product (count and main-colour checks below)
  perform 1 from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.product_variants x where x.product_id = p_product_id) >= 30 then
    raise exception 'A product holds at most 30 colours' using errcode = '22023';
  end if;
  if exists (select 1 from public.product_variants x where x.variant_sku = v_sku) then
    raise exception 'Colour SKU % is already used', v_sku using errcode = '23505';
  end if;
  insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
  values (p_product_id, v_sku, btrim(p_color_name), nullif(p_color_hex, ''), 0, '{}',
          not exists (select 1 from public.product_variants x where x.product_id = p_product_id and x.is_hero), true)
  returning id into v_id;
  return v_id;
end $$;
-- <<< 036:schema

-- >>> 036:access
-- ---------------------------------------------------------------------
-- MRP view: the 018 body, with GST rate withheld from Digital Marketing (its "Show MRP" is the MRP figure alone).
-- ---------------------------------------------------------------------
create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price,
         (case when (select app.role()::text) = 'marketing_staff' then null else p.gst_rate end)::numeric(5,2) as gst_rate,
         p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and p.is_active = true
     and p.publish_status = 'PUBLISHED';
revoke all on public.products_mrp from public, anon, authenticated;
grant select on public.products_mrp to authenticated;

drop policy if exists "complaint media: pickup insert" on storage.objects;
create policy "complaint media: pickup insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.is_internal()) and not (select app.is_digital_marketing())
    and (storage.foldername(name))[1] = 'pickups'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

revoke all on function app.is_digital_marketing() from public, anon;
grant execute on function app.is_digital_marketing() to authenticated, service_role;
revoke all on function public.update_variant_details(uuid, text, text) from public, anon;
revoke all on function public.add_product_colour(uuid, text, text, text) from public, anon;
grant execute on function public.update_variant_details(uuid, text, text) to authenticated;
grant execute on function public.add_product_colour(uuid, text, text, text) to authenticated;
-- <<< 036:access

select 'migration 036 applied' as status,
       (app.effective_permissions('marketing_staff', 'Sales & Marketing',
          '{"view_catalogue":true,"view_mrp":true,"view_dp":true,"create_orders":true}'::jsonb) ->> 'view_mrp') as marketing_mrp_expect_true,
       (app.effective_permissions('marketing_staff', 'Sales & Marketing',
          '{"view_catalogue":true,"view_mrp":true,"view_dp":true,"create_orders":true}'::jsonb) ->> 'view_dp') as marketing_dp_expect_false,
       (select count(*) from public.profiles where role::text = 'marketing_staff' and permissions -> 'view_mrp' = 'true'::jsonb) as marketing_with_mrp_now;
