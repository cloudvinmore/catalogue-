-- =====================================================================
-- INDFURN Smart Catalogue — 047_returns_triage_accounts.sql (Batch C5, 2026-12-17)
-- Idempotent. Run after 046, as one query, BEFORE deploying the app that goes with it.
-- Run again after re-running 033, 036, 040, 045 or 046 (they bring back older versions of what is redefined here).
-- 001 carries `>>> 047:schema` and 002 carries `>>> 047:access`, verbatim.
--
--   * Stage 4: a confirmed pickup opens a RECEIVE task due in app_settings.return_sla hours. Receiving recommends one of four
--     buckets, the warehouse confirms or overrides it. The dealer learns only received_at.
--   * Overdue returns are escalated once: ops_claim_overdue_escalations() stamps escalated_at and is service role only.
--   * Stage 5: a confirmed return that needs credit opens an ACCOUNTS task. Accounts enters the credit note number (text, no
--     amount) and the complaint closes.
--   * get_complaint_voucher_data(): the price-free fields of the handover voucher, for dispatch, service and approvers only.
--   * dealer_complaints gains received_at and credit_note_ref, both dealer-safe. Buckets live in complaint_returns, which no
--     signed-in role can select.
-- =====================================================================

-- >>> 047:schema
-- ---------------------------------------------------------------------
-- 1. Dealer-safe columns. Everything on this table is readable by the dealer who owns the row.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints add column if not exists received_at     timestamptz;
alter table public.dealer_complaints add column if not exists credit_note_ref text;

alter table public.dealer_complaints drop constraint if exists dealer_complaints_credit_ref_check;
alter table public.dealer_complaints add constraint dealer_complaints_credit_ref_check check (
  credit_note_ref is null or char_length(credit_note_ref) between 1 and 60);

-- ---------------------------------------------------------------------
-- 2. What happens to a returned item. Internal only: read and written through the functions below, never selected.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_returns (
  complaint_id       uuid primary key references public.dealer_complaints(id) on delete cascade,
  recommended_bucket text check (recommended_bucket is null or recommended_bucket in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP')),
  recommended_note   text check (recommended_note is null or char_length(recommended_note) <= 500),
  recommended_by     uuid references public.profiles(id) on delete set null,
  recommended_at     timestamptz,
  confirmed_bucket   text check (confirmed_bucket is null or confirmed_bucket in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP')),
  confirmed_note     text check (confirmed_note is null or char_length(confirmed_note) <= 500),
  confirmed_by       uuid references public.profiles(id) on delete set null,
  confirmed_at       timestamptz
);
create index if not exists complaint_returns_recommended_by_idx on public.complaint_returns(recommended_by);
create index if not exists complaint_returns_confirmed_by_idx on public.complaint_returns(confirmed_by);
create index if not exists complaint_returns_confirmed_at_idx on public.complaint_returns(confirmed_at desc) where confirmed_at is not null;

create index if not exists complaint_tasks_sla_idx on public.complaint_tasks(due_at)
  where kind = 'RECEIVE' and status = 'OPEN' and escalated_at is null;

-- ---------------------------------------------------------------------
-- 3. The return SLA. Owner-editable (047:access); a missing or malformed value reads as 24 hours.
-- ---------------------------------------------------------------------
insert into public.app_settings (key, value) values ('return_sla', '{"hours": 24}'::jsonb)
on conflict (key) do nothing;

create or replace function app.return_sla_hours() returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when jsonb_typeof(s.value -> 'hours') = 'number'
                then least(greatest(round((s.value ->> 'hours')::numeric), 1), 720)::int end
      from public.app_settings s
     where s.key = 'return_sla'), 24)
$$;

