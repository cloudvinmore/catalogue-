-- =====================================================================
-- INDFURN Smart Catalogue — 021_accounts_despatch_gate.sql
-- Idempotent. Run after 020, as one query. 001/002 carry `>>> 021:schema` and `>>> 021:access` verbatim;
-- `>>> 021:enum` sits in 001 (and 01_extensions_enums_grants.sql commits it before step 2/3).
--   * New role: security_staff (Gate portal ONLY; zero catalogue/price/customer/order access).
--   * New permissions: verify_payments, manage_despatch, gate_security.
--   * Accounts Payment Verification on public.order_payments + verify_order_payment().
--   * Price-free Warehouse Despatch & Gate Pass QR (public.despatch_passes + RPCs).
--   * Security Gate Vehicle Log + plate photos (public.gate_vehicle_logs + private gate-photos bucket + confirm_gate_despatch_exit).
-- =====================================================================

-- >>> 021:enum
alter type public.user_role add value if not exists 'security_staff';
-- <<< 021:enum

-- >>> 021:schema
-- ---------------------------------------------------------------------
-- 1. Roles & permissions: add security_staff + verify_payments, manage_despatch, gate_security
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_internal_has_code;
alter table public.profiles add constraint profiles_internal_has_code check (
  role::text not in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff')
  or employee_code is not null
);

create or replace function app.permission_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock',
    'log_claims','manage_products','manage_team','manage_media',
    'verify_payments','manage_despatch','gate_security'
  ]
$$;

create or replace function app.is_internal_role(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_role in ('super_admin','manager','sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff'),
    false
  )
$$;

create or replace function app.is_price_blocked(p_role text, p_department text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_role in ('warehouse_staff','production_staff','security_staff'), false)
      or (coalesce(p_role, '') <> 'super_admin' and coalesce(p_department, '') ~* '(warehouse|production)')
$$;

create or replace function app.default_permissions(p_role text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, k = any(case coalesce(p_role, '')
      when 'super_admin'      then app.permission_keys()
      when 'manager'          then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims','manage_team']
      when 'sales_staff'      then array['view_catalogue','view_mrp','view_dp','manage_customers','create_orders','verify_stock','log_claims']
      when 'accounts_staff'   then array['view_catalogue','view_mrp','view_dp','create_orders','verify_stock','verify_payments']
      when 'warehouse_staff'  then array['view_catalogue','log_claims','manage_despatch']
      when 'production_staff' then array['view_catalogue','log_claims']
      when 'marketing_staff'  then array['view_catalogue','manage_media']
      when 'security_staff'   then array['gate_security']
      else array[]::text[] end))
  from unnest(app.permission_keys()) as k
$$;

