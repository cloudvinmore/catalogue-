# INDFURN: minimalist 10/10 upgrade, blueprint for Sonnet

Approved by the owner on 2026-12-22. One batch per session, in order. Tick a batch here when it lands.

- [x] Batch 1: top bar, Bell, Settings workspace
- [x] Batch 2: one search, new Home
- [x] Batch 3: product page, staff and dealer
- [x] Batch 4: words, specs, logo (the Wonderwud tree-in-W artwork is still pending from the owner)
- [x] Batch 5: remaining clean-up
- [x] Batch 6: multi-angle rollout
- [x] Batch 7: migration 057
- [ ] Batch 8: migration 058
- [ ] Batch 9: migration 059

## Context

The owner's review scored the app 8.2/10. Six scores must rise: Space Utilization 7, Information Hierarchy 7.5, Customer Management 7.5, Typography 8, Navigation 8, Sales Workflow 8. The causes in the code are repetition (one job with two or three controls), a top bar with up to nine controls, and a Home that puts follow-ups and customer search at the bottom. The owner also wants new product facts, made-to-order colours, a loose-piece surcharge, dealer wishlists and a demand view.

**Outcome:** one control per job, Home answers "what do I do now?" on the first screen, and the new features arrive without weakening price, dealer or locked-document rules.

**How this was checked:** by reading the code, the design docs and the migrations. Nothing was run, no signed-in screen was seen, and Cloud data was not queried.

### Owner decisions (2026-12-22)

| Topic | Decision |
|---|---|
| Out-of-stock mark on the product page | One text line, "Currently unavailable". Photo stays clear. Colour tile gets a diagonal slash. Fully sold-out catalogue tiles keep their placard |
| Advance orders | Stay blocked for everyone, as today (app and migration 054). No SQL change |
| Loose-piece surcharge | One rate for all products, in Settings, starting at 5%. Dealer price lines only |
| Made-to-order colours | One shared shade library; each product ticks the shades it offers |

### Settled without asking (say so if you disagree)

- **Bell** reads the existing `user_notifications` inbox (040) plus one row per waiting queue. No SQL.
- **Price toggle** says `D2C` today, not `B2C`. It becomes `B2C` / `B2B`.
- **Sign out** lives in Settings only, on the first screen beside the ID card.
- **PIs:** new PIs have not been issued since migration 028, so the surcharge shows on drafts and quotations. Earlier PIs are locked and never change.
- **"Expected dispatch: 5–7 working days"** does not exist anywhere in the code. It becomes a written "never add" rule.

### Needed from the owner

- **The official Wonderwud logo with the tree in the W**: transparent PNG or SVG, single colour, at least 1000 px wide. The file in the repo (`public/brands/wonderwud-white.png`) is plain lettering and no tree artwork exists in the repo or its history. Everything else can start without it.

---

## 1. Audit

### 1A. Feature delta

