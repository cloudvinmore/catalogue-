# Launch runbook (checklist)

Work top to bottom. Tick each box on the real project, not on `dev:local`.

## 1. Database (Supabase Cloud, SQL editor)

- [ ] Back up first if the project already holds data (Database > Backups).
- [ ] **Before 011**, on an existing project, run this and fix any rows it returns (a dealer-price order on a retail or architect customer):
  ```sql
  select o.id from orders_quotes o join customers c on c.id = o.customer_id
  where o.pricing_tier = 'DP' and c.segment <> 'B2B_REGISTERED';
  ```
  The new guard covers `RETAIL` and `ARCHITECT_DESIGNER`; a `B2B_UNREGISTERED` row in the result is fine.
- [ ] New project: paste `supabase/cloud_setup/01_extensions_enums_grants.sql`, then `02_schema.sql`, then `03_policies_rpcs_buckets_seed.sql`, **each as its own query** (regenerate with `npm run cloud:sql` after any migration change). Step 3 ends with one check row: every column should read as its name says. Same content as running `001` … `020` + `seed.sql` in order. Existing project at `007`: run `008` … `020`, each as one run.
- [ ] Authentication > Sign In / Providers: switch **Allow new users to sign up** off (staff are created only by the owner, managers and the import, all through the service role).
- [ ] `013_digital_marketing_role_and_media.sql`: role `marketing_staff`, flag `manage_media`, media-only RPCs and policies. Afterwards give the Sales Manager (VN1004) `manage_products` and `manage_media` (re-run the staff import, or use the switches), then add Digital Marketing staff from Team or Staff.
- [ ] Hero banner videos (`012_hero_banner_videos.sql`): a separate private bucket `hero-videos` (MP4 / WebM, 25 MB) plus its four policies. `product-images` is not changed (product photos stay image-only, 1 MB). The bucket part on its own, if you only need that:
  ```sql
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('hero-videos', 'hero-videos', false, 26214400, array['video/mp4','video/webm'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  ```
  Run the whole file anyway: without its policies nobody can upload or play the videos. Also check the project's global upload limit (Storage > Settings) is at least 25 MB.
- [ ] If you ever re-run `002`–`009`, run `010`, `011` and `013` again afterwards (and `013` after `012`). `002` on its own needs `001` first. After re-running any of `002`, `003`, `008`, `009` or `013`–`017`, run `018` again, and run `020` again after any `002`/`008` re-run. Whenever `016` is run again, for whatever reason, finish with `022` and then `023`. Whenever `018` is run again, finish with `021`, `022`, `023` and `024` (018 alone brings back permission rules that drop Verify payments, Despatch and the gate flag; 021 also switches Verify payments / Despatch back on for Accounts and Warehouse accounts, so check those switches afterwards).
- [ ] Checks (each should return what the comment says):
  ```sql
  select count(*) from pg_proc where proname in ('search_claimable_orders','handover_customer_visit','claim_link_labels','auth_fail'); -- 4
  select count(*) from pg_trigger where tgname in ('orders_guard_tier','order_items_guard_tier','profiles_guard_write');            -- 3
  select id, public, file_size_limit from storage.buckets order by id;                                                              -- none public; claim-videos 15 MB, hero-videos 25 MB
  select has_table_privilege('authenticated', 'public.auth_attempts', 'select');                                                    -- false
  ```
- [ ] Know that `profiles.must_change_password` can only be written by the server (service role). Editing it in the SQL editor is refused on purpose. To rescue someone, reset their password in the app.

