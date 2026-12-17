# Dec 16 management review: upgrade plan (Batches A1, A2, B3, C4, C5)

Written 2026-12-16 from a read-only audit of the code at commit `0324329`. Each batch below is self-contained: open a fresh Sonnet session, paste the batch's **Start here** brief, and work only on that batch.

- **Track A (pre-Expo)**: A1 and A2. Independent of each other; run in either order.
- **Track B + C (post-Expo, operations)**: B3, then C4, then C5 (each needs the one before).

## Rules for every batch

- Read `CLAUDE.md` first. **Never** run `dev:local`, `local:reset`, `local:smoke`, `local:supabase` or anything PGlite. Run the app with `npm run dev` against Supabase Cloud.
- Load the `supabase-postgres-best-practices` skill before any SQL. Every migration is idempotent, compares enum values as text (`role::text = '…'`), needs no ownership of `storage.*` / `auth.*`, carries `>>> 0NN:schema` / `>>> 0NN:access` markers, and ends with a one-row check query whose columns are named `…_expect_<value>`.
- After a migration: `npm run cloud:sql`, then the owner pastes the regenerated `supabase/cloud_setup/` file(s) in the Cloud SQL Editor and reads the check row. Update `docs/DB_SCHEMA.md`.
- Price-free rules (CLAUDE.md rule 1) apply to every new dealer and ops payload: no `price`, `dp_*`, `mrp_*`, `price_delta`, `cost` key, not even `undefined`.
- New screens: `frontend-design` while building, `web-design-guidelines` and `unslop-ui` as the final pass. Every new route under `(internal)` gets a `loading.tsx`. Links use `@/components/app-link`.
- Verification gate for every batch: `npm run typecheck`, `npm run lint`, `npm run build`, the migration's check row on Cloud, a browser pass at 375 / 768 / 1024 px with test logins, and a DevTools network check for price keys on dealer and ops screens. Then tick `docs/TASKS.md` and update the matching CLAUDE.md section.

## Decisions already made

| Topic | Decision |
|---|---|
| Second company | **Vinmore** (code spelling; Staff IDs `VN…`). Every ID-card QR carries the **INDFURN** logo. |
| Dealer reference code | Shown on **every** dealer product view, priced or not. Glass tag only on the product detail photo and the lightbox; grid cards get a small plain-text ref line. |
| Out of stock | Switched by the owner and `manage_products` holders. Product stays visible, blurred, with a badge. |
| Dealer complaints gate | Owner switch (off by default) + a list of pilot dealer firms. |
| Return SLA | 24 hours (`app_settings.return_sla`). |
| Accounts | Records the credit note **reference text only**, never an amount. |
| `REPAIR_SERVICE` | `ops_service` owns the action and the status; `ops_dispatch` gets a view-only coordination task. |
| Handover voucher | Opens for `ops_dispatch`, `ops_service` and approvers. |

## Pending owner inputs (safe defaults until supplied)

| Input | Default used until then |
|---|---|
| `LEGAL_ENTITY` registered name, office address, legal email (audit item M2) | **Left out of A1.** Filling it changes the agreement text, bumps `DEALER_TERMS_VERSION` and makes every dealer accept again, so do it as a one-line follow-up once the values arrive. |
| INDFURN and Vinmore addresses for ID cards | `address: null` in `src/lib/entities.ts`; the card prints no address line. |
| Existing `VN` staff on Jan 1 | Tagged by hand with the Organisation picker (A2). No bulk update. |
| Sales app `short_name` | "INDFURN Sales" (13 characters, may truncate under an iPhone icon). |
| Hosting plan | The SLA design works on Vercel Hobby (daily cron backstop) and Pro (every 10 min). |

## Audit: built vs. to do

