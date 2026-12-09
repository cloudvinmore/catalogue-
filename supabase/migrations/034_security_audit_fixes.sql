-- =====================================================================
-- INDFURN Smart Catalogue — 034_security_audit_fixes.sql (security audit, 2026-12-09)
-- Idempotent. Run after 033, as one query. 001/002 carry `>>> 034:schema` and `>>> 034:access` verbatim.
-- Run 030 … 034 again, in order, after re-running 029 or any earlier file (they restore the older session rule
-- and the table-wide read on profiles).
--
--   SEC-01  app.session_ok() trusts ONLY sessions the app registered (auth_device_sessions), in every lock mode.
--           A sign-in made straight against Supabase Auth with the public anon key now reads nothing, whatever the
--           mode. app.role() / app.has_permission() also refuse an account that still has to change a temporary
--           password; its own row stays readable (my_profile) so /change-password keeps working.
--           Every app sign-in already registers its session (admitSession), so nobody notices, except that
--           sessions older than 029 must sign in once.
--   SEC-02  profiles: column privileges. Everyone signed in may read the directory columns of the rows RLS shows them;
--           phone, doj, blood_group, emergency_phone, id_card_token, permissions and must_change_password are read only
--           through my_profile() (own row), staff_profiles() (own row, the owner: everyone, a manager: their team) and
--           list_sales_executives() (names only). `select=*` on profiles now fails for every login.
--           A NEW profiles column is NOT readable until it is added to the grant below.
--   SEC-03  complaint-media: a file referenced by a complaint or an inspection can no longer be deleted through the
--           Storage API (unreferenced uploads still can).
--   SEC-04  public.auth_fail_count_ip(key, ip, window): the sign-in limiter counts per account AND address.
-- =====================================================================

-- >>> 034:schema
-- ---------------------------------------------------------------------
-- SEC-01. Only sessions the app admitted count, in every mode. (The device comparison itself still happens only
-- while the lock is enforced: my_device_status.)
-- ---------------------------------------------------------------------
create or replace function app.session_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.auth_device_sessions s
                  where s.session_id = app.current_session_id() and s.profile_id = auth.uid())
$$;

-- 029 body plus: an account that still has to replace a temporary password holds no role yet.
create or replace function app.role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active and p.approval_status = 'APPROVED'
    and not p.must_change_password
    and app.session_ok()
$$;

-- 029 body plus the same rule.
create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.effective_permissions(p.role::text, p.department, p.permissions) -> p_permission = 'true'::jsonb
      from public.profiles p
     where p.id = (select auth.uid()) and p.is_active and p.approval_status = 'APPROVED'
       and not p.must_change_password
       and app.session_ok()
  ), false)
$$;

-- ---------------------------------------------------------------------
-- SEC-02. The ways to the private profile columns. Each returns whole profile rows (PostgREST can then select,
-- filter and order them), and each decides the rows itself.
-- ---------------------------------------------------------------------
-- The signed-in person's own row, whatever its state (the app decides what an inactive or flagged account may do).
create or replace function public.my_profile() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.id = (select auth.uid()) and (select app.session_ok())
$$;

-- Full rows for the people a caller manages: their own, the owner's view of everyone, a manager's direct team.
create or replace function public.staff_profiles() returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where (select app.session_ok())
     and (
       p.id = (select auth.uid())
       or (select app.is_admin())
       or ((select app.is_manager()) and (select app.has_permission('manage_team'))
           and p.manager_id = (select auth.uid()) and app.is_team_role(p.role::text))
     )
$$;

-- Who can be a customer's salesperson: active sales staff, and managers who handle customers. Names only.
create or replace function public.list_sales_executives() returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name
    from public.profiles p
   where (select app.is_internal())
     and p.is_active and p.approval_status = 'APPROVED'
     and (p.role::text = 'sales_staff'
          or (p.role::text = 'manager'
              and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb))
   order by p.full_name
$$;

