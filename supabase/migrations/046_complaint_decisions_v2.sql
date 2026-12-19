-- =====================================================================
-- INDFURN Smart Catalogue — 046_complaint_decisions_v2.sql (Batch C4, 2026-12-16)
-- Idempotent. Run after 045, as one query, BEFORE deploying the app that goes with it.
-- Run again after re-running 033, 036, 040 or 045 (they bring back older versions of what is redefined here).
-- 001 carries `>>> 046:schema` and 002 carries `>>> 046:access`, verbatim.
--
--   * Stage 1: sales_register_complaint(): a salesperson or approver registers a complaint for a dealer firm.
--   * Stage 2: complaint_inspections gains priority, service_location and estimated_cost. Internal only.
--   * Stage 3: office_decide_complaint() takes the six decisions. Internal overrides, approved cost and the credit flag
--     live in complaint_decisions, which no dealer policy can reach. SERVICE and CREDIT_NOTE rows stay readable.
--   * Routing: approval creates complaint_tasks for the Team duties. No price or cost column, and no ops_* function
--     reads approved_cost or estimated_cost.
--   * dealer_complaints only ever gains dealer-safe columns: a dealer reads their own rows whole.
-- =====================================================================

-- >>> 046:schemaa
-- >>> 046:schema
-- ---------------------------------------------------------------------
-- 1. Dealer-safe columns. Everything on this table is readable by the dealer who owns the row.
-- ---------------------------------------------------------------------
alter table public.dealer_complaints add column if not exists registered_by uuid references public.profiles(id) on delete set null;
alter table public.dealer_complaints add column if not exists service_mode  text;
alter table public.dealer_complaints add column if not exists charge_mode   text;
alter table public.dealer_complaints add column if not exists driver_name   text;
alter table public.dealer_complaints add column if not exists vehicle_no    text;
alter table public.dealer_complaints add column if not exists assigned_at   timestamptz;
create index if not exists dealer_complaints_registered_by_idx on public.dealer_complaints(registered_by);

