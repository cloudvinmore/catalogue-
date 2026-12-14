-- INDFURN Smart Catalogue · Migration 043 · MRP dealer price option + salesperson instant dealer approval
--
--   * 'MRP' is a fifth dealer price option: the MRP, GST included, labelled "MRP". A firm on MRP can give its team
--     logins MRP or no price, nothing else.
--   * app_settings 'salesperson_dealer_approval' (owner switch, seeded on). While it is on, a salesperson with customers
--     can approve a PENDING registration they invited or are assigned to, with MRP and nothing else. They cannot reject,
--     suspend, change prices later, or see any other firm.
--   * admin_decide_dealer takes the price option with the decision. The older five-argument form is dropped.
--
-- Run after 042, and again after re-running 030, 031, 036 or 039 (they restore the older functions and views).
-- 001/002 carry `>>> 043:schema` and `>>> 043:access` verbatim.

-- >>> 043:schema
-- ---------------------------------------------------------------------
-- 043: MRP price option + salesperson instant dealer approval
-- ---------------------------------------------------------------------
alter table public.dealer_pricing drop constraint if exists dealer_pricing_policy_check;
alter table public.dealer_pricing add constraint dealer_pricing_policy_check check (policy in ('NO_PRICE','SRP','MRP','DP','MARKUP'));

insert into public.app_settings (key, value) values ('salesperson_dealer_approval', '{"enabled": true}'::jsonb)
on conflict (key) do nothing;

-- 031 body plus MRP. A team login is never shown more than the firm's own login.
create or replace function app.dealer_staff_options(p_firm text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_firm
    when 'SRP'    then array['NO_PRICE','SRP']
    when 'MRP'    then array['NO_PRICE','MRP']
    when 'DP'     then array['NO_PRICE','SRP','DP','MARKUP']
    when 'MARKUP' then array['NO_PRICE','SRP','MARKUP']
    else array['NO_PRICE']
  end
$$;

-- A salesperson who may approve their own dealers right now: registered session, active sales staff with customers,
-- and the owner's switch on. Managers and the owner are not this: they go through app.can_approve_dealers().
create or replace function app.salesperson_can_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.session_ok()
    and app.role()::text = 'sales_staff'
    and app.has_permission('manage_customers')
    and (select s.value -> 'enabled' = 'true'::jsonb from public.app_settings s where s.key = 'salesperson_dealer_approval'),
    false)
$$;

