-- =====================================================================
-- INDFURN Smart Catalogue — 005_webauthn_passkeys.sql
-- Idempotent. Run AFTER 001-004 (001 declares the tables for fresh installs, 002 the RLS).
-- Face ID / fingerprint sign-in (WebAuthn passkeys):
--   user_passkeys        one row per registered device; public key only, never a secret
--   webauthn_challenges  short-lived single-use challenges (service role only)
-- Rows are written by the server AFTER it verifies the WebAuthn response, using the service role.
-- A user can read and remove only their own devices.
-- =====================================================================

create table if not exists public.user_passkeys (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  credential_id text not null unique,                 -- base64url
  public_key    text not null,                        -- base64url COSE public key
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  device_name   text,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists user_passkeys_user_idx on public.user_passkeys(user_id);

create table if not exists public.webauthn_challenges (
  id          uuid primary key default gen_random_uuid(),
  challenge   text not null,
  purpose     text not null check (purpose in ('register', 'authenticate')),
  user_id     uuid references public.profiles(id) on delete cascade,
  rp_id       text not null,
  origin      text not null,
  expires_at  timestamptz not null default now() + interval '5 minutes',
  created_at  timestamptz not null default now()
);
create index if not exists webauthn_challenges_expires_idx on public.webauthn_challenges(expires_at);

alter table public.user_passkeys       enable row level security;
alter table public.webauthn_challenges enable row level security;   -- no policies: service role only

revoke all on public.user_passkeys, public.webauthn_challenges from anon, authenticated;
grant select, delete on public.user_passkeys to authenticated;

drop policy if exists passkeys_select_own on public.user_passkeys;
create policy passkeys_select_own on public.user_passkeys for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists passkeys_delete_own on public.user_passkeys;
create policy passkeys_delete_own on public.user_passkeys for delete to authenticated
  using (user_id = (select auth.uid()));
