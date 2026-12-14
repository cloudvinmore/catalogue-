-- =====================================================================
-- INDFURN Smart Catalogue: 040_push_notifications_and_complaint_alerts.sql (2026-12-14)
-- Idempotent. Run after 039, as one query, BEFORE deploying the app that goes with it.
-- Re-running 029 ... 039 does not undo anything here.
--
--   * push_subscriptions: one row per browser that asked for alerts. Each person reads and writes their own rows only.
--   * user_notifications: the in-app inbox. A person reads their own and may only set read_at. Nobody inserts from a
--     browser: rows come from the server (service role) after a complaint action has succeeded.
--   * complaint_push_targets: who to alert about a complaint. Service role only. Returns nothing from an inspection.
--   * list_complaint_queue: the salesperson / approver board, with the dealer's contact name and mobile.
-- 001/002 carry `>>> 040:schema` and `>>> 040:access` verbatim.
-- =====================================================================

-- >>> 040:schema
-- ---------------------------------------------------------------------
-- 1. Browser push subscriptions. The endpoint check keeps the server from ever posting to an address that is not a
--    browser vendor's push service (the value comes from the browser, so it is not trusted).
-- ---------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  user_agent      text,
  device_key_hash text,          -- which browser (029 device cookie, hashed): sign-out and device reset remove its row
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions(profile_id);
alter table public.push_subscriptions drop constraint if exists push_subscriptions_shape_check;
alter table public.push_subscriptions add constraint push_subscriptions_shape_check check (
  char_length(endpoint) <= 1000
  and endpoint ~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
  and p256dh ~ '^[A-Za-z0-9_=-]{80,100}$'
  and auth ~ '^[A-Za-z0-9_=-]{16,32}$'
  and (user_agent is null or char_length(user_agent) <= 300)
  and (device_key_hash is null or char_length(device_key_hash) <= 100)
);

-- ---------------------------------------------------------------------
-- 2. In-app notifications. href is always a path inside the app.
-- ---------------------------------------------------------------------
create table if not exists public.user_notifications (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('COMPLAINT_NEW','COMPLAINT_INSPECTED','COMPLAINT_DECIDED','COMPLAINT_PICKED_UP','DEALER_APPROVED')),
  title       text not null check (char_length(title) <= 200),
  body        text not null check (char_length(body) <= 500),
  href        text not null check (href ~ '^/([a-z0-9]|$)' and char_length(href) <= 300),
  entity_id   uuid,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists user_notifications_unread_idx on public.user_notifications(profile_id, created_at desc) where read_at is null;

-- ---------------------------------------------------------------------
-- 3. A reset or released device stops receiving alerts.
-- ---------------------------------------------------------------------
create or replace function app.forget_push_on_device_revoke() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_subscriptions s
   where s.device_key_hash = new.key_hash
      or (new.kind <> 'shared' and s.profile_id = new.profile_id);
  return new;
end $$;
drop trigger if exists staff_devices_forget_push on public.staff_devices;
create trigger staff_devices_forget_push after update of revoked_at on public.staff_devices
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function app.forget_push_on_device_revoke();

-- ---------------------------------------------------------------------
-- 4. Turn alerts on for this browser. A browser that changes hands moves to the new person: the endpoint is a secret
--    only that browser holds. Never on a shared showroom tablet. At most 10 browsers a person.
-- ---------------------------------------------------------------------
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text, p_device_hash text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not app.session_ok() or not exists (
       select 1 from public.profiles p
        where p.id = v_uid and p.is_active and p.approval_status = 'APPROVED' and not p.must_change_password) then
    raise exception 'Sign-in required' using errcode = '42501';
  end if;
  if p_device_hash is not null and exists (
       select 1 from public.staff_devices d where d.key_hash = p_device_hash and d.kind = 'shared' and d.revoked_at is null) then
    raise exception 'Alerts stay off on a shared showroom tablet' using errcode = '22023';
  end if;

  delete from public.push_subscriptions where endpoint = p_endpoint and profile_id <> v_uid;
  insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth, user_agent, device_key_hash)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300), p_device_hash)
  on conflict (endpoint) do update
    set profile_id = excluded.profile_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, device_key_hash = excluded.device_key_hash, updated_at = now();
  delete from public.push_subscriptions
   where id in (select id from public.push_subscriptions where profile_id = v_uid order by updated_at desc offset 10);
