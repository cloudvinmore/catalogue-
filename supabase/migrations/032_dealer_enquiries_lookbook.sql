-- =====================================================================
-- INDFURN Smart Catalogue — 032_dealer_enquiries_lookbook.sql (Phase 2, Batch 3)
-- Idempotent. Run after 031, as one query. 001/002 carry `>>> 032:schema` and `>>> 032:access` verbatim.
-- Re-running 002, 003, 008, 018 or any earlier file does not undo this one, but run 030, 031, 032 again anyway
-- after re-running 029 or earlier (they restore the staff-only helpers and dealer policies).
--
--   * dealer_enquiries: a dealer's price-free product list, logged before WhatsApp opens (RPC only, no write policy).
--   * lookbook_shares: every lookbook PDF gets a reference LB-YYYY-NNNN (RPC only).
--   * Security fix: the price-free / MRP product views accept no writes from anyone.
-- =====================================================================

-- >>> 032:schema
-- ---------------------------------------------------------------------
-- 1. Dealer enquiries. Items are price-free: product, colour, SKU, quantity.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_enquiries (
  id            uuid primary key default gen_random_uuid(),
  dealer_org_id uuid not null references public.dealer_orgs(id) on delete cascade,
  sent_by       uuid not null references public.profiles(id) on delete cascade,
  target        text not null check (target in ('SALESPERSON','DEALER_OWNER')),
  recipient_id  uuid references public.profiles(id) on delete set null,
  items         jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  item_count    int not null check (item_count between 1 and 20),
  created_at    timestamptz not null default now()
);
create index if not exists dealer_enquiries_org_idx on public.dealer_enquiries(dealer_org_id, created_at desc);
create index if not exists dealer_enquiries_sent_by_idx on public.dealer_enquiries(sent_by);
create index if not exists dealer_enquiries_recipient_idx on public.dealer_enquiries(recipient_id);

-- ---------------------------------------------------------------------
-- 2. Lookbook shares. One row per PDF handed out; ref LB-YYYY-NNNN.
-- ---------------------------------------------------------------------
create table if not exists public.lookbook_shares (
  id             uuid primary key default gen_random_uuid(),
  ref            text not null unique,
  prepared_by    uuid not null references public.profiles(id) on delete cascade,
  dealer_org_id  uuid references public.dealer_orgs(id) on delete set null,
  customer_name  text check (customer_name is null or char_length(customer_name) <= 100),
  note           text check (note is null or char_length(note) <= 300),
  product_ids    uuid[] not null check (cardinality(product_ids) between 1 and 12),
  created_at     timestamptz not null default now()
);
create index if not exists lookbook_shares_prepared_by_idx on public.lookbook_shares(prepared_by, created_at desc);
create index if not exists lookbook_shares_org_idx on public.lookbook_shares(dealer_org_id);

