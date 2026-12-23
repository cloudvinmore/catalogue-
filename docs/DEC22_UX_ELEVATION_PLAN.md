# UX elevation and slideshow plan (approved 2026-12-22)

One Sonnet session per batch, in order, then stop for review.


## Context
The owner asked for a zero-edit audit plus a plan for the Workspace button, Home and banners, `/admin/products` gestures, the video fault, icons, fonts and code / database health. This revision adds slideshow filters and automatic photo framing, and checks every UI batch against the seven project design skills. Opus plans, Sonnet builds.

**No one can create a quotation on Cloud today.** That is Batch 0, first and on its own.

**Decided 2026-12-22:** Marcellus + Figtree; swipe deck banners; one video per product; small audit fixes included.

| Batch | What | SQL |
|---|---|---|
| 0 | Quotation fix | 060 |
| 1 | Product video | none |
| 2 | Automatic photo framing | none |
| 3 | Slideshow filters and stage | none |
| 4 | Workspace button and icons | none |
| 5 | Home and brand deck | none |
| 6 | `/admin/products` gestures | none |
| 7 | Fonts | none |
| 8 | Small audit fixes | none |

Framing comes before the slideshow and Home because both use it.

## Findings

### High
1. **"Create quotation" is refused for every login.** `finalize_quotation` runs as the caller and calls `app.quote_blockers`, but 054 (line 640) and 058 (line 134) revoke execute on it from `authenticated`. Confirmed on Cloud. The last quotation was issued 2026-12-19 07:15 UTC; 054 was committed about two hours later. It is the only function, view or policy with this fault.
2. **Product video**: see Batch 1.
3. **The slideshow leaves out most products.** 165 live products are in stock, but only 94 can qualify: 70 have a photo but too few recorded details (for example a colour named only "Standard" and no specifications). A 48-slide limit then cuts the 94 again. Filters built on this would give wrong, low counts. Fixed in Batch 3.
4. **Home banners are cut hard on desktop.** Of 10 slides, 5 are portrait, 4 are 5:4 and 1 is 16:9. The desktop stage is 2.26:1 and fills, so a 4:5 slide shows only about 35% of its height.

### Medium
5. **Colour-level out of stock is not enforced in Postgres.** `app.product_unorderable` ignores `specs.out_of_stock_variants` (used by 33 products). The app checks it; a direct API write does not.
6. **Photos can break on a screen left open.** Links last 6 h and are reused for 4 h, so some have only 2 h left. About 40 requests from one Android browser returned 400 on 22 Dec. Expired links are the likely cause, not proven.
7. **Two live products have no photo on their main colour**: GN-CAF-CARNIVAL, GN-CAF-NIA.
8. **Leaked-password protection is off** in Supabase Auth.

### Low
9. 396 product photos in Storage (26.7 MB) belong to no colour.
10. A paired showroom tablet retries the push subscription in each new tab and is refused.
11. Missing indexes on `customer_followups.created_by` and `.visit_id`.

### Healthy
Typecheck passes and lint printed no problems. 057, 058 and 059 are applied. No live product has MRP below DP + GST. No missing photo files. The advisor's view warnings are the intended price and dealer isolation.

### Not covered
No screen was opened in a browser, so visual judgements come from code and photos. 001 and 002 were checked through their mirrors and the live database, not line by line.

## Photo audit: what the framing work rests on
Measured the local set the Cloud photos were made from: 341 files, 171 sampled for shape, 30 viewed. The stored Cloud copies were not measured.
- **Every sampled photo is square (1080 x 1080)** and already well composed. In the 30 viewed, no legs or backs were cut.
- So the uneven look comes from **the app's own boxes**:
  - **Slideshow** (`src/app/kiosk/kiosk-player.tsx`; the path in the request does not exist): a square photo inside a wide bordered panel, inside a second tinted box, each with padding. That leaves dead bands on both sides.
  - **Idle showcase** (`idle-showcase.tsx`): a hard-edged photo floating on a blur.
  - **Product page on phones** (`product-showcase.tsx`): the frame is wider than tall, so bars show at the sides.
  - **Tiles** (`product-card.tsx`, `dealer-card.tsx`): `object-[50%_82%]` was for old brochure photos with a title on top. Square photos are unaffected, but a new 4:5 photo loses about 16% off the top, where chair backs are.