## 2. Environment variables (Vercel or the VPS `.env.production`)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from the project |
| `SUPABASE_SERVICE_ROLE_KEY` | server only, never `NEXT_PUBLIC_` |
| `NEXT_PUBLIC_APP_URL` | the final https domain. Passkeys and QR stickers bind to it: set it before anyone enrols or prints |
| `VISIT_COOKIE_SECRET` | 32+ random characters (`openssl rand -base64 48`). **The app errors on visits without it** |
| `TRUSTED_PROXY_HOPS` | Vercel: 1. Caddy only: 1. CDN in front of Caddy: 2 |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push alerts (040). Make the pair once with `npx web-push generate-vapid-keys`; subject `mailto:support@indfurn.com`. The private key is server only. Without them alerts stay in-app |
| `CRON_SECRET` | Return SLA backstop (047). 32+ random characters, server only. Vercel Cron sends it as `Authorization: Bearer …` to `/api/cron/sla`; unset, the route refuses everyone |
| `GST_MOCK_MODE` | `false` for real checks (needs `GST_API_KEY`, `GST_API_SECRET`) |
| `PAYMENT_MOCK_MODE` | anything but `true` in production, plus `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| `CSP_REPORT_ONLY` | `true` on staging for a day, then unset |
| `WEBAUTHN_ALLOWED_HOSTS`, `WEBAUTHN_ALLOW_TUNNELS` | leave unset in production |

- [ ] `NEXT_PUBLIC_*`, `WEBAUTHN_ALLOWED_HOSTS` and `WEBAUTHN_ALLOW_TUNNELS` are read at **build** time: rebuild after changing them.
- [ ] The proxy must overwrite `X-Forwarded-Host` / `-Proto` and append to `X-Forwarded-For` (Caddy's `reverse-proxy` does by default).
- [ ] Razorpay webhook: `<APP_URL>/api/webhooks/razorpay` (`payment_link.paid`, `.expired`, `.cancelled`).
- [ ] Next release: remove the old-key fallback in `src/lib/present-cookie.ts` (cookies signed before `VISIT_COOKIE_SECRET`).

## 3. Files in `public/` (read before deploying)

- [ ] Move out the two reference images that nothing uses: `Roxan - Modern Logo Branding ….jpg` and `Website for a psychologist 2026.jpg`. Anything in `public/` is downloadable by anyone.
- [ ] **Do not just delete the four `Cadeira Chicago - CGS*.jpg` files.** They are the default Home hero. They are not in git, so a git deploy will not contain them and Home would show broken images. Either upload your own banner for **all four** brand pools (step 5) before anyone uses the app, or commit images you have the right to use and update `DEFAULT_PUBLIC_SLIDES` in `src/lib/catalogue-shared.ts`.
- [ ] Confirm the owner has the right to use any photo that stays (they are also publicly downloadable).

## 4. People and data

- [ ] `npm run create-admin` against the production keys (the owner).
- [ ] Import the real catalogue (bulk import in the app) and check a few products and prices.
- [ ] `npm run import:staff -- --dry-run`, then `-- --yes`. New people get a one-time password in `.local-supabase/staff-initial-passwords.csv`.
- [ ] Hand each password over in person; they must set their own at first sign-in. Then delete the CSV.
- [ ] Warehouse and Production people: confirm no price switch is on.

## 5. Owner settings

- [ ] `/admin/settings`: company GSTIN, address, bank details, terms.
- [ ] `/admin/products/banners`: 2400 × 1350 px banners for VESLA, Wonderwud, All brands and General; set each focal point.
- [ ] `/admin/employees`: decide who gets "Manage products".

## 6. Device pass (iPhone Safari, iPad, Android Chrome)

- [ ] Install both apps (staff, owner).
- [ ] Register Face ID / fingerprint, sign out, sign in with it.
- [ ] Print one sticker and scan it.
- [ ] Customer view: enter, hand over, try a tap and a long press, exit with the PIN.
- [ ] Idle lock: leave a tablet 30 minutes (and once with the screen asleep).
- [ ] Airplane mode: "Offline" shows; reconnect: "Back online".
- [ ] Take a visiting-card photo and a claim video.
- [ ] **Warehouse DevTools audit:** sign in as a warehouse person, open the Network tab, visit Home, catalogue, a product, scan, claims, claim search. No key or value for `price`, `dp`, `mrp` or `total` anywhere.
- [ ] Console: no "Content Security Policy" messages on any screen.
- [ ] One real payment link of ₹1, paid and seen as "Payment received".

## 7. Expo day

- [ ] Tablets charged, signed in, auto-lock of the device set longer than the demo.
- [ ] Everyone has practised customer view and the exit PIN.
- [ ] Bookmark `/customers/new?quick=1` on the stand tablets.
- [ ] Mobile hotspot ready as a Wi-Fi backup.
- [ ] Locked out after wrong passwords? The owner or the person's manager resets the password: that clears the lock at once.

## Migration 014 (public staff ID card)
1. Run `supabase/migrations/014_public_staff_card.sql` after 013. It creates the private `staff-avatars` bucket and gives every profile a card token. If 002 is ever re-run, run 014 again.
2. Set `NEXT_PUBLIC_APP_URL` to the public HTTPS address BEFORE printing cards: the QR holds `<that address>/id/<token>`.
3. Reprint staff ID cards (older cards still sign in at `/login`, but phone cameras show only their text).
4. Upload real portraits in Staff or Team. Switch "Show work phone" on only for people who agree.

## Migration 015 (own photo, longer card links)
1. Run `supabase/migrations/015_own_card_and_token_strength.sql` after 014. If 013 or 014 is ever re-run, run 015 again.
2. Cards printed before 015 have a short link that no longer opens: reprint them.
3. Set `NEXT_PUBLIC_APP_URL` before building and before printing: every card and product QR holds that address.
4. `/id/*` allows 30 requests a minute per address (per server instance).

## Migration 016 (staff photos & ID cards studio)
1. Run `supabase/migrations/016_staff_media_studio.sql` after 015. If 002, 008, 013 or 015 is ever re-run, run 016 again.
2. Check as a Digital Marketing person: Home → Staff photos & IDs lists everyone except the owner; upload one portrait and open that person's public card.

## Migration 017 (profile photo uploads)
1. Run `supabase/migrations/017_restrict_avatar_uploads.sql` after 016, as one query. If 002, 014, 015 or 016 is ever re-run, run 017 again.
2. Superseded by 018: nobody but Graphics and the owner changes photos.

## Migration 018 (pending verification, staff photo lock)
1. Back up, then paste `supabase/migrations/018_pending_verification_and_photo_lock.sql` as one query, **before** deploying the app that goes with it (the new app reads `publish_status`). It ends with one check row; `marketing_with_mrp_expect_0` must be 0.
2. The same run moves any product with a 0 price to "waiting for pricing" and hides it (`products_waiting_for_pricing` in the check row). Price those on Pending.
3. Decide who is Graphics: a Digital Marketing person, or anyone with "Product images & banners" and without "Manage products" (never a manager). Managers and catalogue editors no longer open Staff photos & IDs.
4. Checks on a phone (375 px):
   - [ ] Digital Marketing: dock shows Home, Pending, Products, Banners, Staff IDs; no price anywhere (Network tab included).
   - [ ] My account shows the ID photo with no upload; My team has no photo upload.
   - [ ] Manager adds a product without photos → Graphics sees it on Pending, adds a photo, Confirm → it is in the catalogue.
   - [ ] Graphics sends a draft → manager prices it, Verify & Publish → in the catalogue. Send Back shows the note to Graphics.
   - [ ] Graphics sends a new staff request → the chosen manager approves with a password → the person signs in and must change it; the photo is on their card.
   - [ ] Warehouse manager: Pending shows only "Staff to Verify".

## Migration 019 & Migration 020 (pending repair, customer follow-ups, daily pulse)
1. Apply `supabase/migrations/019_fix_pending_and_recent_products.sql` (if not already applied) and then `supabase/migrations/020_followups_and_daily_pulse.sql` as single queries in the Supabase Cloud SQL Editor.
2. Verify the summary row returned by 020: `followups_rls_expect_1 = 1`, `followups_policies_expect_4 = 4`, `pulse_fn_expect_1 = 1`.
3. Checks on Cloud after deploying:
   - [ ] Quotation & PI PDFs render square line-item thumbnails and Amount in Words cleanly (and still generate cleanly for products without photos).
   - [ ] `/catalogue/compare` compares 2–3 products cleanly (`Compare (2/3)` tray, aligned specs, MRP-only for Retail/Architect, **zero price row** for Warehouse/Production/Digital Marketing).
   - [ ] `manage_customers` staff can schedule follow-ups (`Tomorrow`, `In 3 days`, `In 7 days`, `Custom date`) from `/customers/[id]` and when ending a visit; Home shows **Today's Follow-ups** with `Call`, `WhatsApp`, and `Done ✓`.
   - [ ] Owner (`super_admin`) sees company-wide **Daily pulse**; Managers see own team only; Warehouse / Production / Digital Marketing receive zero rupee figures in Home or `get_daily_pulse()`.
   - [ ] Bulk multi-angle photo uploader accepts multiple files / drag-and-drop with per-file WebP progress, `◀`/`▶` reorder, and 1-tap `Set as Main Photo`.

## Migration 021 (Accounts verification → Warehouse Despatch & Gate Pass QR → Security Gate Portal)
1. Apply `supabase/migrations/021_accounts_despatch_gate.sql` as one query in the Supabase Cloud SQL Editor.
2. Verify the summary row returned by 021: `gate_bucket_expect_1 = 1`, `new_tables_rls_expect_2 = 2`, `new_rpcs_expect_5 = 5`.
3. Checks on Cloud after deploying:
   - [ ] **Accounts (`/orders` & `/orders/[id]`):** Offline advances start `Pending verification`; **Verify Payment ✓** marks `Payment Verified · Sent to Warehouse` and creates `GP-YYYY-NNNN` for Warehouse; **Export Verified PIs (.xlsx)** downloads cleanly.
   - [ ] **Warehouse (`/despatch`):** Shows `Ready to Load`, `Gate Pass Issued`, `Exited Gate`, and read-only `Vehicle Photo Log`; price-free Loading Sheet + `Issue Gate Pass QR` (`INDFURN-GP:<token>`) + `Print Gate Pass Slip` PDF; **ZERO prices/totals anywhere in HTML, RSC, or QR**.
   - [ ] **Security (`/admin/employees` & `/gate`):** Owner assigns `security_staff` to gate guards (`IN1039` / `IN1040`); `security_staff` lands directly on `/gate` and sees ONLY `/gate` and `/account`; camera captures `< 150 KB` WebP number plate photos into `gate-photos`; `Scan Despatch QR` verifies `INDFURN-GP:<token>` + outgoing plate photo and **`Confirm Gate Exit ✓`** moves the pass to `Exited Gate` and stamps PI `delivered_at`.

## Migration 022 (Manager optional staff photo + instant assign + Graphics Confirm & Next)
1. Apply `supabase/migrations/022_manager_optional_staff_photo_pending.sql` as one query in the Supabase Cloud SQL Editor.
2. Verify the summary row returned by 022: `avatar_policies_expect_3 = 3` and `active_staff_without_photo` matches active non-owner staff without photos.
3. Checks on Cloud after deploying:
   - [ ] **Manager (`/team`):** Optional photo picker compresses portraits to `600px` WebP (`< 150 KB`) or toggles **"Send Photo Request to Graphics instead"**; creating assigns the staff member immediately under the manager, shows a **Request Pending** top banner + **`Photo Pending · Sent to Graphics`** row badge when unphotographed, and lets the manager add/replace direct-report photos inline.
   - [ ] **Staff (`/account`):** Regular staff still see zero photo upload controls and cannot write their own `avatar_path` or upload to `staff-avatars`.
   - [ ] **Graphics (`/` & `/pending?tab=staff-photo`):** Home shows a **`REQUEST PENDING`** banner with count and **`Review & Upload`**; `/pending` shows reporting manager (`Reports to …`), **`Photo Request Pending`** badge, **`Upload Photo`**, and **`Confirm & Next →`** / **`Confirm & Save`** with live count updates.

## Migration 023 (staff photo queue for everyone with media rights)
1. Paste `supabase/migrations/023_media_rights_staff_photos.sql` as one query in the Supabase Cloud SQL Editor, **before** testing the app that goes with it. It ends with one check row.
2. Checks:
   - [ ] A marketing person with "Product images & banners" **and** "Manage products" sees the Request Pending banner, the dock and top-bar count, and `/pending?tab=staff-photo`; **Upload Photo** → **Confirm & Next** clears the row.
   - [ ] No price anywhere on that screen (Network tab included).
   - [ ] Warehouse and production still see no staff photo queue.

## Migration 024 (Security staff and Security requests)
1. Paste `supabase/migrations/024_security_staff_requests.sql` as one query in the Supabase Cloud SQL Editor. Adding or editing Security staff under Staff works without it; sending a Security request from Staff photos & IDs needs it.
2. Checks:
   - [ ] Staff: open IN1039, set App role **Security** (department fills in, reporting line clears), Save details. Only "Security gate portal" is on, and it is locked.
   - [ ] That person signs in on `/login`, lands on `/gate` and sees only Gate and Account. Activate IN1040 first if they will use it.
   - [ ] A Security request sent by Graphics shows for the owner only; approving it creates a gate account with no manager.

## Migration 025 (discount approvals, price update on old drafts)
1. Paste `supabase/migrations/025_discount_approval_and_reprice.sql` as one query in the Supabase Cloud SQL Editor, **before** using the app that goes with it. It ends with one check row: `discount_caps` shows the two limits and `discount_triggers_expect_3 = 3`. Without it there are no approvals and nothing stops a large discount.
2. Order: after 024. **Run 025 again** whenever 007, 011, 018, 022 or 023 is re-run.
3. Set the limits: `/admin/settings` → "Discount Approval Limits" (5 % staff, 10 % manager to start). Every salesperson needs a reporting manager under Staff, or their requests reach only the owner.
4. Checks (not yet run against any database):
   - [ ] Sales: add a line with 8 % off. The product page says Manager approval is needed; on the order, "Request Discount Approval"; after stock verification "Lock and generate PI" is disabled.
   - [ ] Their manager: Pending → Discounts shows %, ₹ off, total and the reason; Approve. The salesperson sees "Discount Approved by …" and can lock.
   - [ ] Raise that line to 9 % after approval: the order is Pending again.
   - [ ] 15 % off: the manager does not get it in their list; the owner does.
   - [ ] A manager locking their own 12 % is refused until the owner approves.
   - [ ] Warehouse, Graphics and Security: no Discounts tab, `/api/pending/counts` shows `discountApprovals: 0`.
   - [ ] Change a product's price, reopen an old draft containing it: amber notice, "Outdated prices" on Orders, "Update to Latest Prices" changes the rate and keeps quantity and discount. A locked PI shows no notice.
   - [ ] "Repeat" an old order and add a product to a draft as usual (the rate check on new lines must not refuse them).

## Migration 026 (Ask Warehouse, expo scoreboard, B2B price audit)
1. Run 025 first if it has not been run. Then paste `supabase/migrations/026_stock_pings_audit_scoreboard.sql` as one query in the Supabase Cloud SQL Editor, **before** using the app that goes with it. It ends with one check row: `new_tables_with_rls_expect_2 = 2`, `ping_policies_expect_0 = 0`, `audit_policies_expect_1 = 1`, both `..._expect_false = false`, `new_functions_expect_5 = 5`.
2. **Run 026 again** whenever 018, 022, 023 or 025 is re-run.
3. Warehouse accounts need "Despatch & gate pass" switched on to get the Stock Pings tab (without it they answer from the alert on Scan).
4. Checks (not yet run against any database):
   - [ ] Sales: product page → Ask Warehouse → quantity, note → Send Stock Ping. "Waiting on Warehouse…" appears.
   - [ ] Warehouse: within about 20 s the Despatch tab shows a count; Despatch → Stock Pings, and the Scan page alert. No price anywhere (Network tab included).
   - [ ] Reply In Stock, Partial (fewer than asked) and Out of Stock on three pings; the sales screen changes within 5 s and shows the note.
   - [ ] A note with a phone number or "Rs 4500" is refused.
   - [ ] Warehouse and Graphics see no Ask Warehouse button.
   - [ ] Sales with dealer price: switch to B2B and open a product. Owner: Scoreboard & Audit → B2B Price Audit Log shows both, with Staff ID, customer and SKU. Opening the same product again within 5 minutes adds nothing.
   - [ ] Owner: start a visit, issue a quotation and lock a PI; Today's tiles, leaderboard and top models change after Refresh.
   - [ ] A manager opening `/admin/scoreboard` is sent Home.

## Showroom Kiosk (no SQL)
- [ ] Home → Showroom Kiosk: photos and names only, no price for any role. Previous, Pause, Next, Full screen and Exit work.
- [ ] More / Manage menu → switch on "Auto-Kiosk after 10 min idle" on the showroom tablet or TV only; leave it alone for 10 minutes.
- [ ] Leave the kiosk running for more than 30 minutes, press Exit: the sign-in screen appears.
- Anyone holding the device can press Exit within 30 minutes of the last use of the app. Use a TV or a tablet that stays with staff.

## Migration 027 (Accounts verify, Send to Warehouse)
Run `supabase/migrations/027_accounts_verify_send_to_warehouse.sql` (or the regenerated `cloud_setup/03`) as one query, after 026. Then sign in as IN1037: Home shows "payments waiting for Accounts verification", `/orders` opens on Payments to Verify, and each pending advance has "Verify & Send to Warehouse".

## Migration 039 (product approval gate)
Run `supabase/migrations/039_product_approval_gate.sql` as one query, after 038 and **before** deploying the app that goes with it. The last row reads `approval_guard_triggers_expect_2 = 2`. Run it again after re-running 013, 018, 026 or 036.

What changes for people: Digital Marketing and Graphics now submit products with prices for approval (Products > Submit new product) and ask for price or detail changes on live products; their photo and colour edits still save straight away. Managers with `manage_products` and the owner approve on Pending > Product Approvals. Check that the Sales Manager has `manage_products`, or only the owner can approve.

Check after deploy: submit a product as Digital Marketing, confirm it is not in the catalogue or search, approve it as the manager, confirm it now is.

## Migration 040 (push alerts and complaint alerts)
Run `supabase/migrations/040_push_notifications_and_complaint_alerts.sql` as one query, after 039 and **before** deploying the app that goes with it. The last row reads `rls_tables_expect_2 = 2`, both `expect_false` columns `false` and `anon_can_call_expect_0 = 0`.

Then set the three VAPID variables (section 2) and rebuild: the public key is read at build time. Keep the pair: a new one means every phone subscribes again.

Each person turns alerts on once ("Turn on instant alerts" on Home). iPhone and iPad: add the app to the Home Screen first (iOS 16.4 or later), then turn alerts on inside it. Shared showroom tablets get no alerts.

Check after deploy: a test dealer registers a complaint; the salesperson's phone gets the alert, Home shows the card and Call dials the dealer. Submit the inspection; the manager is alerted. Approve; the dealer is alerted and their Home shows the banner.

## Migration 047 (returns, triage, SLA, credit notes, handover voucher)
1. Back up, then paste `supabase/migrations/047_returns_triage_accounts.sql` as one query in the Supabase Cloud SQL Editor, **before** deploying the app that goes with it (the dealer complaint screens select two new columns). It needs 046.
2. Read the check row: every `..._expect_N` / `..._expect_false` / `..._expect_true` column must show that value. `return_sla_hours` reads 24.
3. **Cron secret.** Make one (PowerShell):
   ```powershell
   $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
   ```
   Vercel → the project → Settings → Environment Variables → add `CRON_SECRET` with that value for **Production** → Save → Deployments → Redeploy.
4. After the redeploy: Settings → Cron Jobs lists `/api/cron/sla` at `30 3 * * *` (09:00 IST; Hobby may start it any time within that hour). **Run** should log a 200. Opening `https://<domain>/api/cron/sla` in a browser must answer 401.
5. Escalations do not wait for the cron: any staff request sweeps, at most every 10 minutes per server instance. The cron covers a day nobody opens the app.
6. Give the duties on `/admin/employees`: Receiving (Rafi), Warehouse (the manager), Service (Anshid), Dispatch, Accounts. A duty nobody holds has nobody to alert (overdue returns then go to the owner).
7. Checks (not yet run against any database):
   - [ ] Scan a dealer's pickup QR: the receiving person gets "Return picked up" and the ticket is under Jobs → Receiving.
   - [ ] Receiving recommends a bucket: the warehouse manager gets "Return to confirm". Confirm it: the dealer's ticket reads "Received at warehouse" and nothing about the bucket.
   - [ ] On a ticket with a credit note required, Accounts gets "Credit note to record". Enter the number: the ticket closes and the dealer reads "Credit note issued · Closed".
   - [ ] Print handover voucher as dispatch: one page, no prices. A salesperson opening `/api/complaints/<id>/voucher` gets 403.

## Migration 068 (Promotions catalogue & atomic live stock)
1. Back up, then paste `supabase/migrations/068_promotions_catalogue_and_stock.sql` as one query in the Supabase Cloud SQL Editor (needs `067` first). Verify every `..._expect_*` column in the check row matches (`product_cols_expect_2 = 2`, `variant_col_expect_1 = 1`, `order_item_col_expect_1 = 1`, `ledger_rls_expect_true = true`, `ledger_direct_write_expect_false = false`, `anon_reads_ledger_expect_false = false`, `dealer_variant_cols_expect_2 = 2`, `dealer_raw_stock_col_expect_0 = 0`, `promo_triggers_expect_2 = 2`, `setting_expect_1 = 1`, `anon_rpcs_expect_false = false`, `apply_engine_open_expect_false = false`, `manage_helper_open_expect_false = false`, `finalize_helper_open_expect_true = true`).
2. Re-run `068` after any re-run of `002`, `003`, `007`, `008`, `031`, `032`, `054`, `055`, `058`, `062`, or `066`.
3. Import your clearance sheet safely in dry-run first:
   ```powershell
   npx tsx scripts/import-promo-stock.ts --file ".\promo-area.xlsx" --dry-run
   npx tsx scripts/import-promo-stock.ts --file ".\promo-area.xlsx" --apply
   ```
4. Configure Promotions & manage live stock in **`/admin/promotions`** (`More` → **Promotions & stock** for Managers with `manage_products`, or **Admin** → **Catalogue** → **Promotions & stock** for Owner): enable live toggle, optional IST campaign dates, dealer visibility, Event Day (`draft`) vs Post-Event (`issued`) stock deduction timing, and `+ Add from catalogue` / inline per-colour stock steppers.
5. Optionally link a Home banner slide in `/admin/products/banners` → **On tap, open** → **Promotions catalogue** (routes staff to `/promotions` and dealers to `/dealer/promotions`).
6. Checks:
   - [ ] Regular `/catalogue` & `/dealer/catalogue` (`All brands`, `VESLA`, `Wonderwud`, `General`) show zero promo items; standalone `/promotions` shows only promo items with live `N left` / `Sold out` badges and staff-only `· N in drafts` on product pages.
   - [ ] Adding a promo item to a draft immediately decrements stock (when `deduct_on = 'draft'`); removing or cancelling immediately restores it; two concurrent taps on the last 1 piece allow only one to succeed.
   - [ ] Dealer login opens `/dealer/promotions`, auto-hides `0`-stock promo models, never sees raw `promo_stock` or `in_draft_qty`, and gets `"Sold out — remove this item to send your enquiry."` if a carted promo item hits `0`. `NO_PRICE` dealer and `ops_staff` receive zero price keys.
   - [ ] `sales_staff`, `marketing_staff`, `ops_staff`, and managers without `manage_products` cannot see or open `/admin/promotions`.
