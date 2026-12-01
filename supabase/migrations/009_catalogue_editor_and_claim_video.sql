-- =====================================================================
-- INDFURN Smart Catalogue — 009_catalogue_editor_and_claim_video.sql  (Update 3)
-- Idempotent. Safe to re-run after 001-008. 001/002 carry the same blocks (between the `>>> 009:` markers, verbatim)
-- for fresh installs; `npm run local:smoke` checks that the copies match.
--
--   * manage_products becomes a real delegation (a digital marketing person / catalogue editor). 008 already clamps
--     the flag: it needs view_dp (and so view_mrp) and is never stored for warehouse / production roles or departments.
--       - products, product_variants: insert / update / delete with has_permission('manage_products') (was: owner)
--       - admin_upsert_products(): the same check (was: owner)
--       - product-images bucket: upload, replace and delete, only under products/ and banners/ (was: owner, any path)
--       - app_settings: ONLY the hero_banners key (Home banner paths) is split off: every internal role may read it,
--         catalogue editors may write it. Company profile, bank details, terms and the advance rate stay owner-written.
--     Nothing else moves: profiles, customers, orders, claim review and the rest of app_settings keep the rules of 002 / 008.
--     The owner holds every flag, so every owner path still works.
--   * damage_claims.video_path: one optional short clip per claim in the new private bucket claim-videos
--     (15 MB, video/mp4, video/webm, video/quicktime), uploaded only into claims/<own uid>/ like the photos.
--     A trigger checks that the photos and the clip sit in the folder of the person who logged the claim.
--   * claim-photos uploads need log_claims (was: any internal role); claim-videos uses the same rules.
--   * search_products_fuzzy(): typo-tolerant product search (pg_trgm word similarity) over the price-free view.
-- =====================================================================

-- >>> 009:claims
-- Optional short video evidence (storage path in the claim-videos bucket).
alter table public.damage_claims add column if not exists video_path text;
alter table public.damage_claims drop constraint if exists damage_claims_video_path_format;
alter table public.damage_claims add constraint damage_claims_video_path_format check (
  video_path is null or video_path ~ '^claims/[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp4|webm|mov)$'
);

-- Evidence must sit in the folder of the person who logged the claim. Uploads are only allowed into your own folder
-- (storage policies), so nobody can attach another person's photo or clip to their claim.
create or replace function app.guard_claim_evidence() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_path text;
begin
  if new.video_path is not null
     and (new.logged_by is null or split_part(new.video_path, '/', 2) <> new.logged_by::text) then
    raise exception 'The claim video must be uploaded by the person logging the claim' using errcode = '42501';
  end if;
  foreach v_path in array coalesce(new.photos, '{}'::text[]) loop
    if new.logged_by is null or split_part(v_path, '/', 1) <> 'claims' or split_part(v_path, '/', 2) <> new.logged_by::text then
      raise exception 'Claim photos must be uploaded by the person logging the claim' using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists damage_claims_guard_evidence on public.damage_claims;
create trigger damage_claims_guard_evidence before insert or update of photos, video_path on public.damage_claims
  for each row execute function app.guard_claim_evidence();
-- <<< 009:claims