- **Automatic subject detection is not safe for most photos.** I tested it on all 341: in 276 the detected box ran into the picture's edge, mostly because of room backgrounds. Only about 1 in 5 sampled photos has a plain backdrop. The plan therefore shapes the frame to the photo and zooms only when it is certain.

## Batch 0: SQL, quotations (first, on its own)
- [x] Batch 0 written 2026-12-22 (`060_quotation_fix.sql`). Not yet run on Cloud or verified there.
- New `supabase/migrations/060_quotation_fix.sql`, one query, idempotent, run after 059:
  - `grant execute on function app.quote_blockers(uuid) to authenticated` (the `app` schema is not exposed by the Data API).
  - `app.product_unorderable` also refuses a colour listed in `out_of_stock_variants`.
  - The two `customer_followups` indexes.
  - Check row: the privilege, plus a count of invoker functions calling a blocked `app.*` helper (expect 0).
- Correct the revoke lines in 054 and 058 and their mirrors, so a re-run cannot bring the fault back.
- Run `npm run cloud:sql`; update `docs/DB_SCHEMA.md` and the SQL-order notes.

## Batch 1: product video

- [x] Batch 1 written 2026-12-22 (no SQL). Checked against a temporary stand-in; real iPhone and Android uploads and Cloud Storage are not yet tested.
**Cause.** The server works: three MP4 uploads returned 200 on 22 Dec, one was saved and played, and no `product-files` request failed in 24 h. The faults are in `upload()` in `src/app/(internal)/admin/products/extras-section.tsx`:
- It refuses iPhone `.mov` files, files with a blank type, and anything over 25 MB, before any request. This fits the logs; the exact file that failed was not seen.
- A finished upload never says it is unsaved. One clip was uploaded twice with no save for 7 minutes.
- `catch {}` discards the real error.

**Fix.**
- Use the file extension when the type is blank.
- Accept `.mov`: test-play it and store H.264 as `video/mp4`; refuse HEVC with the iPhone setting to change (Camera, Formats, Most Compatible).
- Show the file's size against 25 MB, upload progress, a playable preview and "Uploaded. Save the product to keep it."
- Warn on leaving with an unsaved file. Log the real error and separate connection, permission and size messages.
- Revalidate `/p/*` and the dealer product pages in `saveProductExtras`.

## Batch 2: automatic photo framing (no re-editing)
- [x] Batch 2 written 2026-12-22 (no SQL, no new deps). Checked via `check-framing.ts` (65), `check-photo-edit.ts` (9,481), `lint`, `typecheck`, `build`, and headless Chrome at 375 / 768 / 1024 / 1280px on generated 1:1, 4:5, and 16:9 samples; real Cloud photos and physical phones/tablets not yet tested.
**One shared component**, `src/components/product-photo.tsx`, with its rules in `src/lib/images/framing.ts` (pure functions, checked by `scripts/check-framing.ts`).

- **Whole photo by default** (`object-contain`). A square photo in a square frame still fills it exactly, so today's tiles do not change or flash.
- **Odd shapes** (more than 3% off the frame, read from the image on load) are shown whole over a blurred, enlarged copy of the same photo, with the join softened. No legs or backs cut, no blank bars. The copy is added only for these photos, so normal tiles cost nothing extra.
- **Stages take the photo's shape.** Large views size the frame to the photo instead of padding it inside another box.
- **Levelling, large slideshow views only.** Where all four edges are plain and the product touches none of them, zoom it to about 84% of the frame (never more than 1.2x) and centre it. Otherwise leave the photo alone. The slideshow already holds photos in memory, so this needs no extra download. Grid tiles are not levelled.

