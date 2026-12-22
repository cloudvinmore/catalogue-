-- =====================================================================
-- INDFURN Smart Catalogue - 058_loose_piece_surcharge
-- Loose-piece charge: pieces outside a full carton cost a little more on
-- DEALER-PRICE quotation drafts. MRP lines never carry it.
--   loose_qty       = requested_qty mod pieces per carton (product_extras.pack_qty, 057)
--   loose_surcharge = loose_qty x round(list dealer price x pct / 100, 2)
-- A discount never reduces it and it is not a discount (054 limits are unaffected).
-- order_items.line_total stays the goods value; GST is charged on line_total + loose_surcharge.
-- A trigger writes all four columns on draft lines, so a client cannot set them.
-- Issued quotations and PIs are never recomputed.
-- Idempotent; safe to paste into the Supabase SQL Editor as ONE query.
--
-- Run after 057. Run 058 again after re-running 054 (054 restores the older app.quote_blockers,
-- which would refuse every quotation with loose pieces).
-- Blocks between `-- >>> 058:*` and `-- <<< 058:*` are mirrored verbatim into
-- 001_initial_schema.sql (schema) and 002_rls_policies.sql (access).
-- =====================================================================

-- >>> 058:schema
alter table public.order_items add column if not exists pack_qty integer;
alter table public.order_items add column if not exists loose_qty integer not null default 0;
alter table public.order_items add column if not exists loose_pct numeric(5,2) not null default 0;
alter table public.order_items add column if not exists loose_surcharge numeric(12,2) not null default 0;

insert into public.app_settings (key, value) values ('loose_piece_rule', '{"pct": 5}'::jsonb)
on conflict (key) do nothing;

