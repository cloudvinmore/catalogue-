-- 012: optional looping videos for Home hero banners.
--   * New private bucket hero-videos: video/mp4 + video/webm, 25 MB, only under banners/.
--     product-images stays exactly as it was (1 MB, WebP / JPEG / PNG), so product photos remain image-only.
--   * Video posters are ordinary WebP banners in product-images (banners/<view>-<stamp>.webp), unchanged rules.
--   * Read: every active internal role (Home is shown to all of them, warehouse included). No anon, no dealers.
--   * Write: catalogue editors and the owner (manage_products), the same rule as product-images banners.
-- Idempotent: safe to run again.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('hero-videos', 'hero-videos', false, 26214400, array['video/mp4','video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "hero videos: internal read" on storage.objects;
create policy "hero videos: internal read" on storage.objects for select to authenticated
  using (bucket_id = 'hero-videos' and (select app.is_internal()));

drop policy if exists "hero videos: editor insert" on storage.objects;
create policy "hero videos: editor insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'hero-videos' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] = 'banners'
  );

drop policy if exists "hero videos: editor update" on storage.objects;
create policy "hero videos: editor update" on storage.objects for update to authenticated
  using (bucket_id = 'hero-videos' and (select app.has_permission('manage_products')))
  with check (
    bucket_id = 'hero-videos' and (select app.has_permission('manage_products'))
    and (storage.foldername(name))[1] = 'banners'
  );

drop policy if exists "hero videos: editor delete" on storage.objects;
create policy "hero videos: editor delete" on storage.objects for delete to authenticated
  using (bucket_id = 'hero-videos' and (select app.has_permission('manage_products')));
