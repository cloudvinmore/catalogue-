-- =====================================================================
-- INDFURN Smart Catalogue — 013_digital_marketing_role_and_media.sql
-- Idempotent. Safe to re-run after 001-012. 001/002 carry the same `>>> 013:` blocks verbatim.
-- If 002, 008, 009, 011 or 012 are ever re-run, run 013 again afterwards.
--   * New role marketing_staff ("Digital Marketing"): staff door, product photos and banners; never dealer price,
--     customers, orders or product pricing.
--   * New flag manage_media ("Product images & banners"): product photos, colour galleries, description, specs and Home
--     banners. Never prices, SKUs, status, or creating / deleting products. Needs view_catalogue only (not view_dp);
--     never warehouse / production. manage_products includes it.
-- =====================================================================

-- >>> 013:enum
alter type public.user_role add value if not exists 'marketing_staff';
-- <<< 013:enum

-- >>> 013:schema
-- Role marketing_staff ("Digital Marketing") and the tenth flag, manage_media. 008 carries the same definitions; repeated
-- here so an existing project only needs 013. The new enum value is only ever compared as text in this file.
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff') or employee_code is not null
);

create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_products','manage_team','manage_media']
$$;

create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

create or replace function app.is_team_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'), false)
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'      then app.permission_keys()
      when 'manager'          then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_team']
      when 'sales_staff'      then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims']
      when 'accounts_staff'   then array['view_catalogue','view_mrp','view_dp','create_orders','verify_stock']
      when 'warehouse_staff'  then array['view_catalogue','log_claims']
      when 'production_staff' then array['view_catalogue','log_claims']
      when 'marketing_staff'  then array['view_catalogue','manage_media']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  -- Digital Marketing: never dealer price, customers, orders or product pricing; MRP and claims only if switched on.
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
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp and not mkt, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    -- 013: product photos and Home banners only. Needs the catalogue, never a price; never warehouse / production.
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false)
  );
end $$;

-- Media rights: manage_media, or manage_products (which includes them). Used by RLS, storage and the media RPCs.
create or replace function app.can_manage_media() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('manage_media') or app.has_permission('manage_products')
$$;

-- Profile write guard (011 body + the manage_media grant rule)
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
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

-- Existing rows gain the new key (false). Rows already complete are left alone.
update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

-- ---------------------------------------------------------------------
-- Media RPCs. A media-only person has NO write policy on products / product_variants (those stay manage_products), so
-- these security definer functions are their only way in, and they touch description, specs, images and is_hero only.
-- ---------------------------------------------------------------------
create or replace function public.update_product_media(p_product_id uuid, p_description text, p_specs jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  if length(coalesce(p_description, '')) > 4000 then
    raise exception 'Description is too long' using errcode = '22023';
  end if;
  if p_specs is null or jsonb_typeof(p_specs) <> 'object' then
    raise exception 'Specifications must be an object' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_specs)) > 26
     or exists (select 1 from jsonb_each(p_specs) e
                 where jsonb_typeof(e.value) <> 'string' or length(e.key) > 60 or length(e.value #>> '{}') > 300
                    or e.key like '%₹%' or (e.value #>> '{}') like '%₹%') then
    raise exception 'Specifications must be short text values without prices' using errcode = '22023';
  end if;
  update public.products set description = nullif(btrim(p_description), ''), specs = p_specs where id = p_product_id;
  if not found then
    raise exception 'Product not found' using errcode = 'P0002';
  end if;
end $$;

-- Sets one colour's photos (first = main angle) and optionally makes it the main colour. New paths must sit in this
-- colour's own folder. Returns the photos that no colour references any more, for the caller to delete from storage.
create or replace function public.update_variant_media(p_variant_id uuid, p_images text[], p_is_hero boolean default false)
returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  v_product uuid;
  v_old     text[];
  v_prefix  text;
  v_images  text[] := coalesce(p_images, '{}'::text[]);
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  select v.product_id, v.images, 'products/' || p.sku_code || '/' || v.variant_sku || '/'
    into v_product, v_old, v_prefix
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.id = p_variant_id;
  if v_product is null then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;
  -- one main-colour switch at a time per product (unique partial index)
  perform 1 from public.products where id = v_product for update;
  if cardinality(v_images) > 10
     or cardinality(v_images) <> (select count(distinct i) from unnest(v_images) i)
     or exists (select 1 from unnest(v_images) i
                 where i is null or length(i) > 300
                    or (not (i = any (v_old)) and (not starts_with(i, v_prefix) or position('..' in i) > 0))) then
    raise exception 'Photos must be this colour''s own uploads, at most 10' using errcode = '22023';
  end if;
  if coalesce(p_is_hero, false) then
    update public.product_variants set is_hero = false where product_id = v_product and is_hero and id <> p_variant_id;
  end if;
  update public.product_variants set images = v_images, is_hero = is_hero or coalesce(p_is_hero, false) where id = p_variant_id;
  return array(select o from unnest(v_old) o
                where not exists (select 1 from public.product_variants x where o = any (x.images)));
end $$;

-- Which of these uploads does no colour use (hidden ones included)? Lets an abandoned edit be cleaned up safely.
create or replace function public.unreferenced_product_images(p_paths text[])
returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_manage_media() then
    raise exception 'You are not allowed to edit product media' using errcode = '42501';
  end if;
  return array(select u from unnest(coalesce(p_paths, '{}'::text[])) u
                where not exists (select 1 from public.product_variants x where u = any (x.images)));
end $$;
-- <<< 013:schema

-- >>> 013:access
-- profiles: internal staff (Digital Marketing included) see internal staff
drop policy if exists profiles_select_internal on public.profiles;
create policy profiles_select_internal on public.profiles for select to authenticated
  using ((select app.is_internal()) and role::text in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff'));

revoke all on function public.update_product_media(uuid, text, jsonb) from public, anon;
grant execute on function public.update_product_media(uuid, text, jsonb) to authenticated, service_role;
revoke all on function public.update_variant_media(uuid, text[], boolean) from public, anon;
grant execute on function public.update_variant_media(uuid, text[], boolean) to authenticated, service_role;
revoke all on function public.unreferenced_product_images(text[]) from public, anon;
grant execute on function public.unreferenced_product_images(text[]) to authenticated, service_role;

-- product-images (products/, banners/) and hero-videos (banners/): media rights, which manage_products includes.
drop policy if exists "product images: editor insert" on storage.objects;
create policy "product images: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor update" on storage.objects;
create policy "product images: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select app.can_manage_media()))
  with check (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor delete" on storage.objects;
create policy "product images: editor delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "hero videos: editor insert" on storage.objects;
create policy "hero videos: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );
drop policy if exists "hero videos: editor update" on storage.objects;
create policy "hero videos: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'hero-videos' and (select app.can_manage_media()))
  with check (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );
drop policy if exists "hero videos: editor delete" on storage.objects;
create policy "hero videos: editor delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'hero-videos' and (select app.can_manage_media())
    and (storage.foldername(name))[1] = 'banners'
  );

-- app_settings: media people write ONLY the hero_banners key, exactly as catalogue editors do.
drop policy if exists settings_hero_banners_insert on public.app_settings;
create policy settings_hero_banners_insert on public.app_settings for insert to authenticated
  with check (key = 'hero_banners' and (select app.can_manage_media()));
drop policy if exists settings_hero_banners_update on public.app_settings;
create policy settings_hero_banners_update on public.app_settings for update to authenticated
  using (key = 'hero_banners' and (select app.can_manage_media()))
  with check (key = 'hero_banners' and (select app.can_manage_media()));

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 013:access