| Surface | Change |
|---|---|
| Staff and dealer tiles | `ProductPhoto`; remove the 82% crop. Keep watermark, reference and out-of-stock layers above it |
| Product page stage | Same component; on phones the blurred copy fills the side bars. Loupe, swipe and lightbox unchanged |
| Small thumbnails (under 80px) | Plain centred crop |
| Banners | Keep 75% rule: fill around the focal point if at least 75% of the slide stays visible, else show it whole over the blur. Replaces `heroShowsWhole` at every size, dealer and marketing banner included |

**New uploads** (`product-photo-editor.tsx`, `photo-edit.ts`): a square photo opens on Fill as now; any other shape opens on **Fit** with Auto edge, so accepting the default never cuts the product. Add a floor-line guide, on screen only. No forced editing, and nothing stored is rewritten.

## Batch 3: slideshow filters and stage
- [x] Batch 3 written 2026-12-22 (no SQL, no new deps). Checked via `check-slideshow-filters.ts` (63), `check-framing.ts` (65), `typecheck`, `lint` (0 errors, 0 warnings), `build`, and headless Chrome against a temporary stand-in (deleted afterwards) at 375 / 768 / 1024 / 1280 / 1920×1080 (16/16 checks, clean console, zero overflow). Real Cloud photos/data and physical iPad / TV not yet tested.
**Setup.** Present, then "Showroom slideshow", opens a `FloatingDialog` (`size="lg"`, full screen on phones) instead of starting at once. Home's slideshow link opens the same dialog.

| Filter | Behaviour |
|---|---|
| Brand | One or all. During a visit it is a locked label, not a choice |
| Category | Several (13 in use), as chips |
| Colour | One; plays only products offering it, **showing that colour's own photo**. Colours that are unavailable or have no photo are skipped. "Standard" is not offered |
| MRP range | Min and max number boxes with the pool's lowest and highest as hints. **Only with price access** |
| Availability | Ready stock, Limited stock, Made to order. Out of stock never plays |
| Recently added | Last 30 days; offered only when it narrows the list (today all 192 share one date) |
| Tags | Offered only once useful tags exist. Today the only tag is an internal note on one product, which must not show |

- The pinned footer shows a live count ("34 products"), updated 300 ms after a change and announced to screen readers, with Reset and **Start slideshow**.
- At zero: "No products match these filters.", with a button to clear the last filter added. Start is unavailable, and the server checks again on start.
- Playback carries no filter form. The brand pills stay only when the result holds more than one brand.

**Server** (`src/lib/kiosk.ts`, `src/app/kiosk/actions.ts`)
- One Zod schema, `slideshowFilterSchema`, and one resolver used by the options, the count and `/kiosk`, so the count always equals what plays.
- **Brand:** `lockedBrandView` decides. Any other brand sent is ignored, and category, colour and count options come only from the locked pool.
- **MRP, four guards:**
  1. The range is used only when `getViewer().priced` is true, which already covers a missing `view_mrp` and Present without prices.
  2. Otherwise the server drops it before any query, and the response has no `mrp` key at all, so neither results nor counts reveal anything. The boxes are not rendered.
  3. Matching reads `products_mrp` plus the shown colour's `price_delta`, which the database already closes without `view_mrp`. `dp_price` and the `products` table are never touched.
  4. Only product ids leave that step. Slides still come from the price-free views and pass `assertPriceFree`; no price or range appears during playback.
- Operations and Digital Marketing stay refused by `refuseShowroom` / `isShowroomClosed`, on the new actions too.
- The choice is kept in a signed HttpOnly cookie naming the person (the `search-cookie.ts` and `cookie-sign.ts` patterns), 12 h, never in the address. It is cleared on sign-in, sign-out, lock and whenever a visit opens or closes. Rights are re-read on every load and 30-minute refresh.
- If a refresh finds nothing, the current slides keep playing. Opening `/kiosk` directly with no match shows the message with "Change filters" and Exit.
- The idle showcase keeps its own rule: newest products of the current catalogue, no filters.

**Coverage.** Require only a name, a real photo and stock, instead of two recorded details; apply filters before any limit; raise the limit from 48 to 200. At an average 64 KB per stored photo, all 165 are about 11 MB, fetched once per showing. This changes the earlier "complete products only" rule.