-- >>> 009:upsert
-- ---------------------------------------------------------------------
-- Atomic product + variant upsert used by the product form and bulk import.
-- security invoker: RLS still applies (products / variants writes need manage_products) + explicit check.
-- The owner holds manage_products; so does a catalogue editor the owner switched it on for (it needs view_dp).
-- Payload: [{ id?, sku_code, name, brand, sub_brand, categories[], description,
--            specs{}, manufacturer_info, dp_price, mrp_price, gst_rate,
--            pieces_per_set, tags[], is_active,
--            variants: [{ id?, variant_sku, color_name, color_hex, price_delta,
--                         images[], is_hero, is_active }] }]
-- p_prune_variants=true deletes variants of the product missing from payload.
-- ---------------------------------------------------------------------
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
begin
  if not app.has_permission('manage_products') then
    raise exception 'Only the owner or a catalogue editor can change products' using errcode = '42501';
  end if;
  if jsonb_typeof(p_products) <> 'array' then
    raise exception 'payload must be an array';
  end if;

  for v_prod in select * from jsonb_array_elements(p_products) loop
    v_pid := nullif(v_prod->>'id', '')::uuid;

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
        is_active = coalesce((v_prod->>'is_active')::boolean, true)
      where id = v_pid
      returning id into v_pid;
      if v_pid is null then
        raise exception 'Product % not found', v_prod->>'id';
      end if;
    else
      insert into public.products as p (sku_code, name, brand, sub_brand, categories, description, specs,
        manufacturer_info, dp_price, mrp_price, gst_rate, pieces_per_set, tags, is_active)
      values (
        v_prod->>'sku_code', v_prod->>'name', (v_prod->>'brand')::public.brand_pool,
        nullif(v_prod->>'sub_brand', ''),
        coalesce(array(select jsonb_array_elements_text(v_prod->'categories')), '{}'),
        nullif(v_prod->>'description', ''), coalesce(v_prod->'specs', '{}'::jsonb),
        nullif(v_prod->>'manufacturer_info', ''),
        (v_prod->>'dp_price')::numeric, (v_prod->>'mrp_price')::numeric,
        coalesce((v_prod->>'gst_rate')::numeric, 18), coalesce((v_prod->>'pieces_per_set')::int, 1),
        coalesce(array(select jsonb_array_elements_text(v_prod->'tags')), '{}'),
        coalesce((v_prod->>'is_active')::boolean, true))
      on conflict (sku_code) do update set
        name = excluded.name, brand = excluded.brand, sub_brand = excluded.sub_brand,
        categories = excluded.categories, description = excluded.description, specs = excluded.specs,
        manufacturer_info = excluded.manufacturer_info, dp_price = excluded.dp_price,
        mrp_price = excluded.mrp_price, gst_rate = excluded.gst_rate,
        pieces_per_set = excluded.pieces_per_set, tags = excluded.tags, is_active = excluded.is_active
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
-- <<< 009:upsert

-- >>> 009:bucket
-- Claim videos: private, one short clip per claim. Photos stay in claim-photos (1 MB WebP).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('claim-videos', 'claim-videos', false, 15728640, array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- <<< 009:bucket

-- >>> 009:access
-- products / product_variants: catalogue editors (manage_products) write them, as only the owner could before.
drop policy if exists products_admin_insert on public.products;
drop policy if exists products_admin_update on public.products;
drop policy if exists products_admin_delete on public.products;
drop policy if exists products_editor_insert on public.products;
create policy products_editor_insert on public.products for insert to authenticated
  with check ((select app.has_permission('manage_products')));
drop policy if exists products_editor_update on public.products;
create policy products_editor_update on public.products for update to authenticated
  using ((select app.has_permission('manage_products'))) with check ((select app.has_permission('manage_products')));
drop policy if exists products_editor_delete on public.products;
create policy products_editor_delete on public.products for delete to authenticated
  using ((select app.has_permission('manage_products')));

drop policy if exists variants_admin_insert on public.product_variants;
drop policy if exists variants_admin_update on public.product_variants;
drop policy if exists variants_admin_delete on public.product_variants;
drop policy if exists variants_editor_insert on public.product_variants;
create policy variants_editor_insert on public.product_variants for insert to authenticated
  with check ((select app.has_permission('manage_products')));
drop policy if exists variants_editor_update on public.product_variants;
create policy variants_editor_update on public.product_variants for update to authenticated
  using ((select app.has_permission('manage_products'))) with check ((select app.has_permission('manage_products')));
drop policy if exists variants_editor_delete on public.product_variants;
create policy variants_editor_delete on public.product_variants for delete to authenticated
  using ((select app.has_permission('manage_products')));

-- product-images bucket: catalogue editors upload, replace and delete product photos (products/...) and Home banners
-- (banners/...). Reading stays as in 002 (every internal role).
drop policy if exists "product images: admin insert" on storage.objects;
drop policy if exists "product images: admin update" on storage.objects;
drop policy if exists "product images: admin delete" on storage.objects;
drop policy if exists "product images: editor insert" on storage.objects;
create policy "product images: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor update" on storage.objects;
create policy "product images: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and (select app.has_permission('manage_products')))
  with check (
    bucket_id = 'product-images' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] in ('products', 'banners')
  );
