# Phase 3 "Wow Wave": expo print kit now, dealer radar and sharing in January

Status: **approved 2026-12-09** (planning session, no code changed). Expo: **2026-12-22**.
Each batch runs in its own fresh Sonnet session. Each starts by reading `CLAUDE.md`, `DESIGN.md` and this file, and ends by ticking its box below and in `docs/TASKS.md`.

## Progress checklist
- [x] **Batch A** (Dec 10–11, no SQL): expo print kit, in-house only: tent cards + visitor scan-to-WhatsApp QR
- [ ] Verification Dec 12–16 on `npm run dev`: Phase 2 (dealer onboarding, payloads per price policy, enquiry, complaints, pickup) + Batch A prints and scans
- [ ] Real phones Dec 17–21, freeze Dec 21
- [ ] **Batch B** (January, `034_dealer_engagement.sql`): dealer radar (owner only), terms v2, invite QR
- [ ] **Batch C** (January, no SQL): share cards, co-branded dealer lookbook, New badge, New since your last visit, Similar pieces

## Owner decisions (2026-12-09)
- **In-house first, zero dealer leak.** Before Dec 22 nothing dealer-facing changes. Batch A is staff and print only.
- **Radar = owner only** (`app.is_admin()`). No manager or salesperson access; no salesperson Home card.
- **Terms v2**: a 4th line, `DEALER_TERMS_VERSION = 2`, every dealer accepts once (dealers onboarded at the expo accept again in January).
- **Every dealer PDF keeps the diagonal watermark** at ~4% opacity, customer-facing lookbooks included.
- No priced PDF or share image for dealers (for a DP-policy firm the display price is DP).

## What the code already has (verified 2026-12-09)
- Dealer lookbook PDF: `/api/dealer/lookbook-pdf` from the enquiry list, price-free (`loadDealerLookbookProducts`, `assertPriceFree`), `LB-…` ref, "Prepared by <name>, <firm>", diagonal watermark at 0.09 opacity (`src/lib/pdf/lookbook-pdf.ts`).
- Hide prices (signed cookie, zero price keys); PIN deferred since Phase 2.
- Owner scoreboard "Top Viewed & Quoted Models" (`customer_visits.interested_product_ids` + quotes) and the price audit log.
- "Recently added" strips sort by `updated_at`; `dealer_products` exposes `created_at` (031:767).
- `staff_devices.last_seen_at` is written only at sign-in (`src/lib/device/lock.ts:190`): no "last active" today.
- `specs.dimensions` is free text in mixed shapes; fill rate on Cloud unknown.
- `/p/<SKU>` needs a staff sign-in: a visitor scanning a sticker with their own phone lands on `/login`.
- Price-free label facts: `src/lib/qr/label-info.ts` (public views + `assertPriceFree`); sticker PDFs in `src/lib/qr/stickers.ts`; QR base URL `getQrBaseUrl()`; `whatsappLink()` in `src/lib/money.ts`; company phone in `app_settings` company profile (owner / order readers only).
- `sharp` is used server-side (`src/lib/pdf/pdf-images.ts`); jsPDF has only built-in fonts unless a TTF is embedded.
- QA debt: `docs/TASKS.md` marks every Phase 2 batch "Not verified: any screen in a browser".

## Verdict on the candidates
| # | Candidate | Verdict |
|---|---|---|
| 1 | Silent dealer active-time radar | **Batch B (January), owner only.** Active minutes from a server-throttled heartbeat, daily rollups only, views logged server-side. Limit: a dealer who lifts their own Supabase token can read `dealer_products` directly without a trace (fix later: dealer reads behind counting RPCs). |
| 2 | Co-branded dealer lookbook | **Batch C (January)**, price-free, watermark kept at ~4%. |
| 3 | Dealer shop-floor PIN | Deferred (January or later). |
| 4 | Scale SVG | Deferred; measure the dimensions fill rate first. |
| 5 | Project moodboards | Deferred. |
| 6 | Expo tent cards | **Batch A**, with the scan-to-WhatsApp QR. |
| 7 | New drops / pairs well | "New" badge + Similar pieces in **Batch C**; story circles and "Pairs well with" cut. |
| 8 | Demand radar | Folded into **Batch B** (owner only). |
| P1 | Scan → WhatsApp QR | **Batch A.** |
| P2 | Invite QR at the stall | **Batch B (January).** |
| P3 | Share cards (WhatsApp status) | **Batch C.** |
| P4 | Radar action surface | **Batch B**: owner Home Dealer pulse + `/admin/dealers` only. |
| P5 | Tracked web lookbook (`/l/<token>`) | Deferred; second public page, needs an owner decision on rule 8. |

