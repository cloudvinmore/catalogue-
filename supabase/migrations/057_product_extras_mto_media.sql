-- =====================================================================
-- INDFURN Smart Catalogue: 057_product_extras_mto_media.sql
-- MOQ and pieces per carton as numbers, made-to-order colours from one shared shade library, a product video and an
-- assembly guide (PDF).
--
-- Idempotent. Run after 056, as ONE query. 001 carries `>>> 057:schema` and 002 carries `>>> 057:access`, verbatim.
-- Re-run it after 012 or 055 are re-run (they recreate storage rules and the dealer views this file reads).
--
-- Everything is a SIDE TABLE. public.products, products_public, products_mrp, dealer_products, dealer_variants and the 039
-- approval triggers are not touched. No price is stored or returned anywhere in this file.
--
-- Access:
--   * product_extras, mto_shades, product_mto_shades: RLS on, no policy, no client grant.
--   * Read: product_extras_public (internal staff) and dealer_product_extras (joined to dealer_products, so every dealer
--     rule of 043 / 055 applies by itself).
--   * Write: save_product_extras (manage_products: everything; media rights alone: video and guide only) and
--     save_mto_shade (manage_products).
--   * Bucket product-files: private, 25 MB, MP4 / WebM / PDF. Internal read, media write under videos/ and manuals/.
--     Dealers have NO storage access: the app signs their links server-side from dealer_product_extras only.
-- =====================================================================

-- >>> 057:schema
create table if not exists public.product_extras (
  product_id    uuid primary key references public.products(id) on delete cascade,
  moq_qty       integer check (moq_qty is null or moq_qty > 0),
  -- Counted in the unit the product is sold in: a piece, or a set when products.pieces_per_set is above 1.
  pack_qty      integer check (pack_qty is null or pack_qty > 0),
  made_to_order boolean not null default false,
  video_path    text,
  manual_path   text,
  updated_by    uuid references public.profiles(id) on delete set null,
  updated_at    timestamptz not null default now()
);
create index if not exists product_extras_updated_by_idx on public.product_extras (updated_by) where updated_by is not null;

create table if not exists public.mto_shades (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  hex         text,
  swatch_path text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.product_mto_shades (
  product_id uuid not null references public.products(id) on delete cascade,
  shade_id   uuid not null references public.mto_shades(id) on delete cascade,
  position   integer not null default 0,
  primary key (product_id, shade_id)
);
create index if not exists product_mto_shades_shade_idx on public.product_mto_shades (shade_id);

alter table public.product_extras enable row level security;
alter table public.mto_shades enable row level security;
alter table public.product_mto_shades enable row level security;

revoke all on public.product_extras, public.mto_shades, public.product_mto_shades from public, anon, authenticated;
grant all on public.product_extras, public.mto_shades, public.product_mto_shades to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('product-files', 'product-files', false, 26214400, array['video/mp4','video/webm','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 057:schema

-- >>> 057:access
-- ---------------------------------------------------------------------
-- Read views. Owner-rights (security_invoker = false): the joined view is the whole access check.
-- ---------------------------------------------------------------------
create or replace view public.product_extras_public with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.moq_qty, e.pack_qty, e.made_to_order, e.video_path, e.manual_path,
         case when e.made_to_order then coalesce((
           select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path)
                            order by ps.position, s.name)
             from public.product_mto_shades ps
             join public.mto_shades s on s.id = ps.shade_id
            where ps.product_id = e.product_id and s.is_active), '[]'::jsonb)
         else '[]'::jsonb end as shades
    from public.product_extras e
    join public.products_public p on p.id = e.product_id;

create or replace view public.dealer_product_extras with (security_invoker = false, security_barrier = true) as
  select e.product_id, e.moq_qty, e.pack_qty, e.made_to_order, e.video_path, e.manual_path,
         case when e.made_to_order then coalesce((
           select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path)
                            order by ps.position, s.name)
             from public.product_mto_shades ps
             join public.mto_shades s on s.id = ps.shade_id
            where ps.product_id = e.product_id and s.is_active), '[]'::jsonb)
         else '[]'::jsonb end as shades
    from public.product_extras e
    join public.dealer_products p on p.id = e.product_id;