drop policy if exists "product images: editor delete" on storage.objects;
create policy "product images: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and (select app.has_permission('manage_products')));

-- app_settings: the Home banner paths are split from the rest. Any internal role reads them (Home), catalogue editors write
-- them. Every other key (company profile, bank details, terms, advance rate) keeps settings_sales_select / settings_admin_write.
drop policy if exists settings_hero_banners_select on public.app_settings;
create policy settings_hero_banners_select on public.app_settings for select to authenticated
  using (key = 'hero_banners' and (select app.is_internal()));
drop policy if exists settings_hero_banners_insert on public.app_settings;
create policy settings_hero_banners_insert on public.app_settings for insert to authenticated
  with check (key = 'hero_banners' and (select app.has_permission('manage_products')));
drop policy if exists settings_hero_banners_update on public.app_settings;
create policy settings_hero_banners_update on public.app_settings for update to authenticated
  using (key = 'hero_banners' and (select app.has_permission('manage_products')))
  with check (key = 'hero_banners' and (select app.has_permission('manage_products')));

-- Claim evidence: photos (claim-photos) and the optional clip (claim-videos) are uploaded only by people who may log claims,
-- only into claims/<own uid>/; read by the uploader and the owner; deleted by the owner only (the server removes abandoned
-- uploads with the service role, and only when no claim references them).
drop policy if exists "claim photos: internal insert" on storage.objects;
create policy "claim photos: internal insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'claim-photos' and (select app.has_permission('log_claims'))
    and (storage.foldername(name))[1] = 'claims'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "claim videos: insert own folder" on storage.objects;
create policy "claim videos: insert own folder" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'claim-videos' and (select app.has_permission('log_claims'))
    and (storage.foldername(name))[1] = 'claims'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
drop policy if exists "claim videos: read own or admin" on storage.objects;
create policy "claim videos: read own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'claim-videos' and ((select app.is_admin()) or owner_id = (select auth.uid())::text));
drop policy if exists "claim videos: admin delete" on storage.objects;
create policy "claim videos: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'claim-videos' and (select app.is_admin()));

-- Typo-tolerant product search ("Stanly" finds Stanley, "Ambar" finds Amber). Reads the price-free view, so it inherits its
-- internal-only filter and never returns a price. The app calls it only when the plain word search finds nothing.
-- A fixed 0.45 word similarity (pg_trgm's own default is 0.6, which misses one-letter slips in short names: "zebrno" scores
-- 0.57 against "zebrano"). The catalogue is a few hundred products, so scoring every active row is cheap.
create or replace function public.search_products_fuzzy(p_term text, p_limit int default 8)
returns table (id uuid, sku_code text, name text, brand public.brand_pool, score real)
language sql stable security invoker set search_path = '' as $$
  select s.id, s.sku_code, s.name, s.brand, s.score
    from (select p.id, p.sku_code, p.name, p.brand,
                 extensions.word_similarity(lower(btrim(p_term)), p.search_text) as score
            from public.products_public p
           where length(btrim(coalesce(p_term, ''))) >= 3) s
   where s.score >= 0.45
   order by s.score desc, s.name
   limit least(greatest(coalesce(p_limit, 8), 1), 20)
$$;
revoke all on function public.search_products_fuzzy(text, int) from public, anon;
grant execute on function public.search_products_fuzzy(text, int) to authenticated;

-- New app.* helpers (the claim evidence trigger) follow the schema rule: callable by the API roles, never by anon.
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 009:access