| Item | Today | Gap |
|---|---|---|
| H1 media-only live price read | Fixed in 042 | none |
| M1 photo-share prefetch | Fixed: `use-photo-share.ts` fetches at the tap | none |
| M2 `LEGAL_ENTITY` | `officeAddress` and `legalEmail` are `null` | open, waits for owner values |
| L1 push direct insert | Fixed in 042 (insert / update revoked) | none |
| L2 resubmit ownership | Fixed in 042 | none |
| Dealer complaints | Dock tab, Home tiles and banner, `/dealer/complaints/*`, `dealer_submit_complaint` | no gate |
| Home complaint banner | `ComplaintAlertCard` at the top of both Home branches | remove |
| Out of stock | `specs.availability` (Ready stock / Made to order / Limited stock), present in every product view | new value, blur, badge, toggle |
| Lookbook | "Prepared for" name only | location line, colour disclaimer |
| Dealer trace | 6-character HMAC per login beside the price, priced screens only; 2.4% watermark; `/admin/dealers` lookup | per login + product code, all dealer views |
| ID card | Code 128 barcode, Staff ID, department, live `/id/<token>` QR, wordmark, free-text `organisation` | logo in QR, wording, entity picker |
| PWA | Staff "INDFURN" (id `/`), dealer "INDFURN Dealer" (id `/dealer`), owner (id `/owner`) | rename two, add Team |
| Complaints | 7 statuses, 4 decisions, one pickup token, 3 alerts | stages 1 to 5 |
| Discontinued items | Free text + photos already accepted, no invoice or 7-day rule | wording only |

## Architecture

### Roles for Dispatch, Receiving, Warehouse Manager, Service and Accounts

- One new internal role **`ops_staff`** (the "INDFURN Team" login) plus five duty flags in `profiles.permissions`: `ops_dispatch`, `ops_receiving`, `ops_warehouse` (Warehouse Manager: confirms triage, gets SLA escalations), `ops_service`, `ops_accounts`.
- Do not revive `warehouse_staff` or `accounts_staff`: 028's `profiles_retired_roles_inactive` constraint forbids it, and re-running 028 deactivates any manager whose department matches warehouse or accounts.
- **Zero price by construction**: `app.is_price_blocked('ops_staff', …)` returns true (SQL and `isPriceBlocked` in TS). The ceilings then never store `view_mrp`, `view_dp`, customers, orders, products, team or media for them, and RLS only lets them read `products_public`. `ops_*` keys exist only for `ops_staff` (the owner holds all). Ops RPCs select no price or cost column, and `assertPriceFree` learns `cost` keys.
- A Warehouse Manager is `ops_staff` + `ops_warehouse`, never role `manager` (managers default to MRP and DP). The owner creates ops staff in `/admin/employees`.
- **Drivers** are any active `ops_staff`, with or without a duty. Today's driver accounts (`marketing_staff`, every switch off, `isPickupOnly`) move to `ops_staff`.
- Routes live under **`/ops`**, because `/team` is already the manager's team page.

### SLA escalation without new infrastructure

- Status is right on every read: a receive / triage task stores `due_at = now() + return_sla`, and the Warehouse Manager's dashboard marks it Overdue live. The alert is only a nudge.
- `ops_claim_overdue_escalations()` (service role) sets `escalated_at` once on overdue, untriaged tasks and returns them; the server then calls `notifyUsers` for `ops_warehouse` holders. It is idempotent, so extra triggers are harmless.
- Triggers: a sweep in `after()` on internal requests, throttled to once per 10 minutes per instance (working-hours traffic acts as the clock), plus a Vercel Cron backstop on `/api/cron/sla` guarded by `CRON_SECRET` (daily on Hobby, every 10 min on Pro). Later option: Supabase `pg_cron` + `pg_net` calling the same route.

### Anti-leak reference code (stateless, no table)

- Format **`<login 6>-<product 4>`**, for example `8K4M2P-7QXA`. The login part is today's `dealerTraceCode`, so codes on photos already shared still trace. The product part is HMAC(`dealer-ref:<DealerID>:<product_id>`) under `VISIT_COOKIE_SECRET`, in the same Crockford alphabet.
- A dealer cannot forge another login's code or carry a product part across logins. Lookup on `/admin/dealers`: match the login part over `admin_list_dealers` (as today), then recompute the product part over that firm's visible products and show the match with its thumbnail (if two match, show both).
- Placement: a small glass tag inside the photo frame, bottom-centre over the product's base, on the **product detail photo and the lightbox only**; grid cards carry a plain-text ref line. It is a CSS overlay, not baked into the file, so the one-link-per-file egress cache (`signed-url-cache.ts`) is untouched. The 2.4% watermark stays as a second layer.

### Three installable apps on one origin