-- The accounts task of a complaint whose office decision asked for a credit note. True only when it was created now.
create or replace function app.ensure_credit_task(p_complaint uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  insert into public.complaint_tasks (complaint_id, duty, kind, role)
  select d.complaint_id, 'ops_accounts', 'ACCOUNTS', 'OWNER'
    from public.complaint_decisions d
   where d.complaint_id = p_complaint and d.credit_required
  on conflict (complaint_id, duty, kind) do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- ---------------------------------------------------------------------
-- 4. Driver pickup -> receiving. 036 body plus the RECEIVE task, created before the status changes so that the 046 trigger
--    (which finishes the PICKUP task and settles coordination tasks) already sees open work. (047)
-- ---------------------------------------------------------------------
create or replace function public.confirm_complaint_pickup(p_token text, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_id   uuid;
  v_no   text;
begin
  if not coalesce(app.is_internal(), false) or app.is_digital_marketing() then
    raise exception 'Your account does not handle return pickups' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    raise exception 'This pickup code is not valid' using errcode = '22023';
  end if;
  if p_photo_path is not null and p_photo_path !~ ('^pickups/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'The photo is not valid' using errcode = '22023';
  end if;
  select pr.full_name into v_name from public.profiles pr where pr.id = v_uid;

  select c.id into v_id
    from public.dealer_complaints c
   where c.pickup_token = p_token and c.status = 'APPROVED' and c.picked_up_at is null
     for update;
  if v_id is null then
    raise exception 'This pickup was already confirmed, or the code is not active' using errcode = '22023';
  end if;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (v_id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours()))
  on conflict (complaint_id, duty, kind) do nothing;

  update public.dealer_complaints
     set status = 'PICKED_UP', picked_up_at = now(), picked_up_by = v_uid, collector_name = v_name,
         pickup_photo_path = p_photo_path, updated_at = now()
   where id = v_id
  returning token_no into v_no;

  return jsonb_build_object('id', v_id, 'token_no', v_no, 'status', 'PICKED_UP');
end $$;

-- Returns that were already picked up, and not closed, when 047 arrived join the queue with a fresh window.
insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
select c.id, 'ops_receiving', 'RECEIVE', 'OWNER', now() + make_interval(hours => app.return_sla_hours())
  from public.dealer_complaints c
 where c.status = 'PICKED_UP'
on conflict (complaint_id, duty, kind) do nothing;

-- ---------------------------------------------------------------------
-- 5. Triage. Receiving recommends, the warehouse confirms. No price or cost in or out.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_returns(p_complaint uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal()
       and (app.has_ops_duty('ops_receiving') or app.has_ops_duty('ops_warehouse') or app.can_approve_dealers()), false) then
    raise exception 'Returns are for receiving and the warehouse' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'pending', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at nulls last), '[]'::jsonb) from (
        select k.complaint_id, k.due_at, c.token_no, c.decision, c.picked_up_at, c.collector_name,
               coalesce(p.name, c.product_text) as item, p.sku_code as sku, o.shop_name as firm,
               r.recommended_bucket, r.recommended_note, r.recommended_at, rp.full_name as recommended_by_name
          from public.complaint_tasks k
          join public.dealer_complaints c on c.id = k.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.complaint_returns r on r.complaint_id = k.complaint_id
          left join public.profiles rp on rp.id = r.recommended_by
         where k.kind = 'RECEIVE' and k.status = 'OPEN' and c.status = 'PICKED_UP'
           and (p_complaint is null or k.complaint_id = p_complaint)
         order by k.due_at nulls last
         limit 300
      ) t),
    'history', (
      select coalesce(jsonb_agg(to_jsonb(h) order by h.confirmed_at desc), '[]'::jsonb) from (
        select r.complaint_id, r.recommended_bucket, r.recommended_note, r.confirmed_bucket, r.confirmed_note, r.confirmed_at,
               cp.full_name as confirmed_by_name, c.token_no, coalesce(p.name, c.product_text) as item, o.shop_name as firm
          from public.complaint_returns r
          join public.dealer_complaints c on c.id = r.complaint_id
          join public.dealer_orgs o on o.id = c.dealer_org_id
          left join public.products p on p.id = c.product_id
          left join public.profiles cp on cp.id = r.confirmed_by
         where r.confirmed_at is not null
           and (p_complaint is null or r.complaint_id = p_complaint)
         order by r.confirmed_at desc
         limit 20
      ) h));
end $$;