revoke all on public.product_extras_public, public.dealer_product_extras from public, anon, authenticated;
grant select on public.product_extras_public, public.dealer_product_extras to authenticated;

-- ---------------------------------------------------------------------
-- What an edit screen loads, published or not. Media rights alone get the two files and nothing commercial.
-- A product with no row (or an unknown id) answers with the defaults.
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
    return jsonb_build_object('video_path', v_row.video_path, 'manual_path', v_row.manual_path);
  end if;
  return jsonb_build_object(
    'moq_qty', v_row.moq_qty,
    'pack_qty', v_row.pack_qty,
    'made_to_order', coalesce(v_row.made_to_order, false),
    'video_path', v_row.video_path,
    'manual_path', v_row.manual_path,
    'shade_ids', coalesce((select jsonb_agg(ps.shade_id order by ps.position, ps.shade_id)
                             from public.product_mto_shades ps where ps.product_id = p_product_id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- The one write path. A key that is absent is left as it is. Without manage_products every key except video_path and
-- manual_path is ignored, so a photo person can never change MOQ, carton size or made-to-order colours.
-- ---------------------------------------------------------------------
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

  insert into public.product_extras (product_id, moq_qty, pack_qty, made_to_order, video_path, manual_path, updated_by, updated_at)
  values (p_product_id, v_row.moq_qty, v_row.pack_qty, v_row.made_to_order, v_row.video_path, v_row.manual_path, (select auth.uid()), now())
  on conflict (product_id) do update
    set moq_qty = excluded.moq_qty, pack_qty = excluded.pack_qty, made_to_order = excluded.made_to_order,
        video_path = excluded.video_path, manual_path = excluded.manual_path,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end $$;

-- Which of these product-files paths no product points at (safe to delete). Same idea as unreferenced_product_images.
create or replace function public.unreferenced_product_files(p_paths text[]) returns text[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.can_manage_media(), false) then
    raise exception 'You do not have access to product files.' using errcode = '42501';
  end if;
  return coalesce((select array_agg(t.path)
                     from unnest(p_paths) t(path)
                    where t.path is not null
                      and not exists (select 1 from public.product_extras e where e.video_path = t.path or e.manual_path = t.path)),
                  '{}');
end $$;

-- ---------------------------------------------------------------------
-- Shade library (manage_products).
-- ---------------------------------------------------------------------
create or replace function public.list_mto_shades() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(app.has_permission('manage_products'), false) then
    raise exception 'You do not have access to the shade library.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
                            'id', s.id, 'name', s.name, 'hex', s.hex, 'swatch_path', s.swatch_path, 'is_active', s.is_active,
                            'products', (select count(*) from public.product_mto_shades ps where ps.shade_id = s.id))
                          order by s.is_active desc, lower(s.name))
                     from public.mto_shades s), '[]'::jsonb);
end $$;