| Requirement | Status | Where it is now |
|---|---|---|
| **Pillar 1** | | |
| Slim top bar | Refine | `components/top-bar.tsx`: up to 9 controls plus shrink rules below 560px |
| Bell with unread badge | Net new UI, data exists | `user_notifications` (040), `lib/notifications/actions.ts`; no inbox screen |
| No Complaints icon for Sales | Refine | `top-bar.tsx` shows it to everyone with complaint rights |
| Complaints prominent for Dispatch / Service | Built | `(internal)/ops/page.tsx` queues, urgent strip |
| One search for products and customers | Refine | Two today: `global-search.tsx` and `CallerPanel` in `phone-order-sheet.tsx` |
| Present mode, with / without MRP | Built, hard to find | `shell-menu.tsx` `PresentGroup`; `present-bar.tsx`, `lib/present.ts` |
| 5-minute auto slideshow | Built, hard to find | `shell-menu.tsx` `KioskGroup`; `src/app/kiosk/` |
| **Pillar 2** | | |
| Today counters above the fold | Refine | Data in `lib/followups.ts`, `lib/complaints/queue.ts`, `lib/orders.ts`; the follow-ups card is near the bottom of Home |
| Quick actions | Refine | Spread over `home-customer-bar.tsx`, quick links and manage links |
| Brand portals and hero | Refine | `home-hero.tsx`; portals only on `/catalogue` (`catalogue-chooser.tsx`) |
| Tree-in-W logo | Blocked on artwork | `components/brand-wordmark.tsx`, `.brand-wordmark*` in `globals.css` |
| **Pillar 3** | | |
| Swipe gallery, dots, full-screen zoom | Built | `product-showcase.tsx`, `product-lightbox.tsx`; up to 10 photos per colour |
| Roll out 3+ angles by hero colour | Net new helper, no SQL | `/admin/products` lists; nothing counts angles |
| No "2 of 4 available", no triple stock mark | Refine | `product-showcase.tsx:219`, `out-of-stock-mark.tsx` |
| Rounded-square colour tiles with a slash | Refine | 32px circles with `.oos-swatch-ring` today |
| Made-to-order palette | Net new, SQL | "Made to order" exists only as an availability choice |
| `SKU` → `Code` | Refine | About 30 files |
| Seat height, box dimensions, assembly, care | Net new, **no SQL** | `lib/specs.ts` over `products.specs`; up to 40 keys (`app.valid_product_specs`, 028) |
| Product dimensions, product weight | Built | `dimensions`, `weight`; relabel weight as "Product weight" |
| MOQ and packing as numbers | Refine, SQL | Free text today ("Set of 6 · 2 Boxes"), so no maths is possible |
| Photo disclaimer | Refine | In lookbook PDFs only |
| Similar products | Net new, no SQL | Reuse `listCatalogueInStock`, `listDealerCatalogueInStock` |
| Product video, assembly PDF | Net new, SQL | Only the Home hero has video (012) |
| No dispatch promise | Built | Absent already |
| **Pillar 4** | | |
| Dealer wishlist, demand view | Net new, SQL | Nearest: `dealer_enquiries` (032) |
| View counts for best sellers | Net new, SQL | Quote and visit hits exist in `lib/pulse.ts` |
| No reviews, no wishlist push | Built | Keep as rules |
| **Pillar 5** | | |
| Never block non-MOQ quantities | Built | No MOQ check exists |
| Default to MOQ, carton breakdown, surcharge | Net new, SQL | `lib/money.ts`, `lib/orders.ts`, `orders/[id]/order-lines.tsx`, `lib/pdf/order-pdf.ts` |
| **Pillar 6** | | |
| Ready for a paid plan and read-only analytics | Built | Plain Postgres with row rules; nothing to change or build now |

Paths without a prefix are under `src/`.

### 1B. Duplicates to merge

| Area | Duplicate or confusing today | Becomes | Lifts |
|---|---|---|---|
| Top bar | Search icon and phone/customer icon | One search | Navigation |
| Top bar | Complaints icon and Pending button | Bell | Navigation |
| Top bar | More / Manage menu beside dock, Home links and Admin hub | "Workspace" rows in Settings | Navigation, Hierarchy |
| Top bar | Slideshow icon and slideshow in the menu | Home action "Present" | Sales Workflow |
| Top bar | Sign out icon and Settings row | Settings only | Navigation |
| Home | Owner's Admin grid repeats `/admin` | Remove | Space |
| Home | Pending banner repeats dock tab and badge | Remove | Hierarchy |
| Home | Quick links and Manage sections repeat the dock | Remove | Space |
| Home | Drafts in the pulse strip and in Orders | Today counter | Hierarchy |
| Home | Alerts opt-in card on several screens | Bell panel and Settings | Space |
| Catalogue | `CatalogueChooser` repeats Home's portals and the brand rail | Remove; `/catalogue` opens on All brands | Space, Navigation |
| Catalogue | "Add customer" link and lookbook button in the header | Remove; Home and the shortlist bar have them | Space |
| Product | Out of stock shown three times, plus "N of M available" | One line | Hierarchy |
| Product (dealer) | Four equal buttons plus View cart | Add to cart, heart, Enquire on WhatsApp; the rest under `⋯` | Hierarchy |
| Customers | Date panel, From / To form and date pills say the same thing | Pills, last one "Dates" opens a small dialog | Space, Customer Mgmt |
| Customers | Large "Currently attending" card | One row | Space |
| Customer page | Follow-ups and quotations sit below addresses and GST | Moved to the top | Customer Mgmt, Workflow |
| Orders | "Active customer" card repeats the customer strip | Remove | Space |
| Orders | "Add products" repeats the Catalogue tab | Remove | Navigation |
| Orders | Called "Orders" but holds drafts and quotations | Label "Quotations" (address unchanged) | Workflow |
| Complaints | Count line, "Show all" and six counter tiles | Tiles only; Register moves to the title row | Hierarchy |
| Dealer Home | Cart tile repeats the dock's Cart | Wishlist tile (Batch 9); until then two tiles | Navigation |
| Dealer | Complaints in top bar, dock (team login) and Home | Bell; plus dock for team logins or Home tile for the firm owner | Navigation |
| Dealer Home | Brand portals are plain text with arrows | Official wordmarks | Typography |
| Admin products | "Mark in stock" button beside the stock switch | Switch only; Hide and Delete under `⋯` | Hierarchy |