alter table public.dealer_complaints drop constraint if exists dealer_complaints_decision_check;
alter table public.dealer_complaints add constraint dealer_complaints_decision_check check (
  decision is null or decision in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','SERVICE','CREDIT_NOTE'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_service_mode_check;
alter table public.dealer_complaints add constraint dealer_complaints_service_mode_check check (
  service_mode is null or service_mode in ('ON_SITE','OFF_SITE'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_charge_mode_check;
alter table public.dealer_complaints add constraint dealer_complaints_charge_mode_check check (
  charge_mode is null or charge_mode in ('PAID','FOC'));
alter table public.dealer_complaints drop constraint if exists dealer_complaints_driver_check;
alter table public.dealer_complaints add constraint dealer_complaints_driver_check check (
  (driver_name is null or char_length(driver_name) <= 120) and (vehicle_no is null or char_length(vehicle_no) <= 20));

-- ---------------------------------------------------------------------
-- 2. Sales assessment: three more internal-only fields.
-- ---------------------------------------------------------------------
alter table public.complaint_inspections add column if not exists priority         text not null default 'NORMAL';
alter table public.complaint_inspections add column if not exists service_location text;
alter table public.complaint_inspections add column if not exists estimated_cost   numeric(12,2);

alter table public.complaint_inspections drop constraint if exists complaint_inspections_recommendation_check;
alter table public.complaint_inspections add constraint complaint_inspections_recommendation_check check (
  recommendation in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','REJECT','SERVICE','CREDIT_NOTE'));
alter table public.complaint_inspections drop constraint if exists complaint_inspections_assessment_check;
alter table public.complaint_inspections add constraint complaint_inspections_assessment_check check (
  priority in ('HIGH','NORMAL')
  and (service_location is null or service_location in ('DEALER_POINT','CUSTOMER_POINT'))
  and (estimated_cost is null or estimated_cost >= 0));

-- ---------------------------------------------------------------------
-- 3. What the office decided, beyond what the dealer is told. Internal only.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_decisions (
  complaint_id     uuid primary key references public.dealer_complaints(id) on delete cascade,
  priority         text not null default 'NORMAL' check (priority in ('HIGH','NORMAL')),
  service_location text check (service_location is null or service_location in ('DEALER_POINT','CUSTOMER_POINT')),
  approved_cost    numeric(12,2) check (approved_cost is null or approved_cost >= 0),
  credit_required  boolean not null default false,
  office_note      text check (office_note is null or char_length(office_note) <= 1000),
  decided_by       uuid references public.profiles(id) on delete set null,
  decided_at       timestamptz not null default now()
);
create index if not exists complaint_decisions_decided_by_idx on public.complaint_decisions(decided_by);

-- ---------------------------------------------------------------------
-- 4. Work for the Team duties. An OWNER task is done by that duty; a VIEW task is for coordination only and closes by
--    itself once the OWNER tasks are done.
-- ---------------------------------------------------------------------
create table if not exists public.complaint_tasks (
  id           uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.dealer_complaints(id) on delete cascade,
  duty         text not null check (duty in ('ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts')),
  kind         text not null check (kind ~ '^[A-Z_]{2,40}$'),
  role         text not null check (role in ('OWNER','VIEW')),
  status       text not null default 'OPEN' check (status in ('OPEN','DONE','CANCELLED')),
  assignee     uuid references public.profiles(id) on delete set null,
  due_at       timestamptz,
  done_at      timestamptz,
  done_by      uuid references public.profiles(id) on delete set null,
  details      jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  escalated_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (complaint_id, duty, kind)
);
create index if not exists complaint_tasks_open_idx on public.complaint_tasks(duty, created_at) where status = 'OPEN';
create index if not exists complaint_tasks_assignee_idx on public.complaint_tasks(assignee);
create index if not exists complaint_tasks_done_by_idx on public.complaint_tasks(done_by);

create or replace function app.settle_complaint_tasks(p_complaint uuid) returns void
language sql security definer set search_path = '' as $$
  update public.complaint_tasks t
     set status = 'DONE', done_at = now()
   where t.complaint_id = p_complaint and t.role = 'VIEW' and t.status = 'OPEN'
     and not exists (select 1 from public.complaint_tasks o
                      where o.complaint_id = p_complaint and o.role = 'OWNER' and o.status = 'OPEN');
$$;

-- A confirmed pickup finishes the PICKUP task; a closed complaint leaves nothing open.
create or replace function app.complaint_tasks_follow_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'PICKED_UP' then
    update public.complaint_tasks
       set status = 'DONE', done_at = now(), done_by = new.picked_up_by
     where complaint_id = new.id and kind = 'PICKUP' and status = 'OPEN';
    perform app.settle_complaint_tasks(new.id);
  elsif new.status = 'CLOSED' then
    update public.complaint_tasks set status = 'CANCELLED' where complaint_id = new.id and status = 'OPEN';
  end if;
  return new;
end $$;
drop trigger if exists dealer_complaints_tasks_follow on public.dealer_complaints;
create trigger dealer_complaints_tasks_follow after update of status on public.dealer_complaints
  for each row when (old.status is distinct from new.status)
  execute function app.complaint_tasks_follow_status();

-- ---------------------------------------------------------------------
-- 5. Stage 1: register a complaint for a dealer. The row belongs to the firm's owner login, so the dealer sees it like
--    one of their own; registered_by names the colleague who typed it in.
-- ---------------------------------------------------------------------
create or replace function public.sales_list_complaint_firms() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers'), false) then
    raise exception 'You cannot register complaints' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'firm', o.shop_name, 'code', o.dealer_code) order by o.shop_name), '[]'::jsonb)
      from public.dealer_orgs o
     where o.status::text = 'ACTIVE' and app.can_work_complaint(o.id)
       and exists (select 1 from public.profiles p
                    where p.dealer_org_id = o.id and p.role::text = 'dealer_owner' and p.is_active));
end $$;