end $$;

-- ---------------------------------------------------------------------
-- 5. Who is told about a complaint. Service role only, after the action has succeeded. Nothing from
--    complaint_inspections is read here, so no notification can carry it.
-- ---------------------------------------------------------------------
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
         and (p.id = v.raised_by or p.role::text = 'dealer_owner')));
end $$;

-- ---------------------------------------------------------------------
-- 6. The salesperson / approver board. Own dealers (salesperson) or all (approvers), and only for people who handle
--    customers. p_scope: 'action' (waiting on someone) | 'all'. p_id narrows it to one complaint.
-- ---------------------------------------------------------------------
create or replace function public.list_complaint_queue(p_scope text, p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if not coalesce(app.is_internal() and app.has_permission('manage_customers'), false) then
    raise exception 'You cannot see complaints' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.token_no, c.status, c.decision, c.created_at, o.shop_name as firm, o.dealer_code,
           o.contact_name, o.mobile as contact_mobile, coalesce(p.name, c.product_text) as item, c.product_id,
           left(c.description, 200) as preview, c.voice_path is not null as has_voice, cardinality(c.photos) as photo_count,
           coalesce(o.salesperson_id = auth.uid(), false) as mine,
           not coalesce(app.is_dealer_salesperson(o.salesperson_id), false) as unassigned
      from public.dealer_complaints c
      join public.dealer_orgs o on o.id = c.dealer_org_id
      left join public.products p on p.id = c.product_id
     where (p_id is null or c.id = p_id)
       and (p_scope <> 'action' or c.status in ('REGISTERED','AWAITING_INSPECTION','INSPECTED'))
       and app.can_work_complaint(c.dealer_org_id)
     order by (c.status = 'CLOSED'), c.created_at desc
     limit 200
  ) t;
  return v_rows;
end $$;
-- <<< 040:schema

-- >>> 040:access
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions for all to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()))
  with check ((select app.session_ok()) and profile_id = (select auth.uid()));

alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public, anon, authenticated;
grant select on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;
grant select, insert, update, delete on public.user_notifications to service_role;

drop policy if exists user_notifications_own_select on public.user_notifications;
create policy user_notifications_own_select on public.user_notifications for select to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()));
drop policy if exists user_notifications_own_update on public.user_notifications;
create policy user_notifications_own_update on public.user_notifications for update to authenticated
  using ((select app.session_ok()) and profile_id = (select auth.uid()))
  with check ((select app.session_ok()) and profile_id = (select auth.uid()));

revoke all on function app.forget_push_on_device_revoke() from public, anon, authenticated;
revoke all on function public.save_push_subscription(text, text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text, text) to authenticated;
revoke all on function public.complaint_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.complaint_push_targets(uuid) to service_role;
revoke all on function public.list_complaint_queue(text, uuid) from public, anon;
grant execute on function public.list_complaint_queue(text, uuid) to authenticated;
-- <<< 040:access

select 'migration 040 applied' as status,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname in ('push_subscriptions','user_notifications') and relrowsecurity) as rls_tables_expect_2,
       has_table_privilege('authenticated', 'public.user_notifications', 'insert')      as client_inserts_notifications_expect_false,
       has_function_privilege('authenticated', 'public.complaint_push_targets(uuid)', 'execute') as client_reads_targets_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('save_push_subscription','complaint_push_targets','list_complaint_queue')
           and has_function_privilege('anon', p.oid, 'execute'))                        as anon_can_call_expect_0;
