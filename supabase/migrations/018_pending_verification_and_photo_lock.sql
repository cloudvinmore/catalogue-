-- =====================================================================
-- INDFURN Smart Catalogue — 018_pending_verification_and_photo_lock.sql
-- Idempotent. Run after 017, as one query. 001/002 carry the same `>>> 018:` blocks verbatim.
-- If 002, 003, 008, 009, 013, 014, 015, 016 or 017 are ever re-run, run 018 again (they bring back older rules).
--   * Staff ID photos: only Graphics / Digital Marketing (manage_media without manage_products; never a manager) and
--     the owner. Nobody changes their own photo from /account; managers no longer upload photos.
--   * Digital Marketing can never hold MRP either (was: only dealer price blocked).
--   * Products: publish_status (PUBLISHED / PENDING_MEDIA / PENDING_PRICING / CHANGES_REQUESTED). Only PUBLISHED and
--     active products reach the catalogue. Graphics works through price-free SECURITY DEFINER functions.
--   * staff_requests: Graphics submits a new person with a photo, the chosen manager (or the owner) approves.
--   * get_pending_verification_counts(): the badge numbers, scoped to the caller.
-- =====================================================================

alter table public.products add column if not exists visual_tags text; -- (066) the view below shows it
-- >>> 018:schema
-- Graphics / Digital Marketing: media rights without product pricing; never the owner or a manager.
create or replace function app.is_graphics() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role()::text not in ('super_admin','manager'), false)
     and app.has_permission('manage_media')
     and not app.has_permission('manage_products')
$$;

-- 013 body + one line: Digital Marketing never sees MRP either.
create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never any price, customers, orders or product pricing; claims only if switched on.
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    -- product photos and Home banners only. Needs the catalogue, never a price; never warehouse / production.
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

-- ---------------------------------------------------------------------
-- Staff ID photos
-- ---------------------------------------------------------------------
-- Folder of staff-avatars the caller may write: the owner any; Graphics a non-owner staff folder or requests/.
create or replace function app.can_edit_avatar(p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin() or (app.is_graphics() and (
    p_folder = 'requests'
    or exists (select 1 from public.profiles p
                where p.id::text = p_folder and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text))
  ))
$$;

