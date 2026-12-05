-- =====================================================================
-- INDFURN Smart Catalogue — 019_fix_pending_and_recent_products.sql
-- Idempotent. Run after 018, as one query. 001 carries the `>>> 019:schema` block verbatim.
--   * Publishing a waiting product always switches it on (trigger).
--   * One-time repair: products that went through the Pending flow before 6 Dec 2026 and ended up published but hidden.
-- =====================================================================

-- >>> 019:schema
-- Publishing a waiting product always switches it on. Its stored switch is off only because it was waiting, and a save that
-- carried that old "off" along left a published product that neither /pending nor the catalogue showed.
create or replace function app.publish_turns_product_on() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.publish_status <> 'PUBLISHED' and new.publish_status = 'PUBLISHED' then
    new.is_active := true;
    new.review_note := null;
  end if;
  return new;
end $$;

drop trigger if exists products_publish_turns_on on public.products;
create trigger products_publish_turns_on before update on public.products
  for each row execute function app.publish_turns_product_on();

revoke all on function app.publish_turns_product_on() from public, anon;
grant execute on function app.publish_turns_product_on() to authenticated, service_role;
-- <<< 019:schema

-- Repair. Only products somebody sent for review (submitted_by), published, priced and still switched off, last changed
-- before the fix. A product hidden on purpose later is never touched, so running this file again changes nothing.
update public.products
   set is_active = true
 where publish_status = 'PUBLISHED'
   and not is_active
   and submitted_by is not null
   and mrp_price > 0 and dp_price > 0
   and updated_at < timestamptz '2026-12-06 00:00:00+05:30';

-- One check row for the SQL editor.
select 'migration 019 applied' as status,
       (select count(*) from pg_trigger where tgname = 'products_publish_turns_on') as publish_trigger_expect_1,
       (select count(*) from public.products where publish_status = 'PUBLISHED' and is_active) as products_live,
       (select string_agg(sku_code, ', ') from public.products where publish_status = 'PUBLISHED' and not is_active) as published_but_switched_off,
       (select count(*) from public.products where publish_status <> 'PUBLISHED') as products_pending,
       (select string_agg(employee_code, ', ') from public.profiles where is_active and role::text = 'marketing_staff') as digital_marketing_accounts;