-- p_id null = a new shade.
create or replace function public.save_mto_shade(p_id uuid, p_name text, p_hex text, p_swatch_path text, p_is_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_name  text := btrim(coalesce(p_name, ''));
  v_hex   text := upper(nullif(btrim(coalesce(p_hex, '')), ''));
  v_photo text := nullif(btrim(coalesce(p_swatch_path, '')), '');
begin
  if not coalesce(app.has_permission('manage_products'), false) then
    raise exception 'You do not have access to the shade library.' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'Give the shade a name of up to 60 characters.' using errcode = '22023';
  end if;
  if v_hex is not null and v_hex !~ '^#[0-9A-F]{6}$' then
    raise exception 'The colour must look like #8B5A2B.' using errcode = '22023';
  end if;
  if v_photo is not null and v_photo !~ '^products/shades/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$' then
    raise exception 'That swatch photo path is not valid.' using errcode = '22023';
  end if;
  if exists (select 1 from public.mto_shades s where lower(s.name) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'A shade with this name already exists.' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.mto_shades (name, hex, swatch_path, is_active)
    values (v_name, v_hex, v_photo, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.mto_shades s
       set name = v_name, hex = v_hex, swatch_path = v_photo, is_active = coalesce(p_is_active, s.is_active)
     where s.id = p_id
    returning s.id into v_id;
    if v_id is null then
      raise exception 'Shade not found.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end $$;

revoke all on function public.get_product_extras(uuid) from public, anon;
grant execute on function public.get_product_extras(uuid) to authenticated, service_role;
revoke all on function public.save_product_extras(uuid, jsonb) from public, anon;
grant execute on function public.save_product_extras(uuid, jsonb) to authenticated, service_role;
revoke all on function public.unreferenced_product_files(text[]) from public, anon;
grant execute on function public.unreferenced_product_files(text[]) to authenticated, service_role;
revoke all on function public.list_mto_shades() from public, anon;
grant execute on function public.list_mto_shades() to authenticated, service_role;
revoke all on function public.save_mto_shade(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.save_mto_shade(uuid, text, text, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Storage: product-files. No dealer policy of any kind.
-- ---------------------------------------------------------------------
drop policy if exists "product files: internal read" on storage.objects;
create policy "product files: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'product-files' and (select app.is_internal()));

drop policy if exists "product files: media insert" on storage.objects;
create policy "product files: media insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );

drop policy if exists "product files: media update" on storage.objects;
create policy "product files: media update" on storage.objects for update to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  )
  with check (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );

drop policy if exists "product files: media delete" on storage.objects;
create policy "product files: media delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-files' and (select app.can_manage_media())
    and (storage.foldername(name))[1] in ('videos', 'manuals')
  );
-- <<< 057:access

-- Verification: one row. Every column should read as its name says.
select 'migration 057 applied' as status,
       (select count(*) from pg_tables where schemaname = 'public' and rowsecurity
          and tablename in ('product_extras','mto_shades','product_mto_shades')) as tables_with_rls_expect_3,
       (select count(*) from pg_policies where schemaname = 'public'
          and tablename in ('product_extras','mto_shades','product_mto_shades')) as table_policies_expect_0,
       (has_table_privilege('authenticated', 'public.product_extras', 'select')
          or has_table_privilege('authenticated', 'public.mto_shades', 'select')
          or has_table_privilege('authenticated', 'public.product_mto_shades', 'select')
          or has_table_privilege('authenticated', 'public.product_extras', 'insert, update, delete')) as direct_table_access_expect_false,
       (select count(*) from pg_views where schemaname = 'public'
          and viewname in ('product_extras_public','dealer_product_extras')) as views_expect_2,
       (select count(*) from information_schema.columns where table_schema = 'public'
          and table_name in ('product_extras_public','dealer_product_extras')) as view_columns_expect_14,
       (select count(*) from information_schema.columns where table_schema = 'public'
          and table_name in ('product_extras_public','dealer_product_extras')
          and column_name ~* '(price|mrp|(^|_)dp(_|$)|delta|gst|markup|surcharge|cost)') as price_columns_expect_0,
       (has_table_privilege('authenticated', 'public.dealer_product_extras', 'insert, update, delete')
          or has_table_privilege('authenticated', 'public.product_extras_public', 'insert, update, delete')) as views_writable_expect_false,
       has_table_privilege('anon', 'public.product_extras_public', 'select') as anon_reads_expect_false,
       has_function_privilege('anon', 'public.save_product_extras(uuid, jsonb)', 'execute') as anon_can_save_expect_false,
       (select count(*) from storage.buckets where id = 'product-files' and not public and file_size_limit = 26214400) as bucket_expect_1,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and policyname like 'product files:%') as storage_policies_expect_4,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'dealer_products') as dealer_products_columns_expect_18,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'dealer_variants') as dealer_variants_columns_expect_11;