| App | Manifest | id / scope / start_url | Linked from |
|---|---|---|---|
| **INDFURN** (dealers) | `/dealer/manifest.webmanifest` | `/dealer` / `/dealer` / `/dealer/login` (id kept so installs survive) | dealer layouts |
| **INDFURN Sales** | `/manifest.webmanifest` | `/` / `/` / `/` | root layout (staff pages) |
| **INDFURN Team** | new `/ops/manifest.webmanifest` | `/ops` / `/` / `/ops/login` | `/ops/*` layouts only (same swap as `src/app/owner/login/layout.tsx`) |
| INDFURN Owner (existing) | unchanged | `/owner` | owner door |

- Same logo, three icon backgrounds from `npm run icons` (`scripts/generate-pwa-icons.ts`): dealer warm ivory with a small "Partner" cue, Sales the current alabaster, Team deep slate. The in-app canvas stays `#F4F1EB`.
- Android Chrome installs manifests with different `id`s as separate apps even when scopes overlap (the owner app already relies on it). iOS takes the name and icon from the page's `apple-mobile-web-app-title` and touch icon at "Add to Home Screen", and each Home Screen app has its own cookies, so people sign in inside each one.
- `public/sw.js` stays one worker that caches static files only. Add `/ops`, `/complaints`, `/pickup`, `/pending` to `NEVER`, bump `STATIC_CACHE`, and route `notificationclick` three ways (`/dealer`, `/ops`, everything else). The Team manifest answers 404 on a paired shared tablet, like the owner manifest.

---

## Batch A1 (pre-Expo): complaints gate, Home, out of stock, lookbook

**Migration** `supabase/migrations/044_dealer_complaints_gate.sql` (run after 043).

### Start here
> Implement Batch A1 of `docs/DEC16_UPGRADE_PLAN.md`. Read CLAUDE.md and the "Rules for every batch" section first. Cloud only, no PGlite. Do not touch `LEGAL_ENTITY`.

### SQL (044)
- Seed `app_settings` key `dealer_complaints` = `{"enabled": false, "pilot_org_ids": []}` (`on conflict do nothing`).
- `app.dealer_complaints_open(p_org uuid) returns boolean`: enabled, or `p_org` is in `pilot_org_ids`. Security definer, `search_path = ''`.
- `dealer_submit_complaint`: the 033 body plus one check at the top, refusing with "Complaints are not open yet" when closed; mark it `(044)`.
- Only the owner writes the key (same restrictive pattern as other owner settings).
- Check row: setting present, function carries `(044)`, anon cannot call it.

### App
- `src/lib/dealer/features.ts` (server-only): `dealerComplaintsOpen(orgId)`, read once per request (React `cache`).
- Hide when closed: the Complaints tab in `src/components/dealer/dock.tsx`, the Complaints tile and decision / pickup banner on dealer Home, every `/dealer/complaints/*` page (redirect to `/dealer`), and `src/app/(dealer-app)/dealer/complaints/actions.ts` (refuse). Staff complaint screens stay as they are.
- `/admin/settings`: owner switch plus a pilot-firm picker (ACTIVE firms from `admin_list_dealers`).
- Home: remove `ComplaintAlertCard` from both branches of `src/app/(internal)/(home)/page.tsx` (and the `listComplaintQueue('action')` read that only feeds it). Make sure the top-bar Complaints count appears for every user with the `complaints` capability, including people who also have Pending.
- Out of stock:
  - Add `'Out of stock'` to `AVAILABILITY_OPTIONS` in `src/lib/specs.ts`; update `src/lib/validation/product.ts`, `src/lib/validation/import.ts` and the import help text.
  - Carry `availability` on catalogue card payloads (`src/lib/catalogue.ts`, `src/lib/dealer/catalogue.ts`) and add it to the listing `scope` hash.
  - Staff and dealer cards and product pages: photo `blur-[2px] saturate-50`, glass "Out of stock" tag. Kiosk slides (`src/lib/kiosk.ts`) skip these products.
  - Toggle on `/admin/products/[id]` for the owner and `manage_products` (`requirePermission`); switching back asks Ready stock / Made to order / Limited stock (default Ready stock).
  - Add to quote and dealer Add to cart stay available; the dealer enquiry text (`src/lib/dealer/enquiry-text.ts`) marks the line "(out of stock)".
