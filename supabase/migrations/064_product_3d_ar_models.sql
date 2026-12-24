-- =====================================================================
-- INDFURN Smart Catalogue: 064_product_3d_ar_models.sql
-- One 3D model per product (.glb), an optional .usdz for faster AR on iPhone, and whether it stands on the floor or hangs on a wall.
--
-- Idempotent. Run after 063, as ONE query. 001 carries `>>> 064:schema` and 002 carries `>>> 064:access`, verbatim.
-- Re-run it after 012 or 057 are re-run (they restore the older file types, storage rules and functions).
-- Safe before or after the matching app deploy.
--
--   * Three columns on product_extras (057: RLS on, no policy, no client grant). No price is stored or returned here.
--   * Read: product_models_public (internal staff, joined to products_public) and dealer_product_models (joined to
--     dealer_products, so every dealer rule of 043 / 055 applies by itself). They are views of their own: the 057 views keep
--     their columns, so 057 can still be re-run.
--   * Write: save_product_extras only (manage_products or media rights).
--   * Files: bucket product-files, folder 3d/, up to 25 MB. Internal read, media write. Dealers have NO storage access: the app
--     signs their links server-side from dealer_product_models only.
-- =====================================================================

-- >>> 064:schema
alter table public.product_extras add column if not exists model_glb_path text;
alter table public.product_extras add column if not exists model_usdz_path text;
alter table public.product_extras add column if not exists model_ar_placement text not null default 'floor'
  check (model_ar_placement in ('floor', 'wall'));