## Rules for every batch
- Supabase Cloud only; **never** `dev:local`, `local:supabase`, `local:reset`, `local:smoke` or PGlite. Run with `npm run dev`.
- Every route / action authorizes first and validates with Zod; never trust a client price, policy, org or role.
- Nothing new reads a base table for a price-free viewer; dealer reads only through `src/lib/dealer/catalogue.ts`.
- New screens follow `DESIGN.md` (light only, semantic and radius tokens, 44 px targets, sentence case, VESLA / Wonderwud / General as written), then `web-design-guidelines` + `unslop-ui`.
- Gate: `npm run typecheck`, `npm run lint`, `npm run build` (exit 0); Batch B also `npm run cloud:sql` and the user pastes 034.
- Update `docs/TASKS.md` and this checklist; Batch B also `docs/DB_SCHEMA.md` and `CLAUDE.md`.

## Batch A: expo print kit, in-house only (Dec 10–11, no SQL)
**Scope: staff app and printed cards only. No file under `src/app/(dealer-app)`, `src/app/(dealer-public)`, `src/components/dealer` or `src/lib/dealer` changes.**
- **Tent cards** in `/admin/qr-studio` (owner or `manage_products`): new `src/lib/qr/tent-cards.ts` (jsPDF, built in the browser like the stickers).
  - Formats: **A5 fold tent** (A5 landscape, two identical faces, the top face rotated 180° so both read upright when folded, fold line marked) and **A6 flat card** (portrait, for acrylic stands).
  - Content: brand mark (VESLA spaced caps / Wonderwud / General) in that brand's palette from `DESIGN.md`; model name in embedded Cormorant Garamond (OFL TTF under `src/lib/pdf/fonts/`, `addFileToVFS`); colour dots with names; three spec lines (frame material, dimensions, MOQ or availability; skip empty ones); the QR with the caption "Scan to enquire on WhatsApp"; small SKU. Plus Jakarta is not available in jsPDF: labels stay helvetica.
  - **Zero prices**: facts only from `label-info.ts` (extend it with `specs`; keep `assertPriceFree`). No ₹ anywhere.
- **QR target** picker: "Visitor WhatsApp enquiry" (default) or "Staff product page" (`/p/<SKU>`, as the stickers).
  - WhatsApp payload: `whatsappLink(<number>, "Hello INDFURN, I'm interested in <Name> (<SKU>), seen at <event>.")`. Number and event label are typed in the studio form (event default "the INDFURN expo"); prefill the number from the company phone only when the page can already read it. No new settings key, no SQL.
  - Validate the number with the existing Indian mobile rule; show the exact message text as a preview before printing.
- **Staff scanner**: a new `parseExpoWhatsappQr(text)` in `src/lib/qr/payload.ts` accepts only `https://wa.me/<digits>?text=…` and extracts the SKU from the `(<SKU>)` pattern (strict SKU charset, uppercase). Wire it **only** into the staff `/scan` dispatch (`src/app/(internal)/scan/scan-view.tsx`), so it opens `/p/<SKU>`. `parseProductQr` stays unchanged, because the dealer complaint form (`(dealer-app)/dealer/complaints/new/complaint-form.tsx`) also uses it; the dealer scanner and `/pickup` are not changed.
- Verify: gate; print one A5 tent and one A6 at 100% scale and fold the tent; scan both with an iPhone and an Android camera (WhatsApp opens with the right number and text); scan with staff `/scan` (opens the product); text search of the PDF for ₹ / price / MRP / DP finds nothing; signed in as a dealer, nothing changed.