create or replace function public.sales_register_complaint(
  p_org uuid, p_product_id uuid, p_variant_id uuid, p_product_text text, p_description text, p_voice_path text, p_photos text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_owner  uuid;
  v_brands public.brand_pool[];
  v_year   int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_desc   text := nullif(left(trim(coalesce(p_description, '')), 2000), '');
  v_text   text := nullif(left(trim(coalesce(p_product_text, '')), 200), '');
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
  v_n      int;
  v_no     text;
  v_id     uuid;
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers') and app.can_work_complaint(p_org), false) then
    raise exception 'You cannot register a complaint for this dealer' using errcode = '42501';
  end if;
  select o.allowed_brands into v_brands from public.dealer_orgs o where o.id = p_org and o.status::text = 'ACTIVE';
  if not found then
    raise exception 'This dealer is not active' using errcode = '22023';
  end if;
  select p.id into v_owner from public.profiles p
   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.is_active
   order by p.created_at limit 1;
  if v_owner is null then
    raise exception 'This dealer has no active login yet' using errcode = '22023';
  end if;
  if v_desc is null and p_voice_path is null then
    raise exception 'Describe the problem in words or record a voice note' using errcode = '22023';
  end if;
  if p_product_id is null and v_text is null then
    raise exception 'Pick the product or type its name' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  if p_voice_path is not null and p_voice_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.(m4a|webm)$') then
    raise exception 'The voice note is not valid' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^complaints/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from public.dealer_complaints
       where dealer_org_id = p_org and created_at > now() - interval '1 day') >= 20 then
    raise exception 'This dealer already has 20 complaints today' using errcode = '22023';
  end if;

  if p_product_id is not null then
    if not exists (select 1 from public.products pr
                    where pr.id = p_product_id and pr.is_active and pr.publish_status::text = 'PUBLISHED'
                      and pr.brand = any (v_brands)) then
      raise exception 'That product is not in this dealer''s catalogue. Type its name instead.' using errcode = '22023';
    end if;
    if p_variant_id is not null and not exists (
         select 1 from public.product_variants v where v.id = p_variant_id and v.product_id = p_product_id) then
      raise exception 'That colour does not belong to the product' using errcode = '22023';
    end if;
  elsif p_variant_id is not null then
    raise exception 'Pick the product first' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('CMP', v_year);
  v_no := 'CMP-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.dealer_complaints (token_no, dealer_org_id, raised_by, registered_by, product_id, variant_id, product_text,
                                        description, voice_path, photos)
  values (v_no, p_org, v_owner, v_uid, p_product_id, p_variant_id, v_text, v_desc, p_voice_path, v_photos)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'token_no', v_no);
end $$;

