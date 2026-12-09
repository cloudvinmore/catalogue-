-- =====================================================================
-- INDFURN Smart Catalogue — 035_strict_customer_brand_lock.sql (strict catalogue per customer, 2026-12-09)
-- Idempotent. Run after 034, as one query. 001/002 carry `>>> 035:enum`, `>>> 035:schema` and `>>> 035:access` verbatim.
-- Run 035 again after re-running 011 (it brings back the Retail / Architect override), and run 034 untouched before it.
--
--   1. public.brand_view gains 'GENERAL', so a visit can be presented with the General catalogue alone.
--      The statement is a standalone top-level one (no BEGIN / COMMIT around it). Nothing below names the new value
--      as a literal, so Postgres accepts it even when the SQL editor runs this paste as one transaction. In the Cloud
--      bundle every enum value is added in step 1 anyway.
--   2. create_customer_with_visit and start_customer_visit save the brand that was chosen for EVERY segment
--      (B2B, Retail, Architect). Before, 011 turned a Retail or Architect brand into BOTH.
--      Everything else is the 011 body: same checks, same columns, same security invoker rights.
--      The catalogue each visit may show is decided by the app from customer_visits.brand_presented.
-- Existing customers keep what they were saved with (Retail and Architect rows are BOTH until a brand is picked).
-- =====================================================================

-- >>> 035:enum
alter type public.brand_view add value if not exists 'GENERAL';
-- <<< 035:enum

-- >>> 035:schema
-- ---------------------------------------------------------------------
-- Visit RPCs: the brand chosen for the visit is the brand stored, for every segment.
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(
  p_customer jsonb,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
  v_segment  public.customer_segment;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  v_segment := (p_customer->>'segment')::public.customer_segment;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by, profile_complete)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    v_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    p_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid(),
    coalesce((p_customer->>'profile_complete')::boolean, true))
  returning id into v_customer;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (v_customer, auth.uid(), p_brand, p_channel)
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

create or replace function public.start_customer_visit(
  p_customer uuid,
  p_brand public.brand_view default 'BOTH',
  p_channel public.visit_channel default 'SHOWROOM'
)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_visit uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = p_brand
   where id = p_customer;
  if not found then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_visits (customer_id, handled_by, brand_presented, channel)
  values (p_customer, auth.uid(), p_brand, p_channel)
  returning id into v_visit;
  return v_visit;
end $$;
-- <<< 035:schema

-- >>> 035:access
revoke all on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view, public.visit_channel) to authenticated, service_role;
revoke all on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) from public, anon;
grant execute on function public.start_customer_visit(uuid, public.brand_view, public.visit_channel) to authenticated, service_role;
-- <<< 035:access

select 'migration 035 applied' as status,
       (select count(*) from pg_enum e where e.enumtypid = 'public.brand_view'::regtype and e.enumlabel = 'GENERAL') as general_in_brand_view_expect_1,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('create_customer_with_visit', 'start_customer_visit')
           and p.prosrc not like '%RETAIL%' and p.prosrc not like '%ARCHITECT_DESIGNER%') as visit_functions_without_override_expect_2,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('create_customer_with_visit', 'start_customer_visit')
           and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) as visit_functions_signed_in_only_expect_2;