create or replace function public.ops_recommend_triage(p_complaint_id uuid, p_bucket text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_due  timestamptz;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_receiving'), false) then
    raise exception 'Only receiving recommends what happens to a return' using errcode = '42501';
  end if;
  if p_bucket is null or p_bucket not in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP') then
    raise exception 'Pick what should happen to the item' using errcode = '22023';
  end if;

  -- The lock keeps a recommendation and the warehouse's confirmation from passing each other.
  select k.due_at into v_due
    from public.complaint_tasks k
    join public.dealer_complaints c on c.id = k.complaint_id
   where k.complaint_id = p_complaint_id and k.duty = 'ops_receiving' and k.kind = 'RECEIVE' and k.status = 'OPEN'
     and c.status = 'PICKED_UP'
     for update of k;
  if not found then
    raise exception 'This return is not waiting to be received' using errcode = '22023';
  end if;

  insert into public.complaint_returns (complaint_id, recommended_bucket, recommended_note, recommended_by, recommended_at)
  values (p_complaint_id, p_bucket, v_note, auth.uid(), now())
  on conflict (complaint_id) do update
    set recommended_bucket = excluded.recommended_bucket, recommended_note = excluded.recommended_note,
        recommended_by = excluded.recommended_by, recommended_at = excluded.recommended_at;

  insert into public.complaint_tasks (complaint_id, duty, kind, role, due_at)
  values (p_complaint_id, 'ops_warehouse', 'TRIAGE', 'OWNER', v_due)
  on conflict (complaint_id, duty, kind) do nothing;

  return jsonb_build_object('complaint_id', p_complaint_id);
end $$;

create or replace function public.ops_confirm_triage(p_complaint_id uuid, p_bucket text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_note   text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_credit boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_warehouse'), false) then
    raise exception 'Only the warehouse manager confirms a return' using errcode = '42501';
  end if;
  if p_bucket is null or p_bucket not in ('DIRECT_TO_STOCK','REPAIR_TO_STOCK','REPAIR_TO_PROMO','SCRAP') then
    raise exception 'Pick what happens to the item' using errcode = '22023';
  end if;

  perform 1
    from public.complaint_tasks k
    join public.dealer_complaints c on c.id = k.complaint_id
   where k.complaint_id = p_complaint_id and k.duty = 'ops_receiving' and k.kind = 'RECEIVE' and k.status = 'OPEN'
     and c.status = 'PICKED_UP'
     for update of k;
  if not found then
    raise exception 'This return is not waiting for confirmation' using errcode = '22023';
  end if;

  insert into public.complaint_returns (complaint_id, confirmed_bucket, confirmed_note, confirmed_by, confirmed_at)
  values (p_complaint_id, p_bucket, v_note, auth.uid(), now())
  on conflict (complaint_id) do update
    set confirmed_bucket = excluded.confirmed_bucket, confirmed_note = excluded.confirmed_note,
        confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at;

  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind in ('RECEIVE','TRIAGE') and status = 'OPEN';

  update public.dealer_complaints
     set received_at = coalesce(received_at, now()), updated_at = now()
   where id = p_complaint_id;

  -- Before settling: the accounts task is open work, so coordination tasks stay open until it is done.
  v_credit := app.ensure_credit_task(p_complaint_id);
  perform app.settle_complaint_tasks(p_complaint_id);

  return jsonb_build_object('complaint_id', p_complaint_id, 'credit', v_credit);
end $$;

-- ---------------------------------------------------------------------
-- 6. Stage 5: the credit note number, and nothing else about it.
-- ---------------------------------------------------------------------
create or replace function public.ops_record_credit_note(p_complaint_id uuid, p_credit_note_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ref    text := regexp_replace(trim(coalesce(p_credit_note_ref, '')), '\s+', ' ', 'g');
  v_closed boolean;
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_accounts'), false) then
    raise exception 'Only accounts records a credit note' using errcode = '42501';
  end if;
  if v_ref = '' then
    raise exception 'Enter the credit note number' using errcode = '22023';
  end if;
  if char_length(v_ref) > 60 or v_ref !~ '^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$'
     or v_ref ~* '(^|[^a-z])(rs\.?\s+[0-9]|rs\.[0-9]|inr\s*[0-9])' then
    raise exception 'Enter only the credit note number: letters, numbers, / and -, without an amount' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint_id and k.duty = 'ops_accounts' and k.kind = 'ACCOUNTS' and k.status = 'OPEN'
     for update;
  if not found then
    raise exception 'This ticket is not waiting for a credit note' using errcode = '22023';
  end if;

  -- Done before the complaint closes: the 046 trigger cancels whatever is still open on a closed complaint.
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid()
   where complaint_id = p_complaint_id and kind = 'ACCOUNTS' and status = 'OPEN';

  update public.dealer_complaints
     set credit_note_ref = v_ref, updated_at = now()
   where id = p_complaint_id;

  perform app.settle_complaint_tasks(p_complaint_id);

  -- A replacement can still be on its way to the dealer: then the ticket closes with that last task (ops_complete_task).
  update public.dealer_complaints c
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
   where c.id = p_complaint_id and c.status in ('APPROVED','PICKED_UP')
     and not exists (select 1 from public.complaint_tasks t
                      where t.complaint_id = c.id and t.role = 'OWNER' and t.status = 'OPEN');
  v_closed := found;

  return jsonb_build_object('complaint_id', p_complaint_id, 'closed', v_closed);
end $$;

-- 046 body plus: the three tasks above have their own functions, the last task of a decision without a pickup opens the
-- accounts task when credit was asked for, and the last task after a recorded credit note closes the complaint. (047)
create or replace function public.ops_complete_task(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        record;
  v_c      record;
  v_note   text := nullif(left(trim(coalesce(p_note, '')), 500), '');
  v_credit boolean := false;
  v_closed boolean := false;
begin
  select k.complaint_id, k.duty, k.kind, k.role, k.status into v
    from public.complaint_tasks k where k.id = p_id for update;
  if not found or not coalesce(app.is_internal() and app.has_ops_duty(v.duty), false) then
    raise exception 'This task is not one of yours' using errcode = '42501';
  end if;
  if v.role <> 'OWNER' then
    raise exception 'This task is for coordination only. Another team marks the work done.' using errcode = '22023';
  end if;
  if v.status <> 'OPEN' then
    raise exception 'This task is already closed' using errcode = '22023';
  end if;
  if v.kind = 'PICKUP' then
    raise exception 'A pickup is completed by scanning the dealer''s QR code' using errcode = '22023';
  end if;
  if v.kind in ('RECEIVE','TRIAGE') then
    raise exception 'A return is finished when the warehouse manager confirms what happens to the item' using errcode = '22023';
  end if;
  if v.kind = 'ACCOUNTS' then
    raise exception 'Enter the credit note number to finish this' using errcode = '22023';
  end if;
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid(),
         details = case when v_note is null then details else details || jsonb_build_object('note', v_note) end
   where id = p_id;

  if not exists (select 1 from public.complaint_tasks t
                  where t.complaint_id = v.complaint_id and t.role = 'OWNER' and t.status = 'OPEN') then
    select c.decision, c.credit_note_ref into v_c from public.dealer_complaints c where c.id = v.complaint_id;
    if v_c.credit_note_ref is not null then
      update public.dealer_complaints
         set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null
       where id = v.complaint_id and status in ('APPROVED','PICKED_UP');
      v_closed := found;
    elsif v_c.decision in ('REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY') then
      v_credit := app.ensure_credit_task(v.complaint_id);
    end if;
  end if;

  perform app.settle_complaint_tasks(v.complaint_id);
  return jsonb_build_object('id', p_id, 'complaint_id', v.complaint_id, 'status', 'DONE', 'credit', v_credit, 'closed', v_closed);
end $$;

-- ---------------------------------------------------------------------
-- 7. SLA escalation. Claims each overdue return once, however many servers ask at the same moment.
-- ---------------------------------------------------------------------
create or replace function public.ops_claim_overdue_escalations() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items jsonb;
  v_to    jsonb;
begin
  with due as (
    select k.id
      from public.complaint_tasks k
      join public.dealer_complaints c on c.id = k.complaint_id and c.status = 'PICKED_UP'
     where k.kind = 'RECEIVE' and k.status = 'OPEN' and k.escalated_at is null and k.due_at < now()
     order by k.due_at
     limit 50
     for update of k skip locked
  ), claimed as (
    update public.complaint_tasks t
       set escalated_at = now()
      from due
     where t.id = due.id and t.escalated_at is null
    returning t.complaint_id, t.due_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('complaint_id', cl.complaint_id, 'due_at', cl.due_at,
                                               'token_no', c.token_no, 'firm', o.shop_name) order by cl.due_at), '[]'::jsonb)
    into v_items
    from claimed cl
    join public.dealer_complaints c on c.id = cl.complaint_id
    join public.dealer_orgs o on o.id = c.dealer_org_id;

  if v_items = '[]'::jsonb then
    return jsonb_build_object('items', v_items, 'recipient_ids', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(p.id), '[]'::jsonb) into v_to
    from public.profiles p
   where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED'
     and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'ops_warehouse' = 'true'::jsonb;
  if v_to = '[]'::jsonb then
    select coalesce(jsonb_agg(p.id), '[]'::jsonb) into v_to
      from public.profiles p
     where p.role::text = 'super_admin' and p.is_active and p.approval_status = 'APPROVED';
  end if;

  return jsonb_build_object('items', v_items, 'recipient_ids', v_to);
end $$;

-- ---------------------------------------------------------------------
-- 8. Handover voucher. Words and numbers of the delivery only. Null when the ticket has nothing to hand over.
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_voucher_data(p_complaint_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if not coalesce(app.is_internal() and not app.is_digital_marketing()
       and (app.can_approve_dealers()
            or exists (select 1 from public.complaint_tasks t
                        where t.complaint_id = p_complaint_id and t.duty in ('ops_dispatch','ops_service')
                          and app.has_ops_duty(t.duty))), false) then
    raise exception 'You cannot print the handover voucher for this ticket' using errcode = '42501';
  end if;
  select jsonb_build_object(
           'token_no', c.token_no, 'firm', o.shop_name, 'dealer_code', o.dealer_code, 'city', o.city,
           'item', coalesce(p.name, c.product_text), 'sku', p.sku_code, 'qty', 1,
           'decision', c.decision, 'charge', c.charge_mode,
           'driver_name', c.driver_name, 'vehicle_no', c.vehicle_no)
    into v
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.id = p_complaint_id
     and c.status in ('APPROVED','PICKED_UP','CLOSED')
     and c.decision in ('RETURN','REPLACEMENT','REPAIR_SERVICE','SPARE_SUPPLY','SERVICE');
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 9. The staff detail read: 046 body plus received_at and credit_note_ref. (047)
-- ---------------------------------------------------------------------
create or replace function public.get_complaint_internal(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row  jsonb;
  v_org  uuid;
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    return null;
  end if;
  select to_jsonb(t) into v_row from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, c.description, c.voice_path, c.photos,
           c.product_id, c.variant_id, c.product_text, c.dealer_message, c.picked_up_at, c.collector_name,
           c.pickup_photo_path, c.dealer_org_id, o.shop_name as firm, o.dealer_code, o.mobile as firm_mobile,
           pr.full_name as raised_by_name, rp.full_name as registered_by_name, p.name as product_name, p.sku_code as product_sku,
           c.service_mode, c.charge_mode, c.driver_name, c.vehicle_no, c.assigned_at, c.received_at, c.credit_note_ref,
           app.complaint_closable(c.id, c.status, c.decision) as closable,
           (select to_jsonb(i) from (
               select ci.recommendation, ci.notes, ci.photos, ci.created_at, ip.full_name as inspector_name,
                      ci.priority, ci.service_location, ci.estimated_cost
                 from public.complaint_inspections ci
                 left join public.profiles ip on ip.id = ci.inspector_id
                where ci.complaint_id = c.id) i) as inspection,
           (select to_jsonb(d) from (
               select cd.priority, cd.service_location, cd.approved_cost, cd.credit_required, cd.office_note, cd.decided_at,
                      dp.full_name as decided_by_name
                 from public.complaint_decisions cd
                 left join public.profiles dp on dp.id = cd.decided_by
                where cd.complaint_id = c.id) d) as office,
           (select coalesce(jsonb_agg(jsonb_build_object('duty', ct.duty, 'kind', ct.kind, 'role', ct.role, 'status', ct.status)
                                      order by ct.created_at, ct.role, ct.kind), '[]'::jsonb)
              from public.complaint_tasks ct where ct.complaint_id = c.id) as tasks
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.profiles pr on pr.id = c.raised_by
      left join public.profiles rp on rp.id = c.registered_by
      left join public.products p on p.id = c.product_id
     where c.id = p_id
  ) t;
  return v_row;
end $$;

-- ---------------------------------------------------------------------
-- 10. Alerts: the kinds this batch sends.
-- ---------------------------------------------------------------------
alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (
  kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED','COMPLAINT_ASSIGNED','OPS_TASK_NEW',
           'RETURN_PICKED_UP','RETURN_TRIAGE_READY','RETURN_SLA_ESCALATED','CREDIT_NOTE_NEEDED','CREDIT_NOTE_DONE'));
-- <<< 047:schema

-- >>> 047:access
-- Buckets and notes: no policy and no grant for a signed-in role. ops_list_returns is the only read.
alter table public.complaint_returns enable row level security;
revoke all on public.complaint_returns from public, anon, authenticated;
grant select, insert, update, delete on public.complaint_returns to service_role;

-- Only the owner writes the SLA. Restrictive, so no permissive policy added later for another key can open it.
drop policy if exists settings_return_sla_owner_insert on public.app_settings;
create policy settings_return_sla_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'return_sla' or (select app.is_admin()));
drop policy if exists settings_return_sla_owner_update on public.app_settings;
create policy settings_return_sla_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'return_sla' or (select app.is_admin()))
  with check (key <> 'return_sla' or (select app.is_admin()));
drop policy if exists settings_return_sla_owner_delete on public.app_settings;
create policy settings_return_sla_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'return_sla' or (select app.is_admin()));

