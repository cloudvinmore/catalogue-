-- Run once in the Supabase SQL Editor, only as the first step of scripts/reset-cloud-test-data.ts --yes.
-- Permanently deletes every accepted dealer agreement record and every locked PI. All of it in one transaction:
-- the three protecting triggers are switched back on before it commits, and an error undoes the lot.
begin;
alter table public.orders_quotes disable trigger orders_guard_locked;
alter table public.order_items disable trigger order_items_guard_locked;
alter table public.dealer_terms_acceptances disable trigger dealer_terms_acceptances_append_only;
delete from public.payment_links   where order_id in (select id from public.orders_quotes where status::text in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID'));
delete from public.order_payments  where order_id in (select id from public.orders_quotes where status::text in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID'));
delete from public.despatch_passes where order_id in (select id from public.orders_quotes where status::text in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID'));
delete from public.orders_quotes   where status::text in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID');
delete from public.dealer_terms_acceptances;
alter table public.orders_quotes enable trigger orders_guard_locked;
alter table public.order_items enable trigger order_items_guard_locked;
alter table public.dealer_terms_acceptances enable trigger dealer_terms_acceptances_append_only;
commit;