-- ---------------------------------------------------------------------
-- SEC-03. Is this complaint-media file part of a registered complaint or inspection?
-- ---------------------------------------------------------------------
create or replace function app.complaint_media_referenced(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_complaints c
                  where c.voice_path = p_name or c.pickup_photo_path = p_name or p_name = any (c.photos))
      or exists (select 1 from public.complaint_inspections i where p_name = any (i.photos))
$$;

-- ---------------------------------------------------------------------
-- SEC-04. Failures of one account from one address (service role only, like auth_fail_count).
-- ---------------------------------------------------------------------
create or replace function public.auth_fail_count_ip(p_key text, p_ip text, p_window_seconds int default 900) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.auth_attempts a
   where a.key = p_key and a.ip is not distinct from p_ip
     and a.created_at > now() - make_interval(secs => p_window_seconds)
$$;
-- <<< 034:schema

-- >>> 034:access
-- ---------------------------------------------------------------------
-- SEC-02. profiles: directory columns only. (Revoking the table privilege also drops any column grants, so this
-- block can run again.) Insert / update / delete grants and every RLS policy stay as they were.
-- ---------------------------------------------------------------------
revoke select on public.profiles from public, anon, authenticated;
grant select (
  id, employee_code, username, full_name, designation, department, organisation, role, dealer_org_id,
  approval_status, assigned_salesman_id, can_share, is_active, created_at, updated_at, manager_id, avatar_path,
  show_phone_on_card, terms_version, terms_accepted_at, activated_at, dealer_blocked
) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- SEC-03. Delete only what no complaint or inspection points at.
-- ---------------------------------------------------------------------
drop policy if exists "complaint media: delete own" on storage.objects;
create policy "complaint media: delete own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'complaint-media' and (select app.session_ok())
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and not app.complaint_media_referenced(name)
  );

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function app.complaint_media_referenced(text) from public, anon, authenticated;
grant execute on function app.complaint_media_referenced(text) to authenticated, service_role;

revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;
revoke all on function public.staff_profiles() from public, anon;
grant execute on function public.staff_profiles() to authenticated;
revoke all on function public.list_sales_executives() from public, anon;
grant execute on function public.list_sales_executives() to authenticated;

revoke all on function public.auth_fail_count_ip(text, text, int) from public, anon, authenticated;
grant execute on function public.auth_fail_count_ip(text, text, int) to service_role;
-- <<< 034:access

select 'migration 034 applied' as status,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname = 'session_ok' and p.prosrc not like '%device_lock_mode%') as session_ok_registered_only_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'app' and p.proname in ('role','has_permission') and p.prosrc like '%must_change_password%') as flagged_accounts_hold_no_role_expect_2,
       has_table_privilege('authenticated', 'public.profiles', 'select') as profiles_select_star_expect_false,
       has_column_privilege('authenticated', 'public.profiles', 'full_name', 'select') as profiles_directory_readable_expect_true,
       (has_column_privilege('authenticated', 'public.profiles', 'phone', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'doj', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'blood_group', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'emergency_phone', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'id_card_token', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'permissions', 'select')
         or has_column_privilege('authenticated', 'public.profiles', 'must_change_password', 'select')) as private_columns_readable_expect_false,
       has_column_privilege('anon', 'public.profiles', 'full_name', 'select') as anon_reads_profiles_expect_false,
       (select count(*) from pg_policies where schemaname = 'storage' and policyname = 'complaint media: delete own'
          and qual like '%complaint_media_referenced%') as complaint_delete_guarded_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('my_profile','staff_profiles','list_sales_executives')
           and has_function_privilege('authenticated', p.oid, 'execute')
           and not has_function_privilege('anon', p.oid, 'execute')) as profile_functions_expect_3,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'auth_fail_count_ip'
           and not has_function_privilege('authenticated', p.oid, 'execute')
           and has_function_privilege('service_role', p.oid, 'execute')) as limiter_service_only_expect_1;