-- Used only inside the definer functions.
revoke all on function app.return_sla_hours() from public, anon, authenticated;
revoke all on function app.ensure_credit_task(uuid) from public, anon, authenticated;

revoke all on function public.confirm_complaint_pickup(text, text) from public, anon;
grant execute on function public.confirm_complaint_pickup(text, text) to authenticated;
revoke all on function public.ops_list_returns(uuid) from public, anon;
grant execute on function public.ops_list_returns(uuid) to authenticated;
revoke all on function public.ops_recommend_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_recommend_triage(uuid, text, text) to authenticated;
revoke all on function public.ops_confirm_triage(uuid, text, text) from public, anon;
grant execute on function public.ops_confirm_triage(uuid, text, text) to authenticated;
revoke all on function public.ops_record_credit_note(uuid, text) from public, anon;
grant execute on function public.ops_record_credit_note(uuid, text) to authenticated;
revoke all on function public.ops_complete_task(uuid, text) from public, anon;
grant execute on function public.ops_complete_task(uuid, text) to authenticated;
revoke all on function public.get_complaint_voucher_data(uuid) from public, anon;
grant execute on function public.get_complaint_voucher_data(uuid) to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.ops_claim_overdue_escalations() from public, anon, authenticated;
grant execute on function public.ops_claim_overdue_escalations() to service_role;
-- <<< 047:access