-- 017 body; the photo rule now covers inserts too. A trigger covers every way in.
create or replace function app.guard_card_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.id_card_token := encode(extensions.gen_random_bytes(24), 'hex');
    elsif new.id_card_token is distinct from old.id_card_token then
      raise exception 'The ID card link cannot be changed' using errcode = '42501';
    end if;
  end if;
  -- 018: checked by the signed-in person (auth.uid survives SECURITY DEFINER); SQL editor and service role pass.
  -- A new account gets no photo from anyone but the owner; Graphics adds it afterwards.
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role'
     and ((tg_op = 'INSERT' and new.avatar_path is not null and not app.is_admin())
       or (tg_op = 'UPDATE' and new.avatar_path is distinct from old.avatar_path and not app.can_edit_avatar(new.id::text))) then
    raise exception 'ID photos are managed by the Graphics and Digital Marketing team' using errcode = '42501';
  end if;
  if new.avatar_path is not null and (tg_op = 'INSERT' or new.avatar_path is distinct from old.avatar_path)
     and new.avatar_path !~ ('^' || new.id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;
  return new;
end $$;

-- 015 body without the photo: your own phone number and card choice only.
create or replace function public.update_own_card(p_change jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.is_internal()
     or exists (select 1 from public.profiles where id = v_uid and must_change_password) then
    raise exception 'Sign in again to change your details' using errcode = '42501';
  end if;
  if p_change is null or jsonb_typeof(p_change) <> 'object'
     or (p_change - array['phone','show_phone_on_card']) <> '{}'::jsonb then
    raise exception 'Only your phone number and card choice can be changed here' using errcode = '42501';
  end if;
  if p_change ? 'phone' and p_change->>'phone' is not null and p_change->>'phone' !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_change ? 'show_phone_on_card' and jsonb_typeof(p_change->'show_phone_on_card') <> 'boolean' then
    raise exception 'The card choice must be true or false' using errcode = '22023';
  end if;
  update public.profiles p set
    phone              = case when p_change ? 'phone' then p_change->>'phone' else p.phone end,
    -- the owner has no public card
    show_phone_on_card = case when p.role::text = 'super_admin' then false
                              when p_change ? 'show_phone_on_card' then (p_change->>'show_phone_on_card')::boolean
                              else p.show_phone_on_card end
   where p.id = v_uid;
end $$;

-- 016 bodies, now for Graphics and the owner only.
-- Dropped first: 022 adds a column, and `create or replace` cannot change a return type (re-runs, cloud_setup/03).
drop function if exists public.list_staff_for_media();
create or replace function public.list_staff_for_media()
returns table (id uuid, employee_code text, full_name text, designation text, department text, organisation text, role text,
               is_active boolean, phone text, show_phone_on_card boolean, avatar_path text, id_card_token text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot open staff photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.employee_code, p.full_name, p.designation, p.department, p.organisation, p.role::text,
           p.is_active, p.phone, p.show_phone_on_card, p.avatar_path, p.id_card_token
      from public.profiles p
     where p.role::text <> 'super_admin' and app.is_internal_role(p.role::text)
     order by p.employee_code;
end $$;

create or replace function public.update_staff_media_profile(
  p_target_id uuid, p_full_name text, p_designation text, p_organisation text, p_phone text,
  p_show_phone_on_card boolean, p_avatar_path text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old   public.profiles%rowtype;
  v_name  text := btrim(coalesce(p_full_name, ''));
  v_desig text := nullif(btrim(coalesce(p_designation, '')), '');
  v_org   text := nullif(btrim(coalesce(p_organisation, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = auth.uid() and me.must_change_password) then
    raise exception 'You cannot change staff photos' using errcode = '42501';
  end if;
  select * into v_old from public.profiles p where p.id = p_target_id for update;
  if not found or v_old.role::text = 'super_admin' or not app.is_internal_role(v_old.role::text) then
    raise exception 'That person cannot be changed here' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if length(coalesce(v_desig, '')) > 60 then
    raise exception 'Designation is too long' using errcode = '22023';
  end if;
  -- an older value already on the row may stay as it is; a new one must be valid
  if v_org is distinct from v_old.organisation and v_org is not null and v_org not in ('Indfurn', 'Vinmore') then
    raise exception 'Organisation must be Indfurn or Vinmore' using errcode = '22023';
  end if;
  if v_phone is distinct from v_old.phone and v_phone is not null and v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023';
  end if;
  if p_avatar_path is not null and p_avatar_path is distinct from v_old.avatar_path
     and p_avatar_path !~ ('^' || p_target_id::text || '/[A-Za-z0-9_-]+[.](webp|jpg|jpeg|png)$') then
    raise exception 'A staff photo must be stored in that person''s own folder' using errcode = '22023';
  end if;

  perform set_config('app.staff_media_target', p_target_id::text, true);
  update public.profiles p set
    full_name          = v_name,
    designation        = v_desig,
    organisation       = v_org,
    phone              = v_phone,
    show_phone_on_card = coalesce(p_show_phone_on_card, false),
    avatar_path        = p_avatar_path
   where p.id = p_target_id;
  perform set_config('app.staff_media_target', '', true);
  return v_old.avatar_path;
end $$;

-- ---------------------------------------------------------------------
-- Products: publish status
-- ---------------------------------------------------------------------
alter table public.products add column if not exists publish_status text not null default 'PUBLISHED';
alter table public.products add column if not exists submitted_by uuid references public.profiles(id) on delete set null;
alter table public.products add column if not exists review_note text;

alter table public.products drop constraint if exists products_publish_status_check;
alter table public.products add constraint products_publish_status_check
  check (publish_status in ('PUBLISHED','PENDING_MEDIA','PENDING_PRICING','CHANGES_REQUESTED','PENDING_APPROVAL','REJECTED'));
alter table public.products drop constraint if exists products_review_note_length;
alter table public.products add constraint products_review_note_length
  check (review_note is null or length(review_note) <= 500);

-- A product that already has no price cannot stay live: it moves to "waiting for pricing" and is hidden.
update public.products set publish_status = 'PENDING_PRICING', is_active = false
 where publish_status in ('PUBLISHED','PENDING_MEDIA') and (mrp_price <= 0 or dp_price <= 0);
update public.products set is_active = false where publish_status <> 'PUBLISHED' and is_active;

alter table public.products drop constraint if exists products_prices_vs_status;
alter table public.products add constraint products_prices_vs_status check (
  (mrp_price > 0 and dp_price > 0)
  or (publish_status in ('PENDING_PRICING','CHANGES_REQUESTED') and not is_active)
);
-- Anything still waiting is never active, so every existing is_active filter stays safe.
alter table public.products drop constraint if exists products_pending_is_hidden;
alter table public.products add constraint products_pending_is_hidden check (publish_status = 'PUBLISHED' or not is_active);

create index if not exists products_pending_idx on public.products (publish_status) where publish_status <> 'PUBLISHED';
create index if not exists products_submitted_by_idx on public.products (submitted_by) where submitted_by is not null;

-- 009 body + publish_status. A payload without publish_status keeps the stored one (new rows: PUBLISHED); the form
-- may only ask for PUBLISHED or PENDING_MEDIA; anything not published is saved inactive.
create or replace function public.admin_upsert_products(p_products jsonb, p_prune_variants boolean default false)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_prod      jsonb;
  v_var       jsonb;
  v_pid       uuid;
  v_vid       uuid;
  v_keep      uuid[];
  v_ids       uuid[] := '{}';
  v_vcount    int := 0;
  v_has_hero  boolean;
  v_status    text;
begin
  if not app.has_permission('manage_products') then
    raise exception 'Only the owner or a catalogue editor can change products' using errcode = '42501';
  end if;
  if jsonb_typeof(p_products) <> 'array' then
    raise exception 'payload must be an array';
  end if;

  for v_prod in select * from jsonb_array_elements(p_products) loop
    v_pid := nullif(v_prod->>'id', '')::uuid;
    v_status := nullif(v_prod->>'publish_status', '');
    if v_status is not null and v_status not in ('PUBLISHED','PENDING_MEDIA') then
      raise exception 'A product can be saved as published or sent for photos' using errcode = '22023';
    end if;

    if v_pid is not null then
      update public.products set
        sku_code = v_prod->>'sku_code',
        name = v_prod->>'name',
        brand = (v_prod->>'brand')::public.brand_pool,
        sub_brand = nullif(v_prod->>'sub_brand', ''),
        categories = coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        description = nullif(v_prod->>'description', ''),
        specs = coalesce(v_prod->'specs', '{}'::jsonb),
        manufacturer_info = nullif(v_prod->>'manufacturer_info', ''),
        dp_price = (v_prod->>'dp_price')::numeric,
        mrp_price = (v_prod->>'mrp_price')::numeric,
        gst_rate = coalesce((v_prod->>'gst_rate')::numeric, 18),
        pieces_per_set = coalesce((v_prod->>'pieces_per_set')::int, 1),
        tags = coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        publish_status = coalesce(v_status, publish_status),
        is_active = coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, publish_status) = 'PUBLISHED',
        review_note = case when coalesce(v_status, publish_status) = 'CHANGES_REQUESTED' then review_note end,
        submitted_by = case when v_status = 'PENDING_MEDIA' and publish_status <> 'PENDING_MEDIA' then auth.uid() else submitted_by end
      where id = v_pid
      returning id into v_pid;
      if v_pid is null then
        raise exception 'Product % not found', v_prod->>'id';
      end if;
    else
      insert into public.products as p (sku_code, name, brand, sub_brand, categories, description, specs,
        manufacturer_info, dp_price, mrp_price, gst_rate, pieces_per_set, tags, publish_status, is_active, submitted_by)
      values (
        v_prod->>'sku_code', v_prod->>'name', (v_prod->>'brand')::public.brand_pool,
        nullif(v_prod->>'sub_brand', ''),
        coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        nullif(v_prod->>'description', ''), coalesce(v_prod->'specs', '{}'::jsonb),
        nullif(v_prod->>'manufacturer_info', ''),
        (v_prod->>'dp_price')::numeric, (v_prod->>'mrp_price')::numeric,
        coalesce((v_prod->>'gst_rate')::numeric, 18), coalesce((v_prod->>'pieces_per_set')::int, 1),
        coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        coalesce(v_status, 'PUBLISHED'),
        coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, 'PUBLISHED') = 'PUBLISHED',
        case when v_status = 'PENDING_MEDIA' then auth.uid() end)
      on conflict (sku_code) do update set
        name = excluded.name, brand = excluded.brand, sub_brand = excluded.sub_brand,
        categories = excluded.categories, description = excluded.description, specs = excluded.specs,
        manufacturer_info = excluded.manufacturer_info, dp_price = excluded.dp_price,
        mrp_price = excluded.mrp_price, gst_rate = excluded.gst_rate,
        pieces_per_set = excluded.pieces_per_set, tags = excluded.tags,
        publish_status = coalesce(v_status, p.publish_status),
        is_active = coalesce((v_prod->>'is_active')::boolean, true) and coalesce(v_status, p.publish_status) = 'PUBLISHED'
      returning p.id into v_pid;
    end if;
    v_ids := v_ids || v_pid;

    v_keep := '{}';
    v_has_hero := exists (select 1 from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) x
                          where coalesce((x->>'is_hero')::boolean, false));
    if v_has_hero then
      update public.product_variants set is_hero = false where product_id = v_pid and is_hero;
    end if;

    for v_var in select * from jsonb_array_elements(coalesce(v_prod->'variants', '[]'::jsonb)) loop
      v_vid := nullif(v_var->>'id', '')::uuid;
      if v_vid is not null then
        update public.product_variants set
          variant_sku = v_var->>'variant_sku',
          color_name = v_var->>'color_name',
          color_hex = nullif(v_var->>'color_hex', ''),
          price_delta = coalesce((v_var->>'price_delta')::numeric, 0),
          images = coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          is_hero = coalesce((v_var->>'is_hero')::boolean, false),
          is_active = coalesce((v_var->>'is_active')::boolean, true)
        where id = v_vid and product_id = v_pid
        returning id into v_vid;
        if v_vid is null then
          raise exception 'Variant % does not belong to product %', v_var->>'id', v_prod->>'sku_code';
        end if;
      else
        insert into public.product_variants as pv (product_id, variant_sku, color_name, color_hex,
          price_delta, images, is_hero, is_active)
        values (v_pid, v_var->>'variant_sku', v_var->>'color_name', nullif(v_var->>'color_hex', ''),
          coalesce((v_var->>'price_delta')::numeric, 0),
          coalesce(array(select jsonb_array_elements_text(v_var->'images')), '{}'),
          coalesce((v_var->>'is_hero')::boolean, false), coalesce((v_var->>'is_active')::boolean, true))
        on conflict (variant_sku) do update set
          color_name = excluded.color_name, color_hex = excluded.color_hex,
          price_delta = excluded.price_delta,
          -- bulk import sends no images: keep the existing photos
          images = case when cardinality(excluded.images) > 0 then excluded.images else pv.images end,
          is_hero = excluded.is_hero, is_active = excluded.is_active
          where pv.product_id = excluded.product_id
        returning pv.id into v_vid;
        if v_vid is null then
          raise exception 'Variant SKU % already belongs to another product', upper(v_var->>'variant_sku');
        end if;
      end if;
      v_keep := v_keep || v_vid;
      v_vcount := v_vcount + 1;
    end loop;

    if p_prune_variants then
      delete from public.product_variants where product_id = v_pid and not (id = any (v_keep));
    end if;

    -- guarantee exactly one hero when the product has variants
    if not exists (select 1 from public.product_variants where product_id = v_pid and is_hero) then
      update public.product_variants set is_hero = true
       where id = (select id from public.product_variants where product_id = v_pid
                   order by is_active desc, created_at limit 1);
    end if;
  end loop;

  return jsonb_build_object('products', cardinality(v_ids), 'variants', v_vcount, 'ids', to_jsonb(v_ids));
end $$;

-- ---------------------------------------------------------------------
-- Price-free product work for Graphics. None of these reads out or accepts a price.
-- ---------------------------------------------------------------------
create or replace function app.valid_product_specs(p_specs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_specs is null or jsonb_typeof(p_specs) <> 'object' then false
    else (select count(*) from jsonb_object_keys(p_specs)) <= 26
     and not exists (select 1 from jsonb_each(p_specs) e
                      where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                         or e.key like '%₹%' or (e.value #>> '{}') like '%₹%')
  end
$$;

create or replace function app.assert_product_details(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Product details are missing' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p->>'name', ''))) not between 1 and 200 then
    raise exception 'Enter the product name' using errcode = '22023';
  end if;
  if coalesce(p->>'brand', '') not in ('WESTLA','WONDERWOOD','GENERAL') then
    raise exception 'Choose a brand' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p->'categories'), '') <> 'array' then
    raise exception 'Add at least one category' using errcode = '22023';
  end if;
  if jsonb_array_length(p->'categories') not between 1 and 12
     or exists (select 1 from jsonb_array_elements(p->'categories') c
                 where jsonb_typeof(c) <> 'string' or length(btrim(c #>> '{}')) not between 1 and 60) then
    raise exception 'Add 1 to 12 categories' using errcode = '22023';
  end if;
  if length(coalesce(p->>'description', '')) > 4000 then
    raise exception 'Description is too long' using errcode = '22023';
  end if;
  if not app.valid_product_specs(coalesce(p->'specs', '{}'::jsonb)) then
    raise exception 'Specifications must be short text values without prices' using errcode = '22023';
  end if;
end $$;

-- Who may do price-free product work: media rights (manage_media or manage_products) and the owner.
create or replace function app.can_work_product_media() returns boolean
language sql stable security definer set search_path = '' as $$
  select (app.can_manage_media() or app.is_admin())
     and not exists (select 1 from public.profiles me where me.id = (select auth.uid()) and me.must_change_password)
$$;

-- Graphics creates a product from photos and details. Prices are 0, it is hidden, and it waits for pricing.
create or replace function public.create_product_draft(p_product jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid       uuid := auth.uid();
  v_sku       text;
  v_id        uuid;
  v_variants  jsonb;
  v_var       jsonb;
  v_ord       bigint;
  v_vsku      text;
  v_images    text[];
  v_photos    int := 0;
  v_has_hero  boolean;
  v_hero_done boolean := false;
  v_is_hero   boolean;
begin
  if v_uid is null or not app.can_work_product_media() then
    raise exception 'You cannot add product drafts' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_product);
  v_sku := upper(btrim(coalesce(p_product->>'sku_code', '')));
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,39}$' then
    raise exception 'Enter a product SKU: letters, numbers, dash, dot or underscore' using errcode = '22023';
  end if;
  v_variants := p_product->'variants';
  if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
    raise exception 'Add at least one colour' using errcode = '22023';
  end if;
  if jsonb_array_length(v_variants) not between 1 and 30 then
    raise exception 'Add 1 to 30 colours' using errcode = '22023';
  end if;
  if exists (select 1 from public.products p where p.sku_code = v_sku) then
    raise exception 'A product with SKU % already exists', v_sku using errcode = '23505';
  end if;

  insert into public.products (sku_code, name, brand, categories, description, specs, dp_price, mrp_price, is_active,
                               publish_status, submitted_by)
  values (v_sku, btrim(p_product->>'name'), (p_product->>'brand')::public.brand_pool,
          array(select jsonb_array_elements_text(p_product->'categories')),
          nullif(btrim(coalesce(p_product->>'description', '')), ''), coalesce(p_product->'specs', '{}'::jsonb),
          0, 0, false, 'PENDING_PRICING', v_uid)
  returning id into v_id;

  v_has_hero := exists (select 1 from jsonb_array_elements(v_variants) x where x->'is_hero' = 'true'::jsonb);

  for v_var, v_ord in select t.value, t.ordinality from jsonb_array_elements(v_variants) with ordinality as t loop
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
    if coalesce(jsonb_typeof(v_var->'images'), 'array') <> 'array' then
      raise exception 'Photos are not in the expected form' using errcode = '22023';
    end if;
    v_images := array(select jsonb_array_elements_text(coalesce(v_var->'images', '[]'::jsonb)));
    -- only fresh uploads: a path another colour already uses is refused (deleting this draft would delete that photo)
    if cardinality(v_images) > 10
       or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
       or exists (select 1 from unnest(v_images) i
                   where i is null or length(i) > 300 or position('..' in i) > 0
                      or i !~ '^products/[A-Z0-9._-]+/[A-Z0-9._-]+/[A-Za-z0-9-]+[.]webp$'
                      or exists (select 1 from public.product_variants x where i = any (x.images))) then
      raise exception 'Photos must be new uploads, at most 10 per colour' using errcode = '22023';
    end if;
    if exists (select 1 from public.product_variants pv where pv.variant_sku = v_vsku) then
      raise exception 'Colour SKU % is already used', v_vsku using errcode = '23505';
    end if;
    v_photos := v_photos + cardinality(v_images);
    if v_has_hero then
      v_is_hero := coalesce(v_var->'is_hero' = 'true'::jsonb, false) and not v_hero_done;
      v_hero_done := v_hero_done or v_is_hero;
    else
      v_is_hero := v_ord = 1;
    end if;
    insert into public.product_variants (product_id, variant_sku, color_name, color_hex, price_delta, images, is_hero, is_active)
    values (v_id, v_vsku, btrim(v_var->>'color_name'), nullif(v_var->>'color_hex', ''), 0, v_images, v_is_hero, true);
  end loop;

  if v_photos = 0 then
    raise exception 'Add at least one photo' using errcode = '22023';
  end if;
  return v_id;
end $$;

-- Name, brand, categories, description and specifications of any product. Never SKU, price or status.
create or replace function public.update_product_details(p_product_id uuid, p_details jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You are not allowed to edit product details' using errcode = '42501';
  end if;
  perform app.assert_product_details(p_details);
  if (p_details - array['name','brand','categories','description','specs']) <> '{}'::jsonb then
    raise exception 'Only name, brand, categories, description and specifications can be changed here' using errcode = '42501';
  end if;
  update public.products set
    name        = btrim(p_details->>'name'),
    brand       = (p_details->>'brand')::public.brand_pool,
    categories  = array(select jsonb_array_elements_text(p_details->'categories')),
    description = nullif(btrim(coalesce(p_details->>'description', '')), ''),
    specs       = coalesce(p_details->'specs', '{}'::jsonb)
   where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

-- Price-free product list for people who do media work, waiting and hidden products included.
create or replace function public.list_products_for_media(p_pending_only boolean default false)
returns table (id uuid, sku_code text, name text, brand text, categories text[], publish_status text, is_active boolean,
               review_note text, submitted_by uuid, submitted_by_name text, colours int, photos int, hero_path text,
               updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return query
    select p.id, p.sku_code::text, p.name::text, p.brand::text, p.categories, p.publish_status, p.is_active, p.review_note,
           p.submitted_by, s.full_name::text,
           coalesce(v.colours, 0)::int, coalesce(v.photos, 0)::int, v.hero_path, p.updated_at
      from public.products p
      left join public.profiles s on s.id = p.submitted_by
      left join lateral (
        select count(*) as colours, sum(cardinality(x.images)) as photos,
               (array_agg(x.images[1] order by x.is_hero desc, x.variant_sku) filter (where cardinality(x.images) > 0))[1] as hero_path
          from public.product_variants x where x.product_id = p.id and x.is_active
      ) v on true
     where not coalesce(p_pending_only, false) or p.publish_status <> 'PUBLISHED'
     order by p.updated_at desc
     limit 1000;
end $$;

-- One product with its colours, price-free.
create or replace function public.get_product_for_media(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.can_work_product_media() then
    raise exception 'You cannot open product photos' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'id', p.id, 'sku_code', p.sku_code, 'name', p.name, 'brand', p.brand, 'sub_brand', p.sub_brand,
             'categories', p.categories, 'description', p.description, 'specs', p.specs,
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

-- Manager priced it first: once a photo is on it, it goes live.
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
  update public.products set publish_status = 'PUBLISHED', is_active = true, review_note = null where id = p_product_id;
end $$;

-- A draft that was sent back goes to pricing again.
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
  update public.products set publish_status = 'PENDING_PRICING', review_note = null, submitted_by = auth.uid()
   where id = p_product_id and publish_status = 'CHANGES_REQUESTED';
  if not found then
    raise exception 'This product has not been sent back' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Staff requests (Graphics submits, the chosen manager or the owner approves)
-- ---------------------------------------------------------------------
create table if not exists public.staff_requests (
  id                 uuid primary key default gen_random_uuid(),
  employee_code      text not null check (employee_code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  full_name          text not null check (length(full_name) between 2 and 100),
  designation        text check (designation is null or length(designation) <= 60),
  department         text check (department is null or length(department) <= 60),
  organisation       text check (organisation is null or organisation in ('Indfurn','Vinmore')),
  target_role        text not null check (target_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff')),
  target_manager_id  uuid not null references public.profiles(id) on delete cascade,
  phone              text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  show_phone_on_card boolean not null default false,
  avatar_path        text check (avatar_path is null or avatar_path = 'requests/' || id::text || '.webp'),
  status             text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED')),
  submitted_by       uuid references public.profiles(id) on delete set null,
  reviewed_by        uuid references public.profiles(id) on delete set null,
  review_note        text check (review_note is null or length(review_note) <= 500),
  created_at         timestamptz not null default now(),
  reviewed_at        timestamptz
);
create unique index if not exists staff_requests_one_pending_code on public.staff_requests (employee_code) where status = 'PENDING';
create index if not exists staff_requests_pending_manager_idx on public.staff_requests (target_manager_id) where status = 'PENDING';
create index if not exists staff_requests_manager_idx on public.staff_requests (target_manager_id);
create index if not exists staff_requests_submitted_by_idx on public.staff_requests (submitted_by, created_at desc);
create index if not exists staff_requests_reviewed_by_idx on public.staff_requests (reviewed_by) where reviewed_by is not null;

-- The owner, or the manager the request names (while they may manage a team).
create or replace function app.can_review_staff_request(p_manager uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_admin()
      or (app.is_manager() and app.has_permission('manage_team') and p_manager = (select auth.uid()))
$$;

-- Names for the "reporting manager" picker: nothing but id, name and department.
create or replace function public.list_active_managers()
returns table (id uuid, full_name text, department text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (app.is_graphics() or app.is_admin()) then
    raise exception 'You cannot list managers' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name::text, p.department::text from public.profiles p
     where p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb
     order by p.full_name;
end $$;

-- No account is created here: the request waits for its manager. The portrait is already at requests/<id>.webp.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or v_manager is null then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  select p.department into v_mdept from public.profiles p
   where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
  if not found then
    raise exception 'Choose an active manager' using errcode = '22023';
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept),
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- Returns the portrait path so the server can delete the file.
create or replace function public.reject_staff_request(p_id uuid, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'REJECTED', reviewed_by = auth.uid(), reviewed_at = now(),
         review_note = nullif(btrim(left(coalesce(p_note, ''), 500)), '')
   where id = p_id;
  return v_req.avatar_path;
end $$;

-- Marks a request approved once its account exists, under the right manager.
create or replace function public.complete_staff_request(p_id uuid, p_profile_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile_id and upper(p.employee_code) = v_req.employee_code
                    and p.manager_id = v_req.target_manager_id) then
    raise exception 'The new account does not match this request' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- Badge numbers. Each count is 0 unless the caller is the one who acts on it.
-- ---------------------------------------------------------------------
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_media   int := 0;
  v_pricing int := 0;
  v_photo   int := 0;
  v_verify  int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    if app.is_admin() or app.is_graphics() then
      -- sent-back drafts are Graphics work too
      select count(*) into v_media from public.products p where p.publish_status in ('PENDING_MEDIA','CHANGES_REQUESTED');
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin' and app.is_internal_role(p.role::text);
    end if;
    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
    end if;
    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING' and r.target_manager_id = v_uid;
    end if;
  end if;
  return jsonb_build_object('productsNeedMedia', v_media, 'productsNeedPricing', v_pricing, 'staffNeedPhoto', v_photo,
                            'staffToVerify', v_verify, 'total', v_media + v_pricing + v_photo + v_verify);
end $$;
-- <<< 018:schema

-- >>> 018:access
-- staff_requests: read your own submissions, the ones naming you, or (owner) all. Writes only through the functions above.
alter table public.staff_requests enable row level security;
revoke all on public.staff_requests from public, anon, authenticated;
grant select on public.staff_requests to authenticated;
grant all on public.staff_requests to service_role;
drop policy if exists staff_requests_select on public.staff_requests;
create policy staff_requests_select on public.staff_requests for select to authenticated
  using (
    (select app.is_admin())
    or ((select app.is_internal()) and submitted_by = (select auth.uid()))
    or ((select app.is_manager()) and target_manager_id = (select auth.uid()))
  );

-- Catalogue isolation: only published, active products leave these views.
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

create or replace view public.product_variants_public with (security_invoker = false) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images,
         v.is_hero, v.is_active
    from public.product_variants v
    join public.products p on p.id = v.product_id
   where (select auth.uid()) is not null
     and v.is_active = true
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and (select app.is_internal());

create or replace view public.products_dealer with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags,
         case when me.role = 'dealer_owner' then p.dp_price end as dp_price,
         round(case o.default_markup_type
                 when 'PERCENT' then p.dp_price * (1 + coalesce(r.custom_markup_override, o.default_markup_value) / 100)
                 else p.dp_price + coalesce(r.custom_markup_override, o.default_markup_value)
               end, 2) as marked_up_price
    from public.products p
    join public.profiles me on me.id = (select auth.uid())
    join public.dealer_orgs o on o.id = me.dealer_org_id
    left join public.dealer_catalogue_rules r on r.dealer_org_id = o.id and r.product_id = p.id
   where (select auth.uid()) is not null
     and me.role in ('dealer_owner','dealer_staff')
     and me.is_active and me.approval_status = 'APPROVED'
     and p.is_active = true
     and p.publish_status = 'PUBLISHED'
     and coalesce(r.is_visible, true)
     and (p.brand = 'GENERAL' or o.assigned_brand = 'BOTH' or p.brand::text = o.assigned_brand::text);

create or replace view public.products_mrp with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description, p.specs, p.manufacturer_info,
         p.mrp_price, p.gst_rate, p.pieces_per_set, p.tags, p.is_active, p.created_at, p.updated_at, p.search_text
    from public.products p
   where (select auth.uid()) is not null
     and (select app.has_permission('view_mrp'))
     and p.is_active = true
     and p.publish_status = 'PUBLISHED';

revoke all on public.products_public, public.product_variants_public, public.products_dealer, public.products_mrp from public, anon;
grant select on public.products_public, public.product_variants_public, public.products_dealer, public.products_mrp to authenticated;

-- staff-avatars writes: one rule (app.can_edit_avatar). Every older write policy goes.
drop policy if exists "staff avatars: leader insert" on storage.objects;
drop policy if exists "staff avatars: leader update" on storage.objects;
drop policy if exists "staff avatars: leader delete" on storage.objects;
drop policy if exists "staff avatars: own insert" on storage.objects;
drop policy if exists "staff avatars: own update" on storage.objects;
drop policy if exists "staff avatars: own delete" on storage.objects;
drop policy if exists "staff avatars: media insert" on storage.objects;
drop policy if exists "staff avatars: media update" on storage.objects;
drop policy if exists "staff avatars: media delete" on storage.objects;
drop policy if exists "staff avatars: editor insert" on storage.objects;
create policy "staff avatars: editor insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor update" on storage.objects;
create policy "staff avatars: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]))
  with check (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));
drop policy if exists "staff avatars: editor delete" on storage.objects;
create policy "staff avatars: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'staff-avatars' and app.can_edit_avatar((storage.foldername(name))[1]));

revoke all on function public.update_own_card(jsonb) from public, anon;
revoke all on function public.list_staff_for_media() from public, anon;
revoke all on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) from public, anon;
revoke all on function public.admin_upsert_products(jsonb, boolean) from public, anon;
revoke all on function public.create_product_draft(jsonb) from public, anon;
revoke all on function public.update_product_details(uuid, jsonb) from public, anon;
revoke all on function public.list_products_for_media(boolean) from public, anon;
revoke all on function public.get_product_for_media(uuid) from public, anon;
revoke all on function public.confirm_product_media(uuid) from public, anon;
revoke all on function public.resubmit_product_draft(uuid) from public, anon;
revoke all on function public.list_active_managers() from public, anon;
revoke all on function public.submit_staff_request(jsonb) from public, anon;
revoke all on function public.reject_staff_request(uuid, text) from public, anon;
revoke all on function public.complete_staff_request(uuid, uuid) from public, anon;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.update_own_card(jsonb) to authenticated;
grant execute on function public.list_staff_for_media() to authenticated;
grant execute on function public.update_staff_media_profile(uuid, text, text, text, text, boolean, text) to authenticated;
grant execute on function public.admin_upsert_products(jsonb, boolean) to authenticated, service_role;
grant execute on function public.create_product_draft(jsonb) to authenticated;
grant execute on function public.update_product_details(uuid, jsonb) to authenticated;
grant execute on function public.list_products_for_media(boolean) to authenticated;
grant execute on function public.get_product_for_media(uuid) to authenticated;
grant execute on function public.confirm_product_media(uuid) to authenticated;
grant execute on function public.resubmit_product_draft(uuid) to authenticated;
grant execute on function public.list_active_managers() to authenticated;
grant execute on function public.submit_staff_request(jsonb) to authenticated;
grant execute on function public.reject_staff_request(uuid, text) to authenticated;
grant execute on function public.complete_staff_request(uuid, uuid) to authenticated;
grant execute on function public.get_pending_verification_counts() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 018:access

-- One check row for the SQL editor.
select 'migration 018 applied' as status,
       (select count(*) from public.products where publish_status = 'PENDING_PRICING') as products_waiting_for_pricing,
       (select count(*) from public.profiles where is_active and avatar_path is null and role::text <> 'super_admin') as staff_without_id_photo,
       (select count(*) from public.profiles where role::text = 'marketing_staff' and permissions -> 'view_mrp' = 'true'::jsonb) as marketing_with_mrp_expect_0;
