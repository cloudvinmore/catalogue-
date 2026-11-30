-- =====================================================================
-- INDFURN Smart Catalogue — 007_orders_workflow.sql  (Milestone 5)
-- Idempotent. Safe to re-run in any order after 001/002. 001/002 carry the same objects for fresh installs.
--
--   * orders_quotes: revision_of_id (revisions are NEW drafts), stock_notes (verification notes)
--   * order status machine (app.guard_order_status) + item guard: items change only while the order is a DRAFT
--     (stock verification may only touch verified_qty / line_total); locked PIs stay immutable
--   * order_payments: ledger of every advance (payment link, cash, bank) with a unique gateway event id (idempotent webhooks)
--   * RPCs (atomic): finalize_quotation, request_stock_check, confirm_stock_verified, lock_pi, create_order_revision, apply_advance
--
-- Money rules (see src/lib/money.ts): prices are GST-exclusive; line_total = round2(net_unit_price * qty);
-- gst_amount = sum of per-line round2(line_total * gst_rate / 100); grand_total = sum(line_total) + gst_amount.
-- =====================================================================

-- ---- orders_quotes columns ----
alter table public.orders_quotes add column if not exists revision_of_id uuid references public.orders_quotes(id) on delete set null;
alter table public.orders_quotes add column if not exists stock_notes text;
create index if not exists orders_revision_idx on public.orders_quotes(revision_of_id);

-- >>> 007:guards
create or replace function app.guard_locked_order() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if app.is_locked_status(old.status) then
      raise exception 'PI % is locked and cannot be deleted', coalesce(old.doc_number, old.id::text) using errcode = 'P0001';
    end if;
    return old;
  end if;

  if app.is_locked_status(old.status) then
    if new.status not in ('PI_LOCKED','ADVANCE_PAID','FULLY_PAID','CANCELLED') then
      raise exception 'Locked PI cannot move back to status %', new.status using errcode = 'P0001';
    end if;
    if (new.doc_type, new.doc_number, new.customer_id, new.pricing_tier, new.subtotal, new.item_discount_total,
        new.gst_type, new.gst_amount, new.grand_total, new.locked_at, new.verified_by, new.verified_at, new.created_by,
        new.revision_of_id, new.stock_notes)
       is distinct from
       (old.doc_type, old.doc_number, old.customer_id, old.pricing_tier, old.subtotal, old.item_discount_total,
        old.gst_type, old.gst_amount, old.grand_total, old.locked_at, old.verified_by, old.verified_at, old.created_by,
        old.revision_of_id, old.stock_notes) then
      raise exception 'PI % is locked; create a new revision instead of editing', coalesce(old.doc_number, old.id::text) using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

