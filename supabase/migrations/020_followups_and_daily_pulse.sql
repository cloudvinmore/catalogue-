-- =====================================================================
-- INDFURN Smart Catalogue — 020_followups_and_daily_pulse.sql
-- Idempotent. Run after 019, as one query. 001/002 carry `>>> 020:schema` and `>>> 020:access` verbatim.
--   * public.customer_followups + strict RLS (Sales: own rows; Managers: direct team; Owner: all;
--     Warehouse / Production / Digital Marketing / Security: zero access).
--   * public.get_daily_pulse() SECURITY DEFINER RPC (Owner: all; Managers: own + direct team;
--     zero rupee figures unless caller holds view_mrp; idle drafts only with create_orders).
-- =====================================================================

-- >>> 020:schema
create table if not exists public.customer_followups (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers(id) on delete cascade,
  visit_id     uuid references public.customer_visits(id) on delete set null,
  assigned_to  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  due_date     date not null,
  note         text check (note is null or char_length(note) <= 500),
  status       text not null default 'OPEN' check (status in ('OPEN', 'DONE', 'DISMISSED')),
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists customer_followups_due_idx on public.customer_followups (assigned_to, status, due_date);
create index if not exists customer_followups_customer_idx on public.customer_followups (customer_id, created_at desc);

-- Access predicate for customer follow-ups:
-- Owner: all; Managers (with manage_customers): self + direct reports; Sales: self only;
-- Warehouse / Production / Graphics / Security / Dealers: false (zero access).
create or replace function app.can_access_followup(p_assigned_to uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and (
       app.is_admin()
       or (
         app.can_manage_customers()
         and (
           p_assigned_to = auth.uid()
           or (
             app.is_manager()
             and exists (
               select 1 from public.profiles t
                where t.id = p_assigned_to and t.manager_id = auth.uid()
             )
           )
         )
       )
     )
$$;

create or replace function app.guard_followup_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_svc boolean := v_uid is null or coalesce(auth.role(), '') = 'service_role';
begin
  if new.note is not null then
    new.note := nullif(btrim(left(new.note, 500)), '');
  end if;

  if tg_op = 'INSERT' then
    if not v_svc then
      new.created_by := v_uid;
      if not app.is_admin() and not app.is_manager() then
        new.assigned_to := v_uid;
      end if;
    end if;
    if new.assigned_to is null then
      new.assigned_to := coalesce(new.created_by, v_uid);
    end if;
  else
    if new.customer_id is distinct from old.customer_id
       or new.visit_id is distinct from old.visit_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'Customer and creation details of a follow-up cannot be changed' using errcode = '42501';
    end if;
    if not v_svc and new.assigned_to is distinct from old.assigned_to and not app.is_admin() and not app.is_manager() then
      raise exception 'Only managers or the owner may reassign a follow-up' using errcode = '42501';
    end if;
  end if;

  if new.status = 'OPEN' then
    new.completed_at := null;
  elsif new.completed_at is null then
    new.completed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists customer_followups_guard_write on public.customer_followups;
create trigger customer_followups_guard_write before insert or update on public.customer_followups
  for each row execute function app.guard_followup_write();

-- Daily Pulse for Owner (all) and Managers (own + direct team).
-- Zero rupee figures unless caller holds view_mrp; idle drafts only with create_orders.
create or replace function public.get_daily_pulse() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid           uuid := auth.uid();
  v_admin         boolean := coalesce(app.is_admin(), false);
  v_manager       boolean := coalesce(app.is_manager(), false);
  v_can_cust      boolean := v_admin or coalesce(app.can_manage_customers(), false);
  v_can_mrp       boolean := v_admin or coalesce(app.has_permission('view_mrp'), false);
  v_can_orders    boolean := v_admin or coalesce(app.has_permission('create_orders'), false);
  v_today_date    date := (timezone('Asia/Kolkata', now()))::date;
  v_today_start   timestamptz := v_today_date::timestamp at time zone 'Asia/Kolkata';
  v_today_end     timestamptz := v_today_start + interval '1 day';
  v_week_start    timestamptz := (date_trunc('week', timezone('Asia/Kolkata', now()))::timestamp at time zone 'Asia/Kolkata');
  v_visits_total  int := 0;
  v_showroom      int := 0;
  v_phone         int := 0;
  v_expo          int := 0;
  v_field         int := 0;
  v_conv_count    int := 0;
  v_conv_total    numeric := 0;
  v_conv_json     jsonb;
  v_idle          jsonb := '[]'::jsonb;
  v_top           jsonb := '[]'::jsonb;
begin
  if v_uid is null or not (v_admin or v_manager) then
    return jsonb_build_object(
      'allowed', false,
      'scope', 'none',
      'visitsToday', jsonb_build_object('total', 0, 'showroom', 0, 'phone', 0, 'expo', 0, 'field', 0),
      'conversionsWeek', jsonb_build_object('count', 0),
      'idleDrafts', '[]'::jsonb,
      'topProducts', '[]'::jsonb
    );
  end if;

  if v_can_cust then
    select count(*)::int,
           count(*) filter (where cv.channel::text = 'SHOWROOM')::int,
           count(*) filter (where cv.channel::text = 'PHONE')::int,
           count(*) filter (where cv.channel::text = 'EXPO')::int,
           count(*) filter (where cv.channel::text = 'FIELD')::int
      into v_visits_total, v_showroom, v_phone, v_expo, v_field
      from public.customer_visits cv
     where cv.visited_at >= v_today_start
       and cv.visited_at < v_today_end
       and (
         v_admin
         or exists (
           select 1 from public.profiles t
            where t.id = cv.handled_by and (t.id = v_uid or t.manager_id = v_uid)
         )
       );
  end if;

  if v_can_orders or v_can_mrp or v_can_cust then
    select count(*)::int,
           coalesce(sum(o.grand_total), 0)
      into v_conv_count, v_conv_total
      from public.orders_quotes o
     where o.locked_at >= v_week_start
       and app.is_locked_status(o.status)
       and o.status::text <> 'CANCELLED'
       and (
         v_admin
         or exists (
           select 1 from public.profiles t
            where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
         )
       );
  end if;
  v_conv_json := jsonb_build_object('count', v_conv_count);
  if v_can_mrp then
    v_conv_json := v_conv_json || jsonb_build_object('totalAmount', round(v_conv_total, 2));
  end if;

  if v_can_orders then
    select coalesce(jsonb_agg(sub.row_obj order by sub.updated_at asc), '[]'::jsonb)
      into v_idle
      from (
        select o.updated_at,
               jsonb_build_object(
                 'id', o.id,
                 'customerId', o.customer_id,
                 'customerName', coalesce(nullif(c.business_name, ''), c.full_name),
                 'whatsappNumber', coalesce(c.whatsapp_number, c.mobile_number),
                 'daysIdle', greatest(3, floor(extract(epoch from (now() - o.updated_at)) / 86400)::int),
                 'updatedAt', o.updated_at
               ) as row_obj
          from public.orders_quotes o
          join public.customers c on c.id = o.customer_id
         where o.status::text = 'DRAFT'
           and o.updated_at < now() - interval '3 days'
           and (
             v_admin
             or exists (
               select 1 from public.profiles t
                where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
             )
           )
         order by o.updated_at asc
         limit 5
      ) sub;
  end if;

  if v_can_cust or v_can_orders or v_can_mrp then
    with quoted as (
      select oi.product_id, count(*)::int as quote_hits
        from public.order_items oi
        join public.orders_quotes o on o.id = oi.order_id
       where oi.product_id is not null
         and o.created_at >= v_week_start
         and o.status::text <> 'CANCELLED'
         and (
           v_admin
           or exists (
             select 1 from public.profiles t
              where t.id = o.created_by and (t.id = v_uid or t.manager_id = v_uid)
           )
         )
       group by oi.product_id
    ),
    visited as (
      select pid as product_id, count(*)::int as visit_hits
        from public.customer_visits cv
        cross join lateral unnest(cv.interested_product_ids) as pid
       where cv.visited_at >= v_week_start
         and (
           v_admin
           or exists (
             select 1 from public.profiles t
              where t.id = cv.handled_by and (t.id = v_uid or t.manager_id = v_uid)
           )
         )
       group by pid
    ),
    combined as (
      select coalesce(q.product_id, v.product_id) as product_id,
             coalesce(q.quote_hits, 0) as quote_hits,
             coalesce(v.visit_hits, 0) as visit_hits,
             (coalesce(q.quote_hits, 0) * 2 + coalesce(v.visit_hits, 0)) as score
        from quoted q
        full join visited v on v.product_id = q.product_id
    )
    select coalesce(jsonb_agg(sub.prod_obj order by sub.score desc, sub.quote_hits desc, sub.name asc), '[]'::jsonb)
      into v_top
      from (
        select c.score, c.quote_hits, p.name,
               jsonb_build_object(
                 'id', p.id,
                 'skuCode', p.sku_code,
                 'name', p.name,
                 'brand', p.brand,
                 'quoteHits', c.quote_hits,
                 'visitHits', c.visit_hits
               ) as prod_obj
          from combined c
          join public.products p on p.id = c.product_id
         where p.is_active = true
           and p.publish_status = 'PUBLISHED'
         order by c.score desc, c.quote_hits desc, p.name asc
         limit 5
      ) sub;
  end if;

  return jsonb_build_object(
    'allowed', true,
    'scope', case when v_admin then 'all' else 'team' end,
    'visitsToday', jsonb_build_object('total', v_visits_total, 'showroom', v_showroom, 'phone', v_phone, 'expo', v_expo, 'field', v_field),
    'conversionsWeek', v_conv_json,
    'idleDrafts', v_idle,
    'topProducts', v_top
  );
end $$;
-- <<< 020:schema

-- >>> 020:access
alter table public.customer_followups enable row level security;
revoke all on public.customer_followups from public, anon;
grant select, insert, update, delete on public.customer_followups to authenticated, service_role;

drop policy if exists followups_select on public.customer_followups;
create policy followups_select on public.customer_followups for select to authenticated
  using ((select app.can_access_followup(assigned_to)));

drop policy if exists followups_insert on public.customer_followups;
create policy followups_insert on public.customer_followups for insert to authenticated
  with check ((select app.can_access_followup(assigned_to)) and (created_by is null or created_by = (select auth.uid())));

drop policy if exists followups_update on public.customer_followups;
create policy followups_update on public.customer_followups for update to authenticated
  using ((select app.can_access_followup(assigned_to)))
  with check ((select app.can_access_followup(assigned_to)));

drop policy if exists followups_delete on public.customer_followups;
create policy followups_delete on public.customer_followups for delete to authenticated
  using ((select app.is_admin()));

revoke all on function public.get_daily_pulse() from public, anon;
grant execute on function public.get_daily_pulse() to authenticated;

revoke all on all functions in schema app from public, anon;
grant execute on all functions in schema app to authenticated, service_role;
-- <<< 020:access

select 'migration 020 applied' as status,
       (select count(*) from pg_tables where schemaname = 'public' and tablename = 'customer_followups' and rowsecurity) as followups_rls_expect_1,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'customer_followups') as followups_policies_expect_4,
       (select count(*) from pg_proc where proname = 'get_daily_pulse') as pulse_fn_expect_1;
