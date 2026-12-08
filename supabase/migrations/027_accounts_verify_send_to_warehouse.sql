-- =====================================================================
-- INDFURN Smart Catalogue — 027_accounts_verify_send_to_warehouse.sql
-- Idempotent. Run after 026, as one query. 001/002 carry `>>> 027:schema` and `>>> 027:access` verbatim.
-- After re-running 018, 021, 022 or 023 run it again (they can bring back an older effective_permissions).
--
--   * Re-asserts verify_payments for every ACTIVE accounts_staff and every ACTIVE manager in an Accounts department.
--     (The trigger still clamps it: it needs view_mrp, and warehouse / production / security / marketing never hold it.)
--   * public.send_order_to_warehouse(order, note): the owner, or a manager with create_orders / verify_payments, sends a
--     locked PI to Warehouse Despatch without waiting for Accounts. Idempotent: one despatch pass per order, so if Accounts
--     verifies the payment before or after, no second pass appears. The note is stored as the warehouse note and may carry
--     no price, phone number or GSTIN.
--   * public.get_order_despatch_status(order): pass number + stage only (no price, no person), for the order screen.
-- =====================================================================

-- >>> 027:schema
update public.profiles
   set permissions = coalesce(permissions, '{}'::jsonb) || jsonb_build_object('verify_payments', true)
 where is_active
   and approval_status::text = 'APPROVED'
   and (role::text = 'accounts_staff' or (role::text = 'manager' and coalesce(department, '') ~* 'account'))
   and coalesce(permissions->'verify_payments', 'false'::jsonb) <> 'true'::jsonb;

alter table public.despatch_passes add column if not exists sent_by uuid references public.profiles(id) on delete set null;
alter table public.despatch_passes add column if not exists sent_at timestamptz;

create or replace function public.send_order_to_warehouse(p_order_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  o      public.orders_quotes%rowtype;
  v_note text := nullif(btrim(left(coalesce(p_note, ''), 500)), '');
  v_pass public.despatch_passes%rowtype;
  v_new  boolean := false;
begin
  if v_uid is null
     or not (app.is_admin()
             or (app.role()::text = 'manager' and (app.has_permission('create_orders') or app.has_permission('verify_payments')))) then
    raise exception 'Only the owner or a manager can send a PI to the warehouse' using errcode = '42501';
  end if;
  if v_note is not null and (
       v_note ~* '(₹|\mrs\.?\s*\d|\minr\M|\mrupees?\M)'
    or v_note ~ '\d[\d,. ]{4,}\d'
    or v_note ~* '\d{2}[a-z]{5}\d{4}[a-z][0-9a-z]z[0-9a-z]'
  ) then
    raise exception 'Keep the note free of prices, phone numbers and GSTIN' using errcode = 'P0001';
  end if;

  select * into o from public.orders_quotes where id = p_order_id;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if o.doc_type::text <> 'PI' or not app.is_locked_status(o.status) or o.status::text = 'CANCELLED' then
    raise exception 'Only a locked PI can be sent to the warehouse' using errcode = 'P0001';
  end if;

  select * into v_pass from public.despatch_passes where order_id = p_order_id;
  if not found then
    insert into public.despatch_passes (order_id, pass_number, status, exited_by, exited_at, warehouse_note, sent_by, sent_at)
    values (
      p_order_id,
      app.next_gate_pass_number(),
      case when o.delivered_at is not null then 'EXITED_GATE' else 'READY_FOR_PACKING' end,
      o.delivered_by,
      o.delivered_at,
      case when v_note is null then null else left('From the office: ' || v_note, 500) end,
      v_uid,
      now()
    )
    on conflict (order_id) do nothing
    returning * into v_pass;
    v_new := found;
    if not v_new then
      select * into v_pass from public.despatch_passes where order_id = p_order_id;
    end if;
  end if;

  return jsonb_build_object('order_id', p_order_id, 'pass_number', v_pass.pass_number, 'status', v_pass.status, 'created', v_new);
end $$;

create or replace function public.get_order_despatch_status(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pass public.despatch_passes%rowtype;
begin
  if auth.uid() is null
     or not (app.is_admin() or app.can_work_orders() or app.has_permission('verify_payments')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_pass from public.despatch_passes where order_id = p_order_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object('pass_number', v_pass.pass_number, 'status', v_pass.status, 'sent_by_office', v_pass.sent_by is not null);
end $$;
-- <<< 027:schema

-- >>> 027:access
revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;

revoke all on function public.send_order_to_warehouse(uuid, text) from public, anon;
grant execute on function public.send_order_to_warehouse(uuid, text) to authenticated;
revoke all on function public.get_order_despatch_status(uuid) from public, anon;
grant execute on function public.get_order_despatch_status(uuid) to authenticated;
-- <<< 027:access

select 'migration 027 applied' as status,
       (select count(*) from pg_proc where proname in ('send_order_to_warehouse', 'get_order_despatch_status')) as new_rpcs_expect_2,
       (select count(*) from public.profiles
         where is_active and role::text = 'accounts_staff' and coalesce(permissions->'verify_payments', 'false'::jsonb) <> 'true'::jsonb) as active_accounts_without_verify_expect_0;