-- ---------------------------------------------------------------------
-- 3. log_dealer_enquiry(items): validates every line against the dealer's own catalogue, stores it and returns who to
--    message. p_items = [{"product_id": uuid, "variant_id": uuid|null, "qty": 1..999}] (anything else is ignored).
--    dealer_owner -> the firm's assigned salesperson; dealer_staff -> the firm's own login.
-- ---------------------------------------------------------------------
create or replace function public.log_dealer_enquiry(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org     uuid := app.dealer_org_id();
  v_role    text := app.role()::text;
  v_target  text;
  v_to      uuid;
  v_name    text;
  v_phone   text;
  v_clean   jsonb := '[]'::jsonb;
  v_el      jsonb;
  v_prod    uuid;
  v_var     uuid;
  v_qty     int;
  v_sku     text;
  v_pname   text;
  v_colour  text;
  v_id      uuid;
begin
  if v_org is null or v_role not in ('dealer_owner','dealer_staff') then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Add 1 to 20 products to the enquiry' using errcode = '22023';
  end if;

  for v_el in select value from jsonb_array_elements(p_items) loop
    begin
      v_prod := (v_el ->> 'product_id')::uuid;
      v_var  := nullif(v_el ->> 'variant_id', '')::uuid;
      v_qty  := (v_el ->> 'qty')::int;
    exception when others then
      raise exception 'An enquiry line is not valid' using errcode = '22023';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 999 then
      raise exception 'Quantity must be 1 to 999' using errcode = '22023';
    end if;

    v_sku := null;
    select p.sku_code, p.name into v_sku, v_pname from public.dealer_products p where p.id = v_prod;
    if v_sku is null then
      raise exception 'A product is not in your catalogue' using errcode = '22023';
    end if;
    v_colour := null;
    if v_var is not null then
      select v.color_name into v_colour from public.dealer_variants v where v.id = v_var and v.product_id = v_prod;
      if not found then
        raise exception 'A colour is not in your catalogue' using errcode = '22023';
      end if;
    end if;

    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'product_id', v_prod, 'variant_id', v_var, 'sku', v_sku, 'name', v_pname, 'colour', v_colour, 'qty', v_qty));
  end loop;

  if v_role = 'dealer_owner' then
    v_target := 'SALESPERSON';
    select s.id, s.full_name, s.phone into v_to, v_name, v_phone
      from public.dealer_orgs o
      join public.profiles s on s.id = o.salesperson_id and s.is_active
     where o.id = v_org;
    if v_to is null or v_phone is null then
      raise exception 'No salesperson with a phone number is assigned to your firm yet' using errcode = '22023';
    end if;
  else
    v_target := 'DEALER_OWNER';
    select p.id, p.full_name, p.phone into v_to, v_name, v_phone
      from public.profiles p
     where p.dealer_org_id = v_org and p.role::text = 'dealer_owner' and p.is_active and p.approval_status::text = 'APPROVED'
     order by p.created_at
     limit 1;
    if v_to is null or v_phone is null then
      raise exception 'Your firm''s owner has no phone number on file' using errcode = '22023';
    end if;
  end if;

  insert into public.dealer_enquiries (dealer_org_id, sent_by, target, recipient_id, items, item_count)
  values (v_org, auth.uid(), v_target, v_to, v_clean, jsonb_array_length(v_clean))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'target', v_target, 'name', v_name, 'phone', v_phone, 'items', v_clean);
end $$;

