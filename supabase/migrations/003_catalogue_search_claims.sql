-- =====================================================================
-- INDFURN Smart Catalogue — 003_catalogue_search_claims.sql  (Milestone 3)
-- Idempotent. Run AFTER 001 and 002.
--   * products.search_text: lowercase SKU + name + sub-brand + categories + tags,
--     maintained by the existing normalize trigger, trigram-indexed, exposed in
--     products_public (no prices) so every internal role can search.
--   * catalogue_categories(): category chips with product counts (price-free view).
--   * damage_claims review fields + trigger stamping reviewer/time.
--   * claim-photos uploads restricted to claims/<auth.uid()>/...
-- =====================================================================

-- ---------------------------------------------------------------------
-- Product search text
-- ---------------------------------------------------------------------
alter table public.products add column if not exists search_text text not null default '';

create or replace function app.product_search_text(
  p_sku text, p_name text, p_sub_brand text, p_categories text[], p_tags text[]
) returns text
language sql immutable set search_path = '' as $$
  select lower(concat_ws(' ', p_sku, p_name, p_sub_brand,
                         array_to_string(p_categories, ' '), array_to_string(p_tags, ' ')))
$$;

create or replace function app.normalize_product() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.sku_code := upper(btrim(new.sku_code));
  new.categories := coalesce(array(select distinct btrim(c) from unnest(new.categories) c where btrim(c) <> ''), '{}');
  new.tags := coalesce(array(select distinct lower(btrim(t)) from unnest(new.tags) t where btrim(t) <> ''), '{}');
  new.search_text := app.product_search_text(new.sku_code, new.name, new.sub_brand, new.categories, new.tags);
  return new;
end $$;

-- Backfill existing rows without bumping updated_at.
alter table public.products disable trigger products_updated_at;
update public.products
   set search_text = app.product_search_text(sku_code, name, sub_brand, categories, tags)
 where search_text is distinct from app.product_search_text(sku_code, name, sub_brand, categories, tags);
alter table public.products enable trigger products_updated_at;

create index if not exists products_search_trgm on public.products using gin (search_text extensions.gin_trgm_ops);
create index if not exists product_variants_sku_trgm on public.product_variants using gin (variant_sku extensions.gin_trgm_ops);

-- Same columns/order as 002, search_text appended (CREATE OR REPLACE may only append).
alter table public.products add column if not exists visual_tags text; -- (066) the view below shows it
create or replace view public.products_public with (security_invoker = false) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text, p.visual_tags
    from public.products p
   where (select auth.uid()) is not null
     and p.is_active = true
     and (select app.is_internal());

revoke all on public.products_public from public, anon;
grant select on public.products_public to authenticated;

-- ---------------------------------------------------------------------
-- Category chips (price-free; inherits the view's internal-only filter)
-- ---------------------------------------------------------------------
create or replace function public.catalogue_categories(p_brands public.brand_pool[] default null)
returns table (category text, products bigint)
language sql stable security invoker set search_path = '' as $$
  select c as category, count(*) as products
    from public.products_public p, unnest(p.categories) as c
   where p_brands is null or p.brand = any (p_brands)
   group by c
   order by count(*) desc, c
$$;
revoke all on function public.catalogue_categories(public.brand_pool[]) from public, anon;
grant execute on function public.catalogue_categories(public.brand_pool[]) to authenticated;

-- ---------------------------------------------------------------------
-- Damage claim review fields
-- ---------------------------------------------------------------------
alter table public.damage_claims add column if not exists resolution_note text;
alter table public.damage_claims add column if not exists reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.damage_claims add column if not exists reviewed_at timestamptz;
create index if not exists damage_claims_reviewed_by_idx on public.damage_claims(reviewed_by);

create or replace function app.stamp_claim_review() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status or new.resolution_note is distinct from old.resolution_note then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists damage_claims_stamp_review on public.damage_claims;
create trigger damage_claims_stamp_review before update on public.damage_claims
  for each row execute function app.stamp_claim_review();

grant execute on all functions in schema app to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Claim photos: uploader may only write inside claims/<own uid>/
-- ---------------------------------------------------------------------
drop policy if exists "claim photos: internal insert" on storage.objects;
create policy "claim photos: internal insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'claim-photos'
    and (select app.is_internal())
    and (storage.foldername(name))[1] = 'claims'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