**Stage**
- Remove the nested panels. In landscape the photo runs edge to edge at full height, at most 62% of the width, with name, colours and details beside it. In portrait it is full width on top.
- With no specifications recorded, the text column shows only name, category and colours, vertically centred, with no empty boxes.
- Remove the "01 / 12" counters and the repeated brand pill and "Studio" label. Enlarge the 40px controls to 44px.
- One slow push-in from 100% to 103%, crossfade between slides, both off under reduced motion. The idle showcase uses the same stage.

## Batch 4: Workspace button and icons
- [x] Batch 4 written 2026-12-22 (no SQL, no new deps). Checked via `typecheck`, `lint` (0 errors, 0 warnings), `build`, and headless Chrome against a temporary local stand-in (deleted afterwards) at `375px` / `768px` / `1024px` / `1280px` (19/19 checks, screenshots inspected, clean console, zero overflow). Real Cloud session data not yet tested.
- `LayoutGrid` button in `top-bar.tsx` between the Bell and the portrait: 44px, `aria-haspopup="dialog"`, label "Workspace".
- It opens a `FloatingDialog` of permitted items from the data behind `workspace-group.tsx`; the owner sees the `ADMIN_HUB` groups. Phones: 3-column icon grid; from 640px: 4 columns. Tiles are icon and label only, no descriptions, no coloured icon boxes, count badges only for real counts. Group names are plain sentence case.
- Every item passes `canOpen`. Hidden when empty, absent in Present mode and the slideshow. Remove the Workspace group from Settings so it lives in one place. Re-measure the bar at 375, 768 and 1280px.
- The dock's Catalogue icon is also `LayoutGrid`: change it to `Armchair`.
- **One icon rule** (15 stroke widths today): 1.5 beside regular text, 2 beside semibold text and for the active dock tab, set in `globals.css`; remove per-use `strokeWidth`. Sizes 16 inline, 20 rows and buttons, 24 dock and tiles.
- In `nav-links.tsx`: leads `UserPlus`, scoreboard `ChartNoAxesColumn`, products `Package`. Merge `AlertTriangle` into `TriangleAlert`, `CheckCircle2` into `CircleCheck`. No new library.