-- ---------------------------------------------------------------------
-- 4. log_lookbook_share(product ids, customer, note): numbers the PDF. Staff with view_catalogue, or a dealer login.
-- ---------------------------------------------------------------------
create or replace function public.log_lookbook_share(p_product_ids uuid[], p_customer text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_org   uuid := app.dealer_org_id();
  v_role  text := app.role()::text;
  v_year  int := extract(year from (now() at time zone 'Asia/Kolkata'))::int;
  v_n     int;
  v_ref   text;
begin
  if v_role is null or (v_org is null and not coalesce(app.has_permission('view_catalogue'), false)) then
    raise exception 'You cannot prepare a lookbook' using errcode = '42501';
  end if;
  if v_role in ('dealer_owner','dealer_staff') and v_org is null then
    raise exception 'Dealer sign-in required' using errcode = '42501';
  end if;
  if p_product_ids is null or cardinality(p_product_ids) not between 1 and 12 then
    raise exception 'Pick 1 to 12 products' using errcode = '22023';
  end if;

  v_n := app.next_internal_number('LB', v_year);
  v_ref := 'LB-' || v_year::text || '-' || lpad(v_n::text, 4, '0');

  insert into public.lookbook_shares (ref, prepared_by, dealer_org_id, customer_name, note, product_ids)
  values (v_ref, auth.uid(), v_org, nullif(left(trim(coalesce(p_customer, '')), 100), ''),
          nullif(left(trim(coalesce(p_note, '')), 300), ''), p_product_ids);

  return jsonb_build_object('ref', v_ref);
end $$;
-- <<< 032:schema

-- >>> 032:access
-- ---------------------------------------------------------------------
-- Enquiries and lookbook shares: written only by the two functions above.
-- ---------------------------------------------------------------------
alter table public.dealer_enquiries enable row level security;
revoke all on public.dealer_enquiries from public, anon, authenticated;
grant select on public.dealer_enquiries to authenticated;
grant select, insert, update, delete on public.dealer_enquiries to service_role;

drop policy if exists dealer_enquiries_internal_select on public.dealer_enquiries;
create policy dealer_enquiries_internal_select on public.dealer_enquiries for select to authenticated using (
  app.session_ok() and (
    app.can_approve_dealers()
    or exists (select 1 from public.dealer_orgs o
                where o.id = dealer_enquiries.dealer_org_id and o.salesperson_id = (select auth.uid()))
  )
);

alter table public.lookbook_shares enable row level security;
revoke all on public.lookbook_shares from public, anon, authenticated;
grant select on public.lookbook_shares to authenticated;
grant select, insert, update, delete on public.lookbook_shares to service_role;

drop policy if exists lookbook_shares_select on public.lookbook_shares;
create policy lookbook_shares_select on public.lookbook_shares for select to authenticated using (
  app.session_ok() and (app.role()::text = 'super_admin' or prepared_by = (select auth.uid()))
);

-- ---------------------------------------------------------------------
-- Older security fix: these views run with their owner's rights and Postgres lets a simple view be written through, so
-- a login without manage_products could insert, update or delete products here. Read only, for everyone.
-- ---------------------------------------------------------------------
revoke all on public.products_public, public.product_variants_public, public.products_mrp from public, anon, authenticated;
grant select on public.products_public, public.product_variants_public, public.products_mrp to authenticated;

-- ---------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------
revoke all on function public.log_dealer_enquiry(jsonb) from public, anon;
grant execute on function public.log_dealer_enquiry(jsonb) to authenticated;
revoke all on function public.log_lookbook_share(uuid[], text, text) from public, anon;
grant execute on function public.log_lookbook_share(uuid[], text, text) to authenticated;
-- <<< 032:access

select 'migration 032 applied' as status,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname in ('dealer_enquiries','lookbook_shares') and relrowsecurity) as rls_tables_expect_2,
       (has_table_privilege('authenticated', 'public.dealer_enquiries', 'insert')
         or has_table_privilege('authenticated', 'public.dealer_enquiries', 'update')
         or has_table_privilege('authenticated', 'public.lookbook_shares', 'insert')
         or has_table_privilege('authenticated', 'public.lookbook_shares', 'update')) as direct_writes_expect_false,
       (has_table_privilege('authenticated', 'public.products_public', 'insert')
         or has_table_privilege('authenticated', 'public.products_public', 'update')
         or has_table_privilege('authenticated', 'public.products_public', 'delete')
         or has_table_privilege('authenticated', 'public.products_mrp', 'insert')
         or has_table_privilege('authenticated', 'public.products_mrp', 'update')
         or has_table_privilege('authenticated', 'public.products_mrp', 'delete')
         or has_table_privilege('authenticated', 'public.product_variants_public', 'insert')
         or has_table_privilege('authenticated', 'public.product_variants_public', 'update')
         or has_table_privilege('authenticated', 'public.product_variants_public', 'delete')
         or has_table_privilege('anon', 'public.products_public', 'insert')) as product_views_writable_expect_false,
       (has_table_privilege('authenticated', 'public.products_public', 'select')
         and has_table_privilege('authenticated', 'public.products_mrp', 'select')
         and has_table_privilege('authenticated', 'public.product_variants_public', 'select')) as product_views_readable_expect_true,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname in ('log_dealer_enquiry','log_lookbook_share')
           and has_function_privilege('anon', p.oid, 'execute')) as anon_can_log_expect_0;