**Rule that keeps it this way:** exactly one search per screen. The top-bar search icon is hidden where the page has its own (`/`, `/customers`, `/orders`, `/pending`, `/admin/products`).

### 1C. Home layout and where the banner goes

Order at every size:

1. Greeting, one line in Cormorant Garamond.
2. Search field: "Search products or customers".
3. **Today**: Follow-ups (widest tile, larger figure), Draft quotations, Complaints. The whole tile is the link.
4. Actions: Add customer (primary), New quote, Present. With a customer in session, their card replaces this row.
5. **Brand panel**: portals and banner as one object (below).
6. New arrivals.

**The banner is not a separate block.** The three portals (All brands, VESLA, Wonderwud) form the header row of a single rounded panel, and the banner fills the space directly under them. The portal matching the slide on screen carries a 2px rule, so the two parts read as one. That row replaces the bar with the brand name now drawn under the banner from 768px, so the banner costs less height than today.

- **375px:** Today and the actions fit above the dock; the top of the banner shows below them.
- **768px:** Today and actions share a row; banner at 16:9.
- **1280px:** greeting left and search right on one row; Today two thirds, actions one third; banner on the wide 1344:594 stage that `heroFrameVars` already supports. The current banner-first order at this size is removed.

Team, Digital Marketing and Graphics keep their own price-free Homes with the same header.

---

## 2. Data, security and price rules

### Fix first: the Cloud SQL builder will refuse to run

`scripts/build-cloud-sql.ts` stops when a migration creates a table that `001` does not declare. **Migration 056 does exactly that** (`temp_marketing_media_status`) and has no mirror markers, so `npm run cloud:sql` should fail today. Batch 7 starts by adding `>>> 056:schema` / `>>> 056:access` markers and copying both blocks into `001` and `002`. No behaviour changes.

### 057: product extras, shade library, product files

A **side table**, not new `products` columns. That leaves `products_public`, `products_mrp`, `dealer_products` (18 columns), `dealer_variants` (11 columns) and the 039 approval triggers untouched.

```sql
product_extras     (product_id uuid pk → products on delete cascade,
                    moq_qty int check > 0, pack_qty int check > 0,
                    made_to_order boolean not null default false,
                    video_path text, manual_path text, updated_by, updated_at)
mto_shades         (id uuid pk, name text unique, hex text, swatch_path text, is_active, created_at)
product_mto_shades (product_id, shade_id, position; pk (product_id, shade_id); index on shade_id)
```

- `pack_qty` counts in the unit the product is sold in (a piece, or a set when `pieces_per_set` is above 1).
- Row rules on, **no direct grants**. Reads only through two owner-rights views with the same safe columns and shades as a small list: `product_extras_public` (joined to `products_public`) and `dealer_product_extras` (joined to **`dealer_products`**, so every 055 rule applies by itself).
- Writes: `save_product_extras(product, jsonb)`. `manage_products` may set everything; media rights alone may set only video and manual, as with photos today. `save_mto_shade` needs `manage_products`. `get_product_extras(product)` serves the edit form for unpublished products.
- New private bucket `product-files`: 25 MB, MP4 / WebM / PDF, internal read, media write under `videos/` and `manuals/`. Dealers get no storage access; links are signed in `lib/dealer/media.ts` only for paths the dealer view returned. Add it to `BUCKETS`, the check row (8 → 9) and `lib/signed-url-cache.ts`.
- Shade photos go to `product-images/products/shades/`, which existing rules already allow.