## Batch 5: Home and brand deck
- [x] Batch 5 written 2026-12-22 (no SQL, no new deps). Includes owner-directed no-blur full-bleed banner and quiet luxury OOS refinements. Verified via `check-framing.ts` (65), `typecheck`, `lint` (0 errors, 0 warnings), `build`, and headless Chrome against a temporary local stand-in (deleted afterwards) at `375px` / `768px` / `1024px` / `1280px` (44/44 checks, screenshots inspected, clean console, zero overflow). Real Cloud session/photos and physical phones/tablets not yet tested.
- **Top:** one `surface` panel uniting greeting, search, and compact `Today` hairline strip (`tabular-nums`, quiet `0`s, `"Drafts"` on `< sm` to avoid truncation on 375px). Primary actions sit cleanly beneath; two balanced columns from `1280px` up (`xl:grid-cols-2 xl:divide-x` inside the panel; balanced `ActiveCustomerCard` split).
- **No-blur full-bleed banners (`home-hero.tsx`, `banner-preview.tsx`, `catalogue-shared.ts`):** removed blurred side-fill wings and `bannerShowsWhole` from `HomeHero` and `BannerPreview` so every slide renders crisp full-bleed `object-cover` respecting its saved `focalPosition`. Harmonious proportions (`phone: 1:1`, `tablet: 3:2`, `desktop: 16:9` full-width for dealer/marketing with existing wide-screen footer bar untouched; staff `BrandPanel` uses `aspect-square` on phone / `aspect-[5/4]` beside the editorial plinth from `md` up).
- **Single-focus Brand Showcase (`brand-panel.tsx`):** replaced the 3-brand header bar with a single-focus editorial spread displaying ONE active brand/collection identity at a time (`All brands` / `VESLA` / `Wonderwud` in its own locally scoped `data-brand-theme`), with swipe / ArrowLeft / ArrowRight / prev-next buttons / 3-dash indicator, quiet Pause/Play control for multi-slide auto-advance, lazy per-collection slide rendering, strictly at most one `<video>` mounted at a time, and `prefers-reduced-motion` / data-saver support. Locked customer visits hold their single brand with `BrandLockBadge`.
- **Quiet luxury out-of-stock UX (`globals.css`, `out-of-stock-tag.tsx`, `out-of-stock-mark.tsx`, `product-card.tsx`, `dealer-card.tsx`, `product-showcase.tsx`, `colour-swatch.tsx`, `colour-availability.tsx`):** replaced the red-shadow/dark-blur placard with a monochrome alabaster hairline pill (`Out of stock`, zero crimson glow, zero dark wash) over a soft alabaster desaturated veil on catalogue tiles (`saturate-[0.42] opacity-90` progressive fallback, corner chrome crisp at `z-20`). On product detail pages, kept the main photo 100% crystal clear and unobstructed with ONE alabaster `Out of stock` pill anchored top-left when unavailable (zero `"N of M colours available"` count text or duplicate labels), `sr-only` polite live announcement on colour switch, sharpened corner-to-corner slash + surface halo + muted frame on unavailable true-colour swatches, Staff quote/shortlist hidden and Dealer cart disabled on OOS while **Dealer Wishlist heart stays enabled**.
- Files: `(home)/page.tsx`, `(home)/brand-panel.tsx`, `(home)/home-actions.tsx`, `(home)/loading.tsx`, `src/components/today-strip.tsx`, `src/components/home-hero.tsx`, `src/app/(internal)/admin/products/banners/banner-preview.tsx`, `src/lib/catalogue-shared.ts`, `src/app/globals.css`, `src/components/ui/out-of-stock-tag.tsx`, `src/components/out-of-stock-mark.tsx`, `src/components/product-card.tsx`, `src/components/dealer/dealer-card.tsx`, `src/components/product-showcase.tsx`, `src/components/ui/colour-swatch.tsx`, `src/components/colour-availability.tsx`.

## Batch 6: `/admin/products` gestures
- Move the row into its own memoised component first (`products-manager-view.tsx` is 1,244 lines). Remove the row `⋯`; the page header's `⋯` stays.
- **Swipe left** reveals Hide and Delete, or Restore and Delete under Hidden. It locks to one axis after 10px, follows the finger by `transform`, settles at 40% or on a quick flick, and can be caught mid-movement. One row open at a time; it closes on scroll or an outside tap. Touches starting on the A to Z rail or a switch are ignored. Buttons are at least 72px wide with icon and word.
- **Long press** (450 ms, cancelled by movement) starts selection; stop the browser's own text and link menu on it. A bottom bar shows the count, Hide or Restore, Delete and Cancel, reusing `ActionBar`.
- **Mouse and keyboard:** a Select button in the toolbar (also the visible phone route, since a gesture must never be the only way), actions on row hover and focus, right-click for the same menu, Escape to leave. Checkboxes fade in without moving the row.
- Existing `LifecycleDialog` for one product, plus a bulk form that lists names and says deletion is permanent. A swipe never deletes by itself.
- `bulkProductLifecycle` in `admin/products/actions.ts`: `manage_products`, at most 100, four at a time, errors kept per row (the `bulkApproveProducts` pattern), revalidating once.

- [x] Batch 6 written 2026-12-22 (no SQL, no new deps). Checked via `typecheck`, `lint`, `build`, and the in-app browser against a temporary local stand-in with made-up data (deleted afterwards) at 375 / 768 / 1024 / 1280px; touch gestures were driven with synthetic pointer events. Real Cloud data and physical iPhone / Android touch not yet tested.