-- Many browsers do not know .glb and .usdz and call them application/octet-stream (or nothing at all).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-files', 'product-files', false, 26214400,
   array['video/mp4','video/webm','application/pdf','model/gltf-binary','model/vnd.usdz+zip','application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 064:schema

-- >>> 064:access
-- ---------------------------------------------------------------------
-- Read views. Owner-rights (security_invoker = false): the joined view is the whole access check, as in 057.
-- ---------------------------------------------------------------------
create or replace view public.product_models_public with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.model_glb_path, e.model_usdz_path, e.model_ar_placement
    from public.product_extras e
    join public.products_public p on p.id = e.product_id
   where e.model_glb_path is not null;

create or replace view public.dealer_product_models with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.model_glb_path, e.model_usdz_path, e.model_ar_placement
    from public.product_extras e
    join public.dealer_products p on p.id = e.product_id
   where e.model_glb_path is not null;

revoke all on public.product_models_public, public.dealer_product_models from public, anon, authenticated;
grant select on public.product_models_public, public.dealer_product_models to authenticated;

-- ---------------------------------------------------------------------
-- The 057 functions with the three model fields added. Media rights alone may read and change the model, as they may the
-- video and the guide; MOQ, carton size and made-to-order colours still need manage_products.
-- ---------------------------------------------------------------------
create or replace function public.get_product_extras(p_product_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_full boolean;
  v_row  public.product_extras%rowtype;
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  if not v_full then
    return jsonb_build_object(
      'video_path', v_row.video_path,
      'manual_path', v_row.manual_path,
      'model_glb_path', v_row.model_glb_path,
      'model_usdz_path', v_row.model_usdz_path,
      'model_ar_placement', coalesce(v_row.model_ar_placement, 'floor'));
  end if;
  return jsonb_build_object(
    'moq_qty', v_row.moq_qty,
    'pack_qty', v_row.pack_qty,
    'made_to_order', coalesce(v_row.made_to_order, false),
    'video_path', v_row.video_path,
    'manual_path', v_row.manual_path,
    'model_glb_path', v_row.model_glb_path,
    'model_usdz_path', v_row.model_usdz_path,
    'model_ar_placement', coalesce(v_row.model_ar_placement, 'floor'),
    'shade_ids', coalesce((select jsonb_agg(ps.shade_id order by ps.position, ps.shade_id)
                             from public.product_mto_shades ps where ps.product_id = p_product_id), '[]'::jsonb));
end $$;

create or replace function public.save_product_extras(p_product_id uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_full   boolean;
  v_row    public.product_extras%rowtype;
  v_key    text;
  v_num    numeric;
  v_ids    uuid[];
  v_uuid   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_folder constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9][a-z0-9-]{0,59}';
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  v_full := coalesce(app.has_permission('manage_products'), false);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  perform 1 from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  select * into v_row from public.product_extras e where e.product_id = p_product_id;
  v_row.product_id := p_product_id;
  v_row.made_to_order := coalesce(v_row.made_to_order, false);
  v_row.model_ar_placement := coalesce(v_row.model_ar_placement, 'floor');

  if p_payload ? 'video_path' then
    v_row.video_path := nullif(p_payload ->> 'video_path', '');
    if v_row.video_path is not null and v_row.video_path !~ ('^videos/' || v_folder || '\.(mp4|webm)$') then
      raise exception 'That video file path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'manual_path' then
    v_row.manual_path := nullif(p_payload ->> 'manual_path', '');
    if v_row.manual_path is not null and v_row.manual_path !~ ('^manuals/' || v_folder || '\.pdf$') then
      raise exception 'That assembly guide path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_glb_path' then
    v_row.model_glb_path := nullif(p_payload ->> 'model_glb_path', '');
    if v_row.model_glb_path is not null and v_row.model_glb_path !~ ('^3d/' || v_folder || '\.glb$') then
      raise exception 'That 3D model path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_usdz_path' then
    v_row.model_usdz_path := nullif(p_payload ->> 'model_usdz_path', '');
    if v_row.model_usdz_path is not null and v_row.model_usdz_path !~ ('^3d/' || v_folder || '\.usdz$') then
      raise exception 'That iPhone model path is not valid.' using errcode = '22023';
    end if;
  end if;
  if p_payload ? 'model_ar_placement' then
    if coalesce(p_payload ->> 'model_ar_placement', '') not in ('floor', 'wall') then
      raise exception 'Choose Floor or Wall for the room view.' using errcode = '22023';
    end if;
    v_row.model_ar_placement := p_payload ->> 'model_ar_placement';
  end if;
  -- The iPhone file only ever accompanies the 3D model.
  if v_row.model_glb_path is null then
    v_row.model_usdz_path := null;
  end if;

  if v_full then
    foreach v_key in array array['moq_qty', 'pack_qty'] loop
      continue when not p_payload ? v_key;
      v_num := null;
      if jsonb_typeof(p_payload -> v_key) <> 'null' then
        if jsonb_typeof(p_payload -> v_key) <> 'number' then
          raise exception 'MOQ and pieces per carton must be whole numbers.' using errcode = '22023';
        end if;
        v_num := (p_payload ->> v_key)::numeric;
        if v_num <> trunc(v_num) or v_num < 1 or v_num > 100000 then
          raise exception 'MOQ and pieces per carton must be whole numbers from 1 to 100000.' using errcode = '22023';
        end if;
      end if;
      if v_key = 'moq_qty' then v_row.moq_qty := v_num::integer; else v_row.pack_qty := v_num::integer; end if;
    end loop;

    if p_payload ? 'made_to_order' then
      if jsonb_typeof(p_payload -> 'made_to_order') <> 'boolean' then
        raise exception 'Made to order is on or off.' using errcode = '22023';
      end if;
      v_row.made_to_order := (p_payload ->> 'made_to_order')::boolean;
    end if;

    if p_payload ? 'shade_ids' then
      if jsonb_typeof(p_payload -> 'shade_ids') <> 'array' or jsonb_array_length(p_payload -> 'shade_ids') > 60 then
        raise exception 'Choose up to 60 shades.' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements_text(p_payload -> 'shade_ids') t(v) where t.v is null or lower(t.v) !~ v_uuid) then
        raise exception 'One of the shades is not valid.' using errcode = '22023';
      end if;
      select coalesce(array_agg(t.v::uuid order by t.n), '{}') into v_ids
        from jsonb_array_elements_text(p_payload -> 'shade_ids') with ordinality t(v, n);
      if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
        raise exception 'A shade is listed twice.' using errcode = '22023';
      end if;
      if (select count(*) from public.mto_shades s where s.id = any(v_ids)) <> cardinality(v_ids) then
        raise exception 'One of the shades no longer exists. Reload and try again.' using errcode = '22023';
      end if;
      delete from public.product_mto_shades ps where ps.product_id = p_product_id;
      insert into public.product_mto_shades (product_id, shade_id, position)
      select p_product_id, t.id, (t.n - 1)::integer from unnest(v_ids) with ordinality t(id, n);
    end if;
  end if;

  insert into public.product_extras (product_id, moq_qty, pack_qty, made_to_order, video_path, manual_path,
                                     model_glb_path, model_usdz_path, model_ar_placement, updated_by, updated_at)
  values (p_product_id, v_row.moq_qty, v_row.pack_qty, v_row.made_to_order, v_row.video_path, v_row.manual_path,
          v_row.model_glb_path, v_row.model_usdz_path, v_row.model_ar_placement, (select auth.uid()), now())
  on conflict (product_id) do update
    set moq_qty = excluded.moq_qty, pack_qty = excluded.pack_qty, made_to_order = excluded.made_to_order,
        video_path = excluded.video_path, manual_path = excluded.manual_path,
        model_glb_path = excluded.model_glb_path, model_usdz_path = excluded.model_usdz_path,
        model_ar_placement = excluded.model_ar_placement,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;

create or replace function public.unreferenced_product_files(p_paths text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  return coalesce((select array_agg(t.path)
                     from unnest(p_paths) t(path)
                    where t.path is not null
                      and not exists (select 1 from public.product_extras e
                                       where t.path in (e.video_path, e.manual_path, e.model_glb_path, e.model_usdz_path))),
                  '{}');
end $$;

revoke all on function public.get_product_extras(uuid) from public, anon;
grant execute on function public.get_product_extras(uuid) to authenticated, service_role;
revoke all on function public.save_product_extras(uuid, jsonb) from public, anon;
grant execute on function public.save_product_extras(uuid, jsonb) to authenticated, service_role;
revoke all on function public.unreferenced_product_files(text[]) from public, anon;
grant execute on function public.unreferenced_product_files(text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Storage: the write rules of 057 with the 3d/ folder added. The read rule is unchanged; still no dealer policy of any kind.
-- ---------------------------------------------------------------------
drop policy if exists "product files: media insert" on storage.objects;
create policy "product files: media insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );

drop policy if exists "product files: media update" on storage.objects;
create policy "product files: media update" on storage.objects for update to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  )
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );

drop policy if exists "product files: media delete" on storage.objects;
create policy "product files: media delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals', '3d')
  );