- Lookbook (`src/lib/pdf/lookbook-pdf.ts`, `src/app/api/docs/lookbook-pdf/route.ts`, `src/app/api/dealer/lookbook-pdf/route.ts` and the forms that post to them):
  - Optional `customerLocation` (trimmed, max 120) in both zod schemas and `LookbookMeta`, printed under the "Prepared for" name on the cover. Not stored.
  - Fixed disclaimer, last page and a short footer note: "Colours and finishes are shown as accurately as photography and screens allow. Natural materials, production batches and lighting can make the delivered piece differ slightly in shade, grain and texture. Please see a physical sample when an exact colour match matters."

### Verification
- Gate (see rules), plus: with the switch off, a test dealer sees no Complaints tab, `/dealer/complaints` redirects and the RPC refuses; add the firm to the pilot list and it all appears; `npm run dealer:probe` still reaches nothing.
- An out-of-stock product shows blurred with the badge on staff and dealer grids and detail at 375 px, and is absent from the kiosk.
- A lookbook PDF with and without a location; disclaimer present; still no ₹ in the file.

---

## Batch A2 (pre-Expo): reference code, ID card, Vinmore, app names

**Done 2026-12-16** (code; the phone, print and install checks under Verification are open in `docs/TASKS.md`).

**No migration.**

### Start here
> Implement Batch A2 of `docs/DEC16_UPGRADE_PLAN.md`. Read CLAUDE.md and the "Rules for every batch" section first. No SQL in this batch.

### Reference code
- `src/lib/dealer/trace-code.ts`: add `productRefCode(employeeCode, productId)` (4 characters) and `parseRefCode(input)` returning `{ login, product | null }`; keep `dealerTraceCode` and `normalizeTraceCode` working for old 6-character codes.
- `src/lib/dealer/viewer.ts`: set `traceRef` for every dealer viewer, priced or not (watermark stays priced-only).
- `RefTag` component (`src/components/dealer/ref-tag.tsx`): glass tag, bottom-centre inside the photo frame, on `product-view.tsx` and in the lightbox overlay slot. Grid cards (`dealer-card.tsx`) get only a small muted text line with the code. Keep the code beside prices in `DealerPriceLine`.
- `/admin/dealers` "Trace ref code" (`traceDealerRefCode`): accept `XXXXXX` and `XXXXXX-YYYY`, return the login (Dealer ID, firm, name) and, with a product part, the matching product(s) with SKU and thumbnail.
- Update the dealer agreement only if its text stops matching what is shown; if so, bump `DEALER_TERMS_VERSION` and say so in the summary.

### ID card and public page
- `src/lib/qr/id-card.ts`: card QR at error correction level H with the INDFURN mark (`public/icons/icon-192.png`, at most 20% of the QR area, white padding) on the PDF and the `/account` preview, for INDFURN and Vinmore staff alike.
- `src/app/id/[token]/page.tsx`: footer "Verified employee · Active credential · Checked <date>"; inactive screen "Inactive credential" with "This person is not an active employee." (avoid "Terminated": someone on leave would read as fired).

### Entities
- `src/lib/entities.ts`: `ENTITIES = { INDFURN: { label: 'INDFURN', idPrefix: 'IN', address: null }, VINMORE: { label: 'Vinmore', idPrefix: 'VN', address: null } }`, `entityOf(profile)` from `organisation` (falls back to the ID prefix).
- `organisation` becomes a two-option picker (INDFURN / Vinmore) in `/admin/employees`, `/team` and `/admin/staff-media`; existing column, no SQL. Add forms suggest the ID prefix from the choice.
- `Credential` (`src/components/staff/credential.tsx`) masthead: wordmark for INDFURN, "VINMORE" in the same type for Vinmore. Printed card prints the entity address line only when one is set.
- `/admin/employees`: entity chip on rows and an entity filter pill.

### App names (dealers install at the Expo)
- `src/app/dealer/manifest.webmanifest/route.ts`: name and short name "INDFURN", description without "dealer"; partner icon set.
- `src/app/manifest.webmanifest/route.ts`: "INDFURN Sales" / "INDFURN Sales".
- `scripts/generate-pwa-icons.ts`: partner (warm ivory + small "Partner" cue) and sales colourways; `npm run icons`. Matching iOS titles and touch icons in the root and dealer layouts.