-- ---------------------------------------------------------------------
-- 6. Stage 2: the assessment. The new parameters have defaults, so a four-argument call still works (the four-argument
--    function itself is dropped in 046:access).
-- ---------------------------------------------------------------------
create or replace function public.sales_submit_inspection(
  p_id uuid, p_recommendation text, p_notes text, p_photos text[],
  p_priority text default 'NORMAL', p_service_location text default null, p_estimated_cost numeric default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org    uuid;
  v_uid    uuid := auth.uid();
  v_photos text[] := coalesce(p_photos, '{}');
  v_path   text;
begin
  select c.dealer_org_id into v_org from public.dealer_complaints c where c.id = p_id;
  if v_org is null or not app.can_work_complaint(v_org) then
    raise exception 'You cannot work this complaint' using errcode = '42501';
  end if;
  if p_recommendation is null or p_recommendation not in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY','REJECT') then
    raise exception 'Pick a recommendation' using errcode = '22023';
  end if;
  if coalesce(p_priority, 'NORMAL') not in ('HIGH','NORMAL') then
    raise exception 'Pick a priority' using errcode = '22023';
  end if;
  if p_service_location is not null and p_service_location not in ('DEALER_POINT','CUSTOMER_POINT') then
    raise exception 'Pick where the service happens' using errcode = '22023';
  end if;
  if p_estimated_cost is not null and (p_estimated_cost < 0 or p_estimated_cost > 99999999) then
    raise exception 'Check the estimated cost' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Attach up to 3 photos' using errcode = '22023';
  end if;
  foreach v_path in array v_photos loop
    if v_path !~ ('^inspections/' || v_uid::text || '/[0-9a-f-]{36}\.webp$') then
      raise exception 'A photo is not valid' using errcode = '22023';
    end if;
  end loop;

  update public.dealer_complaints
     set status = 'INSPECTED', updated_at = now(), acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and status in ('REGISTERED','AWAITING_INSPECTION');
  if not found then
    raise exception 'This complaint was already inspected' using errcode = '22023';
  end if;

  insert into public.complaint_inspections (complaint_id, inspector_id, recommendation, notes, photos,
                                            priority, service_location, estimated_cost)
  values (p_id, v_uid, p_recommendation, nullif(left(trim(coalesce(p_notes, '')), 2000), ''), v_photos,
          coalesce(p_priority, 'NORMAL'), p_service_location, p_estimated_cost)
  on conflict (complaint_id) do update
    set inspector_id = excluded.inspector_id, recommendation = excluded.recommendation,
        notes = excluded.notes, photos = excluded.photos, priority = excluded.priority,
        service_location = excluded.service_location, estimated_cost = excluded.estimated_cost;

  return jsonb_build_object('id', p_id, 'status', 'INSPECTED');
end $$;

-- ---------------------------------------------------------------------
-- 7. Stage 3: the office decision, its internal record and the tasks it creates, in one transaction.
--    Only RETURN and REPLACEMENT mint a pickup token.
-- ---------------------------------------------------------------------
create or replace function public.office_decide_complaint(
  p_id uuid, p_outcome text, p_decision text, p_message text,
  p_service_mode text default null, p_charge_mode text default null,
  p_priority text default null, p_service_location text default null,
  p_approved_cost numeric default null, p_credit_required boolean default null, p_office_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_msg     text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_token   text;
  v_mode    text;
  v_charge  text;
  v_insp    record;
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can decide' using errcode = '42501';
  end if;
  if p_priority is not null and p_priority not in ('HIGH','NORMAL') then
    raise exception 'Pick a priority' using errcode = '22023';
  end if;
  if p_service_location is not null and p_service_location not in ('DEALER_POINT','CUSTOMER_POINT') then
    raise exception 'Pick where the service happens' using errcode = '22023';
  end if;
  if p_approved_cost is not null and (p_approved_cost < 0 or p_approved_cost > 99999999) then
    raise exception 'Check the approved cost' using errcode = '22023';
  end if;

  if p_outcome = 'REJECT' then
    update public.dealer_complaints
       set status = 'REJECTED', decision = null, dealer_message = v_msg, pickup_token = null,
           service_mode = null, charge_mode = null, decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  elsif p_outcome = 'APPROVE' then
    if p_decision is null or p_decision not in ('RETURN','REPLACEMENT','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY') then
      raise exception 'Pick a decision' using errcode = '22023';
    end if;
    if p_decision = 'REPAIR_SERVICE' then
      if p_service_mode is null or p_service_mode not in ('ON_SITE','OFF_SITE') then
        raise exception 'Pick on site or off site' using errcode = '22023';
      end if;
      v_mode := p_service_mode;
    end if;
    if p_decision in ('REPAIR_SERVICE','SPARE_SUPPLY') then
      if p_charge_mode is null or p_charge_mode not in ('PAID','FOC') then
        raise exception 'Pick paid or free of charge' using errcode = '22023';
      end if;
      v_charge := p_charge_mode;
    end if;
    if p_decision in ('RETURN','REPLACEMENT') then
      v_token := substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48);
    end if;
    update public.dealer_complaints
       set status = 'APPROVED', decision = p_decision, dealer_message = v_msg, pickup_token = v_token,
           service_mode = v_mode, charge_mode = v_charge, decided_at = now(), updated_at = now()
     where id = p_id and status = 'INSPECTED';
  else
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  if not found then
    raise exception 'Only an inspected complaint can be decided' using errcode = '22023';
  end if;

  select ci.priority, ci.service_location into v_insp from public.complaint_inspections ci where ci.complaint_id = p_id;

  insert into public.complaint_decisions (complaint_id, priority, service_location, approved_cost, credit_required, office_note, decided_by)
  values (p_id, coalesce(p_priority, v_insp.priority, 'NORMAL'), coalesce(p_service_location, v_insp.service_location),
          case when p_outcome = 'APPROVE' then p_approved_cost end,
          p_outcome = 'APPROVE' and coalesce(p_credit_required, p_decision = 'RETURN'),
          nullif(left(trim(coalesce(p_office_note, '')), 1000), ''), auth.uid())
  on conflict (complaint_id) do update
    set priority = excluded.priority, service_location = excluded.service_location, approved_cost = excluded.approved_cost,
        credit_required = excluded.credit_required, office_note = excluded.office_note,
        decided_by = excluded.decided_by, decided_at = now();

  if p_outcome = 'APPROVE' then
    insert into public.complaint_tasks (complaint_id, duty, kind, role)
    select p_id, t.duty, t.kind, t.role
      from (values
        ('RETURN',             'ops_dispatch',  'PICKUP',               'OWNER'),
        ('RETURN',             'ops_warehouse', 'COORDINATE',           'VIEW'),
        ('REPLACEMENT',        'ops_dispatch',  'PICKUP',               'OWNER'),
        ('REPLACEMENT',        'ops_dispatch',  'REPLACEMENT_DELIVERY', 'OWNER'),
        ('REPLACEMENT',        'ops_warehouse', 'COORDINATE',           'VIEW'),
        ('REPAIR_SERVICE',     'ops_service',   'REPAIR',               'OWNER'),
        ('REPAIR_SERVICE',     'ops_dispatch',  'COORDINATE',           'VIEW'),
        ('TECHNICAL_GUIDANCE', 'ops_service',   'GUIDANCE',             'OWNER'),
        ('SPARE_SUPPLY',       'ops_dispatch',  'SPARE_DELIVERY',       'OWNER'),
        ('SPARE_SUPPLY',       'ops_service',   'PART_ID',              'OWNER')
      ) as t(decision, duty, kind, role)
     where t.decision = p_decision
    on conflict (complaint_id, duty, kind) do nothing;
  end if;

  return jsonb_build_object('id', p_id, 'status', case when p_outcome = 'REJECT' then 'REJECTED' else 'APPROVED' end);
end $$;

-- A complaint closes once it was rejected, or once no OWNER task is still open and nothing is waiting to be picked up.
create or replace function app.complaint_closable(p_id uuid, p_status text, p_decision text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_status = 'REJECTED'
    or ((p_status = 'PICKED_UP'
         or (p_status = 'APPROVED' and p_decision in ('CREDIT_NOTE','REPAIR_SERVICE','TECHNICAL_GUIDANCE','SPARE_SUPPLY')))
        and not exists (select 1 from public.complaint_tasks t
                         where t.complaint_id = p_id and t.role = 'OWNER' and t.status = 'OPEN')),
    false)
$$;

create or replace function public.office_close_complaint(p_id uuid, p_message text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'Only the owner or a dealer approver can close' using errcode = '42501';
  end if;
  update public.dealer_complaints
     set status = 'CLOSED', closed_at = now(), updated_at = now(), pickup_token = null,
         dealer_message = coalesce(nullif(left(trim(coalesce(p_message, '')), 500), ''), dealer_message)
   where id = p_id and app.complaint_closable(id, status, decision);
  if not found then
    raise exception 'This complaint cannot be closed yet' using errcode = '22023';
  end if;
  return jsonb_build_object('id', p_id, 'status', 'CLOSED');
end $$;

create or replace function public.get_complaint_counts() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
begin
  if not coalesce(app.is_internal(), false) then
    return jsonb_build_object('to_inspect', 0, 'to_decide', 0, 'to_close', 0);
  end if;
  return jsonb_build_object(
    'to_inspect', (select count(*) from public.dealer_complaints c
                    where c.status in ('REGISTERED','AWAITING_INSPECTION') and app.can_work_complaint(c.dealer_org_id)),
    'to_decide', case when v_approver then (select count(*) from public.dealer_complaints c where c.status = 'INSPECTED') else 0 end,
    'to_close', case when v_approver then (select count(*) from public.dealer_complaints c
                    where c.status in ('REJECTED','PICKED_UP','APPROVED') and app.complaint_closable(c.id, c.status, c.decision)) else 0 end);
end $$;

-- The staff detail read: 033's, plus the assessment, the office record and the tasks. can_work_complaint only.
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
           c.service_mode, c.charge_mode, c.driver_name, c.vehicle_no, c.assigned_at,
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
-- 8. The Team's side. No price, no cost, no inspection notes, no pickup token in or out.
-- ---------------------------------------------------------------------
create or replace function public.ops_list_tasks(p_duty text default null, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_approver boolean := coalesce(app.can_approve_dealers(), false);
  v_duties   text[];
begin
  if not coalesce(app.is_internal(), false) then
    raise exception 'Staff sign-in required' using errcode = '42501';
  end if;
  select coalesce(array_agg(d), '{}') into v_duties
    from unnest(array['ops_dispatch','ops_receiving','ops_warehouse','ops_service','ops_accounts']) d
   where v_approver or app.has_ops_duty(d);
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by (t.status <> 'OPEN'), (t.priority <> 'HIGH'), t.created_at), '[]'::jsonb) from (
      select k.id, k.complaint_id, k.duty, k.kind, k.role, k.status, k.created_at, k.due_at, k.done_at,
             k.details ->> 'note' as note, dp.full_name as done_by_name,
             c.token_no, c.status as complaint_status, c.decision, c.service_mode, c.charge_mode,
             c.driver_name, c.vehicle_no, c.assigned_at, c.description,
             coalesce(p.name, c.product_text) as item,
             o.shop_name as firm, o.dealer_code, o.contact_name, o.mobile as contact_mobile, o.city, o.address,
             coalesce(cd.priority, 'NORMAL') as priority, cd.service_location
        from public.complaint_tasks k
        join public.dealer_complaints c on c.id = k.complaint_id
        join public.dealer_orgs o on o.id = c.dealer_org_id
        left join public.products p on p.id = c.product_id
        left join public.complaint_decisions cd on cd.complaint_id = c.id
        left join public.profiles dp on dp.id = k.done_by
       where k.duty = any (v_duties)
         and (p_duty is null or k.duty = p_duty)
         and case when p_id is null then k.status = 'OPEN' else k.id = p_id end
       order by k.created_at
       limit 300
    ) t);