-- <<< 064:access

-- Verification: one row. Every column should read as its name says.
select 'migration 064 applied' as status,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'product_extras'
          and column_name in ('model_glb_path','model_usdz_path','model_ar_placement')) as model_columns_expect_3,
       (select count(*) from pg_views where schemaname = 'public'
          and viewname in ('product_models_public','dealer_product_models')) as views_expect_2,
       (select count(*) from information_schema.columns where table_schema = 'public'
          and table_name in ('product_models_public','dealer_product_models')) as view_columns_expect_8,
       (select count(*) from information_schema.columns where table_schema = 'public'
          and table_name in ('product_models_public','dealer_product_models')
          and column_name ~* '(price|mrp|(^|_)dp(_|$)|delta|gst|markup|surcharge|cost)') as price_columns_expect_0,
       (has_table_privilege('authenticated', 'public.product_models_public', 'select')
          and has_table_privilege('authenticated', 'public.dealer_product_models', 'select')) as signed_in_reads_expect_true,
       (has_table_privilege('authenticated', 'public.product_models_public', 'insert, update, delete')
          or has_table_privilege('authenticated', 'public.dealer_product_models', 'insert, update, delete')
          or has_table_privilege('authenticated', 'public.product_extras', 'select, insert, update, delete')) as direct_writes_expect_false,
       (has_table_privilege('anon', 'public.product_models_public', 'select')
          or has_table_privilege('anon', 'public.dealer_product_models', 'select')
          or has_function_privilege('anon', 'public.get_product_extras(uuid)', 'execute')
          or has_function_privilege('anon', 'public.save_product_extras(uuid, jsonb)', 'execute')
          or has_function_privilege('anon', 'public.unreferenced_product_files(text[])', 'execute')) as anon_access_expect_false,
       (select count(*) from pg_proc f join pg_namespace n on n.oid = f.pronamespace
         where n.nspname = 'public' and f.proname in ('get_product_extras','save_product_extras','unreferenced_product_files')
           and f.prosrc like '%model_glb_path%') as functions_updated_expect_3,
       (select count(*) from storage.buckets where id = 'product-files' and not public and file_size_limit = 26214400
          and allowed_mime_types @> array['model/gltf-binary','model/vnd.usdz+zip','application/octet-stream','video/mp4','application/pdf']) as bucket_expect_1,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and policyname like 'product files: media%'
          and coalesce(qual, '') || coalesce(with_check, '') like '%3d%') as storage_write_policies_with_3d_expect_3,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and policyname like 'product files:%') as storage_policies_expect_4;