-- Their dealer: assigned to them, or registered from an invite they made (dealer_orgs.created_by is the invite's maker).
create or replace function app.salesperson_owns_dealer(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.dealer_orgs o
                  where o.id = p_org and (o.salesperson_id = auth.uid() or o.created_by = auth.uid()))
$$;

-- 036 body plus one path: a salesperson approving the firm login of their own dealer.
create or replace function app.guard_profile_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := auth.uid();
  v_caller text;
  v_key    text;
  v_prev   jsonb;
  v_mgr    text;
begin
  -- 015: a person's own card details. There is no self-update RLS policy, so only update_own_card reaches this, and
  -- anything beyond these columns still goes through every rule below.
  -- 031: not for dealers, whose mobile number identifies the login (invites, watermark).
  if tg_op = 'UPDATE' and old.id = v_uid and old.role::text not in ('dealer_owner','dealer_staff')
     and (to_jsonb(new) - array['phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['phone','show_phone_on_card','avatar_path','updated_at']) then
    return new;
  end if;

  -- 016: Staff photos & IDs. update_staff_media_profile names its one target for the length of its own write; even then
  -- only the six display columns may differ, and never on the owner. Anything else falls through to the rules below.
  if tg_op = 'UPDATE' and coalesce(current_setting('app.staff_media_target', true), '') = old.id::text
     and old.role::text <> 'super_admin'
     and (to_jsonb(new) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
       = (to_jsonb(old) - array['full_name','designation','organisation','phone','show_phone_on_card','avatar_path','updated_at'])
     and app.can_manage_media() then
    return new;
  end if;

  -- 030 / 031: the dealer functions name their one target in app.dealer_target (a client cannot set it).
  if tg_op = 'UPDATE' and coalesce(current_setting('app.dealer_target', true), '') = old.id::text
     and old.role::text in ('dealer_owner','dealer_staff') then
    -- Approve, reject, switch on or off: by INDFURN.
    if (to_jsonb(new) - array['approval_status','is_active','dealer_blocked','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','dealer_blocked','updated_at'])
       and app.can_approve_dealers() then
      return new;
    end if;
    -- 043: a salesperson may only move their own dealer's waiting firm login to approved.
    if old.role::text = 'dealer_owner' and old.approval_status::text = 'PENDING' and new.approval_status::text = 'APPROVED'
       and (to_jsonb(new) - array['approval_status','updated_at'])
         = (to_jsonb(old) - array['approval_status','updated_at'])
       and app.salesperson_can_approve_dealers() and app.salesperson_owns_dealer(old.dealer_org_id) then
      return new;
    end if;
    -- The same by the firm's own login for its team, never on a login INDFURN switched off.
    if old.role::text = 'dealer_staff' and old.dealer_org_id = app.owned_dealer_org() and not old.dealer_blocked
       and (to_jsonb(new) - array['approval_status','is_active','updated_at'])
         = (to_jsonb(old) - array['approval_status','is_active','updated_at']) then
      return new;
    end if;
    -- A dealer accepting the terms.
    if old.id = v_uid
       and (to_jsonb(new) - array['terms_version','terms_accepted_at','activated_at','updated_at'])
         = (to_jsonb(old) - array['terms_version','terms_accepted_at','activated_at','updated_at']) then
      return new;
    end if;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.must_change_password := false;
    elsif new.must_change_password is distinct from old.must_change_password then
      raise exception 'must_change_password can only be changed by the server' using errcode = '42501';
    end if;
  end if;

  if new.permissions is null then
    new.permissions := '{}'::jsonb;
  end if;
  if jsonb_typeof(new.permissions) <> 'object' then
    raise exception 'permissions must be a JSON object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(new.permissions) loop
    if not (v_key = any(app.permission_keys())) then
      raise exception 'Unknown permission "%"', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(new.permissions -> v_key) <> 'boolean' then
      raise exception 'Permission "%" must be true or false', v_key using errcode = '22023';
    end if;
  end loop;

  if tg_op = 'INSERT' then
    if new.permissions = '{}'::jsonb then
      new.permissions := app.default_permissions(new.role::text);
    end if;
  elsif new.role is distinct from old.role and new.permissions = old.permissions then
    new.permissions := app.default_permissions(new.role::text);
  end if;

  if new.manager_id is not null and (tg_op = 'INSERT' or new.manager_id is distinct from old.manager_id) then
    if new.manager_id = new.id then
      raise exception 'A person cannot be their own manager' using errcode = '22023';
    end if;
    select p.role::text into v_mgr from public.profiles p where p.id = new.manager_id;
    if v_mgr is null or v_mgr not in ('manager','super_admin') then
      raise exception 'manager_id must point at a manager or the owner' using errcode = '22023';
    end if;
  end if;
  if new.role::text = 'super_admin' and new.manager_id is not null then
    raise exception 'The owner account has no manager' using errcode = '22023';
  end if;

  if v_uid is not null and coalesce(auth.role(), '') <> 'service_role' then
    v_caller := app.role()::text;
    if v_caller = 'super_admin' then
      null; -- the owner may set anything; the ceilings below still apply
    elsif v_caller = 'manager' then
      if not app.is_team_role(new.role::text) then
        raise exception 'Managers can only add sales, warehouse, accounts or production staff' using errcode = '42501';
      end if;
      if new.manager_id is distinct from v_uid then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and (old.manager_id is distinct from v_uid or not app.is_team_role(old.role::text)) then
        raise exception 'Managers can only manage people in their own team' using errcode = '42501';
      end if;
      if new.dealer_org_id is not null then
        raise exception 'Managers cannot attach dealer organisations' using errcode = '42501';
      end if;
      v_prev := case when tg_op = 'UPDATE' then app.effective_permissions(old.role::text, old.department, old.permissions) else '{}'::jsonb end;
      -- 036: "Show MRP" on a Digital Marketing account is the owner's switch alone, on and off.
      if new.role::text = 'marketing_staff'
         and coalesce(new.permissions -> 'view_mrp' = 'true'::jsonb, false)
             is distinct from (tg_op = 'UPDATE' and old.role::text = 'marketing_staff'
                               and coalesce(v_prev -> 'view_mrp' = 'true'::jsonb, false)) then
        raise exception 'Only the owner can switch "Show MRP" on or off' using errcode = '42501';
      end if;
      foreach v_key in array app.permission_keys() loop
        if new.permissions -> v_key = 'true'::jsonb
           and coalesce(v_prev -> v_key, 'false'::jsonb) <> 'true'::jsonb
           and not app.has_permission(v_key)
           -- 013: manage_products includes media rights, so its holder may hand out manage_media
           and not (v_key = 'manage_media' and app.has_permission('manage_products')) then
          raise exception 'You cannot grant "%" because you do not have it yourself', v_key using errcode = '42501';
        end if;
      end loop;
    else
      raise exception 'Only the owner or a manager can change staff accounts' using errcode = '42501';
    end if;
  end if;

  new.permissions := app.effective_permissions(new.role::text, new.department, new.permissions);
  return new;
end $$;

-- 031 body plus MRP. Managers and the owner only: a salesperson never changes a price option.
create or replace function public.admin_set_dealer_pricing(p_org uuid, p_policy text, p_markup numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(app.can_approve_dealers(), false) then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  if p_policy is null or p_policy not in ('NO_PRICE','SRP','MRP','DP','MARKUP') then
    raise exception 'Choose a price option' using errcode = '22023';
  end if;
  if p_policy = 'DP' and not coalesce(app.is_admin(), false) then
    raise exception 'Only the owner can give a dealer the dealer price' using errcode = '42501';
  end if;
  if p_policy = 'MARKUP' and (p_markup is null or p_markup not between 1 and 500) then
    raise exception 'The markup is 1 to 500 per cent' using errcode = '22023';
  end if;
  if not exists (select 1 from public.dealer_orgs o where o.id = p_org and o.dealer_code is not null and o.status <> 'REVOKED') then
    raise exception 'That dealer is not open for changes' using errcode = '22023';
  end if;
  insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
  values (p_org, null, p_policy, case when p_policy = 'MARKUP' then p_markup end, auth.uid(), now())
  on conflict (dealer_org_id) where profile_id is null do update
     set policy = excluded.policy, markup_pct = excluded.markup_pct, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- Approve or reject a PENDING registration (030). A manager or the owner may send a price option with the approval.
-- A salesperson (switch on, own dealer) may only approve, only with MRP: the firm keeps its salesperson and 2 seats,
-- whatever else was sent.
create or replace function public.admin_decide_dealer(
  p_org uuid, p_approve boolean, p_brands text[] default null, p_salesperson uuid default null, p_seats int default 2,
  p_pricing_policy text default null, p_markup numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_approver    boolean := coalesce(app.can_approve_dealers(), false);
  v_status      text;
  v_current     uuid;
  v_brands      public.brand_pool[];
  v_person      uuid;
  v_salesperson uuid := p_salesperson;
  v_seats       int := p_seats;
begin
  if not v_approver then
    if not app.salesperson_can_approve_dealers() then
      raise exception 'You cannot manage dealers' using errcode = '42501';
    end if;
    if p_approve is distinct from true then
      raise exception 'Only a manager or the owner can reject a registration' using errcode = '42501';
    end if;
    if p_pricing_policy is distinct from 'MRP' then
      raise exception 'A salesperson can approve with MRP only' using errcode = '42501';
    end if;
  end if;
  if p_approve is null then
    raise exception 'Approve or reject' using errcode = '22023';
  end if;
  select o.status, o.salesperson_id into v_status, v_current from public.dealer_orgs o where o.id = p_org for update;
  -- Before the status check, so another firm's state is never told.
  if not v_approver and not app.salesperson_owns_dealer(p_org) then
    raise exception 'You can approve only the dealers you invited' using errcode = '42501';
  end if;
  if v_status is distinct from 'PENDING' then
    raise exception 'This registration has already been decided' using errcode = 'P0001';
  end if;
  if not v_approver then
    v_salesperson := case when app.is_dealer_salesperson(v_current) then v_current else auth.uid() end;
    v_seats := 2;
  end if;

  if p_approve then
    v_brands := coalesce((select array_agg(distinct b::public.brand_pool) from unnest(p_brands) as b), '{}');
    if cardinality(v_brands) = 0 then
      raise exception 'Choose at least one brand' using errcode = '22023';
    end if;
    if not app.is_dealer_salesperson(v_salesperson) then
      raise exception 'Choose an INDFURN salesperson' using errcode = '22023';
    end if;
    if v_seats is null or v_seats not between 0 and 20 then
      raise exception 'Team seats are 0 to 20' using errcode = '22023';
    end if;
    if not v_approver then
      insert into public.dealer_pricing (dealer_org_id, profile_id, policy, markup_pct, updated_by, updated_at)
      values (p_org, null, 'MRP', null, auth.uid(), now())
      on conflict (dealer_org_id) where profile_id is null do update
         set policy = 'MRP', markup_pct = null, updated_by = excluded.updated_by, updated_at = now();
    elsif p_pricing_policy is not null then
      perform public.admin_set_dealer_pricing(p_org, p_pricing_policy, p_markup);
    end if;
    update public.dealer_orgs
       set status = 'ACTIVE', allowed_brands = v_brands, salesperson_id = v_salesperson, max_sub_users = v_seats,
           approved_by = auth.uid(), approved_at = now(), status_changed_at = now()
     where id = p_org;
  else
    update public.dealer_orgs set status = 'REVOKED', status_changed_at = now() where id = p_org;
  end if;

  for v_person in select p.id from public.profiles p
                   where p.dealer_org_id = p_org and p.role::text = 'dealer_owner' and p.approval_status = 'PENDING' loop
    perform set_config('app.dealer_target', v_person::text, true);
    if p_approve then
      update public.profiles set approval_status = 'APPROVED' where id = v_person;
    else
      update public.profiles set approval_status = 'REJECTED' where id = v_person;
    end if;
  end loop;
  perform set_config('app.dealer_target', '', true);

  if not p_approve then
    delete from public.auth_device_sessions s using public.profiles p
     where p.id = s.profile_id and p.dealer_org_id = p_org;
    update public.staff_devices d set revoked_at = now() from public.profiles p
     where p.id = d.profile_id and p.dealer_org_id = p_org and d.kind = 'dealer' and d.revoked_at is null;
  end if;
end $$;

-- Whether to show a salesperson the dealer approval screens at all.
create or replace function public.can_self_approve_dealers() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.salesperson_can_approve_dealers()
$$;

-- The only dealer list a salesperson has: their own waiting registrations. No price, no other firm, no device.
create or replace function public.sales_list_my_pending_dealers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.salesperson_can_approve_dealers() then
    raise exception 'You cannot manage dealers' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id, 'dealer_code', o.dealer_code, 'firm', o.shop_name, 'contact_name', o.contact_name,
             'mobile', o.mobile, 'allowed_brands', to_jsonb(o.allowed_brands),
             'owner_id', (select p.id from public.profiles p
                           where p.dealer_org_id = o.id and p.role::text = 'dealer_owner' and p.approval_status::text = 'PENDING'
                           order by p.created_at limit 1)
           ) order by o.created_at desc), '[]'::jsonb)
      from public.dealer_orgs o
     where o.status = 'PENDING' and o.dealer_code is not null
       and (o.salesperson_id = auth.uid() or o.created_by = auth.uid())
  );
end $$;

-- 039 body plus a salesperson's own waiting dealers (0 while the owner's switch is off).
create or replace function public.get_pending_verification_counts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid        uuid := auth.uid();
  v_photos     boolean := false;
  v_media      int := 0;
  v_pricing    int := 0;
  v_photo      int := 0;
  v_verify     int := 0;
  v_team_photo int := 0;
  v_approval   int := 0;
  v_updates    int := 0;
  v_mine       int := 0;
  v_dealers    int := 0;
begin
  if v_uid is not null and coalesce(app.is_internal(), false) then
    v_photos := app.can_work_staff_photos();

    if v_photos then
      -- a sent-back product is its submitter's job; only one with nobody behind it is in the shared queue
      select count(*) into v_media from public.products p
       where p.publish_status = 'PENDING_MEDIA' or (p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by is null);
      select count(*) into v_photo from public.profiles p
       where p.is_active and p.avatar_path is null and p.role::text <> 'super_admin'
         and app.is_internal_role(p.role::text);
    end if;

    if app.is_admin() or app.has_permission('manage_products') then
      select count(*) into v_pricing from public.products p where p.publish_status = 'PENDING_PRICING';
      select count(*) into v_approval from public.products p where p.publish_status = 'PENDING_APPROVAL';
      select count(*) into v_updates from public.product_update_requests r where r.status = 'PENDING';
    end if;

    if app.can_work_product_media() then
      select count(*) into v_mine from public.products p
       where p.publish_status = 'CHANGES_REQUESTED' and p.submitted_by = v_uid;
    end if;

    if app.is_admin() then
      select count(*) into v_verify from public.staff_requests r where r.status = 'PENDING';
    elsif app.can_review_staff_request(v_uid) then
      select count(*) into v_verify from public.staff_requests r
       where r.status = 'PENDING' and r.target_manager_id = v_uid;
      if not v_photos then
        select count(*) into v_team_photo from public.profiles p
         where p.is_active and p.avatar_path is null and p.manager_id = v_uid
           and p.role::text <> 'super_admin'
           and app.is_internal_role(p.role::text);
      end if;
    end if;

    if app.salesperson_can_approve_dealers() then
      select count(*) into v_dealers from public.dealer_orgs o
       where o.status = 'PENDING' and o.dealer_code is not null
         and (o.salesperson_id = v_uid or o.created_by = v_uid);
    end if;
  end if;

  return jsonb_build_object(
    'productsNeedMedia', v_media,
    'productsNeedPricing', v_pricing,
    'staffNeedPhoto', v_photo,
    'staffToVerify', v_verify,
    'teamStaffNeedPhoto', v_team_photo,
    'productsAwaitingApproval', v_approval,
    'productUpdateRequests', v_updates,
    'myChangesRequested', v_mine,
    'myDealerApprovals', v_dealers,
    'total', v_media + v_pricing + v_photo + v_verify + v_team_photo + v_approval + v_updates + v_mine + v_dealers
  );
end $$;
-- <<< 043:schema

-- >>> 043:access
-- The dealer catalogue views (031) with MRP. Same columns: one display price, its label and whether GST is in it.
create or replace view public.dealer_products with (security_invoker = false, security_barrier = true) as
  select p.id, p.sku_code, p.name, p.brand, p.sub_brand, p.categories, p.description,
         p.specs, p.manufacturer_info, p.pieces_per_set, p.tags, p.is_active,
         p.created_at, p.updated_at, p.search_text,
         (case r.policy
           when 'SRP'    then p.mrp_price
           when 'MRP'    then p.mrp_price
           when 'DP'     then p.dp_price
           when 'MARKUP' then round(p.dp_price * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

create or replace view public.dealer_variants with (security_invoker = false, security_barrier = true) as
  select v.id, v.product_id, v.variant_sku, v.color_name, v.color_hex, v.images, v.is_hero, v.is_active,
         (case r.policy
           when 'SRP'    then p.mrp_price + v.price_delta
           when 'MRP'    then p.mrp_price + v.price_delta
           when 'DP'     then p.dp_price + v.price_delta
           when 'MARKUP' then round((p.dp_price + v.price_delta) * r.factor, 2)
         end)::numeric(12,2) as price,
         case r.policy when 'SRP' then 'SRP' when 'MRP' then 'MRP' when 'DP' then 'DP' when 'MARKUP' then 'Price' end as price_label,
         case r.policy when 'SRP' then true when 'MRP' then true when 'DP' then false when 'MARKUP' then false end as gst_included
    from app.dealer_price_rule() r
    join public.products p on p.brand = any(r.brands)
    join public.product_variants v on v.product_id = p.id
    left join public.dealer_catalogue_rules c on c.dealer_org_id = r.org_id and c.product_id = p.id
   where v.is_active and p.is_active and p.publish_status = 'PUBLISHED' and coalesce(c.is_visible, true);

revoke all on public.dealer_products, public.dealer_variants from public, anon, authenticated;
grant select on public.dealer_products, public.dealer_variants to authenticated;

-- The five-argument form (030) would make a call ambiguous.
drop function if exists public.admin_decide_dealer(uuid, boolean, text[], uuid, int);

-- Used only inside the definer functions above.
revoke all on function app.salesperson_can_approve_dealers() from public, anon, authenticated;
revoke all on function app.salesperson_owns_dealer(uuid) from public, anon, authenticated;

revoke all on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) from public, anon;
grant execute on function public.admin_decide_dealer(uuid, boolean, text[], uuid, int, text, numeric) to authenticated;
revoke all on function public.admin_set_dealer_pricing(uuid, text, numeric) from public, anon;
grant execute on function public.admin_set_dealer_pricing(uuid, text, numeric) to authenticated;
revoke all on function public.can_self_approve_dealers() from public, anon;
grant execute on function public.can_self_approve_dealers() to authenticated;
revoke all on function public.sales_list_my_pending_dealers() from public, anon;
grant execute on function public.sales_list_my_pending_dealers() to authenticated;
revoke all on function public.get_pending_verification_counts() from public, anon;
grant execute on function public.get_pending_verification_counts() to authenticated;
-- <<< 043:access

-- Check: one row.
select 'migration 043 applied' as status,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'admin_decide_dealer') as decide_dealer_functions_expect_1,
       (select pg_get_constraintdef(oid) like '%MRP%' from pg_constraint
         where conname = 'dealer_pricing_policy_check' and conrelid = 'public.dealer_pricing'::regclass) as mrp_option_allowed_expect_true,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('dealer_products','dealer_variants')
           and column_name ~ '(dp|mrp|markup|delta|rate)') as hidden_price_columns_expect_0,
       (has_table_privilege('authenticated', 'public.dealer_products', 'update')
         or has_table_privilege('authenticated', 'public.dealer_variants', 'update')) as dealer_views_writable_expect_false,
       has_table_privilege('authenticated', 'public.dealer_pricing', 'select') as authenticated_reads_pricing_expect_false,
       (has_function_privilege('anon', 'public.sales_list_my_pending_dealers()', 'execute')
         or has_function_privilege('anon', 'public.admin_decide_dealer(uuid,boolean,text[],uuid,integer,text,numeric)', 'execute')) as anon_can_call_expect_false,
       (select value ->> 'enabled' from public.app_settings where key = 'salesperson_dealer_approval') as salesperson_approval_switch;
