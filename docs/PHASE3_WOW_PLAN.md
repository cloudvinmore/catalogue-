# Phase 3 "Wow Wave": expo print kit now, dealer radar and sharing in January

Status: **approved 2026-12-09**, Wow-1 / Wow-2 added **2026-12-10** (planning sessions, no code changed). Expo: **2026-12-22**.
Each batch runs in its own fresh Sonnet session. Each starts by reading `CLAUDE.md`, `DESIGN.md` and this file, and ends by ticking its box below and in `docs/TASKS.md`.

## Progress checklist
- [x] **Batch A** (Dec 10–11, no SQL): expo print kit, in-house only: tent cards + visitor scan-to-WhatsApp QR
- Removed 2026-12-11 (owner's call): the kiosk visitor QR and the scoreboard's "Copy today's summary" from Wow-1. Their mentions below are history.
- [x] **Batch Wow-1 "The stand"** (Dec 11–12, no SQL): kiosk visitor QR, Wi-Fi-proof kiosk loop, owner "Copy today's summary" (built 2026-12-10; signed-in browser and phone checks still to run)
- [x] **Batch Wow-2 "The goodbye"** (Dec 13–14, no SQL): close-session card link, contact QR in the staff lookbook, "Show my card" QR (built 2026-12-10; signed-in browser and phone checks still to run)
- [ ] Verification Dec 12–16 on `npm run dev`, alongside Wow-1 / Wow-2: Phase 2 (dealer onboarding, payloads per price policy, enquiry, complaints, pickup) + Batch A prints and scans, then Wow-1 / Wow-2
- [ ] Real phones Dec 17–21, freeze Dec 21
- [ ] **Batch B** (January, `037_dealer_engagement.sql`): dealer radar (owner only), terms v2, invite QR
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

## Data facts (Cloud, read-only, 2026-12-10)
- 198 published (VESLA 66 · Wonderwud 76 · General 56). **Tags on 1 product. `specs.dimensions` on 0.** Availability on all 198; Ready stock 159 (80%).
- `specs.finish` is a material class (13 values: "Wood-grain laminate" 56, "Matt textured shell" 53, …), not a matchable finish.
- Colour names: **"Standard" on 100 products**, codes "RDB" / "WB", one lowercase "brown"; 1.64 colours per product. 14 names are shared by 3+ products.
- Categories are clean: Centre Table 56, Cafeteria Chair 55, Upholstered Chair 19, Counter Chair 19, Office Chair 15, Outdoor Set 11, then small ones.
- Every product was created in the last 14 days (the "New" badge below would light every card until about Dec 24).
- 12 active non-owner staff: all have an ID card token, 11 a photo. The owner has no public card.
- Code: `/kiosk` already has Ken Burns, the Cormorant title, finish dots (generic names filtered), spec chips, the brand lock and a wake lock; the lightbox zooms to 4×; the shortlist is price-free by design; the scoreboard already has date controls, the channel split and top models; the staff lookbook already prints the salesperson's name and phone.

## Verdict on the 2026-12-10 candidates
| # | Candidate | Verdict |
|---|---|---|
| 1 | Cinematic kiosk / idle gallery loop | **Wow-1**, reduced to the visitor WhatsApp QR on kiosk product slides (the rest exists). Idle showcase unchanged. No stronger Ken Burns (1200 px photos go soft on a TV). |
| 2 | Match by finish + texture loupe | Loupe **skipped** (lightbox zoom exists; 120 KB WebP shows no grain). Finish match **Batch C**, only after the colour / finish names are cleaned up. |
| 3 | Shortlist budget calculator | **Skipped**: it would put prices into the price-free shortlist on shared tablets and repeat the server-computed draft. Price-free quantities in the shortlist go to **Batch C**. |
| 4 | Expo VIP follow-up pack | **Wow-2**. iOS WhatsApp drops text shared with a file, so the card also goes inside the PDF (O1). |
| 5 | Curated room edits + Ready to ship | **Skipped as written** (1 tagged product; Ready stock is 80% of the range). Category-group "Edits" in **Batch C**. |
| 6 | Owner expo pulse + 8 PM digest | **Wow-1**: segment and brand split, follow-ups due tomorrow, "Copy today's summary". No 8 PM automation. |
| O1 | Contact QR inside the staff lookbook | **Wow-2**. |
| O2 | "Show my card" QR (avatar menu) | **Wow-2**. |
| O3 | Wi-Fi-proof kiosk loop | **Wow-1**. |
| O4 | WhatsApp enquiry triage into quick capture | **Batch C** (touches the customer write path). |

## Rules for every batch
- Supabase Cloud only; **never** `dev:local`, `local:supabase`, `local:reset`, `local:smoke` or PGlite. Run with `npm run dev`.
- Every route / action authorizes first and validates with Zod; never trust a client price, policy, org or role.
- Nothing new reads a base table for a price-free viewer; dealer reads only through `src/lib/dealer/catalogue.ts`.
- New screens follow `DESIGN.md` (light only, semantic and radius tokens, 44 px targets, sentence case, VESLA / Wonderwud / General as written), then `web-design-guidelines` + `unslop-ui`.
- Gate: `npm run typecheck`, `npm run lint`, `npm run build` (exit 0); Batch B also `npm run cloud:sql` and the user pastes 037.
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

## Rules for Wow-1 and Wow-2 (on top of "Rules for every batch")
- No SQL, no `cloud:sql`. **No file under `src/app/(dealer-app)`, `src/app/(dealer-public)`, `src/components/dealer`, `src/lib/dealer` or `src/app/api/dealer` changes.** The two batches touch different files and may run in parallel.
- 034: profile columns only through `my_profile()`; no new public route (`/id/*` stays the one public page).
- 035: the kiosk QR only appears on slides `getKioskSlides(lockedBrandView(...))` already returns; no new product read outside `src/lib/catalogue.ts` / `src/lib/kiosk.ts`.
- 036: the kiosk already refuses Digital Marketing; `getMyCardLink` refuses it too; the scoreboard stays owner only.
- No ₹ / MRP / DP in any QR, WhatsApp text, copied summary or PDF.

## Batch Wow-1 "The stand" (Dec 11–12, no SQL)
- **Kiosk visitor QR** (#1):
  - `src/lib/kiosk.ts`: add `sku_code` to the `products_public` select; `ShowcaseSlide` / `KioskSlide` (`src/lib/kiosk-shared.ts`) gain `sku`. `assertPriceFree` stays on both outputs.
  - New `src/app/kiosk/visitor-qr.tsx`, used by `kiosk-player.tsx` on product slides only (never banners): a corner `glass` card with a QR (at least 168 px, quiet zone on `surface`) of `whatsappLink(number, expoWhatsappMessage(name, sku, event))`, captioned "Scan to enquire on WhatsApp". Reuse `src/lib/qr/payload.ts`, `whatsappLink` (`src/lib/money.ts`) and `qrcode`.
  - Number and event label are set once in the kiosk control capsule and kept per device in `localStorage` (`indfurn_kiosk_visitor_qr`), validated with the existing Indian mobile rule. Off by default. The capsule shows the active number so a typo is visible. No settings key, no SQL.
- **Wi-Fi-proof loop** (O3), `src/app/kiosk/kiosk-player.tsx` only: on load, fetch each slide image once into memory (`blob:` URLs; revoke on unmount and when replaced) and play from them. While offline, skip the 30-minute `router.refresh()` and keep looping; resync quietly when `online` fires. No service-worker or disk caching. Videos keep streaming (a banner video that fails is skipped as today).
- **Owner copy-summary** (#6):
  - `src/lib/scoreboard.ts`: `getDaySplit(date)`: for the IST day, visit counts by customer segment and by `brand_presented` (owner session, RLS applies, counts only, no names), plus the number of follow-ups due the next day.
  - `src/app/(internal)/admin/scoreboard/page.tsx`: show the split under the tiles. New `copy-summary.tsx`: a client Copy button (`IconSwap`, "Copied" only when the clipboard took it) for plain text built on the server: date, visits by channel / segment / brand, top 5 models (name + SKU), follow-ups due tomorrow. **No ₹, no customer name, no phone.** No scheduled sending.
- Verify: gate; set a number, scan a kiosk QR with iPhone and Android (WhatsApp opens with "…(<SKU>), seen at …") and with staff `/scan` (opens the product); with a VESLA-locked visit only VESLA slides and QRs play; DevTools offline: the loop keeps playing 5+ minutes, then resyncs; the scoreboard split matches a hand count of today's test visits; the copied text has no ₹, name or phone.

## Batch Wow-2 "The goodbye" (Dec 13–14, no SQL)
- **One server action** `getMyCardLink()` in `src/app/(internal)/customers/actions.ts`: `requireSession`; refuses the owner (no public card), Digital Marketing (`isDigitalMarketing`) and the driver (`isPickupOnly`); reads the caller's `id_card_token` through `my_profile()`; returns `{ url: `${getQrBaseUrl()}/id/<token>`, firstName }` and nothing else.
- **Close-session card link** (#4):
  - `src/lib/lookbook-shared.ts`: `whatsappLookbookHref` takes an optional `cardUrl` and adds one line, "Save my contact: <url>".
  - `src/components/end-visit-sheet.tsx` (`SendLookbook`): pass the message as `text` to `navigator.share` (WhatsApp uses it as the caption where the platform keeps it) and the card URL to the `wa.me` fallback. After a share, a small "Send my card" link opens the customer's chat with the text (iOS drops text shared with a file).
- **Contact QR in the staff lookbook** (O1):
  - `src/lib/pdf/lookbook-pdf.ts`: opt-in meta `contactCardUrl` + `contactPhoto` (signed portrait); the closing contact block draws the portrait and a QR to the card only when they are set.
  - `src/app/api/docs/lookbook-pdf/route.ts` (staff route only) passes them. `/api/dealer/lookbook-pdf` is not touched: dealer PDFs stay as they are.
- **"Show my card" QR** (O2): new `src/components/my-card-sheet.tsx` (full-screen on `scrim`: large QR to `/id/<token>`, name, portrait) opened from the top-bar avatar menu. Hidden for the owner, Digital Marketing, the driver and in Present mode. The QR is the only link; the sheet links nowhere in the app.
- Verify: gate; close a session with 2 shortlisted pieces on Android (PDF + caption with the card link) and iPhone (PDF, then "Send my card" opens the chat); the PDF's last page shows the portrait and a QR that opens `/id/<token>`; as the owner: no QR, no card link; the sheet is hidden for the owner, EMP-007 (Digital Marketing), the driver and in Present mode; a dealer lookbook PDF is unchanged.

## Batch B: dealer radar (owner only) + invite QR (January) · `037_dealer_engagement.sql`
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
- Verify: gate + `cloud:sql`; paste 037; with a test dealer on `npm run dev`: a background tab and a locked phone add nothing; 3 active minutes read back as 3; calling the RPC in a loop adds at most one minute per 50 s; no dealer screen or payload carries a usage figure; a manager with `manage_customers` and the assigned salesperson see no activity (page and RPC); the invite QR opens the join page and registration still needs the token and the invited mobile.

## Batch C: share and discover (January, no SQL)
- **Share cards** (P3): `components/share-card.tsx`, canvas 1080 × 1350 in the browser (`document.fonts.ready`, signed photo with `crossOrigin`), Web Share with a file, download fallback. Photo in the chosen colour, name in Cormorant, brand, finish dots, two key specs, contact (dealer app: firm + firm phone; staff app: the salesperson). **Always price-free**: narrow explicit props, never the priced card object. On the staff product page (hidden in Present mode) and the dealer product page.
- **Co-branded dealer lookbook**: new `coBrand` meta in `src/lib/pdf/lookbook-pdf.ts` (firm name + firm phone lead the cover, "Collections by INDFURN" small, no INDFURN phone), used by `/api/dealer/lookbook-pdf`. Price-free. **Diagonal watermark kept on every dealer PDF, opacity lowered to ~0.04.**
- **"New"** badge (created ≤ 14 days) on staff and dealer product cards; Home strips sort by `created_at` (check that `products_public` exposes it, else keep `updated_at` there). Every product was created in late Nov / early Dec, so the badge lights every card until about Dec 24; by January it only marks real additions.
- **"New since your last visit"** on dealer Home from a device-local `localStorage` timestamp (no server).
- **Similar pieces** rail (same brand, overlapping category, 6) on both product pages, read only through `src/lib/catalogue.ts` / `src/lib/dealer/catalogue.ts`.
- **Added 2026-12-10** (from the Wow review; data facts above):
  - **Finish match** ("More in <colour> →" within the locked brand): only after a colour / finish name cleanup (replace "Standard" on 100 products, expand "RDB" / "WB", fix case). Until then a match would pair unrelated pieces.
  - **Quantities in the shortlist**: a price-free `× n` per item, carried into `startQuoteFromShortlist` (today always 1). No money in the shortlist; the draft does the maths on the server.
  - **WhatsApp enquiry triage** (O4): on `/customers/new?quick=1&channel=EXPO`, paste a visitor's tent-card message; the SKU is read with the `parseExpoWhatsappQr` pattern and saved as visit interest; the number is typed from the chat. Touches the customer write path: test against 034 / 035.
  - **Category "Edits"** (Café & dining, Lounge, Outdoor, Work) as code-defined category groups; needs a multi-category filter in `listCatalogue` and the Show more `scope` hash. Tags (1 product today) are not a source.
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
