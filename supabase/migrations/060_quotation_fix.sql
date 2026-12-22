-- =====================================================================
-- INDFURN Smart Catalogue - 060_quotation_fix
-- "Create quotation" was refused for every login: public.finalize_quotation runs as the caller and calls
-- app.quote_blockers, whose execute 054 and 058 had revoked from authenticated. The app schema is not exposed by the
-- Data API, so the grant adds no endpoint.
-- Also: a colour listed in products.specs.out_of_stock_variants is now refused by Postgres too (the app already
-- refuses it), and two missing indexes on customer_followups.
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query.
--
-- Run after 059. Run 060 again after re-running 054 (054 restores the older app.product_unorderable, which ignores
-- unavailable colours).
-- Blocks between `-- >>> 060:*` and `-- <<< 060:*` are mirrored verbatim into
-- 001_initial_schema.sql (schema) and 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 060:schema
-- 054 body + (060) a colour marked unavailable. Ids are compared as src/lib/specs.ts reads them (trimmed, any case).
create or replace function app.product_unorderable(p_product uuid, p_variant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_product is null
      or not exists (
           select 1 from public.products p
            where p.id = p_product and p.is_active and p.publish_status::text = 'PUBLISHED'
              and coalesce(p.specs ->> 'availability', '') <> 'Out of stock')
      or (p_variant is not null and not exists (
           select 1 from public.product_variants v where v.id = p_variant and v.product_id = p_product and v.is_active))
      or (p_variant is not null and exists (
           select 1
             from public.products p
            cross join lateral jsonb_array_elements_text(
                    case when jsonb_typeof(p.specs -> 'out_of_stock_variants') = 'array'
                         then p.specs -> 'out_of_stock_variants' else '[]'::jsonb end) as oos(variant_id)
            where p.id = p_product and lower(btrim(oos.variant_id)) = p_variant::text))
$$;

create index if not exists customer_followups_created_by_idx on public.customer_followups (created_by);
create index if not exists customer_followups_visit_idx on public.customer_followups (visit_id);
-- <<< 060:schema

-- >>> 060:access
-- The colour check stays private: only definer functions call it.
revoke all on function app.product_unorderable(uuid, uuid) from public, anon, authenticated;
-- finalize_quotation is security invoker, so the person issuing the quotation must be able to run the check.
revoke all on function app.quote_blockers(uuid) from public, anon;
grant execute on function app.quote_blockers(uuid) to authenticated;
-- <<< 060:access

-- Check: one row. Read each column as its name says.
select 'migration 060 applied' as status,
       has_function_privilege('authenticated', 'app.quote_blockers(uuid)', 'execute')                    as quote_check_runnable_expect_true,
       has_function_privilege('anon', 'app.quote_blockers(uuid)', 'execute')                             as anon_runs_quote_check_expect_false,
       (select count(*) from pg_proc f join pg_namespace fn on fn.oid = f.pronamespace
         where fn.nspname = 'public' and not f.prosecdef
           and exists (select 1 from pg_proc h join pg_namespace hn on hn.oid = h.pronamespace
                        where hn.nspname = 'app'
                          and f.prosrc ~ ('\mapp\.' || h.proname || '\s*\(')
                          and not has_function_privilege('authenticated', h.oid, 'execute')))            as invoker_functions_blocked_expect_0,
       (select count(*) from pg_indexes
         where schemaname = 'public' and tablename = 'customer_followups'
           and indexname in ('customer_followups_created_by_idx', 'customer_followups_visit_idx'))       as followup_indexes_expect_2,
       (select f.prosrc like '%out_of_stock_variants%' from pg_proc f join pg_namespace fn on fn.oid = f.pronamespace
         where fn.nspname = 'app' and f.proname = 'product_unorderable')                                 as colour_check_expect_true;