create or replace function app.effective_permissions(p_role text, p_department text, p_permissions jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  f jsonb := coalesce(p_permissions, '{}'::jsonb);
  blocked boolean := app.is_price_blocked(p_role, p_department);
  v_mrp boolean; v_dp boolean;
  mkt boolean := coalesce(p_role = 'marketing_staff', false);
begin
  if p_role = 'super_admin' then
    return app.default_permissions('super_admin');
  end if;
  if not app.is_internal_role(p_role) then
    return app.default_permissions(null);
  end if;
  if p_role = 'security_staff' then
    return jsonb_build_object(
      'view_catalogue',   false,
      'view_mrp',         false,
      'view_dp',          false,
      'manage_customers', false,
      'create_orders',    false,
      'verify_stock',     false,
      'log_claims',       false,
      'manage_products',  false,
      'manage_team',      false,
      'manage_media',     false,
      'verify_payments',  false,
      'manage_despatch',  false,
      'gate_security',    coalesce(f->'gate_security' = 'true'::jsonb, false)
    );
  end if;

  v_mrp := f->'view_mrp' = 'true'::jsonb and not blocked and not mkt;
  v_dp  := f->'view_dp'  = 'true'::jsonb and v_mrp;
  return jsonb_build_object(
    'view_catalogue',   coalesce(f->'view_catalogue' = 'true'::jsonb, false),
    'view_mrp',         coalesce(v_mrp, false),
    'view_dp',          coalesce(v_dp, false),
    'manage_customers', coalesce(f->'manage_customers' = 'true'::jsonb and not blocked and not mkt, false),
    'create_orders',    coalesce(f->'create_orders' = 'true'::jsonb and v_mrp, false),
    'verify_stock',     coalesce(f->'verify_stock' = 'true'::jsonb and v_mrp, false),
    'log_claims',       coalesce(f->'log_claims' = 'true'::jsonb, false),
    'manage_products',  coalesce(f->'manage_products' = 'true'::jsonb and v_dp, false),
    'manage_team',      coalesce(f->'manage_team' = 'true'::jsonb and p_role = 'manager', false),
    'manage_media',     coalesce(f->'manage_media' = 'true'::jsonb and f->'view_catalogue' = 'true'::jsonb and not blocked, false),
    'verify_payments',  coalesce(f->'verify_payments' = 'true'::jsonb and v_mrp, false),
    'manage_despatch',  coalesce(f->'manage_despatch' = 'true'::jsonb and not mkt, false),
    'gate_security',    coalesce(f->'gate_security' = 'true'::jsonb and not mkt, false)
  );
end $$;

-- Re-clamp existing profiles and seed Batch 2 defaults for Accounts and Warehouse accounts safely.
update public.profiles
   set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{verify_payments}', 'true'::jsonb)
 where is_active
   and (role::text = 'accounts_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'account') or upper(coalesce(employee_code, '')) = 'IN1037')
   and coalesce(permissions->'verify_payments', 'false'::jsonb) <> 'true'::jsonb;

update public.profiles
   set permissions = jsonb_set(coalesce(permissions, '{}'::jsonb), '{manage_despatch}', 'true'::jsonb)
 where is_active
   and (role::text = 'warehouse_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'warehouse') or upper(coalesce(employee_code, '')) = 'IN1026')
   and coalesce(permissions->'manage_despatch', 'false'::jsonb) <> 'true'::jsonb;

update public.profiles set permissions = permissions
 where permissions is distinct from app.effective_permissions(role::text, department, permissions);

alter table public.profiles drop constraint if exists profiles_security_ceiling;
alter table public.profiles add constraint profiles_security_ceiling check (
  role::text <> 'security_staff'
  or (
    coalesce(permissions->'view_catalogue', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'view_mrp', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'view_dp', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_customers', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'create_orders', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'verify_stock', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_products', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_media', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'verify_payments', 'false'::jsonb) = 'false'::jsonb
    and coalesce(permissions->'manage_despatch', 'false'::jsonb) = 'false'::jsonb
  )
);

-- Allow GP prefix in doc_sequences for Gate Pass numbering (GP-YYYY-NNNN).
alter table public.doc_sequences drop constraint if exists doc_sequences_prefix_check;
alter table public.doc_sequences add constraint doc_sequences_prefix_check check (prefix in ('QT', 'PI', 'GP', 'DL', 'CMP', 'LB'));  -- 030 prefixes kept so a re-run never fails

create or replace function app.next_gate_pass_number() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_year int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_next int;
begin
  insert into public.doc_sequences as s (prefix, year, last_value)
  values ('GP', v_year, 1)
  on conflict (prefix, year) do update set last_value = s.last_value + 1
  returning s.last_value into v_next;
  return 'GP-' || v_year || '-' || lpad(v_next::text, 4, '0');
end $$;

-- ---------------------------------------------------------------------
-- 2. Accountant Payment Verification on public.order_payments
-- ---------------------------------------------------------------------
alter table public.order_payments add column if not exists verified_status text not null default 'PENDING' check (verified_status in ('PENDING', 'VERIFIED', 'REJECTED'));
alter table public.order_payments add column if not exists verified_by uuid references public.profiles(id) on delete set null;
alter table public.order_payments add column if not exists verified_at timestamptz;
alter table public.order_payments add column if not exists verification_note text check (verification_note is null or char_length(verification_note) <= 500);
create index if not exists order_payments_verified_status_idx on public.order_payments (verified_status, created_at desc);

-- Existing online link payments count as verified; offline advances start PENDING verification.
update public.order_payments
   set verified_status = 'VERIFIED',
       verified_at = coalesce(verified_at, created_at)
 where mode::text = 'PAYMENT_LINK'
   and verified_status = 'PENDING'
   and verified_by is null;

-- ---------------------------------------------------------------------
-- 3. Warehouse Despatch & Gate Pass QR (public.despatch_passes)
-- ---------------------------------------------------------------------
create table if not exists public.despatch_passes (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null unique references public.orders_quotes(id) on delete restrict,
  pass_number    text not null unique,
  gate_token     text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  status         text not null default 'READY_FOR_PACKING' check (status in ('READY_FOR_PACKING','PACKING','LOADED_GATE_PASS_ISSUED','EXITED_GATE')),
  packed_items   jsonb not null default '{}'::jsonb check (jsonb_typeof(packed_items) = 'object'),
  vehicle_number text check (vehicle_number is null or char_length(vehicle_number) <= 24),
  driver_name    text check (driver_name is null or char_length(driver_name) <= 100),
  driver_phone   text check (driver_phone is null or char_length(driver_phone) <= 20),
  warehouse_note text check (warehouse_note is null or char_length(warehouse_note) <= 500),
  issued_by      uuid references public.profiles(id) on delete set null,
  issued_at      timestamptz,
  exited_by      uuid references public.profiles(id) on delete set null,
  exited_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists despatch_passes_status_idx on public.despatch_passes (status, updated_at desc);

drop trigger if exists despatch_passes_updated_at on public.despatch_passes;
create trigger despatch_passes_updated_at before update on public.despatch_passes
  for each row execute function app.set_updated_at();

create or replace function app.ensure_despatch_pass(p_order_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders_quotes%rowtype;
  v_id uuid;
begin
  select id into v_id from public.despatch_passes where order_id = p_order_id;
  if v_id is not null then
    return v_id;
  end if;
  select * into o from public.orders_quotes where id = p_order_id;
  if not found or not app.is_locked_status(o.status) or o.status::text = 'CANCELLED' then
    return null;
  end if;
  if not exists (
    select 1 from public.order_payments op
     where op.order_id = p_order_id and op.verified_status = 'VERIFIED'
  ) then
    return null;
  end if;

  insert into public.despatch_passes (order_id, pass_number, status, exited_by, exited_at)
  values (
    p_order_id,
    app.next_gate_pass_number(),
    case when o.delivered_at is not null then 'EXITED_GATE' else 'READY_FOR_PACKING' end,
    o.delivered_by,
    o.delivered_at
  )
  on conflict (order_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.despatch_passes where order_id = p_order_id;
  end if;
  return v_id;
end $$;

create or replace function app.unlock_despatch_on_verify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.verified_status = 'VERIFIED' then
    perform app.ensure_despatch_pass(new.order_id);
  end if;
  return new;
end $$;

drop trigger if exists order_payments_unlock_despatch on public.order_payments;
create trigger order_payments_unlock_despatch after insert or update of verified_status on public.order_payments
  for each row execute function app.unlock_despatch_on_verify();

-- Backfill despatch passes for locked PIs that already have at least one VERIFIED payment.
do $$
declare
  r record;
begin
  for r in
    select distinct o.id
      from public.orders_quotes o
      join public.order_payments p on p.order_id = o.id and p.verified_status = 'VERIFIED'
     where app.is_locked_status(o.status) and o.status::text <> 'CANCELLED'
  loop
    perform app.ensure_despatch_pass(r.id);
  end loop;
end $$;

-- Update apply_advance so PAYMENT_LINK entries default to VERIFIED and CASH/BANK_TRANSFER start PENDING.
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
  v_ver text;
begin
  if not app.is_sales_or_admin() and not app.has_permission('verify_payments') and coalesce(auth.role(), '') <> 'service_role' then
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
  v_ver := case when p_mode::text = 'PAYMENT_LINK' then 'VERIFIED' else 'PENDING' end;

  insert into public.order_payments (
    order_id, mode, amount, reference, utr_number, payment_method, payment_link_id, gateway_event_id,
    recorded_by, verified_status, verified_at
  )
  values (
    p_order, p_mode, round(p_amount, 2), nullif(btrim(p_reference), ''), nullif(btrim(p_utr), ''),
    nullif(btrim(p_method), ''), p_link, p_event, auth.uid(),
    v_ver, case when v_ver = 'VERIFIED' then now() else null end
  )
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
                            'balance_payable', v_bal, 'status', v_status, 'verified_status', v_ver);
end $$;

create or replace function public.verify_order_payment(p_payment_id uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_pay public.order_payments%rowtype;
  v_note text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_pass_id uuid;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('verify_payments')) then
    raise exception 'Only accounts staff or the owner may verify payments' using errcode = '42501';
  end if;
  if p_status not in ('VERIFIED', 'REJECTED') then
    raise exception 'Verification status must be VERIFIED or REJECTED' using errcode = '22023';
  end if;

  select * into v_pay from public.order_payments where id = p_payment_id for update;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;

  update public.order_payments
     set verified_status = p_status,
         verified_by = v_uid,
         verified_at = now(),
         verification_note = v_note
   where id = p_payment_id;

  if p_status = 'VERIFIED' then
    v_pass_id := app.ensure_despatch_pass(v_pay.order_id);
  end if;

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'order_id', v_pay.order_id,
    'verified_status', p_status,
    'despatch_pass_id', v_pass_id
  );
end $$;

-- Extract business/party name + short non-numeric city hint; NEVER returns mobile, whatsapp, or GSTIN.
create or replace function app.despatch_customer_label(p_name text, p_business text, p_shipping text, p_billing text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_party text := coalesce(nullif(btrim(p_business), ''), nullif(btrim(p_name), ''), 'Customer');
  v_addr  text := regexp_replace(coalesce(nullif(btrim(p_shipping), ''), nullif(btrim(p_billing), ''), ''), '\s+', ' ', 'g');
  v_parts text[];
  v_part  text;
  v_city  text := null;
  v_i     int;
begin
  if v_addr <> '' then
    v_parts := regexp_split_to_array(v_addr, '[,\n]+');
    if coalesce(array_length(v_parts, 1), 0) >= 1 then
      for v_i in reverse array_length(v_parts, 1) .. 1 loop
        v_part := btrim(v_parts[v_i]);
        v_part := btrim(regexp_replace(v_part, '[0-9]{5,}', '', 'g'));
        v_part := btrim(regexp_replace(v_part, '[-–\s]+$', ''));
        if v_part <> '' and v_part !~ '[0-9]{5,}' and lower(v_part) !~ '^(india|kerala)$' and char_length(v_part) between 2 and 36 then
          v_city := v_part;
          exit;
        end if;
      end loop;
    end if;
  end if;
  if v_city is not null and position(lower(v_city) in lower(v_party)) = 0 then
    return left(v_party || ' · ' || v_city, 120);
  end if;
  return left(v_party, 120);
end $$;

create or replace function app.despatch_pass_payload(p_pass public.despatch_passes) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders_quotes%rowtype;
  c public.customers%rowtype;
  v_items jsonb;
begin
  select * into o from public.orders_quotes where id = p_pass.order_id;
  select * into c from public.customers where id = o.customer_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'item_id', oi.id,
        'product_name', oi.name_snapshot,
        'color_name', oi.color_snapshot,
        'sku', oi.sku_snapshot,
        'qty', coalesce(oi.verified_qty, oi.requested_qty),
        'image_path', coalesce(
          oi.image_snapshot,
          (select pv.images[1] from public.product_variants pv where pv.id = oi.variant_id and array_length(pv.images, 1) > 0),
          (select pv.images[1] from public.product_variants pv where pv.product_id = oi.product_id and array_length(pv.images, 1) > 0 order by pv.is_hero desc limit 1)
        )
      )
      order by oi.created_at, oi.id
    ),
    '[]'::jsonb
  )
    into v_items
    from public.order_items oi
   where oi.order_id = p_pass.order_id
     and coalesce(oi.verified_qty, oi.requested_qty) > 0;

  return jsonb_build_object(
    'pass_id', p_pass.id,
    'pass_number', p_pass.pass_number,
    'gate_token', p_pass.gate_token,
    'status', p_pass.status,
    'doc_number', coalesce(o.doc_number, 'PI'),
    'customer_label', app.despatch_customer_label(c.full_name, c.business_name, c.shipping_address, c.billing_address),
    'items', v_items,
    'packed_items', p_pass.packed_items,
    'vehicle_number', p_pass.vehicle_number,
    'driver_name', p_pass.driver_name,
    'driver_phone', p_pass.driver_phone,
    'warehouse_note', p_pass.warehouse_note,
    'issued_at', p_pass.issued_at,
    'exited_at', p_pass.exited_at,
    'created_at', p_pass.created_at,
    'updated_at', p_pass.updated_at
  );
end $$;

-- Strictly price-free despatch list for Warehouse / Owner.
create or replace function public.list_warehouse_despatches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('manage_despatch')) then
    raise exception 'Warehouse despatch access is required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(app.despatch_pass_payload(dp) order by dp.updated_at desc, dp.created_at desc), '[]'::jsonb)
    into v_out
    from public.despatch_passes dp;

  return v_out;
end $$;

create or replace function public.update_warehouse_despatch(
  p_pass_id        uuid,
  p_packed_items   jsonb default null,
  p_vehicle_number text default null,
  p_driver_name    text default null,
  p_driver_phone   text default null,
  p_warehouse_note text default null,
  p_issue_pass     boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_pass public.despatch_passes%rowtype;
  v_veh  text;
  v_drv  text;
  v_ph   text;
  v_note text;
  v_next text;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('manage_despatch')) then
    raise exception 'Warehouse despatch access is required' using errcode = '42501';
  end if;

  select * into v_pass from public.despatch_passes where id = p_pass_id for update;
  if not found then
    raise exception 'Despatch pass not found' using errcode = 'P0002';
  end if;
  if v_pass.status = 'EXITED_GATE' then
    raise exception 'This gate pass has already exited the gate' using errcode = 'P0001';
  end if;
  if p_packed_items is not null and jsonb_typeof(p_packed_items) <> 'object' then
    raise exception 'Packed item list must be an object' using errcode = '22023';
  end if;

  v_veh  := case when p_vehicle_number is null then v_pass.vehicle_number else nullif(upper(btrim(regexp_replace(left(p_vehicle_number, 24), '\s+', ' ', 'g'))), '') end;
  v_drv  := case when p_driver_name is null then v_pass.driver_name else nullif(btrim(left(p_driver_name, 100)), '') end;
  v_ph   := case when p_driver_phone is null then v_pass.driver_phone else nullif(regexp_replace(left(p_driver_phone, 20), '[^0-9+ -]', '', 'g'), '') end;
  v_note := case when p_warehouse_note is null then v_pass.warehouse_note else nullif(btrim(left(p_warehouse_note, 500)), '') end;

  if p_issue_pass then
    v_next := 'LOADED_GATE_PASS_ISSUED';
  elsif v_pass.status = 'LOADED_GATE_PASS_ISSUED' then
    v_next := 'LOADED_GATE_PASS_ISSUED';
  elsif p_packed_items is not null and p_packed_items <> '{}'::jsonb then
    v_next := 'PACKING';
  else
    v_next := v_pass.status;
  end if;

  update public.despatch_passes
     set packed_items   = coalesce(p_packed_items, packed_items),
         vehicle_number = v_veh,
         driver_name    = v_drv,
         driver_phone   = v_ph,
         warehouse_note = v_note,
         status         = v_next,
         issued_by      = case when p_issue_pass then coalesce(issued_by, v_uid) else issued_by end,
         issued_at      = case when p_issue_pass then coalesce(issued_at, now()) else issued_at end
   where id = p_pass_id
   returning * into v_pass;

  return app.despatch_pass_payload(v_pass);
end $$;

-- Price-free lookup for Security / Warehouse / Owner using either `INDFURN-GP:<token>` or `<token>`.
create or replace function public.lookup_gate_pass_by_token(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_clean text := lower(btrim(regexp_replace(coalesce(p_token, ''), '^indfurn-gp:', '', 'i')));
  v_pass  public.despatch_passes%rowtype;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('gate_security') and not app.has_permission('manage_despatch')) then
    raise exception 'Gate or despatch access is required' using errcode = '42501';
  end if;
  if v_clean !~ '^[0-9a-f]{16,64}$' then
    return null;
  end if;
  select * into v_pass from public.despatch_passes where gate_token = v_clean;
  if not found then
    return null;
  end if;
  return app.despatch_pass_payload(v_pass);
end $$;

-- ---------------------------------------------------------------------
-- 4. Security Vehicle & Number Plate Photo Log (gate_vehicle_logs + gate-photos bucket)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('gate-photos', 'gate-photos', false, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.gate_vehicle_logs (
  id               uuid primary key default gen_random_uuid(),
  direction        text not null check (direction in ('IN', 'OUT')),
  vehicle_number   text not null check (vehicle_number = upper(vehicle_number) and length(vehicle_number) between 4 and 24),
  plate_photo_path text not null check (plate_photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|jpg|jpeg|png)$'),
  despatch_pass_id uuid references public.despatch_passes(id) on delete set null,
  driver_name      text check (driver_name is null or char_length(driver_name) <= 100),
  purpose          text check (purpose is null or char_length(purpose) <= 200),
  notes            text check (notes is null or char_length(notes) <= 500),
  logged_by        uuid references public.profiles(id) on delete set null default auth.uid(),
  logged_at        timestamptz not null default now()
);
create index if not exists gate_vehicle_logs_logged_at_idx on public.gate_vehicle_logs (logged_at desc);
create index if not exists gate_vehicle_logs_vehicle_idx on public.gate_vehicle_logs (vehicle_number, logged_at desc);
create index if not exists gate_vehicle_logs_pass_idx on public.gate_vehicle_logs (despatch_pass_id);

create or replace function app.guard_gate_vehicle_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_svc boolean := v_uid is null or coalesce(auth.role(), '') = 'service_role';
begin
  new.vehicle_number := upper(btrim(regexp_replace(coalesce(new.vehicle_number, ''), '\s+', ' ', 'g')));
  if new.driver_name is not null then new.driver_name := nullif(btrim(left(new.driver_name, 100)), ''); end if;
  if new.purpose is not null then new.purpose := nullif(btrim(left(new.purpose, 200)), ''); end if;
  if new.notes is not null then new.notes := nullif(btrim(left(new.notes, 500)), ''); end if;

  if not v_svc and tg_op = 'INSERT' then
    new.logged_by := v_uid;
  end if;
  if new.logged_by is not null and split_part(new.plate_photo_path, '/', 1) <> new.logged_by::text then
    raise exception 'Gate number plate photos must be uploaded to your own folder' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists gate_vehicle_logs_guard on public.gate_vehicle_logs;
create trigger gate_vehicle_logs_guard before insert or update on public.gate_vehicle_logs
  for each row execute function app.guard_gate_vehicle_log();

create or replace function public.confirm_gate_despatch_exit(
  p_gate_token       text,
  p_vehicle_number   text,
  p_plate_photo_path text,
  p_notes            text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_clean text := lower(btrim(regexp_replace(coalesce(p_gate_token, ''), '^indfurn-gp:', '', 'i')));
  v_veh   text := upper(btrim(regexp_replace(left(coalesce(p_vehicle_number, ''), 24), '\s+', ' ', 'g')));
  v_note  text := nullif(btrim(left(coalesce(p_notes, ''), 500)), '');
  v_pass  public.despatch_passes%rowtype;
  v_log   uuid;
begin
  if v_uid is null or (not app.is_admin() and not app.has_permission('gate_security')) then
    raise exception 'Security gate access is required' using errcode = '42501';
  end if;
  if v_clean !~ '^[0-9a-f]{16,64}$' then
    raise exception 'Invalid Gate Pass QR code' using errcode = 'P0001';
  end if;
  if char_length(v_veh) < 4 then
    raise exception 'Enter the vehicle registration number' using errcode = '22023';
  end if;
  if p_plate_photo_path is null or split_part(p_plate_photo_path, '/', 1) <> v_uid::text
     or p_plate_photo_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|jpg|jpeg|png)$' then
    raise exception 'Take a clear number plate photo first' using errcode = '22023';
  end if;

  select * into v_pass from public.despatch_passes where gate_token = v_clean for update;
  if not found then
    raise exception 'Gate Pass QR not found' using errcode = 'P0002';
  end if;
  if v_pass.status = 'EXITED_GATE' then
    raise exception 'Gate Pass % has already exited the gate', v_pass.pass_number using errcode = 'P0001';
  end if;
  if v_pass.status <> 'LOADED_GATE_PASS_ISSUED' then
    raise exception 'Warehouse has not issued Gate Pass % yet', v_pass.pass_number using errcode = 'P0001';
  end if;

  update public.despatch_passes
     set status = 'EXITED_GATE',
         vehicle_number = v_veh,
         exited_by = v_uid,
         exited_at = now()
   where id = v_pass.id
   returning * into v_pass;

  update public.orders_quotes
     set delivered_at = now(),
         delivered_by = v_uid
   where id = v_pass.order_id
     and delivered_at is null;

  insert into public.gate_vehicle_logs (direction, vehicle_number, plate_photo_path, despatch_pass_id, driver_name, purpose, notes, logged_by)
  values ('OUT', v_veh, p_plate_photo_path, v_pass.id, v_pass.driver_name, 'Despatch ' || v_pass.pass_number, v_note, v_uid)
  returning id into v_log;

  return jsonb_build_object(
    'pass_id', v_pass.id,
    'pass_number', v_pass.pass_number,
    'vehicle_number', v_veh,
    'log_id', v_log,
    'exited_at', v_pass.exited_at
  );
end $$;
-- <<< 021:schema

-- >>> 021:access
alter table public.despatch_passes enable row level security;
revoke all on public.despatch_passes from public, anon, authenticated;
grant all on public.despatch_passes to service_role;

alter table public.gate_vehicle_logs enable row level security;
revoke all on public.gate_vehicle_logs from public, anon;
grant select, insert, update, delete on public.gate_vehicle_logs to authenticated, service_role;

drop policy if exists gate_logs_select on public.gate_vehicle_logs;
create policy gate_logs_select on public.gate_vehicle_logs for select to authenticated
  using (
    (select app.is_admin())
    or (select app.has_permission('gate_security'))
    or (select app.has_permission('manage_despatch'))
  );

drop policy if exists gate_logs_insert on public.gate_vehicle_logs;
create policy gate_logs_insert on public.gate_vehicle_logs for insert to authenticated
  with check (
    ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and logged_by = (select auth.uid())
  );

drop policy if exists gate_logs_admin_update on public.gate_vehicle_logs;
create policy gate_logs_admin_update on public.gate_vehicle_logs for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));

drop policy if exists gate_logs_admin_delete on public.gate_vehicle_logs;
create policy gate_logs_admin_delete on public.gate_vehicle_logs for delete to authenticated
  using ((select app.is_admin()));

drop policy if exists "gate photos: read" on storage.objects;
create policy "gate photos: read" on storage.objects for select to authenticated
  using (
    bucket_id = 'gate-photos'
    and (
      (select app.is_admin())
      or (select app.has_permission('gate_security'))
      or (select app.has_permission('manage_despatch'))
    )
  );

drop policy if exists "gate photos: insert" on storage.objects;
create policy "gate photos: insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "gate photos: update" on storage.objects;
create policy "gate photos: update" on storage.objects for update to authenticated
  using (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'gate-photos'
    and ((select app.is_admin()) or (select app.has_permission('gate_security')))
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "gate photos: delete" on storage.objects;
create policy "gate photos: delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'gate-photos'
    and (
      (select app.is_admin())
      or ((select app.has_permission('gate_security')) and (storage.foldername(name))[1] = (select auth.uid())::text)
    )
  );

drop policy if exists customers_verify_select on public.customers;
create policy customers_verify_select on public.customers for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists orders_verify_select on public.orders_quotes;
create policy orders_verify_select on public.orders_quotes for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists items_verify_select on public.order_items;
create policy items_verify_select on public.order_items for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists payment_links_verify_select on public.payment_links;
create policy payment_links_verify_select on public.payment_links for select to authenticated
  using ((select app.has_permission('verify_payments')));

drop policy if exists order_payments_verify_select on public.order_payments;
create policy order_payments_verify_select on public.order_payments for select to authenticated
  using ((select app.has_permission('verify_payments')));

revoke all on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.apply_advance(uuid, numeric, public.payment_mode, text, text, text, uuid, text, jsonb) to authenticated, service_role;

revoke all on function public.verify_order_payment(uuid, text, text) from public, anon;
grant execute on function public.verify_order_payment(uuid, text, text) to authenticated;

revoke all on function public.list_warehouse_despatches() from public, anon;
grant execute on function public.list_warehouse_despatches() to authenticated;

revoke all on function public.update_warehouse_despatch(uuid, jsonb, text, text, text, text, boolean) from public, anon;
grant execute on function public.update_warehouse_despatch(uuid, jsonb, text, text, text, text, boolean) to authenticated;

revoke all on function public.lookup_gate_pass_by_token(text) from public, anon;
grant execute on function public.lookup_gate_pass_by_token(text) to authenticated;

revoke all on function public.confirm_gate_despatch_exit(text, text, text, text) from public, anon;
grant execute on function public.confirm_gate_despatch_exit(text, text, text, text) to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 021:access

select 'migration 021 applied' as status,
       (select count(*) from storage.buckets where id = 'gate-photos' and not public) as gate_bucket_expect_1,
       (select count(*) from pg_tables where schemaname = 'public' and tablename in ('despatch_passes','gate_vehicle_logs') and rowsecurity) as new_tables_rls_expect_2,
       (select count(*) from pg_proc where proname in ('verify_order_payment','list_warehouse_despatches','update_warehouse_despatch','lookup_gate_pass_by_token','confirm_gate_despatch_exit')) as new_rpcs_expect_5;