### 058: loose pieces

`order_items` gains `pack_qty int`, `loose_qty int default 0`, `loose_pct numeric(5,2) default 0`, `loose_surcharge numeric(12,2) default 0`. Setting: `app_settings.loose_piece_rule = {"pct": 5}`, owner-only write with the same restrictive policy as `return_sla`.

**Postgres works out the surcharge, not the app.** A before-insert/update trigger overwrites whatever a client sends:

- Order is a draft on dealer price and `pack_qty` is 2 or more: `loose_qty = qty mod pack_qty`, `loose_surcharge = loose_qty × round(base_unit_price × pct / 100, 2)`.
- MRP order, or no carton size: all zero.
- Not a draft: stored values are kept.

`app.quote_blockers` (054) is replaced so its total check includes the surcharge; otherwise every such quotation would be refused. `lib/money.ts` mirrors the maths for the live preview.

| Line maths, DP ₹2,500, box of 6, 5% | 8 pieces | 8 pieces, 10% discount |
|---|---|---|
| Goods (net × qty) | 20,000 | 18,000 |
| Loose pieces: 2 × ₹125 | 250 | 250 |
| Taxable | 20,250 | 18,250 |
| GST 18% | 3,645 | 3,285 |
| Total | **23,895** | **21,535** |

- The surcharge is on the list dealer price, so a discount never reduces it. It is not a discount, so the 054 limits are unaffected.
- Drafts always follow today's rule, including a new revision. Issued quotations and locked PIs keep their stored figures. `create_order_revision` needs no change.
- Nothing changes on the day this is pasted: no product has a carton size until someone enters one.

### 059: wishlist, demand, view counts

- `dealer_wishlists (profile_id, product_id, dealer_org_id, created_at; pk (profile_id, product_id))`, indexed by product and by firm + date. A login reads only its own rows; no write grant. `dealer_set_wishlist(product, on)` accepts only products in that login's `dealer_products`, at most 200.
- `list_wishlist_demand(firm, search, limit, offset)`: dealer approvers see every firm; a salesperson sees only firms assigned to them (the `dealer_enquiries` rule from 032). Newest first, with a count per product. No price column. Digital Marketing, Team and dealers are refused.
- `product_view_daily (product_id, day, audience STAFF | DEALER, views)`: one row per product per day, raised by `bump_product_view`. **No person or firm is stored.**
- **Dealer agreement:** it lists what INDFURN records and who sees it, and wishlists are not on the list. Batch 9 adds them and raises `DEALER_TERMS_VERSION` from 3 to 4, so **every dealer accepts the agreement once more**.

### Price and dealer check

| Viewer | Extras | Surcharge | Wishlist demand |
|---|---|---|---|
| Team, unpriced Marketing, Kiosk | Yes, no price keys in the view | Never: no order access | Refused |
| Present without MRP | Yes | Never: orders are closed | Closed |
| Dealer | Only products 055 allows | Cart shows the carton split, never a rate or amount | Own hearts only |
| Sales, managers, owner | Yes | On dealer price drafts and quotations | Scoped as above |

`PRICE_KEY` in `lib/price-guard.ts` gains `surcharge`, so a leak becomes an error. Every new payload passes `guardPricePayload` or `assertPriceFree`.

---

## 3. Batches for Sonnet

One batch per session, in order. Batches 1 to 6 need no SQL. Each ends with `npm run typecheck`, `npm run lint`, `npm run build`, a signed-in look at 375 / 768 / 1280px, and updates to `DESIGN.md`, `CLAUDE.md` and `docs/TASKS.md`. Never start `dev:local`, `local:*` or PGlite.