-- Check: one row.
select 'migration 047 applied' as status,
       (select count(*) from public.app_settings where key = 'return_sla') as setting_present_expect_1,
       (select count(*) from pg_policies
         where schemaname = 'public' and tablename = 'app_settings' and permissive = 'RESTRICTIVE'
           and policyname like 'settings_return_sla_owner_%') as owner_only_policies_expect_3,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname = 'complaint_returns' and relrowsecurity) as rls_table_expect_1,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'complaint_returns') as returns_policies_expect_0,
       (has_table_privilege('authenticated', 'public.complaint_returns', 'select')
         or has_table_privilege('authenticated', 'public.complaint_returns', 'insert')
         or has_table_privilege('authenticated', 'public.complaint_returns', 'update')
         or has_table_privilege('authenticated', 'public.complaint_returns', 'delete')) as client_touches_returns_expect_false,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_complaints'
           and column_name in ('received_at','credit_note_ref')) as dealer_safe_columns_expect_2,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_complaints'
           and column_name ~ '(price|cost|priority|bucket|triage|escalat|amount)') as dealer_row_internal_columns_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and (p.proname like 'ops\_%' or p.proname = 'get_complaint_voucher_data')
           and (p.prosrc like '%approved_cost%' or p.prosrc like '%estimated_cost%' or p.prosrc like '%office_note%')) as ops_functions_reading_cost_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'confirm_complaint_pickup' and p.prosrc like '%''RECEIVE''%') as pickup_opens_receiving_expect_1,
       has_function_privilege('authenticated', 'public.ops_claim_overdue_escalations()', 'execute') as client_claims_escalations_expect_false,
       has_function_privilege('service_role', 'public.ops_claim_overdue_escalations()', 'execute') as server_claims_escalations_expect_true,
       (has_function_privilege('authenticated', 'app.return_sla_hours()', 'execute')
         or has_function_privilege('authenticated', 'app.ensure_credit_task(uuid)', 'execute')) as client_calls_helpers_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('confirm_complaint_pickup','ops_list_returns','ops_recommend_triage','ops_confirm_triage','ops_record_credit_note',
                             'ops_complete_task','get_complaint_voucher_data','ops_claim_overdue_escalations')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0,
       (select value ->> 'hours' from public.app_settings where key = 'return_sla') as return_sla_hours;
