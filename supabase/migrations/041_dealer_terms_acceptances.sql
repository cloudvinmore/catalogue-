-- =====================================================================
-- INDFURN Smart Catalogue: 041_dealer_terms_acceptances.sql (2026-12-14)
-- Idempotent. Run after 040, as one query, together with the app deploy that goes with it.
-- Run it again after re-running 030 (which brings back the one-argument dealer_accept_terms).
--
--   * dealer_terms_documents: the exact wording dealers accepted, one row per text. The database recomputes the hash.
--   * dealer_terms_acceptances: who accepted which wording, and when. Written only by dealer_accept_terms.
--   * Both are append-only (no grant and a trigger) and are read by the owner and dealer approvers only.
--   * dealer_accept_terms now takes the hash of a stored text, so an acceptance cannot be saved without its record.
--     profiles.terms_version / terms_accepted_at still hold the latest one, as before.
-- 001/002 carry `>>> 041:schema` and `>>> 041:access` verbatim.
-- =====================================================================

-- >>> 041:schema
-- ---------------------------------------------------------------------
-- 1. The wording. The app server stores a text before a dealer accepts it (service role); nobody can change it after.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_terms_documents (
  document_hash text primary key,
  version       int not null check (version between 1 and 1000),
  body          text not null check (char_length(body) between 1 and 200000),
  published_at  timestamptz not null default now()
);
alter table public.dealer_terms_documents drop constraint if exists dealer_terms_documents_hash_check;
alter table public.dealer_terms_documents add constraint dealer_terms_documents_hash_check
  check (document_hash = encode(sha256(convert_to(body, 'UTF8')), 'hex'));

-- ---------------------------------------------------------------------
-- 2. The acceptances. No foreign key to the login or the firm: removing either must neither delete nor block the
--    evidence, so the names and codes are copied in at the time.
-- ---------------------------------------------------------------------
create table if not exists public.dealer_terms_acceptances (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null,
  partner_code  text not null,
  person_name   text not null,
  role          text not null,
  dealer_org_id uuid not null,
  dealer_code   text not null,
  firm_name     text not null,
  terms_version int not null,
  document_hash text not null references public.dealer_terms_documents(document_hash),
  accepted_at   timestamptz not null default now()
);
create index if not exists dealer_terms_acceptances_profile_idx on public.dealer_terms_acceptances(profile_id, accepted_at desc);
create index if not exists dealer_terms_acceptances_org_idx on public.dealer_terms_acceptances(dealer_org_id, accepted_at desc);
create index if not exists dealer_terms_acceptances_document_idx on public.dealer_terms_acceptances(document_hash);

-- ---------------------------------------------------------------------
-- 3. Append-only, for every role including the service role.
-- ---------------------------------------------------------------------
create or replace function app.refuse_record_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;
drop trigger if exists dealer_terms_documents_append_only on public.dealer_terms_documents;
create trigger dealer_terms_documents_append_only before update or delete or truncate on public.dealer_terms_documents
  for each statement execute function app.refuse_record_change();
drop trigger if exists dealer_terms_acceptances_append_only on public.dealer_terms_acceptances;
create trigger dealer_terms_acceptances_append_only before update or delete or truncate on public.dealer_terms_acceptances
  for each statement execute function app.refuse_record_change();

-- ---------------------------------------------------------------------
-- 4. Accepting. The 030 checks and profile write, plus one record. A dealer can call this straight against Supabase,
--    so only the hash of a text the app server stored for that version is taken.
-- ---------------------------------------------------------------------
create or replace function public.dealer_accept_terms(p_version int, p_document_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or app.dealer_org_id() is null then
    raise exception 'Sign in again' using errcode = '42501';
  end if;
  if not exists (select 1 from public.dealer_terms_documents d
                  where d.document_hash = p_document_hash and d.version = p_version) then
    raise exception 'Unknown terms' using errcode = '22023';
  end if;
  perform set_config('app.dealer_target', v_uid::text, true);
  update public.profiles
     set terms_version = p_version, terms_accepted_at = now(), activated_at = coalesce(activated_at, now())
   where id = v_uid;
  perform set_config('app.dealer_target', '', true);

  -- A repeat of the same text within a minute is one acceptance (double taps, and no flooding a table nobody can clear).
  insert into public.dealer_terms_acceptances
    (profile_id, partner_code, person_name, role, dealer_org_id, dealer_code, firm_name, terms_version, document_hash)
  select p.id, p.employee_code, p.full_name, p.role::text, o.id, o.dealer_code, o.shop_name, p_version, p_document_hash
    from public.profiles p
    join public.dealer_orgs o on o.id = p.dealer_org_id
   where p.id = v_uid
     and not exists (select 1 from public.dealer_terms_acceptances a
                      where a.profile_id = v_uid and a.document_hash = p_document_hash
                        and a.accepted_at > now() - interval '1 minute');
end $$;
-- <<< 041:schema

-- >>> 041:access
-- The one-argument version saves no record. Dropped here, after 030's grant lines have run.
drop function if exists public.dealer_accept_terms(int);

alter table public.dealer_terms_documents enable row level security;
revoke all on public.dealer_terms_documents from public, anon, authenticated, service_role;
grant select on public.dealer_terms_documents to authenticated;
grant select, insert on public.dealer_terms_documents to service_role;
drop policy if exists dealer_terms_documents_approvers on public.dealer_terms_documents;
create policy dealer_terms_documents_approvers on public.dealer_terms_documents for select to authenticated
  using ((select app.can_approve_dealers()));

alter table public.dealer_terms_acceptances enable row level security;
revoke all on public.dealer_terms_acceptances from public, anon, authenticated, service_role;
grant select on public.dealer_terms_acceptances to authenticated;
grant select on public.dealer_terms_acceptances to service_role;
drop policy if exists dealer_terms_acceptances_approvers on public.dealer_terms_acceptances;
create policy dealer_terms_acceptances_approvers on public.dealer_terms_acceptances for select to authenticated
  using ((select app.can_approve_dealers()));

revoke all on function app.refuse_record_change() from public, anon, authenticated;
revoke all on function public.dealer_accept_terms(int, text) from public, anon;
grant execute on function public.dealer_accept_terms(int, text) to authenticated;
-- <<< 041:access

select 'migration 041 applied' as status,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace
          and relname in ('dealer_terms_documents','dealer_terms_acceptances') and relrowsecurity) as rls_tables_expect_2,
       has_table_privilege('authenticated', 'public.dealer_terms_acceptances', 'insert')  as client_writes_record_expect_false,
       has_table_privilege('service_role', 'public.dealer_terms_acceptances', 'delete')   as server_deletes_record_expect_false,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'dealer_accept_terms')                as accept_functions_expect_1,
       (select count(*) from pg_trigger
         where tgname in ('dealer_terms_documents_append_only','dealer_terms_acceptances_append_only')) as append_only_triggers_expect_2;