### Verification
- Gate, plus: print one INDFURN and one Vinmore card, scan both with a phone camera (the logo QR must still read); switch a test person inactive and the card page flips at once.
- Screenshot a dealer product page (price-free and priced), type the code into `/admin/dealers` and get the login and product.
- Install the renamed dealer and sales apps on one Android phone and one iPhone; note what happens to an already-installed icon.

---

## Batch B3 (post-Expo): INDFURN Team foundation

**Done 2026-12-16** (code and migration file; pasting 045 on Cloud and the device checks under Verification are open in `docs/TASKS.md`). The driver move takes every `marketing_staff` account with all switches off, whatever its designation.

**Migration** `supabase/migrations/045_ops_role_and_duties.sql` (run after 044; again after re-running 028, 036 or 043).

### Start here
> Implement Batch B3 of `docs/DEC16_UPGRADE_PLAN.md`. Read CLAUDE.md, the "Rules for every batch" and the "Roles" and "Three installable apps" architecture sections first. Cloud only.

### SQL (045)
- `alter type public.user_role add value if not exists 'ops_staff';` (every later use compares `role::text`, so the same paste works).
- `app.permission_keys()`: 8 to 13 keys (`ops_dispatch`, `ops_receiving`, `ops_warehouse`, `ops_service`, `ops_accounts`).
- `app.is_internal_role` includes `ops_staff`; `app.is_price_blocked` true for `ops_staff`; `app.default_permissions('ops_staff')` = `view_catalogue` only; `app.effective_permissions`: `ops_*` only for `ops_staff`, and an `ops_staff` holds nothing but `view_catalogue` and `ops_*`.
- `app.guard_profile_write`: the owner alone sets `ops_staff` and `ops_*` (managers cannot).
- `app.has_ops_duty(text)` (session_ok + effective flag).
- Move driver accounts: `marketing_staff` with every switch off and designation like "driver" → `ops_staff` (the 028 preview pattern: a commented preview query first).
- Check row: 13 keys; `effective_permissions('ops_staff', null, '{"view_mrp":true,"view_dp":true,"manage_customers":true}')` grants none of them; anon cannot call the new function.

### App
- Parity: `src/lib/types.ts` (role, `ROLE_LABEL` "Team"), `src/lib/auth/permissions.ts` (`PERMISSIONS`, labels, `effectivePermissions`, `isPriceBlocked`, an "Operations" switch group shown only for `ops_staff`, `isPickupOnly` kept for one release), `src/lib/auth/roles.ts` capabilities (`ops`, one per duty; `pickup` for `ops_staff`), `src/lib/auth/portal.ts` (staff door and `/ops/login`), `getHomeRouteForUser` / `getStartScreenForUser` → `/ops` for `ops_staff`.
- `src/lib/nav.ts`: Team dock = Home (`/ops`), Catalogue, Scan, Jobs, Account; `ROUTE_PERMISSION` and middleware gate for `/ops/*`.
- `src/app/(internal)/ops/`: dashboard with an empty card per duty (filled by C4 and C5), `loading.tsx`.
- `src/app/ops/login/` door (same sign-in form as `/login`), its layout links the Team manifest and iOS title / icon; `src/app/ops/manifest.webmanifest/route.ts` (id `/ops`, scope `/`, start `/ops/login`, 404 on a shared tablet, `private, no-store`); Team icon colourway.
- `public/sw.js`: add `/ops`, `/complaints`, `/pickup`, `/pending` to `NEVER`, bump `STATIC_CACHE`, three-way `notificationclick`.
- `/admin/employees`: owner can create `ops_staff` and set duties.

### Verification
- Gate, plus: a test `ops_staff` on Cloud: catalogue, product page, scan and search carry no price key in any response; `/customers`, `/orders`, `/admin/*` refuse.
- All three apps install side by side on one Android phone and one iPhone, each opening its own start page.

---

## Batch C4: complaint stages 1 to 3, routing and dispatch

**Migration** `supabase/migrations/046_complaint_decisions_v2.sql` (run after 045).

**Done 2026-12-16** (code and migration file; pasting 046 on Cloud and the live walk-through under Verification are open in `docs/TASKS.md`). 046 already finishes a PICKUP task when the pickup is confirmed (a trigger on `dealer_complaints`), so C5 only adds the RECEIVE task there.

