-- =====================================================================
-- INDFURN Smart Catalogue: 052_public_staff_card_doj_and_desk.sql (2026-12-18)
-- Idempotent. Run after 051, as one query, BEFORE deploying the app that goes with it (the card page reads the two new columns;
-- until this runs it shows no "Since <year>" line and no desk number, and everything else keeps working).
-- Run 052 again after re-running 002, 014 or 045: they bring back an older get_public_staff_card.
-- 002 carries `>>> 052:access` verbatim.
--
--   * get_public_staff_card (the ONE thing anon may call) gains two columns:
--       doj         the joining date, ACTIVE cards only. The pass prints "Since <year>" beside the portrait.
--       desk_phone  the company's own office number from app_settings.company_profile.phone (null while the owner has not
--                   filled it in on /admin/settings). Returned for ACTIVE and INACTIVE cards so a withdrawn pass can offer
--                   "Verify with the desk" as a one-tap call.
--   * An INACTIVE card (switched off, or not approved) now also answers with employee_code and organisation, so the red
--     "Not an active employee" pass can show the company and the Staff ID. Nothing personal: full_name, designation,
--     department, avatar_path, public_phone and doj stay null for it, whatever show_phone_on_card says.
--   * The role list is the 045 list (Team accounts keep resolving), the owner and unknown tokens still give no row, and the
--     grants are unchanged: anon, authenticated and service_role may execute, nobody else.
--   * The result type changes, so the old function is dropped first (create or replace cannot add result columns).
-- =====================================================================

-- >>> 052:access
drop function if exists public.get_public_staff_card(text);
create function public.get_public_staff_card(p_token text)
returns table (status text, employee_code text, full_name text, designation text, department text, organisation text, avatar_path text, public_phone text, doj date, desk_phone text)
language sql stable security definer set search_path = '' as $$
  select case when l.live then 'ACTIVE' else 'INACTIVE' end,
         p.employee_code,
         case when l.live then p.full_name end,
         case when l.live then p.designation end,
         case when l.live then p.department end,
         p.organisation,
         case when l.live then p.avatar_path end,
         case when l.live and p.show_phone_on_card then p.phone end,
         case when l.live then p.doj end,
         (select nullif(btrim(s.value ->> 'phone'), '') from public.app_settings s where s.key = 'company_profile')
    from public.profiles p
   cross join lateral (select p.is_active and p.approval_status::text = 'APPROVED' as live) l
   where p.id_card_token = p_token
     and p.role::text in ('manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','ops_staff')
$$;
revoke all on function public.get_public_staff_card(text) from public;
grant execute on function public.get_public_staff_card(text) to anon, authenticated, service_role;
-- <<< 052:access

-- Check: one row. Read each column as its name says.
select 'migration 052 applied' as status,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card'
           and pg_get_function_result(pr.oid) like '%doj date%' and pg_get_function_result(pr.oid) like '%desk_phone text%') as card_returns_doj_and_desk_expect_1,
       (select count(*) from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'public' and pr.proname = 'get_public_staff_card' and pr.prosrc like '%ops_staff%') as team_cards_still_resolve_expect_1,
       has_function_privilege('anon', 'public.get_public_staff_card(text)', 'execute') as anon_can_check_a_card_expect_true,
       (select count(*) from public.profiles pf
         cross join lateral public.get_public_staff_card(pf.id_card_token) c
        where c.status = 'ACTIVE' and c.employee_code is null) as active_cards_without_a_staff_id_expect_0,
       (select count(*) from public.profiles pf
         cross join lateral public.get_public_staff_card(pf.id_card_token) c
        where c.status = 'INACTIVE'
          and (c.full_name is not null or c.designation is not null or c.department is not null
               or c.avatar_path is not null or c.public_phone is not null or c.doj is not null)) as inactive_cards_leaking_expect_0,
       (select count(*) from public.profiles pf
         cross join lateral public.get_public_staff_card(pf.id_card_token) c
        where c.status = 'INACTIVE') as inactive_cards_now,
       coalesce((select nullif(btrim(s.value ->> 'phone'), '') is not null from public.app_settings s where s.key = 'company_profile'), false) as desk_phone_filled_in_on_settings;
