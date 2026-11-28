-- =====================================================================
-- INDFURN Smart Catalogue — 004_staff_card_fields.sql
-- Idempotent. Run AFTER 001-003 (001 also declares the columns for fresh installs).
-- Staff ID card details printed on the company card and encoded in its QR:
--   organisation, date of joining, blood group, emergency phone.
-- The QR only ever identifies the employee_code; role and password are never read from it.
-- =====================================================================

alter table public.profiles add column if not exists organisation    text default 'Indfurn';
alter table public.profiles add column if not exists doj             date;
alter table public.profiles add column if not exists blood_group     text;
alter table public.profiles add column if not exists emergency_phone text;

do $$ begin
  alter table public.profiles add constraint profiles_blood_group_format
    check (blood_group is null or blood_group ~ '^(A|B|AB|O)[+-]ve$');
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.profiles add constraint profiles_emergency_phone_format
    check (emergency_phone is null or emergency_phone ~ '^[6-9][0-9]{9}$');
exception when duplicate_object then null; end $$;