### Batch 1: top bar, Bell, Settings workspace
- **Top bar:** wordmark left; right = search icon, shortlist count when not empty, Bell, avatar. Delete the compact and `:has()` shrink rules this makes redundant.
- **Search and phone orders (owner's batch brief, 2026-12-22):** the phone-order icon leaves the top bar in this batch, and the search icon is hidden on `/`, `/customers`, `/orders`, `/pending` and `/admin/products`. Until Batch 2, phone orders start from Home's customer search and those five screens have no product search in the top bar.
- **Bell** (`components/alerts-bell.tsx`): opens a `Sheet`; its content loads on open through a server action, never on page load. Queue rows first (Pending, Complaints, dealer approvals, blocked sign-ins), then the last 30 alerts under Today / Earlier, and "Mark all read". Badge = unread alerts plus queues the dock does not already show, so no number appears twice.
- Unread count joins the existing `/api/pending/counts` answer; everyone else refreshes through `NotificationBridge`. No new timer, no Realtime.
- **Settings:** ID card with Sign out, then a "Workspace" group from `sideExtraNav` + `manageNav` (`lib/nav.ts`).
- **Present:** move `PresentGroup`, `PresentConfirm` and `KioskGroup` out of `shell-menu.tsx` into `components/present-dialog.tsx`: With MRP, Without prices, Slideshow, and the 5-minute switch, each with one plain sentence. Open it from the `/catalogue` header now and from Home in Batch 2. Delete `shell-menu.tsx`.
- **Dealer:** the Bell replaces `DealerComplaintsButton`, including the "Pickup QR ready" row, and only while complaints are open for the firm.
- **Keep:** a salesperson's own dealer approvals must stay reachable; their Pending button was the only way in.

### Batch 2: one search, new Home
- `components/unified-search.tsx` replaces `GlobalSearch` and `PhoneOrderSheet`, and brings phone orders back to every screen (the icon left the top bar in Batch 1). Reuse `readCustomerQuery` and the caller card. Two groups: Products, Customers (with Start session, Call, WhatsApp).
- **Privacy:** add a `POST` handler to `/api/search` sharing the `GET` logic, and use it here. Typing a customer's name into a combined box must never put it in a web address. A full mobile or GSTIN goes to customer lookup only. Without `manage_customers`, or in Present mode, it searches products only.
- `(home)/page.tsx` follows 1C. New `components/today-strip.tsx` inside `<Suspense>`; new `countDraftOrders()` in `lib/orders.ts`, scoped with `ownSalesScope`.
- Tile links: Follow-ups → `/customers?date=followups` (new first pill, showing the existing `today-followups.tsx` list); Drafts → `/orders?group=draft&all=1`; Complaints → `/complaints`.
- `HomeHero` gains a `header` slot for the portals and reports the active slide's brand; its heading becomes `h2`.
- Remove the Admin grid, quick links, manage links, pending banner, alerts card and bottom customer bar. Keep the "handed over to you" card, under the greeting.

### Batch 3: product page, staff and dealer
- New `components/ui/colour-swatch.tsx`: rounded square, 44px target, true colour, one crisp corner-to-corner slash when unavailable, never blurred or dimmed. Use it on the product page, tile dots and the colour filter.
- One line, "Currently unavailable", under the colour name. Remove `OutOfStockGalleryOverlay`, `OutOfStockNotice`, the lightbox label, "N of M available" and the CSS they leave unused. Catalogue placard and blocked actions stay.
- Add the line *"Images are for illustrative purposes; actual colours may vary slightly."*
- **Similar products** at the foot, in `<Suspense>`: same brand and first category, in stock, not this product, up to 8; topped up from the brand when under 4. Extend the two `…InStock` readers with `category` and `excludeId`, so brand lock, 055 rules and price guards apply unchanged.
- Dealer actions as in 1B, using `ActionMenu`.
- **Keep:** staff and dealer reference codes, watermarks and photo protection on every photo, the new strip included.

### Batch 4: words, specs, logo
- `SKU` → `Code` in visible text only. Pattern: labels, placeholders, messages, PDF captions ("Colour code", "Product code"). Representative files: `lib/bulk-products.ts`, `admin/products/*`, `qr-studio.tsx`, `lib/pdf/lookbook-pdf.ts:287`, `lib/pdf/voucher-pdf.ts:104`. **Unchanged:** `sku_code`, `variant_sku`, Excel column headings, QR contents, URLs, type names.
- `lib/specs.ts`: add `seat_height`, `box_dimensions`, `assembly` (Assembly required / Pre-assembled) and `care`; show "Product dimensions", "Box dimensions", "Product weight". Wire the form, bulk sheet, kiosk and lookbook. Empty fields never show.
- `D2C` → `B2C` in `price-mode-toggle.tsx`.
- **When the logo arrives:** replace the PNG, update `WORDMARK_RATIO` and `--wm-ratio`; Home, catalogue, product page and kiosk follow. Draw the wordmarks in the lookbook PDF too, which prints plain text today.

### Batch 5: remaining clean-up
Every other row of 1B: Customers, customer page, Quotations, Complaints, Catalogue, dealer Home, Admin products.
- Customer page order: name with Start session, Call and WhatsApp; follow-ups; quotations; visits; then contact, addresses and GST.
- Customer rows show the next follow-up date and an open draft, read in one batched query each.

### Batch 6: multi-angle rollout
- `/admin/products` gets a "Needs angles" filter: live products whose hero colour has fewer than 3 photos, most quoted first (`lib/pulse.ts` hits). Price-free for media people.
- The hero colour's uploader suggests Front, Side, Back, Detail, In a room. Suggestions only: nothing is blocked and it adds nothing to the Pending count.

### Batch 7: migration 057
- Mirror 056, then 057 as in section 2.
- Form: MOQ, pieces per carton, "Offer made-to-order colours" with the shade picker, video, assembly PDF (10 MB limit in the form). Shade library at `/admin/products/shades`.
- Product page: "MOQ 6", "6 pcs / carton" (the numbers win over the old text). Tapping **Made to order** opens the palette with *"Requires extra production time."* and *"Price may vary — please contact our sales team for a quote."* It is for viewing; it adds nothing to a quote.
- Video loads only when tapped, one at a time, with the hero photo as its cover; a slow or metered connection never preloads it. The assembly guide is hidden when empty.

### Batch 8: migration 058
- Quantity starts at MOQ on dealer price quotes, else one carton, else 1. MRP customers start at 1. Any quantity is accepted.
- Draft line: `1 full box (6) + 2 loose pcs`, then the charge. Totals and PDF gain "Loose-piece charge" between discounts and taxable value, so the column adds up.
- Settings → Company & rules: "Loose-piece surcharge".
- The dealer cart shows the carton split only.

### Batch 9: migration 059
- Heart on dealer product pages and cards; `/dealer/wishlist`; Home tile.
- `/demand` for owner, managers and sales with `manage_customers`: filter by dealer, search by product, newest first, counts per product. Add it to `ROUTE_PERMISSION`, `MARKETING_CLOSED` and `ADMIN_HUB`.
- **No `notifyUsers` call anywhere in this batch.** No ratings or reviews. "Best Seller" badges come later, once counts exist.

**For each SQL batch:** migration with markers → copy into `001` / `002` → `npm run cloud:sql` → owner pastes it as one query and checks the result row → only then deploy the code. After re-running 054, run 058 again.

---

## 4. Verification

**Every batch**
- Typecheck, lint, build.
- Signed in at 375, 768 and 1280px in all three palettes: no sideways scroll, targets 44px or more, one search per screen.
- As Sales, manager, owner, Digital Marketing, Team, dealer owner and dealer team login.

**Price and access, whenever a payload changes**
- Search the page data and API answers for `dp_price`, `mrp_price`, `price_delta`, `cost` and `surcharge` as Team, unpriced Marketing, Present without prices, Kiosk and a dealer with prices hidden: none.
- A dealer with a 055 rule: hidden products are absent from similar products, wishlist and extras.
- `npm run dealer:probe` after 057 and 059.

**Specific checks**
- Batch 1: a sales login with one dealer to approve can reach it from the Bell; opening pages adds no new repeating request.
- Batch 2: type a customer's name and a mobile number; neither appears in any request address.
- Batch 8: new `scripts/check-loose-pieces.ts` covers the two worked examples, quantities below one carton, exact cartons, no carton size and MRP lines. In Cloud: a direct write with a false surcharge is corrected, a quotation with loose pieces is issued, and an earlier quotation and PI show the same figures as before.
- Batch 9: a wishlist tap creates no alert; one firm cannot read another's hearts.

**Done when** no row of 1B is left and the owner re-scores the six areas.