### Start here
> Implement Batch C4 of `docs/DEC16_UPGRADE_PLAN.md`. Read CLAUDE.md (Dealer portal complaints, Alerts), `supabase/migrations/033_dealer_complaints_pickup.sql` and `040_push_notifications_and_complaint_alerts.sql` first. Extend them; do not rebuild.

### Stage 1: registration
- `sales_register_complaint(p_org, p_product_id, p_variant_id, p_product_text, p_description, p_voice_path, p_photos)`: `app.can_work_complaint(p_org)`; new column `dealer_complaints.registered_by` (staff id; `raised_by` = the firm owner's login so the dealer sees it); storage insert policy for `complaints/<staff uid>/` for people with `manage_customers`.
- Staff "Register for a dealer" on `/complaints`; dealer form wording "Can't find it? Type its name" (discontinued items under warranty already work through `product_text`).

### Stage 2: salesperson assessment
- `complaint_inspections`: `priority` (HIGH / NORMAL), `service_location` (DEALER_POINT / CUSTOMER_POINT), `estimated_cost numeric` (internal; never in ops or dealer payloads). `sales_submit_inspection` takes them.
- Dealer text for INSPECTED becomes "Inspection done" (`src/lib/complaints/shared.ts`).

### Stage 3: office decision
- `dealer_complaints.decision` accepts RETURN, REPLACEMENT, REPAIR_SERVICE, TECHNICAL_GUIDANCE, SPARE_SUPPLY (legacy SERVICE and CREDIT_NOTE stay valid for old rows); dealer-safe sub-options `service_mode` (ON_SITE / OFF_SITE) and `charge_mode` (PAID / FOC). REJECT stays the REJECTED status.
- Internal table `complaint_decisions` (complaint_id pk, priority, service_location, approved_cost, credit_required, office_note, decided_by, decided_at): RLS approvers + the firm's salesperson; ops RPCs never read `approved_cost`.
- `office_decide_complaint` v2 (new signature; drop the old one): writes both, mints a pickup token only for RETURN / REPLACEMENT, creates tasks (below). `credit_required` defaults true for RETURN.

### Routing
- Table `complaint_tasks`: id, complaint_id, duty (`ops_dispatch` / `ops_receiving` / `ops_warehouse` / `ops_service` / `ops_accounts`), kind, role (`OWNER` = may change status, `VIEW` = coordination only), status (OPEN / DONE / CANCELLED), assignee, due_at, done_at, done_by, details jsonb, escalated_at, created_at. No price column. RLS: duty holders read their duty's rows, approvers read all; writes by RPC only.
- Matrix at decision time:

| Decision | Status owner | Also |
|---|---|---|
| RETURN | `ops_dispatch` PICKUP | `ops_warehouse` VIEW (receive task added in C5) |
| REPLACEMENT | `ops_dispatch` PICKUP + REPLACEMENT_DELIVERY | `ops_warehouse` VIEW |
| REPAIR_SERVICE | `ops_service` REPAIR (sole owner) | `ops_dispatch` VIEW (vehicle / route) |
| TECHNICAL_GUIDANCE | `ops_service` GUIDANCE | none |
| SPARE_SUPPLY | `ops_dispatch` SPARE_DELIVERY | `ops_service` PART_ID |
| REJECT | office only | none |

- RPCs: `ops_list_tasks(p_duty)`, `ops_complete_task(p_id, p_note)` (refuses VIEW rows), `ops_assign_pickup(p_complaint, p_driver_id, p_driver_name, p_vehicle_no)`. Dealer-visible columns on `dealer_complaints`: `driver_name`, `vehicle_no`, `assigned_at`.
- `/ops` dashboard cards list open tasks per duty; `/ops/jobs/[id]` task page (price-free, `assertPriceFree`).

### Pickup QR share and alerts
- `src/components/complaints/pickup-qr.tsx`: "Share" button sharing the QR PNG and token number through `navigator.share` (download fallback); never the link text.
- Dealer ticket card shows driver and vehicle once assigned.
- `user_notifications.kind` gains `COMPLAINT_ASSIGNED` (dealer) and `OPS_TASK_NEW` (duty holders); `complaint_push_targets` adds duty-holder ids (service role); senders in `src/lib/notifications/complaints.ts` with fixed sentences.

### Verification
- Gate, plus: walk one ticket per decision with test logins (dealer, salesperson, approver, each duty); dealer responses carry no inspection, cost, priority or note key; ops responses carry no cost key; a VIEW task cannot be completed; sales registration on behalf shows on the dealer's list.

---

## Batch C5: stages 4 and 5: receiving, triage, SLA, voucher, accounts

> **Done 2026-12-17** (code and `047`; the Cloud checks under Verification are in `docs/TASKS.md`). Two changes from the plan below: there is no separate `ops_receive_return` or `RECEIVED` status, since the warehouse confirmation sets the dealer-visible `received_at`; and the cron is daily on both Hobby and Pro.

**Migration** `supabase/migrations/047_returns_triage_accounts.sql` (run after 046).

### Start here
> Implement Batch C5 of `docs/DEC16_UPGRADE_PLAN.md`. Read CLAUDE.md, the "SLA escalation" section and migration 046 first.

### Receiving and triage
- `confirm_complaint_pickup` (033 body + `(047)`): on success close the PICKUP task and create an `ops_receiving` RECEIVE task with `due_at = now() + app_settings.return_sla.hours` (seed `{"hours": 24}`).
- `ops_receive_return(p_complaint, p_note, p_photos)` → dealer status `RECEIVED` ("Received at warehouse").
- `ops_recommend_triage(p_complaint, p_bucket)` with buckets DIRECT_TO_STOCK / REPAIR_TO_STOCK / REPAIR_TO_PROMO / SCRAP (Receiving), `ops_confirm_triage(p_complaint, p_bucket)` (`ops_warehouse`). Store in internal `complaint_returns` (received_at / by, recommended bucket / by, confirmed bucket / by / at).
- Alerts: pickup scan → `ops_receiving` holders first (`RETURN_PICKED_UP`).

### SLA
- `ops_claim_overdue_escalations()` (service role): sets `escalated_at` once on RECEIVE / triage tasks past `due_at` and returns them.
- `src/lib/ops/sla.ts` `sweepEscalations()`: called in `after()` from the internal layout, throttled to once per 10 min per instance; notifies `ops_warehouse` holders (`RETURN_SLA_ESCALATED`).
- `/api/cron/sla` (checks `CRON_SECRET`) + `vercel.json` cron (daily on Hobby, every 10 min on Pro).
- Warehouse dashboard shows every open return with live Overdue marking.

### Handover voucher
- `src/lib/pdf/voucher-pdf.ts` + `/api/complaints/[id]/voucher`: ticket number, date, firm, item, qty, decision, "Paid" / "Free of charge" in words, driver, vehicle, signature and seal boxes. `assertPriceFree`. Opens for `ops_dispatch`, `ops_service` and approvers (route check + an RPC that returns only these fields).

### Accounts closure
- After a confirmed triage on a ticket with `credit_required`, create an `ops_accounts` CREDIT_NOTE task (`CREDIT_NOTE_NEEDED` alert).
- `ops_record_credit_note(p_complaint, p_ref)` (reference text, max 60, no amount): stores `credit_note_ref` on `dealer_complaints` (dealer-visible), closes the task, sets `CLOSED`, alerts the salesperson and the dealer (`CREDIT_NOTE_DONE`).
- Tickets without credit close when their last OWNER task is done.

### Verification
- Gate, plus: set the SLA to 1 minute on a test ticket → exactly one escalation however many sweeps run; voucher PDF has no ₹ and opens only for the three groups; one RETURN ticket runs from dealer registration to CLOSED with every alert arriving once.

---

## Honest risks

- A reference tag or watermark on screen can be cropped or removed with developer tools: it deters and traces, it does not protect. Baking it into image files would break the egress cache and double storage.
- Renaming installed apps: Android updates the name and icon on its next manifest check (it may ask the person); iOS keeps the old icon until the app is added again.
- Three same-origin apps side by side on Android are still unverified on a real phone.
- The in-request SLA sweep is quiet overnight; the cron is the backstop.
- B3 changes the permission key count that both parity functions and the old smoke assume. With no PGlite runs, every migration needs a careful read and its check row on Cloud.
- Filling `LEGAL_ENTITY` later makes every dealer accept the agreement again.
