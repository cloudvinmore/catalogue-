# Temporary Digital Marketing Media Tracker

Isolated photo-update and sprint-tracking tool for **Digital Marketing** users (`marketing_staff` with `manage_media`).
All uploaded/edited product photos are saved through the app's existing `saveProductPhotos` flow into `product-images` and `product_variants`, so removing this tool leaves **100% of uploaded real product photos intact**.

## Quick Off-Switch (no deletion)

Set `NEXT_PUBLIC_TEMP_MARKETING_MEDIA=false` in the environment (or set `TEMP_MARKETING_MEDIA_ENABLED = false` in `src/lib/temp-marketing-media/config.ts`).

## Permanent Removal (4 steps)

1. Delete:
   - `src/lib/temp-marketing-media/`
   - `src/components/temp-marketing-media/`
   - `src/app/(internal)/marketing-media/`
2. Remove the `// TEMP_MARKETING_MEDIA` guarded lines in:
   - `src/lib/nav.ts` (import + `manageNav` return)
   - `src/components/product-page.tsx` (imports + `tempMediaButton` + prop spread)
   - `src/components/product-showcase.tsx` (optional `extraAction` prop + render slot)
3. Drop the isolated tracking table in Cloud Supabase SQL Editor:
   ```sql
   drop table if exists public.temp_marketing_media_status;
   ```
   (Optionally delete `supabase/migrations/056_temp_marketing_media_tracker.sql` if not yet archived.)
4. Run `npm run typecheck`, `npm run lint`, and `npm run build`.
