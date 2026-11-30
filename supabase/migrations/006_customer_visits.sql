-- =====================================================================
-- INDFURN Smart Catalogue — 006_customer_visits.sql  (Milestone 4)
-- Idempotent. Run AFTER 001-005 (001 declares the functions and 002 the policies for fresh installs).
--   * indexes for the customers directory and expo lead filters
--   * RPCs: create_customer_with_visit, start_customer_visit, record_visit_interest
--     (atomic: no duplicate customers, visit_count never lost; SECURITY INVOKER so RLS still applies)
--   * damage_claims: only sales/admin may link a customer (warehouse stays customer-free)
--   * visiting-cards uploads limited to cards/<own uid>/...
-- =====================================================================

create index if not exists customers_segment_idx   on public.customers(segment);
create index if not exists customers_health_idx    on public.customers(gst_health_status);
create index if not exists customers_last_visit_idx on public.customers(last_visited_at desc);
create index if not exists customer_visits_visited_idx on public.customer_visits(visited_at desc);

-- ---------------------------------------------------------------------
-- New customer + their first visit in one transaction.
-- p_customer keys: full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
--                  billing_address, shipping_address, assigned_salesman_id, card_front_url, card_back_url, notes
-- ---------------------------------------------------------------------
create or replace function public.create_customer_with_visit(p_customer jsonb, p_brand public.brand_view default 'BOTH')
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_customer uuid;
  v_visit    uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can add customers' using errcode = '42501';
  end if;

  insert into public.customers (
    full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status,
    billing_address, shipping_address, assigned_salesman_id, default_brand_view,
    card_front_url, card_back_url, notes, created_by)
  values (
    p_customer->>'full_name',
    p_customer->>'mobile_number',
    nullif(p_customer->>'whatsapp_number', ''),
    nullif(p_customer->>'business_name', ''),
    (p_customer->>'segment')::public.customer_segment,
    nullif(p_customer->>'gstin', ''),
    coalesce(nullif(p_customer->>'gst_health_status', ''), 'NOT_CHECKED')::public.gst_health,
    nullif(p_customer->>'billing_address', ''),
    nullif(p_customer->>'shipping_address', ''),
    nullif(p_customer->>'assigned_salesman_id', '')::uuid,
    p_brand,
    nullif(p_customer->>'card_front_url', ''),
    nullif(p_customer->>'card_back_url', ''),
    nullif(p_customer->>'notes', ''),
    auth.uid())
  returning id into v_customer;

  insert into public.customer_visits (customer_id, handled_by, brand_presented)
  values (v_customer, auth.uid(), p_brand)
  returning id into v_visit;

  return jsonb_build_object('customer_id', v_customer, 'visit_id', v_visit);
end $$;

-- ---------------------------------------------------------------------
-- Returning visitor: new visit row, visit_count + 1, last_visited_at = now(), remember the brand shown.
-- ---------------------------------------------------------------------
create or replace function public.start_customer_visit(p_customer uuid, p_brand public.brand_view default 'BOTH')
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id    uuid;
  v_visit uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can start a visit' using errcode = '42501';
  end if;

  update public.customers
     set visit_count = visit_count + 1, last_visited_at = now(), default_brand_view = p_brand
   where id = p_customer
  returning id into v_id;
  if v_id is null then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;

  insert into public.customer_visits (customer_id, handled_by, brand_presented)
  values (p_customer, auth.uid(), p_brand)
  returning id into v_visit;
  return v_visit;
end $$;

-- ---------------------------------------------------------------------
-- Interest tracking: add a viewed product and its categories to a visit, de-duplicated.
-- ---------------------------------------------------------------------
create or replace function public.record_visit_interest(p_visit uuid, p_product uuid, p_categories text[] default '{}')
returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can record interest' using errcode = '42501';
  end if;

  update public.customer_visits v
     set interested_product_ids =
           case when p_product = any (v.interested_product_ids) then v.interested_product_ids
                else (v.interested_product_ids || p_product) end,
         interested_categories =
           (select coalesce(array_agg(distinct c order by c), '{}')
              from unnest(v.interested_categories || coalesce(p_categories, '{}')) c
             where btrim(c) <> '')
   where v.id = p_visit;
end $$;

revoke all on function public.create_customer_with_visit(jsonb, public.brand_view) from public, anon;
revoke all on function public.start_customer_visit(uuid, public.brand_view) from public, anon;
revoke all on function public.record_visit_interest(uuid, uuid, text[]) from public, anon;
grant execute on function public.create_customer_with_visit(jsonb, public.brand_view) to authenticated, service_role;
grant execute on function public.start_customer_visit(uuid, public.brand_view) to authenticated, service_role;
grant execute on function public.record_visit_interest(uuid, uuid, text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Claims: warehouse logs claims but never links a customer (customer data is sales/admin only)
-- ---------------------------------------------------------------------
drop policy if exists claims_internal_insert on public.damage_claims;
create policy claims_internal_insert on public.damage_claims for insert to authenticated
  with check (
    (select app.is_internal()) and logged_by = (select auth.uid()) and status = 'OPEN'
    and (customer_id is null or (select app.is_sales_or_admin()))
  );

-- ---------------------------------------------------------------------
-- Visiting cards: upload only into cards/<your own uid>/...
-- ---------------------------------------------------------------------
drop policy if exists "visiting cards: sales insert" on storage.objects;
create policy "visiting cards: sales insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'visiting-cards' and (select app.is_sales_or_admin())
    and (storage.foldername(name))[1] = 'cards'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
