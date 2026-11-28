# INDFURN Smart Catalogue

Internal showroom and expo catalogue for INDFURN staff (Phase 1, before 10 Dec 2026).
Spec: [docs/PRD.md](docs/PRD.md) · Progress: [docs/TASKS.md](docs/TASKS.md) · Schema: [docs/DB_SCHEMA.md](docs/DB_SCHEMA.md) · Rules for contributors/agents: [CLAUDE.md](CLAUDE.md)

## First-time setup

1. **Install**: `npm install`
2. **Database** (Supabase dashboard → SQL Editor → New query). Run each file's full contents, in order:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_rls_policies.sql`
   3. `supabase/migrations/003_catalogue_search_claims.sql`
   4. `supabase/seed.sql`

   All files are idempotent: re-running them is safe. If you already ran the Milestone 2 versions of 001/002,
   just run `003` (it adds catalogue search and claim review on top).
3. **Environment**: copy `.env.example` to `.env.local` and fill
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Project Settings → API / API Keys)
   - `SUPABASE_SERVICE_ROLE_KEY` (same page, *secret* — server only)
   - `NEXT_PUBLIC_APP_URL` (the URL printed on QR stickers; your production domain before printing)
4. **Auth settings** (Authentication → Sign In / Providers → Email): keep Email enabled. Staff accounts are created by
   the app with confirmed emails, so "Confirm email" can stay on. Turn **off** "Allow new users to sign up" — nobody
   should self-register with the anon key.
5. **First admin**: `npm run create-admin` and answer the prompts.
6. **Run**: `npm run dev` → http://localhost:3000 → sign in with the employee ID and password.

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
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