-- Order status machine. A PI can only be locked after stock verification (verified_by/at + a PI number); a quotation needs a QT number.
create or replace function app.guard_order_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if not (
       (old.status = 'DRAFT'               and new.status in ('QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'CANCELLED'))
    or (old.status = 'PENDING_STOCK_CHECK' and new.status in ('STOCK_VERIFIED', 'DRAFT', 'CANCELLED'))
    or (old.status = 'STOCK_VERIFIED'      and new.status in ('PI_LOCKED', 'DRAFT', 'CANCELLED'))
    or (old.status = 'QUOTATION_SENT'      and new.status = 'CANCELLED')
    or (old.status = 'PI_LOCKED'           and new.status in ('ADVANCE_PAID', 'FULLY_PAID', 'CANCELLED'))
    or (old.status = 'ADVANCE_PAID'        and new.status = 'FULLY_PAID')
  ) then
    raise exception 'An order cannot move from % to %', old.status, new.status using errcode = 'P0001';
  end if;
  if new.status = 'STOCK_VERIFIED' and (new.verified_by is null or new.verified_at is null) then
    raise exception 'Stock verification must record who verified it and when' using errcode = 'P0001';
  end if;
  if new.status = 'PI_LOCKED' and (new.verified_by is null or new.verified_at is null or new.doc_number is null or new.doc_number not like 'PI-%') then
    raise exception 'A PI can only be locked after stock verification, with a PI number' using errcode = 'P0001';
  end if;
  if new.status = 'QUOTATION_SENT' and (new.doc_number is null or new.doc_number not like 'QT-%') then
    raise exception 'A quotation needs a QT number' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_status on public.orders_quotes;
create trigger orders_guard_status before update on public.orders_quotes
  for each row execute function app.guard_order_status();

-- Items: free to change while the order is a DRAFT. During stock verification only verified_qty / line_total may change.
create or replace function app.guard_locked_items() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_status public.order_status;
  v_old_status public.order_status;
begin
  select o.status into v_status from public.orders_quotes o
   where o.id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if tg_op = 'UPDATE' and old.order_id <> new.order_id then
    select o.status into v_old_status from public.orders_quotes o where o.id = old.order_id;
    if v_old_status is not null and v_old_status <> 'DRAFT' then
      raise exception 'Items cannot be moved out of an order that is no longer a draft' using errcode = 'P0001';
    end if;
  end if;
  if v_status is null or v_status = 'DRAFT' then   -- no parent row = cascade from deleting a draft
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_status = 'PENDING_STOCK_CHECK' and tg_op = 'UPDATE' and old.order_id = new.order_id
     and (to_jsonb(new) - 'verified_qty' - 'line_total') = (to_jsonb(old) - 'verified_qty' - 'line_total') then
    return new;
  end if;
  if app.is_locked_status(v_status) then
    raise exception 'Order items of a locked PI cannot be changed' using errcode = 'P0001';
  end if;
  raise exception 'Items can only be changed while the order is a draft' using errcode = 'P0001';
end $$;
-- <<< 007:guards

-- >>> 007:payments
create table if not exists public.order_payments (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders_quotes(id) on delete restrict,
  mode               public.payment_mode not null,
  amount             numeric(12,2) not null check (amount > 0),
  reference          text,
  utr_number         text,
  payment_method     text,
  payment_link_id    uuid references public.payment_links(id) on delete set null,
  gateway_event_id   text unique,
  recorded_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists order_payments_order_idx on public.order_payments(order_id, created_at);
create index if not exists order_payments_link_idx on public.order_payments(payment_link_id);
create index if not exists order_payments_recorded_by_idx on public.order_payments(recorded_by);
alter table public.order_payments enable row level security;
-- <<< 007:payments

-- >>> 007:functions
-- Draft -> Quotation. No stock check. Assigns QT-YYYY-NNNN.
create or replace function public.finalize_quotation(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create quotations' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can become a quotation' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  n := public.next_doc_number('QT');
  update public.orders_quotes set doc_type = 'QUOTATION', doc_number = n, status = 'QUOTATION_SENT' where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- Draft -> Pending stock check (the PI path). Items freeze except verified_qty.
create or replace function public.request_stock_check(p_order uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare o public.orders_quotes;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can request a stock check' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'DRAFT' then raise exception 'Only a draft can go for stock verification' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    raise exception 'Add at least one item first' using errcode = 'P0001';
  end if;
  update public.order_items set verified_qty = null where order_id = p_order;
  update public.orders_quotes
     set doc_type = 'PI', status = 'PENDING_STOCK_CHECK', verified_by = null, verified_at = null, stock_notes = null
   where id = p_order;
end $$;

-- Pending stock check -> Draft again (staff want to change items). Clears verification.
create or replace function public.reopen_draft(p_order uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare o public.orders_quotes;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can edit orders' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status not in ('PENDING_STOCK_CHECK', 'STOCK_VERIFIED') then
    raise exception 'Only an order waiting on stock verification can go back to draft' using errcode = 'P0001';
  end if;
  update public.orders_quotes
     set doc_type = 'DRAFT', status = 'DRAFT', verified_by = null, verified_at = null, stock_notes = null
   where id = p_order;
  update public.order_items set verified_qty = null where order_id = p_order;
end $$;

-- Staff confirm physical stock. p_items = [{id, verified_qty, line_total}] for EVERY item, p_totals = {subtotal, item_discount_total, gst_amount, grand_total}
-- (computed server-side from the verified quantities). Sets STOCK_VERIFIED + verified_by/at.
create or replace function public.confirm_stock_verified(p_order uuid, p_items jsonb, p_totals jsonb, p_notes text default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  it jsonb;
  v_item public.order_items;
  v_qty int;
  v_sum numeric := 0;
  v_count int := 0;
  v_any boolean := false;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can verify stock' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'PENDING_STOCK_CHECK' then
    raise exception 'Request a stock check first' using errcode = 'P0001';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    select * into v_item from public.order_items where id = (it->>'id')::uuid and order_id = p_order;
    if not found then raise exception 'Unknown item in the stock check' using errcode = 'P0001'; end if;
    v_qty := (it->>'verified_qty')::int;
    if v_qty is null or v_qty < 0 or v_qty > v_item.requested_qty then
      raise exception 'Verified quantity for % must be between 0 and %', v_item.sku_snapshot, v_item.requested_qty using errcode = 'P0001';
    end if;
    update public.order_items set verified_qty = v_qty, line_total = (it->>'line_total')::numeric where id = v_item.id;
    v_sum := v_sum + (it->>'line_total')::numeric;
    v_count := v_count + 1;
    if v_qty > 0 then v_any := true; end if;
  end loop;

  if v_count <> (select count(*) from public.order_items where order_id = p_order) then
    raise exception 'Every item must be checked' using errcode = 'P0001';
  end if;
  if not v_any then raise exception 'At least one item must be in stock' using errcode = 'P0001'; end if;
  if abs(v_sum - ((p_totals->>'subtotal')::numeric - (p_totals->>'item_discount_total')::numeric)) > 0.01
     or abs((v_sum + (p_totals->>'gst_amount')::numeric) - (p_totals->>'grand_total')::numeric) > 0.01 then
    raise exception 'Totals do not add up' using errcode = 'P0001';
  end if;

  update public.orders_quotes
     set subtotal = (p_totals->>'subtotal')::numeric,
         item_discount_total = (p_totals->>'item_discount_total')::numeric,
         gst_amount = (p_totals->>'gst_amount')::numeric,
         grand_total = (p_totals->>'grand_total')::numeric,
         balance_payable = (p_totals->>'grand_total')::numeric,
         stock_notes = nullif(btrim(p_notes), ''),
         status = 'STOCK_VERIFIED', verified_by = auth.uid(), verified_at = now()
   where id = p_order;
end $$;

-- Lock & generate the PI: only from STOCK_VERIFIED. Assigns PI-YYYY-NNNN, snapshots the advance rate from settings.
create or replace function public.lock_pi(p_order uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  n text;
  v_rate numeric := 10;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can lock a PI' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status <> 'STOCK_VERIFIED' then
    raise exception 'Confirm stock verification before locking the PI' using errcode = 'P0001';
  end if;
  begin
    select least(100, greatest(0, (s.value #>> '{}')::numeric)) into v_rate from public.app_settings s where s.key = 'default_advance_discount_rate';
  exception when others then v_rate := 10;
  end;
  v_rate := coalesce(v_rate, 10);
  n := public.next_doc_number('PI');
  update public.orders_quotes
     set doc_number = n, doc_type = 'PI', status = 'PI_LOCKED', locked_at = now(),
         advance_discount_rate = v_rate, balance_payable = grand_total
   where id = p_order;
  return jsonb_build_object('id', p_order, 'doc_number', n);
end $$;

-- Revision = a NEW draft cloned from a quotation or an unpaid locked PI (quantities as verified). The source is never touched.
create or replace function public.create_order_revision(p_order uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  o public.orders_quotes;
  v_new uuid;
begin
  if not app.is_sales_or_admin() then
    raise exception 'Only sales staff and admins can create revisions' using errcode = '42501';
  end if;
  select * into o from public.orders_quotes where id = p_order;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if o.status not in ('QUOTATION_SENT', 'PI_LOCKED') then
    raise exception 'Only a quotation or a locked PI with no advance can be revised' using errcode = 'P0001';
  end if;
  insert into public.orders_quotes (doc_type, customer_id, visit_id, created_by, status, pricing_tier, gst_type, notes, revision_of_id)
  values ('DRAFT', o.customer_id, o.visit_id, auth.uid(), 'DRAFT', o.pricing_tier, o.gst_type, o.notes, o.id)
  returning id into v_new;
  insert into public.order_items (order_id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot,
                                  requested_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total)
  select v_new, i.product_id, i.variant_id, i.sku_snapshot, i.name_snapshot, i.color_snapshot, i.image_snapshot,
         coalesce(i.verified_qty, i.requested_qty), i.base_unit_price, i.discount_type, i.discount_value, i.net_unit_price, i.gst_rate,
         round(i.net_unit_price * coalesce(i.verified_qty, i.requested_qty), 2)
    from public.order_items i
   where i.order_id = p_order and coalesce(i.verified_qty, i.requested_qty) > 0;
  return v_new;
end $$;

-- Record an advance (payment link webhook, cash or bank transfer). Atomic and idempotent per p_event.
--   advance_discount_amount = round2(advance_paid * rate / 100)      (rate snapshotted on the PI at lock time)
--   balance_payable         = max(0, round2(grand_total - advance_paid - advance_discount_amount))
-- Rejects an advance that would push the balance below zero (more than one paisa of overpayment).
create or replace function public.apply_advance(
  p_order uuid, p_amount numeric, p_mode public.payment_mode,
  p_reference text default null, p_utr text default null, p_method text default null,
  p_link uuid default null, p_event text default null, p_raw jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes;
  v_paid numeric;
  v_disc numeric;
  v_bal numeric;
  v_status public.order_status;
  v_pid uuid;
begin
  if not app.is_sales_or_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an advance amount above zero' using errcode = 'P0001';
  end if;
  select * into o from public.orders_quotes where id = p_order for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;

  if p_event is not null and exists (select 1 from public.order_payments where gateway_event_id = p_event) then
    return jsonb_build_object('duplicate', true, 'advance_paid', o.advance_paid, 'advance_discount_amount', o.advance_discount_amount,
                              'balance_payable', o.balance_payable, 'status', o.status);
  end if;
  if o.status not in ('PI_LOCKED', 'ADVANCE_PAID') then
    raise exception 'Advances can be recorded on a locked PI only' using errcode = 'P0001';
  end if;

  v_paid := round(o.advance_paid + p_amount, 2);
  v_disc := round(v_paid * o.advance_discount_rate / 100, 2);
  if o.grand_total - v_paid - v_disc < -0.01 then
    raise exception 'That advance is more than this order needs. Reduce the amount.' using errcode = 'P0001';
  end if;
  v_bal := greatest(0, round(o.grand_total - v_paid - v_disc, 2));
  if v_bal <= 0.01 then v_bal := 0; end if;
  v_status := case when v_bal = 0 then 'FULLY_PAID' else 'ADVANCE_PAID' end;

  insert into public.order_payments (order_id, mode, amount, reference, utr_number, payment_method, payment_link_id, gateway_event_id, recorded_by)
  values (p_order, p_mode, round(p_amount, 2), nullif(btrim(p_reference), ''), nullif(btrim(p_utr), ''), nullif(btrim(p_method), ''), p_link, p_event, auth.uid())
  returning id into v_pid;

  update public.orders_quotes
     set advance_paid = v_paid, advance_discount_amount = v_disc, balance_payable = v_bal,
         advance_payment_mode = p_mode, status = v_status
   where id = p_order;

  if p_link is not null then
    update public.payment_links
       set status = 'PAID', paid_at = now(), utr_number = coalesce(nullif(btrim(p_utr), ''), utr_number),
           payment_method = coalesce(nullif(btrim(p_method), ''), payment_method), raw_webhook = coalesce(p_raw, raw_webhook)
     where id = p_link;
  end if;

  return jsonb_build_object('duplicate', false, 'payment_id', v_pid, 'advance_paid', v_paid, 'advance_discount_amount', v_disc,
                            'balance_payable', v_bal, 'status', v_status);
end $$;
-- <<< 007:functions

-- >>> 007:grants
drop policy if exists order_payments_sales_select on public.order_payments;
create policy order_payments_sales_select on public.order_payments for select to authenticated
  using ((select app.is_sales_or_admin()));

revoke all on function public.finalize_quotation(uuid) from public, anon;
revoke all on function public.request_stock_check(uuid) from public, anon;
revoke all on function public.reopen_draft(uuid) from public, anon;
revoke all on function public.confirm_stock_verified(uuid, jsonb, jsonb, text) from public, anon;
revoke all on function public.lock_pi(uuid) from public, anon;
revoke all on function public.create_order_revision(uuid) from public, anon;
revoke all on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.finalize_quotation(uuid) to authenticated, service_role;
grant execute on function public.request_stock_check(uuid) to authenticated, service_role;
grant execute on function public.reopen_draft(uuid) to authenticated, service_role;
grant execute on function public.confirm_stock_verified(uuid, jsonb, jsonb, text) to authenticated, service_role;
grant execute on function public.lock_pi(uuid) to authenticated, service_role;
grant execute on function public.create_order_revision(uuid) to authenticated, service_role;
grant execute on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) to authenticated, service_role;
-- <<< 007:grants