-- The one formula, used by the line trigger and by the check at issue time. Mirrors loosePiece() in src/lib/money.ts.
create or replace function app.loose_piece_charge(p_product uuid, p_qty int, p_base numeric, p_tier text)
returns table (pack_qty int, loose_qty int, loose_pct numeric, loose_surcharge numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_pack  int;
  v_loose int;
  v_pct   numeric;
begin
  if p_tier = 'DP' then
    select x.pack_qty into v_pack from public.product_extras x where x.product_id = p_product;
  end if;
  if v_pack is null or v_pack < 2 then
    return query select null::int, 0, 0::numeric, 0::numeric;
    return;
  end if;
  select case when jsonb_typeof(s.value -> 'pct') = 'number' then (s.value ->> 'pct')::numeric end
    into v_pct from public.app_settings s where s.key = 'loose_piece_rule';
  v_pct := round(least(greatest(coalesce(v_pct, 5), 0), 50), 2);
  v_loose := coalesce(p_qty, 0) % v_pack;
  return query select v_pack,
                      v_loose,
                      case when v_loose > 0 then v_pct else 0::numeric end,
                      case when v_loose > 0 then v_loose * round(p_base * v_pct / 100.0, 2) else 0::numeric end;
end $$;
revoke all on function app.loose_piece_charge(uuid, int, numeric, text) from public, anon, authenticated;

create or replace function app.set_loose_piece_charge() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_tier   text;
  r        record;
begin
  select o.status::text, o.pricing_tier::text into v_status, v_tier
    from public.orders_quotes o where o.id = new.order_id;
  if v_status is distinct from 'DRAFT' then
    -- an issued document keeps what it was issued with
    if tg_op = 'UPDATE' then
      new.pack_qty := old.pack_qty;
      new.loose_qty := old.loose_qty;
      new.loose_pct := old.loose_pct;
      new.loose_surcharge := old.loose_surcharge;
    else
      new.pack_qty := null;
      new.loose_qty := 0;
      new.loose_pct := 0;
      new.loose_surcharge := 0;
    end if;
    return new;
  end if;
  select * into r from app.loose_piece_charge(new.product_id, new.requested_qty, new.base_unit_price, v_tier);
  new.pack_qty := r.pack_qty;
  new.loose_qty := r.loose_qty;
  new.loose_pct := r.loose_pct;
  new.loose_surcharge := r.loose_surcharge;
  return new;
end $$;
drop trigger if exists order_items_loose_piece on public.order_items;
create trigger order_items_loose_piece before insert or update on public.order_items
  for each row execute function app.set_loose_piece_charge();
revoke all on function app.set_loose_piece_charge() from public, anon, authenticated;

-- 054's check, with the loose-piece charge in the total and refused when it is out of date.
create or replace function app.quote_blockers(p_order uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  o         public.orders_quotes%rowtype;
  i         record;
  v_pct     numeric;
  v_loose   numeric;
  v_taxable numeric;
  v_total   numeric := 0;
  v_lines   int := 0;
begin
  select * into o from public.orders_quotes q where q.id = p_order;
  if not found then return 'Order not found'; end if;
  for i in select * from public.order_items x where x.order_id = p_order loop
    v_lines := v_lines + 1;
    if app.product_unorderable(i.product_id, i.variant_id) then
      return format('%s is out of stock or no longer in the catalogue. Remove it first.', i.name_snapshot);
    end if;
    if coalesce(i.discount_value, 0) > 0 and i.discount_type is null then
      return format('Choose percent or rupees for the discount on %s.', i.name_snapshot);
    end if;
    v_pct := app.line_discount_pct(i.base_unit_price, i.net_unit_price, i.discount_type::text, i.discount_value);
    if v_pct > 0 and i.discount_set_by is not null and v_pct > app.discount_cap_of(i.discount_set_by)
       and not (o.discount_approval_status::text = 'APPROVED' and v_pct <= coalesce(o.discount_max_pct_snapshot, -1)) then
      return format('The discount on %s is above the allowed limit. Ask your manager or the owner.', i.name_snapshot);
    end if;
    select c.loose_surcharge into v_loose
      from app.loose_piece_charge(i.product_id, i.requested_qty, i.base_unit_price, o.pricing_tier::text) c;
    if i.loose_surcharge is distinct from v_loose then
      return format('The loose-piece charge on %s has changed. Change a quantity to recalculate, then try again.', i.name_snapshot);
    end if;
    -- MRP lines carry GST inside the rate; dealer price lines add it on top of goods plus the loose-piece charge
    v_taxable := round(i.net_unit_price * i.requested_qty, 2) + i.loose_surcharge;
    v_total := v_total + case when o.pricing_tier::text = 'MRP' then v_taxable
                              else v_taxable + round(v_taxable * i.gst_rate / 100, 2) end;
  end loop;
  if abs(coalesce(o.grand_total, 0) - v_total) > greatest(1, v_lines * 0.02) then
    return 'The quotation total does not match its items. Change a quantity to recalculate, then try again.';
  end if;
  return null;
end $$;
revoke all on function app.quote_blockers(uuid) from public, anon, authenticated;
-- <<< 058:schema

-- >>> 058:access
-- Only the owner sets the percentage, and only a number from 0 to 50.
drop policy if exists settings_loose_piece_owner_insert on public.app_settings;
create policy settings_loose_piece_owner_insert on public.app_settings as restrictive for insert to authenticated
  with check (key <> 'loose_piece_rule' or ((select app.is_admin())
    and case when jsonb_typeof(value -> 'pct') = 'number' then (value ->> 'pct')::numeric between 0 and 50 else false end));
drop policy if exists settings_loose_piece_owner_update on public.app_settings;
create policy settings_loose_piece_owner_update on public.app_settings as restrictive for update to authenticated
  using (key <> 'loose_piece_rule' or (select app.is_admin()))
  with check (key <> 'loose_piece_rule' or ((select app.is_admin())
    and case when jsonb_typeof(value -> 'pct') = 'number' then (value ->> 'pct')::numeric between 0 and 50 else false end));
drop policy if exists settings_loose_piece_owner_delete on public.app_settings;
create policy settings_loose_piece_owner_delete on public.app_settings as restrictive for delete to authenticated
  using (key <> 'loose_piece_rule' or (select app.is_admin()));
-- <<< 058:access

-- Check: one row. Read each column as its name says.
select 'migration 058 applied' as status,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'order_items'
           and column_name in ('pack_qty','loose_qty','loose_pct','loose_surcharge'))                  as columns_expect_4,
       (select count(*) from pg_trigger where tgname = 'order_items_loose_piece' and not tgisinternal) as trigger_expect_1,
       (select s.value ->> 'pct' from public.app_settings s where s.key = 'loose_piece_rule')          as loose_pct_now,
       (select count(*) from pg_policies
         where schemaname = 'public' and tablename = 'app_settings' and policyname like 'settings_loose_piece_%') as owner_policies_expect_3,
       (select pr.prosrc like '%loose_piece_charge%' from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
         where n.nspname = 'app' and pr.proname = 'quote_blockers')                                    as quote_check_expect_true,
       has_function_privilege('authenticated', 'app.loose_piece_charge(uuid, int, numeric, text)', 'execute') as formula_open_expect_false,
       (select count(*) from public.order_items where loose_surcharge <> 0)                            as charged_lines_now;
