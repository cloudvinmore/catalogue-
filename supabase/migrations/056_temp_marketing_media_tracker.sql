-- =====================================================================
-- INDFURN Smart Catalogue: 056_temp_marketing_media_tracker.sql
-- TEMPORARY Digital Marketing photo-update sprint tracker.
-- Idempotent. Run after 055 in Cloud Supabase SQL Editor (manual apply).
-- Leaves migrations 001–055, products, product_variants, and approval queues untouched.
--
-- Security:
--   * Only active, approved Digital Marketing users (app.is_digital_marketing())
--     holding effective manage_media permission on a registered session (app.session_ok())
--     may SELECT, INSERT, or UPDATE rows.
--   * Owner (super_admin), managers, sales_staff, ops_staff, warehouse/production,
--     all-off drivers, dealers, and anon receive ZERO access.
--
-- Cleanup when the sprint ends:
--   drop table if exists public.temp_marketing_media_status;
-- (100% of uploaded product photos live in product-images + product_variants and stay intact.)
-- =====================================================================

-- >>> 056:schema
create table if not exists public.temp_marketing_media_status (
  product_id      uuid primary key references public.products(id) on delete cascade,
  photo_done      boolean not null default false,
  details_pending boolean not null default false,
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);

create index if not exists temp_marketing_media_status_updated_by_idx
  on public.temp_marketing_media_status (updated_by)
  where updated_by is not null;
-- <<< 056:schema

-- >>> 056:access
alter table public.temp_marketing_media_status enable row level security;

revoke all on public.temp_marketing_media_status from public, anon, authenticated;
grant select, insert, update on public.temp_marketing_media_status to authenticated;

drop policy if exists temp_marketing_media_status_select on public.temp_marketing_media_status;
create policy temp_marketing_media_status_select on public.temp_marketing_media_status
  for select to authenticated
  using (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
  );

drop policy if exists temp_marketing_media_status_insert on public.temp_marketing_media_status;
create policy temp_marketing_media_status_insert on public.temp_marketing_media_status
  for insert to authenticated
  with check (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
    and updated_by = (select auth.uid())
  );

drop policy if exists temp_marketing_media_status_update on public.temp_marketing_media_status;
create policy temp_marketing_media_status_update on public.temp_marketing_media_status
  for update to authenticated
  using (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
  )
  with check (
    (select app.session_ok())
    and (select app.is_digital_marketing())
    and (select app.has_permission('manage_media'))
    and updated_by = (select auth.uid())
  );
-- <<< 056:access

-- Verification: one row.
select 'migration 056 applied' as status,
       (select count(*) from public.temp_marketing_media_status) as tracked_rows,
       (select relrowsecurity from pg_class where oid = 'public.temp_marketing_media_status'::regclass) as rls_enabled_expect_true,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'temp_marketing_media_status') as policy_count_expect_3,
       has_table_privilege('anon', 'public.temp_marketing_media_status', 'select') as anon_select_expect_false,
       has_table_privilege('authenticated', 'public.temp_marketing_media_status', 'delete') as auth_delete_expect_false;
