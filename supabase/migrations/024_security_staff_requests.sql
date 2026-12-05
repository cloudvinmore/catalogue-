-- =====================================================================
-- INDFURN Smart Catalogue — 024_security_staff_requests.sql
-- Idempotent. Run after 023, as one query. 001 carries `>>> 024:schema` verbatim.
--   * Graphics may send a new Security (security_staff) person for approval.
--   * A Security request names no manager (managers cannot create gate accounts), so only the owner reviews it.
--   * app.can_review_staff_request never answers NULL: a request without a manager stays closed to managers.
-- Re-running 018 brings back the older functions: run 021, 022, 023 and this file again after it.
-- =====================================================================

-- >>> 024:schema
alter table public.staff_requests alter column target_manager_id drop not null;

alter table public.staff_requests drop constraint if exists staff_requests_target_role_check;
alter table public.staff_requests add constraint staff_requests_target_role_check
  check (target_role in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff'));

-- Security goes to the owner (no manager); every other role names the manager who approves it.
alter table public.staff_requests drop constraint if exists staff_requests_reviewer_check;
alter table public.staff_requests add constraint staff_requests_reviewer_check
  check ((target_role = 'security_staff') = (target_manager_id is null));

-- The owner, or the manager the request names (while they may manage a team). coalesce: with no manager the comparison is
-- NULL, and `not NULL` would let the guards below fall through.
create or replace function app.can_review_staff_request(p_manager uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    app.is_admin()
      or (app.is_manager() and app.has_permission('manage_team') and p_manager = (select auth.uid())),
    false)
$$;

-- No account is created here: the request waits for its manager (Security: the owner). The portrait is already at requests/<id>.webp.
create or replace function public.submit_staff_request(p_request jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_manager uuid;
  v_mdept   text;
  v_code    text;
  v_name    text;
  v_role    text;
begin
  if v_uid is null or not (app.is_graphics() or app.is_admin())
     or exists (select 1 from public.profiles me where me.id = v_uid and me.must_change_password) then
    raise exception 'You cannot submit staff requests' using errcode = '42501';
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then
    raise exception 'The request is empty' using errcode = '22023';
  end if;
  v_id      := nullif(p_request->>'id', '')::uuid;
  v_manager := nullif(p_request->>'target_manager_id', '')::uuid;
  v_code    := upper(btrim(coalesce(p_request->>'employee_code', '')));
  v_name    := btrim(coalesce(p_request->>'full_name', ''));
  v_role    := coalesce(p_request->>'target_role', '');
  if v_id is null or (v_manager is null and v_role <> 'security_staff') then
    raise exception 'Choose a reporting manager' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,19}$' then
    raise exception 'Enter the Staff ID' using errcode = '22023';
  end if;
  if length(v_name) not between 2 and 100 then
    raise exception 'Enter the full name' using errcode = '22023';
  end if;
  if v_role not in ('sales_staff','warehouse_staff','accounts_staff','production_staff','marketing_staff','security_staff') then
    raise exception 'Choose a role' using errcode = '22023';
  end if;
  if v_role = 'security_staff' then
    v_manager := null;
  else
    select p.department into v_mdept from public.profiles p
     where p.id = v_manager and p.role::text = 'manager' and p.is_active and p.approval_status = 'APPROVED'
       and app.effective_permissions(p.role::text, p.department, p.permissions) -> 'manage_team' = 'true'::jsonb;
    if not found then
      raise exception 'Choose an active manager' using errcode = '22023';
    end if;
  end if;
  if v_role = 'marketing_staff' and coalesce(v_mdept, '') !~* '(sales|marketing)' then
    raise exception 'Digital Marketing staff join a Sales & Marketing team' using errcode = '22023';
  end if;
  if (p_request->>'avatar_path') is distinct from ('requests/' || v_id::text || '.webp') then
    raise exception 'Add the ID photo' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where upper(p.employee_code) = v_code) then
    raise exception 'Staff ID % is already in use', v_code using errcode = '23505';
  end if;
  if exists (select 1 from public.staff_requests r where r.employee_code = v_code and r.status = 'PENDING') then
    raise exception 'A request for % is already waiting', v_code using errcode = '23505';
  end if;

  insert into public.staff_requests (id, employee_code, full_name, designation, department, organisation, target_role,
                                     target_manager_id, phone, show_phone_on_card, avatar_path, submitted_by)
  values (v_id, v_code, v_name,
          nullif(btrim(coalesce(p_request->>'designation', '')), ''),
          case when v_role = 'security_staff' then 'Security' else coalesce(nullif(btrim(coalesce(p_request->>'department', '')), ''), v_mdept) end,
          nullif(btrim(coalesce(p_request->>'organisation', '')), ''),
          v_role, v_manager,
          nullif(btrim(coalesce(p_request->>'phone', '')), ''),
          coalesce(p_request->'show_phone_on_card' = 'true'::jsonb, false),
          p_request->>'avatar_path', v_uid);
  return v_id;
end $$;

-- Marks a request approved once its account exists, under the right manager (Security: no manager, and a gate account).
create or replace function public.complete_staff_request(p_id uuid, p_profile_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.staff_requests%rowtype;
begin
  select * into v_req from public.staff_requests r where r.id = p_id for update;
  if not found or not app.can_review_staff_request(v_req.target_manager_id) then
    raise exception 'You cannot review that request' using errcode = '42501';
  end if;
  if v_req.status <> 'PENDING' then
    raise exception 'That request has already been reviewed' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_profile_id and upper(p.employee_code) = v_req.employee_code
                    and p.manager_id is not distinct from v_req.target_manager_id
                    and (p.role::text = 'security_staff') = (v_req.target_role = 'security_staff')) then
    raise exception 'The new account does not match this request' using errcode = '22023';
  end if;
  update public.staff_requests set status = 'APPROVED', reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
end $$;
-- <<< 024:schema
