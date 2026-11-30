# INDFURN Smart Catalogue

Internal showroom and expo catalogue for INDFURN staff (Phase 1, before 10 Dec 2026).
Spec: [docs/PRD.md](docs/PRD.md) · Progress: [docs/TASKS.md](docs/TASKS.md) · Schema: [docs/DB_SCHEMA.md](docs/DB_SCHEMA.md) · Rules for contributors/agents: [CLAUDE.md](CLAUDE.md)

## Quick start without a cloud project (Windows-friendly, no Docker)

```
npm install
npm run dev:local
```
One command starts a local stand-in for Supabase (real Postgres via PGlite + Auth/REST/Storage on
`http://127.0.0.1:54321`, data in the git-ignored `.local-supabase/`), writes `.env.local`, applies the migrations and
seed on startup, and runs Next.js on <http://localhost:3000>. It prints a login cheat sheet:

| Role | Employee ID | Password |
|---|---|---|
| Super Admin | `EMP-001` | `Admin@12345` |
| Sales Staff | `EMP-002` | `Sales@12345` |
| Warehouse Staff | `EMP-003` | `Store@12345` |
| Warehouse Manager (ID card test) | `IN1026` (Thouheed Sha) | `Store@12345` |

`dev:local` also writes `.local-supabase/test-id-card-IN1026.png`, the full company ID card QR for IN1026. On `/login` choose
"Scan employee ID card", then point the phone camera at the PNG on another screen or use "Scan from photo". It greets "Thouheed", then asks for the password.

The real catalogue in `products/` (git-ignored; brand folders `VESLA` = Westla, `WONTERWUD` = Wonderwood, `GENERAL`) is imported
automatically: ~200 products with colour variants and compressed photos, plus one open claim. Without a `products/` folder, 8 generated
sample products are used instead. Re-run the import any time with `npm run import:products`.
`npm run local:reset` wipes the local data and rebuilds it (stop `dev:local` first). `npm run local:smoke` checks the
local server with the real `supabase-js` client (auth, embedded selects, RPC, RLS/price isolation, storage).
Staff and managers sign in at `/login` (scan the ID card barcode or QR, or type the IN… / VN… ID); the owner uses the unlisted `/owner/login`. Face ID / fingerprint can be enabled
after a first sign-in (Account menu) and works on `localhost` and on a Cloudflare Quick Tunnel (https). Over a tunnel, run the tunnel against port 3000 only: the
app proxies its own local Supabase, so no second tunnel is needed.

`src/` reads only `NEXT_PUBLIC_SUPABASE_URL` and the keys (plus one small helper, `src/lib/supabase/local-proxy.ts`, that does nothing unless the URL is
local), so moving to a real Supabase
(cloud or self-hosted on a VPS) means replacing `.env.local` with the values from `.env.example` and following the
setup below. If you already had a `.env.local`, `dev:local` keeps a copy as `.env.local.backup`.
Local only: fixed dev keys, no email sending, throwaway data. Never use it for real customers.

## First-time setup (real Supabase project)

1. **Install**: `npm install`
2. **Database** (Supabase dashboard → SQL Editor → New query). Run each file's full contents, in exact order:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_rls_policies.sql`
   3. `supabase/migrations/003_catalogue_search_claims.sql`
   4. `supabase/migrations/004_staff_card_fields.sql`
   5. `supabase/migrations/005_webauthn_passkeys.sql`
   6. `supabase/migrations/006_customer_visits.sql`
   7. `supabase/migrations/007_orders_workflow.sql`
   8. `supabase/migrations/008_manager_hierarchy_permissions.sql`
   9. `supabase/seed.sql`

   All files are idempotent. If you ever re-run `002`, `006`, or `007`, re-run `008` afterward so its permission-driven policies remain active.
3. **Environment**: copy `.env.example` to `.env.local` and fill
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Project Settings → API / API Keys)
   - `SUPABASE_SERVICE_ROLE_KEY` (same page, *secret* — server only)
   - `NEXT_PUBLIC_APP_URL` (the URL printed on QR stickers; your production domain before printing)
4. **Auth settings** (Authentication → Sign In / Providers → Email): keep Email enabled. Staff accounts are created by
   the app with confirmed emails, so "Confirm email" can stay on. Turn **off** "Allow new users to sign up" — nobody
   should self-register with the anon key.
5. **First admin**: `npm run create-admin` and answer the prompts.
6. **Run**: `npm run dev` → sign in as the owner at http://localhost:3000/owner/login (staff sign in at `/login`).

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | Dev server (against whatever `.env.local` points at) |
| `npm run dev:local` | Local Supabase stand-in + Next.js dev server, one command, no Docker or cloud project |
| `npm run local:supabase` | Only the local Supabase stand-in (run `npm run dev` yourself in another terminal) |
| `npm run local:reset` | Wipe and rebuild the local database, photos and sample data |
| `npm run local:smoke` | Self-test of the running local Supabase through `supabase-js` |
| `npm run import:products` | Import the real catalogue from `products/` (photos to WebP + Storage, products + colours). `-- --dry-run` previews |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run build` / `npm start` | Production build / serve |
| `npm run create-admin` | Create a super_admin from the terminal |

## Deploy

### Vercel (primary)
Import the repo, add every variable from `.env.example` in Project → Settings → Environment Variables
(`SUPABASE_SERVICE_ROLE_KEY`, `GST_*`, `RAZORPAY_*` as plain server variables). Set `NEXT_PUBLIC_APP_URL` to the
production domain **before** printing stickers.

### AWS Ubuntu VPS (Docker)
```bash
# one-time hardening
sudo apt update && sudo apt -y upgrade && sudo apt -y install ufw fail2ban unattended-upgrades
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
# SSH: key-only login
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo systemctl restart ssh
# Docker
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker $USER

# app (point the domain's A record at the server first; Caddy fetches the HTTPS certificate)
cp .env.example .env.production   # fill values
DOMAIN=catalogue.example.com docker compose --env-file .env.production up -d --build
```
Also restrict the AWS security group to ports 22 (your IP only), 80 and 443.

## Security model (short)
- Every table has RLS. `anon` has no grants at all.
- Prices live only in `products` / `product_variants`, readable by `super_admin` and `sales_staff`.
  Warehouse screens read `products_public` / `product_variants_public`, which have no price columns.
- QR codes never sign anyone in: the employee ID QR only fills the ID; the password is always required.
- Product photos sit in a private bucket and are shown through short-lived signed URLs.
- Locked proforma invoices are frozen by a database trigger.