## Batch 7: fonts
**Marcellus + Figtree.** Marcellus matches the Cinzel wordmark but has one weight and no ₹, so it is for titles only: 400, at 24px and above, never for prices or numbers. Figtree carries all UI and every price (₹ and equal-width figures checked in the font file).
- Phone title about 28px, desktop about 40px, line height 1.1, letter spacing near 0 (today's -0.03em suits Cormorant, not Marcellus). Balanced wrapping on titles.
- Remove 600 / 700 on display titles, or the browser draws a false bold.
- Change `src/app/layout.tsx` and the `globals.css` tokens. The brand faces, Cinzel wordmark and PDF fonts stay.
- [x] Batch 7 written 2026-12-22 (no SQL, no new deps). Checked via `typecheck`, `lint`, `build`, and the in-app browser against a temporary local stand-in with made-up data (deleted afterwards) at 375 / 768 / 1024 / 1280px. Real Cloud data and physical iPhone / Android rendering not yet tested.

## Batch 8: small audit fixes
- A photo that fails to load refreshes the page's links once.
- Remember a showroom tablet's push refusal on that browser.
- `scripts/clean-orphan-photos.ts`: dry run by default; `--yes` only when the owner asks.
- Owner tasks: photos for the two products in finding 7; switch on leaked-password protection.
- [x] Batch 8 written 2026-12-23 (no SQL, no new deps). Checked via `typecheck`, `lint`, `build`, and the in-app browser against a throwaway local page running the real components with made-up photos and a fake push route (deleted afterwards). The script was run only against a fake storage service. Not yet run or tested on Cloud; the owner tasks above are still open.

## Design rules for every UI batch (from the seven skills)
- **Space and shape:** nested corners share a centre (outer radius = inner + padding); no box inside a box; shadows for raised surfaces, hairlines for division. Photos keep the 1px black 10% outline.
- **Touch:** 44px targets that never overlap; visible focus; every gesture has a tap and a keyboard route.
- **Motion:** only `transform`, `opacity` and `clip-path`; interruptible; exits shorter than entries; none on things done all day; reduced motion respected. Keep the project's 0.97 / 0.98 press.
- **Words:** sentence case, plain verbs, no small label above a heading, no "01 / 12", no descriptions that repeat the title.
- **Responsive:** phone first; container queries inside cards; `svh` / `dvh`, safe areas, no sideways page scroll.
- **Code:** server components by default; independent reads in parallel; small payloads to the browser; no state change while a finger moves.
- Where a skill conflicts with `DESIGN.md` or the approved wording (such as Title Case buttons), the project wins. Finish each batch with web-design-guidelines, then unslop-ui.

## Rules for every batch
- Commit the uncommitted Copy Batch C work first. One batch per commit.
- Cloud only, never the local database. `guardPricePayload`, `assertPriceFree`, 055 rules, 058 triggers, `/id` and `/owner` stealth and the three app names stay as they are.
- Follow `docs/COPY_UPGRADE_PLAN.md`. Update `CLAUDE.md`, `DESIGN.md` and `docs/TASKS.md`.

## Verification
Every batch: `npm run typecheck`, `npm run lint`, then `npm run dev` at 375, 768, 1024 and 1280px with a clean console.
- **0:** check row as expected; a salesperson turns a test draft into a quotation; a draft with an unavailable colour is refused.
- **1:** MP4, H.264 `.mov`, HEVC `.mov` and a 30 MB file from an iPhone and an Android phone; save, reload, play on staff and dealer pages.
- **2:** `check-framing.ts` and `check-photo-edit.ts` pass; one square, one 4:5 and one 16:9 photo on every surface with nothing cut; square tiles look the same as before; watermarks and references still on top.
- **3:** the count equals the slides played for each filter and a mix; colour shows the right photo; a visit locked to VESLA offers and returns only VESLA, even with another brand sent by hand; a range sent by hand with prices off gives the same result as no range and no `mrp` key; Operations and Digital Marketing are refused; zero matches cannot start; phone, iPad both ways and a 1920 x 1080 TV.
- **4:** owner, manager, sales, Graphics and Operations logins each see only permitted items; none in Present mode.
- **5:** each card shows only its own slides; locked visit; reduced motion; only one video plays.
- **6:** touch, mouse and keyboard; scrolling never opens a row; mixed bulk result; a media-only login sees no actions.
- **7:** ₹ and price columns on quotations, products and the dealer cart; no false bold.
- **8:** an expired photo link recovers once and does not loop.