end $$;

create or replace function public.ops_complete_task(p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v    record;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 500), '');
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
  update public.complaint_tasks
     set status = 'DONE', done_at = now(), done_by = auth.uid(),
         details = case when v_note is null then details else details || jsonb_build_object('note', v_note) end
   where id = p_id;
  perform app.settle_complaint_tasks(v.complaint_id);
  return jsonb_build_object('id', p_id, 'complaint_id', v.complaint_id, 'status', 'DONE');
end $$;

create or replace function public.ops_list_drivers() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
      from public.profiles p
     where p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED');
end $$;

-- Driver and vehicle for a complaint that has open dispatch work of its own. A coordination (VIEW) task is not enough.
create or replace function public.ops_assign_pickup(p_complaint uuid, p_driver_id uuid, p_driver_name text, p_vehicle_no text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := nullif(left(trim(coalesce(p_driver_name, '')), 120), '');
  v_vehicle text := nullif(left(upper(trim(coalesce(p_vehicle_no, ''))), 20), '');
begin
  if not coalesce(app.is_internal() and app.has_ops_duty('ops_dispatch'), false) then
    raise exception 'Only dispatch assigns drivers' using errcode = '42501';
  end if;
  if p_driver_id is not null then
    select p.full_name into v_name from public.profiles p
     where p.id = p_driver_id and p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED';
    if not found then
      raise exception 'Pick a driver from the list' using errcode = '22023';
    end if;
  end if;
  if v_name is null then
    raise exception 'Enter the driver''s name' using errcode = '22023';
  end if;
  if v_vehicle is null then
    raise exception 'Enter the vehicle number' using errcode = '22023';
  end if;

  perform 1 from public.complaint_tasks k
   where k.complaint_id = p_complaint and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.status = 'OPEN'
   for update;
  if not found then
    raise exception 'This complaint has no open dispatch task' using errcode = '22023';
  end if;
  update public.dealer_complaints
     set driver_name = v_name, vehicle_no = v_vehicle, assigned_at = now(), updated_at = now()
   where id = p_complaint;
  update public.complaint_tasks
     set assignee = p_driver_id
   where complaint_id = p_complaint and duty = 'ops_dispatch' and role = 'OWNER' and status = 'OPEN';
  return jsonb_build_object('id', p_complaint, 'driver_id', p_driver_id);
end $$;

-- ---------------------------------------------------------------------
-- 9. Alerts: two more kinds, and the duty holders in the targets. Service role only. Nothing from complaint_inspections
--    or complaint_decisions is read here, so no notification can carry it.
-- ---------------------------------------------------------------------
alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (
  kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED','COMPLAINT_ASSIGNED','OPS_TASK_NEW'));

create or replace function public.complaint_push_targets(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  select c.token_no, c.status, c.decision, c.raised_by, c.dealer_org_id, o.shop_name, o.status as org_status,
         o.salesperson_id, coalesce(p.name, c.product_text) as item
    into v
    from public.dealer_complaints c
    join public.dealer_orgs o on o.id = c.dealer_org_id
    left join public.products p on p.id = c.product_id
   where c.id = p_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'token_no', v.token_no, 'firm', v.shop_name, 'item', v.item, 'status', v.status, 'decision', v.decision,
    -- the firm's salesperson, only while they are still allowed to work customers (never marketing, warehouse, driver)
    'salesperson_id', case when app.is_dealer_salesperson(v.salesperson_id) then v.salesperson_id end,
    'approver_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where p.is_active and p.approval_status = 'APPROVED'
         and (p.role::text = 'super_admin'
              or (p.role::text = 'manager'
                  and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_customers' = 'true'::jsonb))),
    'dealer_ids', (
      select coalesce(jsonb_agg(p.id), '[]'::jsonb) from public.profiles p
       where v.org_status = 'ACTIVE' and p.dealer_org_id = v.dealer_org_id
         and p.is_active and p.approval_status = 'APPROVED' and not p.dealer_blocked
         and p.role::text in ('dealer_owner','dealer_staff')
         and (p.id = v.raised_by or p.role::text = 'dealer_owner')),
    -- Team people holding a duty that has an open task on this complaint, per duty.
    'duty_ids', (
      select coalesce(jsonb_object_agg(d.duty, d.ids), '{}'::jsonb) from (
        select k.duty, jsonb_agg(distinct p.id) as ids
          from public.complaint_tasks k
          join public.profiles p
            on p.role::text = 'ops_staff' and p.is_active and p.approval_status = 'APPROVED'
           and app.effective_permissions(p.role::text, p.department, p.permissions) -> k.duty = 'true'::jsonb
         where k.complaint_id = p_id and k.status = 'OPEN'
         group by k.duty) d),
    'driver_id', (
      select k.assignee from public.complaint_tasks k
       where k.complaint_id = p_id and k.duty = 'ops_dispatch' and k.role = 'OWNER' and k.assignee is not null
       order by (k.status = 'OPEN') desc limit 1));
end $$;
-- <<< 046:schema

-- >>> 046:access
-- The older signatures go: the earlier part of 002 still grants on them, and beside the new ones a call would be ambiguous.
drop function if exists public.sales_submit_inspection(uuid, text, text, text[]);
drop function if exists public.office_decide_complaint(uuid, text, text, text);

-- Internal only: a dealer has no policy that matches, so no route to the office record.
alter table public.complaint_decisions enable row level security;
revoke all on public.complaint_decisions from public, anon, authenticated;
grant select on public.complaint_decisions to authenticated;
grant select, insert, update, delete on public.complaint_decisions to service_role;

drop policy if exists complaint_decisions_internal_select on public.complaint_decisions;
create policy complaint_decisions_internal_select on public.complaint_decisions for select to authenticated using (
  (select app.session_ok()) and (select app.is_internal())
  and exists (select 1 from public.dealer_complaints c
               where c.id = complaint_decisions.complaint_id and app.can_work_complaint(c.dealer_org_id))
);

-- Tasks: the duty's own holders, and approvers. Every write is an RPC.
alter table public.complaint_tasks enable row level security;
revoke all on public.complaint_tasks from public, anon, authenticated;
grant select on public.complaint_tasks to authenticated;
grant select, insert, update, delete on public.complaint_tasks to service_role;

drop policy if exists complaint_tasks_select on public.complaint_tasks;
create policy complaint_tasks_select on public.complaint_tasks for select to authenticated using (
  (select app.session_ok()) and (select app.is_internal())
  and (app.has_ops_duty(duty) or (select app.can_approve_dealers()))
);

-- A colleague registering a complaint for a dealer uploads its photos and voice note into their own folder.
drop policy if exists "complaint media: staff complaint insert" on storage.objects;
create policy "complaint media: staff complaint insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'complaint-media' and (select app.can_manage_customers())
    and (storage.foldername(name))[1] = 'complaints'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

revoke all on function app.settle_complaint_tasks(uuid) from public, anon, authenticated;
revoke all on function app.complaint_tasks_follow_status() from public, anon, authenticated;
revoke all on function app.complaint_closable(uuid, text, text) from public, anon, authenticated;

revoke all on function public.sales_list_complaint_firms() from public, anon;
grant execute on function public.sales_list_complaint_firms() to authenticated;
revoke all on function public.sales_register_complaint(uuid, uuid, uuid, text, text, text, text[]) from public, anon;
grant execute on function public.sales_register_complaint(uuid, uuid, uuid, text, text, text, text[]) to authenticated;
revoke all on function public.sales_submit_inspection(uuid, text, text, text[], text, text, numeric) from public, anon;
grant execute on function public.sales_submit_inspection(uuid, text, text, text[], text, text, numeric) to authenticated;
revoke all on function public.office_decide_complaint(uuid, text, text, text, text, text, text, text, numeric, boolean, text) from public, anon;
grant execute on function public.office_decide_complaint(uuid, text, text, text, text, text, text, text, numeric, boolean, text) to authenticated;
revoke all on function public.office_close_complaint(uuid, text) from public, anon;
grant execute on function public.office_close_complaint(uuid, text) to authenticated;
revoke all on function public.get_complaint_counts() from public, anon;
grant execute on function public.get_complaint_counts() to authenticated;
revoke all on function public.get_complaint_internal(uuid) from public, anon;
grant execute on function public.get_complaint_internal(uuid) to authenticated;
revoke all on function public.ops_list_tasks(text, uuid) from public, anon;
grant execute on function public.ops_list_tasks(text, uuid) to authenticated;
revoke all on function public.ops_complete_task(uuid, text) from public, anon;
grant execute on function public.ops_complete_task(uuid, text) to authenticated;
revoke all on function public.ops_list_drivers() from public, anon;
grant execute on function public.ops_list_drivers() to authenticated;
revoke all on function public.ops_assign_pickup(uuid, uuid, text, text) from public, anon;
grant execute on function public.ops_assign_pickup(uuid, uuid, text, text) to authenticated;
revoke all on function public.complaint_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.complaint_push_targets(uuid) to service_role;
-- <<< 046:access

-- Check: one row.
select 'migration 046 applied' as status,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname in ('complaint_decisions','complaint_tasks') and relrowsecurity) as rls_tables_expect_2,
       (has_table_privilege('authenticated', 'public.complaint_decisions', 'insert')
         or has_table_privilege('authenticated', 'public.complaint_decisions', 'update')
         or has_table_privilege('authenticated', 'public.complaint_decisions', 'delete')
         or has_table_privilege('authenticated', 'public.complaint_tasks', 'insert')
         or has_table_privilege('authenticated', 'public.complaint_tasks', 'update')
         or has_table_privilege('authenticated', 'public.complaint_tasks', 'delete')) as direct_writes_expect_false,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'complaint_decisions') as decision_policies_expect_1,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'complaint_inspections') as inspection_policies_expect_1,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'complaint_tasks' and column_name ~ '(price|cost|mrp|amount)') as task_price_columns_expect_0,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'dealer_complaints' and column_name ~ '(price|cost|priority)') as dealer_row_internal_columns_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname like 'ops\_%'
           and (p.prosrc like '%approved_cost%' or p.prosrc like '%estimated_cost%')) as ops_functions_reading_cost_expect_0,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('sales_submit_inspection','office_decide_complaint')) as one_signature_each_expect_2,
       (select count(*) from pg_policies where schemaname = 'storage' and policyname = 'complaint media: staff complaint insert') as staff_upload_policy_expect_1,
       has_function_privilege('authenticated', 'public.complaint_push_targets(uuid)', 'execute') as client_reads_targets_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('sales_list_complaint_firms','sales_register_complaint','sales_submit_inspection','office_decide_complaint',
                             'office_close_complaint','get_complaint_counts','get_complaint_internal','complaint_push_targets',
                             'ops_list_tasks','ops_complete_task','ops_list_drivers','ops_assign_pickup')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_call_expect_0;