## Batch B: dealer radar (owner only) + invite QR (January) · `034_dealer_engagement.sql`
**SQL** (load `supabase-postgres-best-practices`; idempotent; `security definer` + `set search_path = ''`; mirrored into 001 / 002; run after 033 and again after any 030–033 re-run):
- `dealer_usage_daily` (pk `profile_id, day` in IST; `dealer_org_id`, `active_minutes` 0–1440, `opens`, `product_views`, `priced_rows`, `night_minutes`, `first_ping_at`, `last_ping_at`) and `dealer_product_views_daily` (pk `profile_id, day, product_id`; `views`). RLS on, **no policies**, no table grants.
- Writes (dealer's own session; dealer + `app.session_ok()` + active approved login + ACTIVE firm; increments only):
  - `dealer_activity_ping(p_kind text)` ('open' | 'tick'): a tick counts only if the last one is ≥ 50 s old; 23:00–05:00 IST also adds `night_minutes`.
  - `dealer_log_view(p_product uuid)`: only for a product visible to the caller in `dealer_products`.
  - `dealer_log_rows(p_count int)`: 0–100 per call, priced screens only.
- Reads, **owner only** (`app.is_admin()`, else raise 42501): `admin_dealer_engagement(p_days int)` (per person Today / 7 d / 30 d minutes, opens, last active, flags computed at read time) and `admin_dealer_demand(p_days int)` (most-viewed products vs `dealer_enquiries` lines). Dealers, managers and salespeople read none of it.
- Flags (advisory only, never an automatic action): Sleeping (activated, no ping 14 days), Hot (≥ 20 min in 7 d and no enquiry in 7 d, or one product opened 3+ times), Priced spike (priced rows today > 150 and > 3 × the person's 30-day median), Night browsing (≥ 20 night minutes in a day).

**TS**
- `components/dealer/activity-beacon.tsx` in the dealer layout only: visibility + last interaction (pointerdown, keydown, scroll, touchstart within 120 s); every 60 s while active, and `navigator.sendBeacon` on `visibilitychange` hidden / `pagehide`, to `POST /api/dealer/ping` (`authorizeDealer`, Zod, rate limit, calls the RPC). Renders nothing; the dealer never sees a timer, figure or warning.
- Server logging in `(dealer-app)/dealer/products/[id]` and the catalogue through `after()` (never blocks the render).
- Terms: `DEALER_TERMS_VERSION = 2`, 4th line: "INDFURN records how often and how long this app is used and which products are opened, to serve your firm better."
- UI, owner only: `/admin/dealers` activity line per firm and per person, a "Needs attention" pill and quiet `gold-soft` advisory chips, rendered only when the viewer is `super_admin` (managers with `manage_customers` also open this page and must see no activity); owner Home "Dealer pulse" card in its own `<Suspense>` (active today, hot, sleeping, flags → `/admin/dealers?view=attention`). No salesperson card.
- **Invite QR** (P2): `components/dealer/issued-invite.tsx` shows a large QR of `<getQrBaseUrl()>/dealer/join/<code>`; the token stays text behind a "Show token" tap and is never in the QR.
- Verify: gate + `cloud:sql`; paste 034; with a test dealer on `npm run dev`: a background tab and a locked phone add nothing; 3 active minutes read back as 3; calling the RPC in a loop adds at most one minute per 50 s; no dealer screen or payload carries a usage figure; a manager with `manage_customers` and the assigned salesperson see no activity (page and RPC); the invite QR opens the join page and registration still needs the token and the invited mobile.

## Batch C: share and discover (January, no SQL)
- **Share cards** (P3): `components/share-card.tsx`, canvas 1080 × 1350 in the browser (`document.fonts.ready`, signed photo with `crossOrigin`), Web Share with a file, download fallback. Photo in the chosen colour, name in Cormorant, brand, finish dots, two key specs, contact (dealer app: firm + firm phone; staff app: the salesperson). **Always price-free**: narrow explicit props, never the priced card object. On the staff product page (hidden in Present mode) and the dealer product page.
- **Co-branded dealer lookbook**: new `coBrand` meta in `src/lib/pdf/lookbook-pdf.ts` (firm name + firm phone lead the cover, "Collections by INDFURN" small, no INDFURN phone), used by `/api/dealer/lookbook-pdf`. Price-free. **Diagonal watermark kept on every dealer PDF, opacity lowered to ~0.04.**
- **"New"** badge (created ≤ 14 days) on staff and dealer product cards; Home strips sort by `created_at` (check that `products_public` exposes it, else keep `updated_at` there).
- **"New since your last visit"** on dealer Home from a device-local `localStorage` timestamp (no server).
- **Similar pieces** rail (same brand, overlapping category, 6) on both product pages, read only through `src/lib/catalogue.ts` / `src/lib/dealer/catalogue.ts`.
- Verify: gate; share a card to WhatsApp on iPhone and Android; in DevTools, share-card props and the Similar rail carry no price key for a NO_PRICE or hidden login; a DP-policy dealer's lookbook has no price and shows the watermark.

## Deferred (after Batch C)
PIN customer mode · dimensions strip, then a scale SVG · project moodboards · tracked web lookbook (rule 8 decision) · dealer reads behind counting RPCs (closes the radar's token blind spot).

## Read-only check before the scale-diagram decision
```sql
select count(*) as published, count(*) filter (where coalesce(specs->>'dimensions','') <> '') as with_dimensions from public.products where publish_status::text = 'PUBLISHED' and is_active;
```

## Honest risks
- Batch A's printed QR points at a phone number typed on the day: a typo prints on every card. The studio previews the exact link; test-scan one card before the print run.
- Embedding Cormorant adds ~200 KB to the studio's PDF code (loaded only on that page).
- The radar (January) is advisory: watermarks and logs deter, they do not prevent.
- Phase 2 still needs its first browser pass; Dec 12–16 is reserved for it.
