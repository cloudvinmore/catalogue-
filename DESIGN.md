# Design system: INDFURN Smart Catalogue

The source of truth for how the app looks, reads and moves. Tokens live in `src/app/globals.css`; this file explains them.
If the two disagree, fix whichever is wrong and keep them in step.

## 1. Atmosphere

A furniture showroom, not a SaaS dashboard: warm stone canvas, hairline structure, generous air, a Roman display face for the big moments,
and the product photo as the loudest thing on every screen. Staff present to buyers on phones and tablets, so every screen has to
read at arm's length and work with one thumb. Motion is noticeable where it rewards an action (a piece flies into the quote, a
collection portal opens up) and quiet everywhere else; nothing competes with the furniture.

- One app palette everywhere; the VESLA / Wonderwud palettes only on catalogue and product screens (`data-brand-theme`).
- **Light only.** There is no dark mode and no Appearance setting (removed 2026-12-04, owner's decision): the catalogue photos are pale
  gallery interiors, so on a dark canvas every card glared like a lightbox, and a phone in dark mode silently showed staff a different app.
  The only dark surfaces are the fixed `scrim` ones: the camera viewport, captions over photos and glass controls over media.
- **Phone chrome follows the canvas (2026-12-19).** All four installed apps (Staff, Team, Partner, Admin) declare `theme_color` and `background_color` `#F4F1EB` in their manifests, and the root `viewport.themeColor` is the same, so the Android status bar, system navigation bar, task-switcher header and launch splash are Alabaster with dark icons, never an icon-accent strip. On catalogue and product screens `BrandThemeScope` / `BrandThemeSync` (via `applyBrandTheme`, `src/lib/theme-color.ts`) move `<meta name="theme-color">` with `data-brand-theme`: default `#F4F1EB`, VESLA `#F6EFEA`, Wonderwud `#F0F2EC` (each palette's `--paper`; change them together). `html` carries `background-color: var(--paper)` too, so overscroll and the navigation bar never show white. No `viewportFit: 'cover'`: the top bars do not pad for `env(safe-area-inset-top)`.
- Only the default palette's `surface` is pure white (cards on warm stone); the brand palettes keep a tinted surface.
- Only semantic tokens in components (`bg-surface`, `text-muted`, `bg-primary`...). Never `bg-white`, `bg-black`, Tailwind greys or raw hex.

## 2. Colour

Every theme defines the same semantic roles. Text pairs meet WCAG AA (4.5:1) on `paper`, `surface` and `tint`; form-field
outlines (`field`) meet 3:1 on `surface`. `line` and `line-strong` are decorative hairlines only, never the sole edge of a control.

| Role | Used for |
| --- | --- |
| `paper` | Page canvas |
| `surface` | Cards, header, bottom bar, inputs |
| `tint` | Photo mats, chips, hover fills, the active-customer strip |
| `line` / `line-strong` | Hairline dividers and card edges |
| `field` | Input, select and textarea outlines (3:1) |
| `ink` / `ink-2` / `muted` | Primary, secondary and helper text |
| `primary` / `primary-hover` / `on-primary` | Buttons, active pills, links, focus rings |
| `gold` / `gold-ink` / `gold-soft` | Active indicators, Wonderwud accents |
| `ok` / `danger` / `accent` | Status only |
| `shadow-tint` | The colour every shadow is mixed from (never `ink`), so depth reads as the palette's own material |
| `highlight` | The specular top edge raised and glass surfaces catch (`shadow-float`, `shadow-sheen`) |

### Default: Gallery Alabaster
The app palette. Used on the sign-in doors, Home, customers, orders, claims, admin, team, account, and on the catalogue for
All brands and General. Warm stone canvas, white cards, near-black stone ink and one brushed gold accent.

| Role | Value |
| --- | --- |
| paper | Warm stone `#F4F1EB` |
| surface | `#FFFFFF` |
| tint / soft (accent-soft) | `#EAE5DC` / `#E2DCD1` |
| line / line-strong / field | `#E4DED3` / `#C9C1B3` / `#8A8274` |
| ink / ink-2 / muted | `#1A1714` / `#3D3832` / `#625B52` |
| primary / primary-hover / on-primary | Stone black `#1C1917` / `#36312B` / `#FAF8F4` |
| gold / gold-ink / gold-soft | Brushed gold `#B88746` / `#765628` / `#F1E8DA` |
| shadow-tint / highlight | Warm umber `#2A2118` / white at 85% |

`field` is `#8A8274` rather than a lighter stone so input outlines keep 3:1 on both `paper` and `surface`.

### Brand palettes: catalogue and product screens only
`data-brand-theme="vesla" | "wonderwud"` is applied ONLY on `/catalogue` (when that pool is chosen) and on `/products/*` and `/p/*`
(the product's own brand). `isBrandThemedPath` in `src/lib/catalogue-shared.ts` is the one rule; `BrandThemeScope` and the top-bar mark
both use it. Every other screen, Home included, renders `data-brand-theme="default"`.

### VESLA: Terracotta and Porcelain (*Vividly Modern*)

| Role | Value |
| --- | --- |
| paper / surface | `#F6EFEA` / Porcelain `#FFFCFA` |
| tint / soft / accent-soft | `#EDE1D8` / `#EBDCD1` / `#F7E0D6` |
| line / line-strong / field | `#EADDD3` / `#D3BFB1` / `#9A8273` |
| ink / ink-2 / muted | `#23150F` / `#4F3B32` / `#6A544A` |
| primary / primary-hover / on-primary | Terracotta `#B03F1F` / `#9C371B` / `#FFFFFF` |
| gold / gold-ink / gold-soft | `#B07A4A` / `#7A4F2E` / `#F6E7DA` |
| shadow-tint / highlight | Warm umber `#3A1D13` / porcelain glaze `rgb(255 251 247 / 0.8)` |

The brief asked for `#B84221`; it reads 4.26:1 as text on `tint` and 4.32:1 on `accent-soft`, so the shipped terracotta is the
slightly deeper `#B03F1F` (4.57 / 4.64, white on it 5.87).

### Wonderwud: Sage Linen, Deep Emerald, Brushed Brass (*Furniture with natural character*)

| Role | Value |
| --- | --- |
| paper / surface | Sage linen `#F0F2EC` / `#FCFDFB` |
| tint / soft (accent-soft) | `#E3E7DC` / `#DADFD1` |
| line / line-strong / field | `#DDE1D5` / `#C2C8B8` / `#858C7D` |
| ink / ink-2 / muted | `#121D17` / `#34433B` / `#4D5C53` |
| primary / primary-hover / on-primary | Deep emerald `#163C2B` / `#0F2D20` / `#F7F8F3` |
| gold / gold-ink / gold-soft | Brushed brass `#C48A3A` / `#74501E` / `#F1E8D6` |
| shadow-tint / highlight | Forest umber `#13241B` / linen `rgb(255 253 245 / 0.8)` |

All three palettes were checked: `ink`, `ink-2`, `muted` and `gold-ink` reach 4.5:1 on `paper`, `surface`, `tint` and `soft`;
`on-primary` 4.5:1 on `primary`, `primary-hover` and `ok` (the "Added to quote" state, 7.4:1 or more); `primary` 4.5:1 on `paper`,
`surface`, `tint` and `accent-soft`; `field` 3:1 on `paper` and `surface`.

### Fixed tokens (never theme-dependent)
- Brand identity dots: `brand-vesla` `#B03F1F`, `brand-wonderwud` `#163C2B`, `brand-general` `#6B6E62`, `brand-promo` `#9E622B` (Promotions clearance collection dot; warm ochre matching `accent`, zero discount starbursts).
- Promotions live stock badges: calm hairline/glass pills in `tabular-nums` (`6 left` in `glass text-ink`, low stock `1–2 left` in `bg-gold-soft/95 text-gold-ink ring-1 ring-gold/40`, `Sold out` using the standard alabaster `OutOfStockCardOverlay`). Dealer cards show `Promo · Available` or `Sold out` (never raw counts unless Owner enables it).
- `scrim` `#111214` and `on-scrim` `#F5F5F2`: captions over photos and the camera viewport, which stay dark in every palette.
  Glass controls over photos or video use the `glass-scrim` utility (scrim at 62%, 78% without backdrop-filter): `on-scrim` text
  stays at 4.5:1 even over a white banner; blur adds no contrast. Indicators on it are `on-scrim` (gold failed 3:1 there).
- `scan-ok` `#8FDCAE`: the scanner corners at lock-on, on the dark camera viewport only (never text, never on a light surface).

## 3. Typography

Two working families since the showroom overhaul (owner's brief, 2026-12-04; this replaces the earlier one-typeface rule):
**Marcellus** (400, self-hosted by `next/font`, `--font-display`, utility `font-display`) for display titles of 24px and above;
**Figtree** (400 / 500 / 600 / 700, `--font-sans`) for every control, label, body line, smaller heading and number. Prices,
quantities and counters are always Figtree, in `tabular-nums`. Sentence case everywhere
("Save product", "New customer visit"). The only uppercase is the `micro` caption utility (data captions, table heads, group labels),
and the INDFURN and VESLA wordmarks. One exception, by the owner's brief: the
headlines and main buttons of partner onboarding are Title Case ("Registration Received", "Secure Your Account", "Agree &
Continue"). Brand names are printed through `formatBrandLabel` / `BRAND_DISPLAY`: **INDFURN**, **VESLA**, **Wonderwud**,
**General**. The stored enum values (`WESTLA`, `WONDERWOOD`) never reach the screen.

**The INDFURN wordmark** has a face of its own: **Cinzel** 600 (Roman inscriptional capitals, `--font-wordmark`, utility
`font-wordmark`: uppercase, `0.2em` spacing). It is used for the word INDFURN as a logo (and VINMORE in the same place on a Vinmore
employee's credential and printed card) and nowhere else: top bar (15px at
`0.14em` under 440px), both sign-in doors, the public and `/account` ID card masthead, and the printed staff card (drawn as a
picture, since jsPDF has only built-in fonts). Never for headings, labels, prices, VESLA or Wonderwud.

**The VESLA and Wonderwud wordmarks (2026-12-19)** are the official artwork, never typed: `BrandWordmark`
(`src/components/brand-wordmark.tsx`) draws `public/brands/vesla-white.png` (644 x 116) or `wonderwud-white.png` (1010 x 175) as a
CSS mask filled with `currentColor`, so one file is `ink` on light surfaces and `on-primary` / `on-scrim` (white) on dark ones. It is
sized by height (`height` prop or a `[--wm-h:…]` class, responsive allowed) and its width is computed from the artwork's ratio
(`.brand-wordmark` in globals.css: `flex: none`, never `width: auto`), so no flex or inline parent can collapse it. Heights in use:
top bar VESLA 11 / 13 / 16px and Wonderwud 11.5 / 14 / 19px (under 440, under 560, from 560px: measured to fit the top bar from 375 to 1280px); brand switcher and dealer pills 11 / 13px; `BrandBadge` and kiosk tags 10 / 12px; the
Home hero bar 17 / 21px; the single-brand catalogue title (staff `/catalogue`, dealer `/dealer/catalogue` with a brand picked) VESLA 28 / 40px and Wonderwud 34 / 48px (phone / from 768px), the `h1` keeping the name for screen readers; the no-banner brand panel 34-68 / 42-82px; the idle showcase scales with the screen.
Wonderwud is set ~20% taller than VESLA so the two read at the same weight. Where it stands for the name, the screen-reader text is
the name (`sr-only`, or the link's `aria-label`). General, All brands and INDFURN stay text. The lookbook PDF draws both marks (the same PNGs filled
with ink, on the cover and under each photo; `loadWordmarks` in `lib/pdf/lookbook-pdf.ts`). Plain text remains in `<option>`, the
page `<title>`, quotation and voucher PDFs, Excel, aria-labels and sentences.

**Words.** People read **Code** ("Product code", "Colour code"), never SKU; `sku_code`, `variant_sku`, sheet headings, URLs and QR
contents keep their names. The price switch reads **B2C** / **B2B**. Sizes are **Product dimensions** and **Box dimensions**, never a bare
"Dimensions". No screen, PDF or message promises a dispatch date or time.

| Style | Spec | Use |
| --- | --- | --- |
| `page-title` | Marcellus 28px / 1.1, 400, 0 tracking; 40px from 768px; lining figures; balanced | One per page |
| Display (hero) | Marcellus 24px and above, 400, line height 1.1, balanced | Home panel, hero, slideshow, sign-in doors, dialog titles |
| Section heading | Figtree 18 to 22px, 600 / 700, -0.01 to -0.02em | Card and section titles |
| Body | 15px / 1.55, 400, -0.006em; `text-wrap: pretty` | Paragraphs |
| Label | 13px, 600, `ink-2` | Form labels |
| Helper | 12 to 13px, `muted` | Hints, meta |
| `micro` | 11px, 600, 0.16em, uppercase | Captions only. Any other text is 12px or more (11px only for the photo Ref marks, count badges and the VESLA tag), controls and body 14 to 16px; form fields are 16px on phones, so iOS never zooms |
| Numbers | Figtree, `tabular-nums` | Prices, quantities, counts, product codes |

**Display rules (2026-12-22).** Marcellus has one weight and no ₹:
- Titles only, from 24px up. Anything smaller is Figtree.
- No `font-medium`, `font-semibold`, `font-bold` or `tracking-*` class on a `font-display` element. Weight and tracking come from the face in
  scope (`--display-weight`, `--display-tracking`, and the `--display-title-*` pair for `page-title`), and `font-synthesis: none` stops a false bold.
  A brand theme sets its own values, because Jost and Fraunces have real 500 and 700 files.
- Never a price or a counter. A page title that is a figure (ticket number, quotation number) is `page-title figures-title`: Figtree 600 with
  equal-width digits.

**Brand and Home display typography (2026-12-21, updated 2026-12-22).** `--font-display` is no longer `@theme inline`, so a brand theme can swap it. **All brands, the "Catalogue" / "All products" title, every Home greeting ("Good morning, Name": staff Home, Team Home) and every other page title use Marcellus** (greetings are `font-display text-[28px]`, 40px from 1024px; dealer Home has no greeting, its firm-name title already uses it). **VESLA (Vividly Modern) = Jost** and **Wonderwud (natural character) = Fraunces**, each 500 + 700, set as `--font-display` inside `[data-brand-theme='vesla']` / `'wonderwud'` (catalogue and product screens only, like the palettes). **General = Bodoni Moda** 500 + 700 through `.face-general` (General has no theme of its own): its catalogue title (staff and dealer), the General label in the brand switcher (All brands there is Figtree), the chooser portal name, its Home hero panel and its card-footer `BrandMark`. All three brand faces are also bound globally on `:root` (`--font-brand-vesla` / `--font-brand-wonderwud` / `--font-brand-general` and `.face-vesla` / `.face-wonderwud` / `.face-general`) for pure-typographic card-footer brand labels. Every face is a file in `src/app/fonts`, loaded through `next/font/local` in the root layout (never `next/font/google`: Google sometimes answers with addresses Next cannot read, which fails the build). A `-ext` font (accents, ₹) is listed just before its Latin one in globals.css. The three brand faces load with `display: 'swap'` and `preload: false` (fetched only where a screen uses them, so Home and sign-in never download them). Body copy, forms, tables and every price are Figtree.

## 4. Shape, depth, spacing

- 4px rhythm. Page gutters 16px (phone), 32px (768px), 48px (1024px), on a centred `max-w-[1440px]` canvas. Sections 24 to 28px apart; card padding 16 to 20px.
- Radius: 8 (tags), 12 (inputs), 16 (cards), 20 (panels), 28 (gallery and hero), full (buttons, chips, pills). Nested corners are concentric.
  Tokens: `rounded-tag`, `rounded-field`, `rounded-card`, `rounded-panel`, `rounded-gallery`, `rounded-full`, and nothing else: no
  `rounded-sm/md/lg/xl/2xl/3xl`, no `rounded-[Npx]`. A concentric inner corner is written from its token,
  `rounded-[calc(var(--radius-gallery)-6px)]` (the dock's tabs and capsule, the door mat). The dock is `gallery`.
- Depth is whisper-soft and palette-matched: every shadow is mixed from `--shadow-tint` (graphite, warm umber, forest umber), never from
  `ink`. `shadow-contact` (resting surfaces), `shadow-sm` (same scale, small controls), `shadow-lift` (raised cards), `shadow-float`
  (menus, sheets, the dock, the toast; carries the specular top edge), `shadow-sheen` (the top edge alone), `shadow-pass` (the staff pass's clear holder only: five layers, the farthest a long, faint drop). Structure comes from `line` hairlines.
- **Glass** is for chrome that floats over moving content, never decoration, never on a surface with nothing behind it:
  `glass` (the palette's surface at 78%, `blur(20px) saturate(170%)`, near-solid without backdrop-filter) on the top bar, the
  floating dock and small tags over photos (`BrandBadge`, "Switched off"); `glass-scrim` over photos and video (the staff pass uses none: it is printed card stock in a clear holder; only the withdrawn page's desk bar is dark glass over its crimson page). Text on `glass` is `ink` or `ink-2` (never `muted`, `gold-ink` or `primary`
  text: content scrolling beneath can be dark, and those drop under 4.5:1). Text-heavy floating panels (slide-down search, admin
  save bars) stay near-solid instead.
- Touch: every control is at least 44 x 44px on phones and tablets (chips extend their hit area; icon buttons are `size-11`).

## 5. Devices and layout

| Device | Width | Shell | Layout |
| --- | --- | --- | --- |
| Phone | 375 to 430px (base) | 56px glass top bar, floating glass dock (5 tabs) | One column; 2-up product grid; the quote card stays in the page flow |
| Tablet portrait | 768px (`md`) | Same dock, centred at 512px | 3-up grid; gallery and details side by side on the product page |
| Tablet landscape | 1024px (`lg`) | Same dock as a centred auto-width pill 20px above the bottom; hover lifts and enlarges a tab | 3-up grid; split panels on orders and customers |
| PC admin | 1280px+ (`xl`) | Same | 4-up grid; back office: multi-column forms and tables |

There is no sidebar (removed in the showroom overhaul): every size has the full-width canvas (`max-w-[1440px] mx-auto`) and the
floating glass dock. From `lg` the dock is an auto-width pill (tabs 92px wide, 72px tall) at `bottom-5`; its icons lift 4px and grow
to 112% on hover. The layout's `main` keeps 112px + safe area of bottom padding (128px from `lg`) and the toast sits at 96px, so the dock
never covers a primary action. Nothing else floats above the dock on phones except the admin save bars, and one dealer-portal
exception: the sticky action bar of a long dealer screen (Cart, New complaint), 80px + safe area up.

The dealer portal has its own dock of five tabs with Scan in the middle and Cart beside it: **Home, Catalogue, Scan, Cart**, then
**Team** (firm owner) or **Complaints** (team login). Cart carries the item count, so there is no cart button in the dealer top bar
and no cart pill. **Account** is the 44px avatar at the top right: a team login's own photo, else the firm's logo (shown whole on
white), else initials. The dealer top bar has no Sign out button once the terms are accepted; it is on Account.

### One control per job
Each action has one obvious home per viewport:
- **Navigation** lives in the dock (up to five tabs, every size; Catalogue uses `Armchair`). Everything else (Wishlist demand,
  Complaints, Team, the owner's `ADMIN_HUB` pages plus remaining `sideExtraNav` destinations, Products, QR stickers, Staff photos) lives
  in the top-bar **Workspace** 4-box button (`LayoutGrid`, between Bell and portrait; hidden when empty; absent in Present mode and `/kiosk`).
  Because that list is behind one tap, in-page shortcuts to those pages always show; shortcuts to a dock tab never do.
- **Admin** (2026-12-21): the owner's Admin tab opens the `/admin` hub (grouped Settings-style rows: Catalogue, People, Sales,
  Company); there is no tab strip inside admin and no Pending banner on admin pages. Each owner admin page starts with `‹ Admin`.
  **Page header rule**: on a phone one row only: the title (with its count), the page's one primary action, and a 44px `⋯`
  (`ActionMenu`) for everything secondary; from 1280px a page may show those secondary actions inline instead of the `⋯`.
- **Pending** (018): a dock tab for everyone with a queue (Graphics beside their three jobs; others as tab 2). Counts are the
  `CountBadge` pill (18px, terracotta, white bold tabular figures) on the dock icon, the Bell, Home and the Pending tabs.
- **Bell** (2026-12-22): the one "something needs you" control, in the staff top bar and the dealer header (44px, `CountBadge`
  top right). Its number is unread alerts plus only what the dock shows no number for, so nothing is counted twice. It opens a
  `Sheet` titled Alerts that loads when opened: waiting rows first (`SettingsGroup` rows with icon, one line and a count), then
  alerts under Today / Earlier (a 8px terracotta dot and a bolder title when unread, with "Unread." for screen readers), the
  alerts opt-in card, and Mark all read pinned in the footer. A new queue is a row here, never a new top-bar button.
- **Scan** is a dock tab where there is room, otherwise in the top-bar Workspace dialog (and always the shortcut inside search). No separate top-bar scan button.
- **Workspace** (2026-12-22): `LayoutGrid` icon button between the Bell and the portrait (44px, `aria-haspopup="dialog"`, `aria-label="Workspace"`), hidden completely when the user has zero permitted items and absent in Present mode / `/kiosk`. Opens a `FloatingDialog` with plain sentence-case group headings (`Catalogue`, `People`, `Sales` for the owner; one flat grid for others), 3 columns on phones (`< 640px`) and 4 columns from `640px` up (`sm:grid-cols-4`). Tiles are crisp `24px` line icon + label only: zero descriptions, zero coloured icon boxes, zero box-inside-box borders, count badges only for real live pending counts. Removed from `/account` so Workspace has one home.
- **Settings** (the round portrait, a direct link to `/account`: `aria-label` "Settings", 44px, a hairline ring on hover and focus, a `primary` ring while on the page) is always the last thing in the top bar. There is no avatar dropdown: Show QR (on the Digital ID card for eligible staff) and **Sign out** (a full-width outline button under the card) are on `/account`. There is no manual Lock button (the 30-minute idle lock still signs out an unattended tablet). There is no appearance setting.
- **Present** (2026-12-22): a "Present" button in the `/catalogue` header opens one small dialog: With MRP, Without prices, Showroom slideshow and the 5-minute auto-slideshow switch, each with one plain sentence. The two Present choices are confirmed once, naming the catalogue the screen locks to. **Showroom slideshow** opens a `FloatingDialog` (`size="lg"`, full screen on phones via `mobileFullScreen`) with Brand (locked label during a single-brand visit), multi-select Category chips, single-select Colour chips (skipping `"Standard"`), Availability pills, conditional Recently added / Tags, and MRP min/max inputs only with price access; the pinned footer carries the 300ms-debounced `aria-live="polite"` match count, Reset and **Start slideshow** (disabled at 0 matches, with 1-tap **Clear last filter**).
- **Showroom slideshow & idle showcase stage (2026-12-22)**: frameless edge-to-edge split on `paper` with zero nested boxes around the photo. Landscape (tablet landscape, desktop, 1920×1080 TV): full-height photo at 62% width, vertically centred details beside it; portrait (phone, iPad portrait): full-width 50/50 top photo with details below (vertically centred when no specifications are recorded, top-aligned with specs so rows clear the floating controls). Uses `ProductPhoto` plus large-view plain-edge levelling (`<= 1.2×`), one slow push-in (`100% → 103%`) and crossfade (both off under reduced motion). No `"01 / 12"` counter, no `"Studio"` label, no repeated header brand pill, no bottom story-pill strip; all floating control buttons are `≥ 44px` (`rounded-panel` on phones, `rounded-full` from `lg`), with brand pills shown only when the result holds more than one brand.
- **Back** is in the page, never in the top bar: a child page draws one `PageBackLink` to its parent at the top left, above its title.
  Top-level sections draw none (the dock and menu switch between them), and `/catalogue` never has one.
- **Search** is one component (2026-12-22): the top-bar slide-down, or the open field on Home (no icon on `/`, `/customers`, `/orders`, `/pending`, `/admin/products`). It finds products and, for people who handle customers, customers (phone orders included); Present mode finds products only. Pages do not add a second box for finding a product to show. The back-office lists (Products,
  QR stickers, Pending, Staff photos) have their own in-place filter, which narrows what is already on screen.
- **Active customer**: the slim strip under the top bar, except on Home and the customer pages, which show the full customer card instead.

## 6. Components

- **Buttons**: pill-shaped, `primary` fill or `surface` outline, 44px tall (36px `sm` only inside dense rows), press scales to 0.97 (0.98 for `lg`).
- **Chips and filter pills**: pill-shaped; the active one carries the `primary` fill on a gliding indicator (one `layoutId` per row).
- **Brand switcher**: one segmented rail (`surface`, hairline, `shadow-contact`) with a gliding `primary` pill; scrolls sideways on a phone and keeps the active segment centred. The catalogue uses the rail; Home uses a small text row under the banner, with the same labels and order (`BRAND_SWITCH_ITEMS`); All brands in Figtree, General in Bodoni Moda, VESLA and Wonderwud as their official wordmarks (ink at rest, white under the gliding pill).
- **Catalogue with no brand picked** (`/catalogue`): opens on All brands (default palette); there is no chooser screen. A compact **brand strip** sits above the categories instead: three equal tiles (VESLA, Wonderwud, General), `rounded-card`, 60px on a phone and 96px from 768px, the brand's banner picture under a bottom scrim with its mark in white, or the mark in ink on a `surface` tile when it has no banner. It replaces the switcher while shown, and goes as soon as a brand, search or filter is chosen, or a visit or Present mode locks the catalogue.
- **Sign-in doors**: the INDFURN wordmark, caption and card arrive once (`door-in`); the owner door's double mat is brass (`gold` 45% / 25%), the staff door's a neutral hairline. The staff, Team and Partner doors are two steps on one page. Step 1 is the ID alone
  (plus Scan ID card on the staff and Team doors) and Continue; a scan, or a password manager filling the ID, goes on by itself,
  typing and pasting do not. Step 2 is the greeting, the ID in a `tint` pill with **Change** (44px, back to step 1), Face ID /
  fingerprint above an `or` hairline when that person has set it up, then the password, open and focused, and Sign in. Neither
  way is hidden behind a toggle. Step 2 carries the ID in an off-screen (`sr-only`, never `display: none` or `type="hidden"`)
  `autocomplete="username"` field, which is what lets a password manager fill and save the password. The owner door is one screen.
- **Dock**: `glass` + `shadow-float`, `gallery` radius, inset 12px from the screen edges (a centred pill from `lg`). The active tab sits on a soft capsule
  (`primary` at 9% + `shadow-sheen`) that glides between tabs; its icon takes `primary`, its label stays `ink` (AA over any content).
- **Page back link** (`components/page-back-link.tsx`): a quiet pill (thin chevron 1.75 + the parent's name, `ink-2`, 40px with a
  44px target) with a hairline and `tint` fill on hover; press scales to 0.97. It goes exactly one level up. With `preferHistoryBack`
  (products, compare, lookbook) it steps back through history only when the screen just left is that parent, so scroll and "Show
  more" survive. On a view that opens on its parent's own address (Add staff) it is a button that closes the view.
- **Top bar**: `glass` with a `line` hairline below, `max-w-[1440px]`. Left: the brand mark (INDFURN, or VESLA / Wonderwud on their
  screens). Right, and nothing else: connection badge, search, shortlist count while there is one (from `md`), Bell, Workspace (`LayoutGrid`, hidden when empty), portrait.
  Icons only, 44px (`size-5` `20px` glyphs at `1.5` stroke), each with `aria-label` and `title`; no labels or shrink rules at any width.
- **Icons (2026-12-22)**: one global Lucide stroke system in `src/app/globals.css`: `1.5` default (`svg.lucide`) beside regular text; `2` for check ticks, spinners (`.lucide-check`, `.lucide-loader-circle`) and `.icon-strong` (active dock tab, icons paired with semibold text, `Button` text sizes). Zero stray per-use `strokeWidth` props on Lucide icons (raw SVG illustrations and cropper guides keep their intentional strokes). Sizes: `16px` (`size-4`) inline/metadata, `20px` (`size-5`) rows/buttons/top-bar, `24px` (`size-6`) dock & Workspace tiles. Canonical glyphs: Catalogue `Armchair`, Expo leads `UserPlus`, Scoreboard `ChartNoAxesColumn`, Products `Package`, warning `TriangleAlert`, success `CircleCheck`.
- **Cursors** (mouse only: `(hover: hover) and (pointer: fine)`; phones and tablets untouched): two native CSS cursors from
  `public/cursors/`, drawn by the operating system so they never lag. `arrow.svg` (hotspot 6 3) is the default: a bold tailless
  arrow with rounded corners, `#0D0C0B` with a white edge. `hand.svg` (hotspot 11 3) is the pointer over anything clickable (links,
  buttons, selects, summaries, `label[for]`, checkbox and radio inputs, `.cursor-pointer`, `[data-cursor]`): a classic white gloved
  hand with a thick black outline, a white halo and three lines on the back. Text fields keep the I-beam, disabled controls
  `not-allowed`, and other cursor utilities (crosshair) win. No JavaScript, no motion, no hover states beyond the swap.
- **Home banner (2026-12-23, replaces the brand tabs over the picture):** one quiet card, crisp full-bleed `object-cover` at the saved focal point, `16:9` on phones with an inset hairline so New arrivals shows on the first phone screen. **Swipe or drag moves to the next or previous picture of the same deck and never changes brand or page; a tap always opens something**: the slide's linked product, else its brand's catalogue. A drag swallows the click that follows it. On the picture there are only the slide dots (when there is more than one) and a 44px `glass-scrim` Pause / Play. Previous / next show below the picture for a mouse only. No tap zones, no arrows on the picture. On staff Home the brand choice (All brands, VESLA, Wonderwud) is a small text row **outside** the picture; a customer locked to one catalogue sees only its slides and the `BrandLockBadge`. At most one `<video>` at a time; reduced motion and data saver are respected. No slides = the brand's typographic panel, never a stock photo.
- **Photo lightbox** (`product-lightbox.tsx`): a native `<dialog>` on a light stage: counter, zoom and close on top, the photo, thumbnails below.
  Swipe, double tap to 2.5x, pinch to 4x, pan while zoomed, arrow keys and Escape.
- **Shortlist** (`shortlist.tsx`, `shortlist-sheet.tsx`): one floating `glass` bar above the dock with the count and Review. The drawer holds a photo, colour and 44px quantity stepper per product, Lookbook PDF and Share via WhatsApp, and a pinned Subtotal + Create quotation. On phones it steps aside where a product page pins its own actions. From `md` a count also sits in the top bar. The orb flies to the visible count.
- **Settings** (`/account`, every staff login; progressive disclosure, Apple Settings / Instagram style): one 672px column titled **`Settings`**, opening on a default-visible medium-size horizontal **`DigitalIdCard`** (`max-w-md`, min 142px tall, `rounded-gallery border-line bg-surface shadow-contact` with subtle entity left accent bar for INDFURN / Vinmore, `size-16 sm:size-[72px]` rounded-card `Avatar`, masthead micro-caption, display name, role/designation, mono Staff ID · department · `ok` Active dot, and a `Show QR` pill on the right opening `MyCardSheet` only when `sharesOwnCard`; Owner and non-sharing staff get zero QR button), followed by **grouped lists**: a micro-caption group title, then ONE rounded `card` (`surface`, `line` hairline, `shadow-contact`, `overflow-hidden`, hairline dividers) of rows. A row is `min-h-14`, `px-4 py-3`, hover `tint/55`: a 36px `tint` icon tile, a 15px semibold label, one muted 13px line of current state (never a paragraph), a chevron. Detail lives behind the tap in a `FloatingDialog` (`md` for the profile, password, notifications, passkeys, discount limits and dealer complaints; `sm` for the install guide, salesperson approvals and return SLA; `lg` for the three company text sections), always with a pinned footer (Cancel / Close / Done on the left, the primary action last, status line `role="status"`, `busy` while saving). Group 1 **Account & security**: Profile & ID card, Password, Face ID & passkeys, Notifications (On / Off / Blocked), Install (only while installable). Group 2 **Company & rules** (`#company`, owner only): Company & PDF details, Bank & UPI details, Quotation & PI terms, Discount limits, Dealer complaints, Salesperson approvals, Return SLA, Home banners (a link row). A **Sign out** row (`danger` icon tile and label, no chevron) closes the page. No cards inside cards on the page, no long paragraphs; `/dealer/account` uses the same **`Settings`** title, rows, and matching **`PartnerPassCard`**.
- **Present mode**: locked to one brand pool. The diagonal staff watermark is off (the customer sees a clean screen); the `Ref · XXXXXX-YYYY` mark, the faint per-photo mark and the photo shield stay on. `glass` bar with the pool's mark, a quiet "Presenting · MRP" note, pool-scoped search and an outline **Exit** pill with a lock icon (one tap opens a password sheet); no dock, customer strip, price switch, codes, account menu or actions.
- **Product cards** (`data-cursor="view"`): a square photo framed by `ProductPhoto` (`src/components/product-photo.tsx` + `src/lib/images/framing.ts`, replacing the old `object-[50%_82%]` low crop since 2026-12-22): whole photo (`object-contain`) by default with zero blur node when within 3% of the frame, or centred over a softly blurred copy with a 3% feathered join on the exposed axis for odd shapes. On a `tint` mat with a neutral 10% black inset photo edge (`after:z-[15]`, gold on hover) and a clean top-left corner; out-of-stock veil sits at `z-10` and `PhotoMark`, `RefTag` and `ShortlistToggle` stay crisp at `z-20`. Footer: when `showBrand` is true, the brand name as pure typography (`BrandMark`) above the product name (two lines max), the price (with `Ref · …` beside it) and finish dots. No arrow chip. Hover: the tile lifts 6px, the photo
- **Expired photos**: a page left open for hours renews its photo links by itself, once, without moving the reader or showing a message (`PhotoLinkRecovery`).
  zooms to 106% over 500ms and its shadow blooms from `contact` to `lift`. Small thumbnails under 80px keep plain centred `object-cover`. Product detail stages (`ProductShowcase`) measure the live box ratio so wider-than-tall phone stages also fill side bars seamlessly.
- **Ledgers** (orders, customers, claims; `LedgerPanel` in `src/components/ledger.tsx`): one `surface` panel, `panel` radius, a quiet `micro` month caption on a `tint` band over each group, rows split by `line` hairlines. The document number (customer name on Customers) is the anchor in bold; amounts sit right-aligned in `tabular-nums`; metadata is muted. Statuses are a small dot and the word (`StatusDot`); only **PI locked** and **Paid in full** are filled badges. Never a stack of separately bordered boxes.
- **List screens** (Customers, Quotations; 2026-12-23), one order: title with one primary pill, a full-width 48px search, tabs or status pills, a `MetricStrip` (hairline cells, 22px figure, 12px label, never separate cards), a count or month with the sort on the right, then the cards. Everything beyond the first pills goes in one **Filters** dialog. Pills wrap in even rows on a phone; none is cut at the edge.
- **Record cards** (customers, quotations): `Monogram`, the name (16px, up to 3 lines, never cut short on one), contact line, then a two-column hairline strip (Last interaction / Next follow-up, or document / Valid until), then a 44px action bar: two by two on phones, one row from `sm`, with one filled button. On a phone a customer's badges take the line under the name. Facts are parted by `DotList`, so a wrapped line never starts with a dot. Status is a soft pill in words; only Proforma is filled.
- **Customer page** (`/customers/[id]`): name, then Attend (or Open catalogue) with Call and WhatsApp (icon only below 640px); then Follow-ups, Quotations, Visits, and reference details last (Partner card, Contact, GST, visiting card). Attend opens a small dialog with the four catalogues.
- **Quotations** is the visible word for the `/orders` screens (nav, headings, empty states, buttons); the address and the code keep "orders".
- **Complaints**: title row with **Register**; the six counter tiles are the only filter (the active one is `primary` with `shadow-lift`; tapping it again shows everything).
- **Product list lifecycle** (`/admin/products`, full managers only): one trailing column per row (the stock Switch, or Restore on a hidden row) and **no row `⋯`**. Every gesture has a tap and a keyboard route:
  - **Swipe left** (touch): two 80px square-edged buttons with icon and word, Hide on `soft` (Restore on `primary`) and Delete on `danger`, painted only while the row is dragged or open. The row tracks the finger 1:1, settles 240ms `ease-arch` opening and 180ms closing, can be caught mid-way, one open at a time. It never acts by itself.
  - **Select** (toolbar, or a 450ms long press): a round check fades in over the photo's corner, so nothing on the row moves; the whole row is the checkbox, the stock column dims and takes no taps. The shared `ActionBar` above the dock carries the count, Hide or Restore, Delete and Cancel.
  - **Mouse and keyboard**: Hide and Delete pills appear on row hover and focus-within, right click opens the same two in a menu, Escape closes it or leaves selection and returns focus to Select.
  - Confirmations always say what happens; delete says it is permanent. A bulk one lists the first eight names and "and N more"; a partial failure stays open and names each one with its reason.
- **Needs angles** (status pill on the same list): most quoted first, so the sort control and A–Z rail are hidden; each row adds one quiet line, "1 of 3 angles", in `ink-2`. On the main colour's uploader each photo slot carries a `muted` caption (Front, Side, Back, Detail, In a room) and one line below says what is still to shoot. No checklist ticks, warnings or required states.
- **Staff consoles** (`/admin/employees`, `/team`): one bordered `panel` per team, hairline rows; an opened row edits in place under a hairline, with no box of its own (feature switches and the card preview sit on a borderless `tint` well).
- **List filters** (`SearchField` + `Pills`; Products, QR stickers, Pending): a search box with icon and one-tap clear, pill rows with
  counts, a "Showing x of y" line with Reset filters, and an `EmptyState` with a clear button. Products renders 40 rows at a time.
- **Product photo studio** (`src/components/products/product-photo-editor.tsx`, opened by `variant-images.tsx` on every pick and by the crop chip on a saved thumbnail): a native modal `<dialog>` that floats at every size (since 2026-12-21): below 1024px a `rounded-panel` card with a 10px margin of the dimmed, blurred page on all four sides (`h-[calc(100dvh-1.25rem)]`, `shadow-modal`), from there a larger centred `rounded-gallery` card. Escape and Cancel are refused while the picture is being exported. **Upload defaults (2026-12-22)**: square product photos (within 3%) open on Fill as before; any non-square photo opens on **Fit** with **Auto edge** enabled (`initialEditForPhoto` in `photo-edit.ts`), so accepting the default never cuts off furniture legs or backs (banner frames stay Fill). A subtle on-screen-only **Floor** alignment guide sits at 85% down product frames (DOM overlay only, never drawn on the export canvas). A replace (the crop chip on a saved thumbnail) says "Replaces in the form · Save to keep it" in the header. Header: title and "Photo N of M", then Compare (or Hold to compare when no sibling colour photo exists), Reset all and Cancel (icons below 640px, 44px each). When sibling colour variants have photos (`compareVariants`), **Colour size-match Compare mode** toggles ON/OFF with a compact `surface` bar above the stage (`Swipe | Ghost` 2-way toggle + single-row sibling swatch rail when 2+ siblings exist, `scroll-fade-x`): `Swipe` clips the reference photo left (`clip-path: inset(...)`) behind a crisp vertical divider with a tactile `>= 44px` `role="slider"` handle (`pointerId` capture + `stopPropagation`, `ArrowLeft`/`ArrowRight`/`Home`/`End`), `Ghost` overlays it at 45% opacity (`pointer-events-none`), and `glass-scrim` micro-labels (`<Ref Colour Name>`, `Editing`) sit top left/right. Drag/pinch-zoom/wheel/Zoom/Straighten/Fill/Fit/Rotate all continue adjusting the live active photo behind the reference overlay; everything in the compare overlay is preview-only CSS/DOM and never exported. Single-colour products and Banner Studio omit `compareVariants` and keep the original hold-to-compare behavior. The stage is the one dark surface (`bg-scrim`) so a white sofa on a white sheet still shows its edge: the framed canvas sits on it with a hairline `on-scrim/30` outline, rule-of-thirds lines appear only while a finger or the mouse is down, and "Original" labels the fallback compare view. Tools sit under it (beside it from `lg`, 22.5rem): a three-tab pill (`tint` track, `surface` active tab: Crop & Fit, Rotate & Flip, Adjust), then radio segments in `rounded-field` (active = `primary`), backdrop chips with a colour dot, 44px range sliders in `accent-primary`. Below 1024px the tool area is a fixed 35dvh (38dvh from `sm`) that scrolls inside, so the canvas keeps one size across tabs. Footer: Apply (primary, full width on a phone) with Use original and Skip photo as outline pills. A saved thumbnail's crop chip mirrors the delete X (44px hit area, 28px `scrim/70` disc, `on-scrim` icon).
- **Staff photos studio**: a contact sheet of 4:5 portraits (`PortraitFrame`, the ID card's proportion, faces kept high), a dashed initials frame for a missing photo, name, Staff ID and a photo status dot under each; tapping opens a `FloatingDialog` (`size="lg"`, Save pinned in its footer); the portrait cropper opens over it as its own `studio` dialog.
- **Staff pass** (`Credential` in `src/components/staff/credential.tsx`, `InteractivePass` in `src/components/staff/interactive-pass.tsx`, parts in `pass-parts.tsx`; the withdrawn one is `RevokedCredential`): the public `/id/<token>` page (also `/I/<TOKEN>`) and the `/account` preview render the same pass, so staff see what outsiders see. It is a printed card in a clear PVC holder, hung from a lanyard (or punched `slot` in `/account`), and it never says "Verified". **Page** (`credential-backdrop`): alabaster with a lit pool behind the pass, brass from the top and a floor shade. **Hardware** (`PassLanyard` using `public/id-card/lanyard-clip.webp` and `PassSleeve` using `public/id-card/pvc-sleeve-top.webp`, public page only; `/account` has a compact punched slot instead): clipped straight into the clear PVC holder's oval punch slot. **Holder** (`pass-sleeve` + `shadow-pass`): a frosted rim, a sealed-edge line, two eyelets and a slot (`pass-hole`, `pass-eyelet`), a live glare layer (`pass-glare` driven by `--gx` / `--gy`) and the one `credential-sweep`. Depth is five layers mixed from `--shadow-tint` (glass top edge and rim, contact, mid ambient, long directional drop, faint far drop). **Front stock** (`pass-stock`, `rounded-[calc(var(--radius-panel)-10px)]`): warm stock with a faint fibre, a brass-to-terracotta bar down the left edge, then: `PassHeader` with the real INDFURN / Vinmore logo (`logo-indfurn.png` / `logo-vinmore.png`) and wordmark, a dotted rule with `micro` "Official pass" and `ID: <code>`; the 4:5 portrait on a recessed `pass-mat` (no photo = `credential-stage`, brass initials) with `micro` "Since <year>" turned up the right margin when the joining year is known; the name in Figtree 22px bold caps and the designation in Figtree 16px medium; a 2x2 hairline grid (Department, Organisation, Staff ID, Status = a green dot, "Active", "Checked <date>"); a fine-print "Official representative of <company>"; a Code 128 barcode of the Staff ID and the ID stamped 22px bold (`IN-1027`). **Back stock & flip** (`View back · Info` / `Flip to front` pill under the holder + tap-to-flip on the card body): 3D `rotateY(180deg)` reveal inside the same stock and PVC sleeve with a quiet grayscale logo watermark, "Service & info", Date of joining + live tenure badge, Official role & department, an opt-in crimson `Emergency & medical` box (Blood group pill + 1-tap `Emergency Call`, rendered only when `show_emergency_on_card` is enabled), and an institutional property notice (with an optional 1-tap `Office Desk` pill). Text is `ink`, `ink-2` or `muted` on the stock (6.3:1 at the lowest, `muted` micro labels and the Checked line). **Actions** (public page only, only while the person shows their number), under the flip toggle: a full-width `primary` pill "Call now" with the number read aloud (`+91 98470 12345`), then WhatsApp and Save contact as `line-strong` outline pills, 48 to 52px tall. No number = no action, and nothing says why. **Withdrawn card**: the whole page turns crimson (`credential-backdrop-revoked`: `--danger` deepened with `--scrim`, a lit centre, a dark foot); on it a `danger` alert (`TriangleAlert`, "Not an active employee", "This credential is inactive or revoked. Do not transact on behalf of <company>.", 6.3:1), the same holder dulled by a 10% `ink` veil with a neutral silhouette instead of a photo, a crossed-out frame and a tilted rubber "REVOKED" stamp (`danger`, SVG turbulence filter, `.revoked-stamp` slam entrance), Status "Revoked / Inactive" in `danger`, a hatched `pass-void` strip and the Staff ID struck through in place of the barcode, and a glass bar "Verify with <company> Desk" with `ID: <code> · INACTIVE`, one tap to call when the office number is set. No name, photo, number, joining date or emergency info appears on it. It never links into the app. `/account` shows the live flippable pass without contact buttons, alongside both `Show mobile number` and `Show emergency info on card back` switches. On `/admin/employees` and `/team`, `CardScansHeader` adds the `Card scans` header button, `RevokedScanAlert` crimson banner (when `revoked_7d > 0`), and `CardScansSheet` drawer (30d stats, filter pills, chronological log).
- **Product actions** (`PINNED_ACTIONS`): below 768px one `surface` bar pinned above the dock: Share + Add to shortlist, or, with a customer in session, Share and Shortlist as icons + Add to quotation. One row, always. From `md` the buttons sit in the page. Add to quotation sends the orb to the draft counter (`CartCount`, `data-cart-target`).
- **Staff Home (Batch 5, 2026-12-22):** greeting `<h1>`, `UnifiedSearchField`, and compact `TodayStrip` sit inside ONE refined `surface` panel divided by subtle hairlines (no `overflow-hidden` around search). `TodayStrip` renders a compact hairline row of linked `tabular-nums` figures (quiet styling for `0`/`–`; `"Drafts"` on `< sm` so 375px never truncates, `"Draft quotations"` on `sm+`). Primary actions (`Attend customer`, `New quotation`, `New customer`, or the `Attending` card, whose name opens the customer) sit cleanly beneath the panel; from `1280px` up the top panel splits into two balanced columns (`xl:grid-cols-2 xl:divide-x`). `Attend customer` and `New quotation` open the Quick Attend dialog in place (recent customers, search, catalogue choice). Below sit the `BrandPanel`, `New arrivals`, and optional `DailyPulseStrip`.
- **Quiet luxury out-of-stock & colour availability (Batch 5, 2026-12-22):** Catalogue grid tiles use a soft alabaster desaturated veil (`.oos-veil`, zero dark wash/blur/red shadow) with a centred monochrome alabaster `Out of stock` pill (`.oos-placard`, `--ink` on `--surface/94`, hairline border, `--shadow-tint` depth); corner chrome (`PhotoMark`, `Ref ·`, shortlist/wishlist) stays crisp at `z-20`. Product detail pages keep the main photograph 100% clear and unobstructed with one line, "Currently unavailable", beside the colour name. Rounded-square colour swatches (`ColourSwatch`) keep true unblurred pigment with a sharpened corner-to-corner diagonal slash (`M-2 102L102 -2`), `surface` halo, `ink` core, and quieter frame on out-of-stock colours. Staff quote/shortlist stay hidden and Dealer cart stays disabled on OOS; Dealer Wishlist heart stays enabled.
- **Password fields** (`PasswordInput`, `PasswordStrengthMeter`, `ResetPasswordBox`; updated 2026-12-25): `PasswordInput` everywhere (eye / eye-off toggle on the right, 44px target, `aria-pressed`, `w-full min-w-0` so flex rows never squish). Every **password-setting** field (`/change-password`, staff and dealer `/account`, `/dealer/activate`, `/team`, `/admin/employees`, retired activation, and `/pending` staff approvals) pairs a calm 1-line `PasswordStrengthMeter` that stays hidden until typing begins: three hairline `h-1 rounded-full` segments (`bg-danger` for Weak / Too common, `bg-gold` for Good, `bg-ok` for Strong on `bg-line`) beside a right-aligned 12px status word (`text-danger` / `text-gold-ink` / `text-ok`), plus one muted or crimson tip line only while weak or common (colour transitions only, never animated on keystrokes). Sign-in doors (`/login`, `/ops/login`, `/owner/login`, `/dealer/login`) never show a strength meter. Manager `/team` and Owner `/admin/employees` rows use the shared inline `<form>` `ResetPasswordBox`: `PasswordInput` + quiet **Suggest** button (cryptographically random 10-character readable temporary password with zero ambiguous `O/0/I/l/1`, auto-revealed) + **Reset** / **Set password** button with inline spinner, inline `<Field error>` directly beneath the control, and an inline `ok` confirmation bar with 1-tap **Copy** (`Copied` feedback) that remains visible after clearing the input until dismissed or the row closes.
- **Inputs**: 44px, 12px radius, `field` outline, `primary` focus ring at 14% opacity.
- **Strips and sheets**: action menus and the install sheet float on `surface` with `shadow-float`; dialogs and drawers use `shadow-modal`. A `Sheet` is only one of the six tall drawers (shortlist, quote quick-add, scan log, screenshot inspector, trace-ref lookup, Alerts); its title is the dialog title face (Marcellus 24px).
- **Floating dialog** (`FloatingDialog`, `.modal-dialog`): the one overlay for a short form, a rich picker, a confirmation, a password prompt or a one-time code. A native modal `<dialog>` that floats centred at 375, 768 and 1280px with `w-[calc(100%-2rem)]` and a height that fits its content (never full height), `rounded-gallery border-line bg-surface shadow-modal`, over a `scrim` 50% backdrop with a 6px blur (the same backdrop as `Sheet`). With `mobileFullScreen`, phones below 640px render edge-to-edge full screen (`h-dvh`, `rounded-none`, no border, safe-area header and footer padding) and enter with a 24px sheet rise, while `sm` and up remain centred floating cards. Sizes: `sm` 24rem (confirmations, one field), `md` 28rem (default), `lg` 36rem (two-column forms), `xl` 56rem (per-dealer catalogue access picker and two-tab approval), `studio` 48rem (the portrait cropper, with a 10px margin on a phone). Three parts: a pinned header (title in the display face, a 44px `×`, a one-line note), a body that scrolls on its own, and an optional pinned footer under a hairline (`DialogActions`: primary on top and full width on phones, right-aligned from `sm`, Cancel ghost then the action; the error line sits just above the buttons). Destructive actions say what they do ("Delete product"); a one-time reveal (a re-install code) has no footer. Enters in 220ms (opacity 0 to 1, scale 0.96 to 1, 12px up; 24px rise with no scale on mobile full-screen sheets), leaves in 160ms; reduced motion keeps the fades only. The page behind cannot scroll; Escape, the backdrop and × are refused while a save runs.
- **Switches** (`Switch`): on is a filled `primary` track; off keeps the `field` border (3:1 on white) on a `tint` track, so it reads as a control; a locked (disabled) switch is flatter than an off one: dashed `line` border, `soft` track, no thumb shadow, 60% opacity.
- **Scrolling pill rails** (`scroll-fade-x`, with `useScrollFade`): a rail that scrolls sideways (filter pills, the brand switcher) fades its right 24px while more is hidden there and drops the fade once scrolled to the end, so the last pill is crisp. Keep `py-0.5` on the rail so focus rings are not clipped by the mask.
- **App icons**: the `any` icons (192 / 512, favicon and install prompts) are curved squircles with transparent corners and a faint inset hairline; iOS (`apple-180`) and Android maskable icons are full-bleed squares with the artwork inside the safe zone, so the OS mask never meets a transparent or double-clipped edge. Staff and Team share the emerald `team-*` set, Partner is coral, Admin matte black.
- **Dealer home** (`/dealer`): one quiet header (partner line, firm name in the display face, the Hide / Show prices pill), then
  the same hero as Home with the firm's own banners only (the hero links to the catalogue; a two-brand firm's bar names both brands). Below it:
  airy brand cards with the official VESLA / Wonderwud wordmarks (General as text) and design counts, no arrows (2+ brands), one row of category chips, a snapping New arrivals rail (a mouse keeps its
  scrollbar), the shortcut tiles (Lookbook PDF, and Complaints with a `CountBadge` for the firm owner only; the cart is in the dock, and a team login has Complaints there too) and the "Your INDFURN contact" card with
  Call and WhatsApp. Chips and rail scroll edge to edge inside themselves; the page never scrolls sideways.
- **Dealer account** (`/dealer/account`): a read-only firm card (logo whole on white in a framed panel, firm name in the display
- **Contextual `A–Z` letter jump** (`LetterJumpStrip` on `/catalogue` and `/dealer/catalogue`, 2026-12-21): no permanent right-edge rail over the gallery photos. Default order is **New arrivals** (`created_at`) with zero letter strip. Switching to **`A–Z`** (`?sort=name`) reveals a horizontal `scroll-fade-x` pill strip (`All · A · B … Z`, plus `#` when products start with digits/symbols; `h-9` + `py-1` = 44px unclipped `hit-44` tap height, gliding `primary` active pill, `prefetch={false}`) directly below the category chips and sort toggle; letters with 0 products in the current brand/category/search scope stay softly dimmed and disabled.
- **Dealer Settings** (`/dealer/account`, 2026-12-21): titled **`Settings`**, opening on the medium-size horizontal **`PartnerPassCard`** (`max-w-md`, staff photo or firm logo, `INDFURN PARTNER` micro-caption, firm name, person name, mono Dealer ID, `ok` Active dot, allowed brand pills), followed by read-only `SettingsInfoRow`s (`Address`, `Your login` for team, `Name`, `Mobile`), team photo card for `dealer_staff`, `Security & app` `SettingsGroup` (Password dialog, Notifications while complaints are open, Agreement & terms link row, Install), and Sign out.
  serif, Partner ID, city and address, brands) closed by a `tint` line with a lock: "Firm logo and details are managed by INDFURN."
  A team login gets a "Your photo" card; then details, password, terms, install and Sign out.
- **Dealer team** (`/dealer/team`): one card per person with their photo (add, change, two-tap remove). A login waiting for
  approval carries a "Pending INDFURN approval" badge and one sentence; the firm has no approve or reject.
- **Dealer logos** (`/admin/staff-media?tab=logos`): a grid of 3:2 logo tiles (whole logo on white; a dashed initials frame when
  missing), All / Missing logo / Has logo pills, and a `FloatingDialog` with logo, city and address (Save pinned in the footer). Branding only: no price, phone or approval.
- **Permanent ID cards & Print Export Studio** (`/admin/cards` Owner-only, `/admin/staff-media` print mode, 2026-12-23): `/admin/cards` shows an origin-lock health banner (`HTTPS://<HOST>/I/<48-HEX>`), KPI strip (`Active`, `Paused`, `Revoked`, `Exports`), segmented `Cards` / `Export log` tabs, and calm hairline rows with modal actions (Pause/Resume, Restore, Reassign, Lost/Stolen Replace requiring Staff ID confirmation, and Advanced batch/redirect/JSON drawer). `/admin/staff-media` adds a `Print / Export IDs` mode with Company/Photo/Active-only filters, selectable portrait tiles, and `PrintExportDialog` featuring a shared **QR style** segmented tray (`With company logo` V6-H `41×41` | `No logo · Cleaner & larger dots` V4-M `33×33`), **Bulk PVC PDF** (CR80 Horizontal Front, Horizontal Front & Back, Vertical Front & Back, 3 mm bleed + crop marks) and **Designer Pack (`.zip`)** (`manifest.csv` with `qr_style`, vector `qr_svg/`, `qr_png_2048/` exact `2048×2048 px` PNG, `photos/`, optional `barcodes_svg/` and `manifest.xlsx`). The same `QrStylePicker` appears in `CardPreview` (Staff Media sheet, `/admin/employees`, `/team`), `/admin/employees` bulk print, and `/team` bulk print dialog. Missing `qr-emblem-vinmore.png` surfaces an amber badge in logo mode only and leaves Vinmore QR centers clean white (never stamping the INDFURN logo).
- **Dealer directory** (`/admin/dealers`, 2026-12-21): one grouped card of business-card rows (hairline dividers, `shadow-contact`). Each row: `DealerLogoBadge` (`size-12`, firm logo when permitted and loaded, else architectural monogram), firm name, mono Partner ID chip and status pill; dedicated contact line (name, formatted mobile with phone icon, optional city); quiet metadata row (brand tags, optional custom filter tag, salesperson or amber `Unassigned` tag, seats, compact `DeviceInfoLabel` or unlinked dot); and a calm right-aligned **Price tier** readout (`DP`, `MRP`, `SRP`, `DP + X%`, `No price` with basis caption). The row opens **Manage** (stretched button); Pending rows add `Approve`. **Manage** (`size="lg"` `FloatingDialog`) opens on a business-card header with `DealerLogoBadge`, 1-tap `tel:` link, Call / WhatsApp buttons and price tier tile, followed by grouped `SettingsRow`s (sub-dialogs stack over it). `PriceFields` uses tactile `>= 44px` radio cards (`owner only` lock on DP for managers). Device controls use `DeviceInfoLabel` (Phone/Tablet/Desktop icon + `OS · Browser/PWA` + model/timestamps) with consolidated **`Reset device lock`** (optional checkbox to also generate a setup link) and distinct **`Send setup link`**. **Approve dealer** and **Catalogue access** use `size="xl" mobileFullScreen` with the redesigned calm `DealerCatalogueAccessPicker` (summary strip, full-width brand pills, collapsible Categories & Price limit inside one hairline panel, separated Model/Colour overrides with no `line-through`) and simplified `AccessImpactBar`.
- **Dealer team approvals** (`/pending` Dealers tab and `/admin/dealers`): the person, their firm, tap-to-call numbers for them
  and the firm's owner, two-tap Approve / Reject, then "Send WhatsApp".
- **Complaint tickets** (`complaints/complaint-list.tsx`, dealer and staff): one card per complaint. `Ticket # <number>` in tabular figures,
  `StatusPill` (tinted dot and word), a relative date, on staff cards the priority and location pills (`ComplaintFlags`); then a 64px
  product photo, the product, the firm and Dealer ID (staff only), two lines of the issue and small tags for a voice note and photos.
  Filters are the five stages plus All: one scrolling `PillLinks` row for dealers, the overview strip for staff (tappable count tiles,
  3 across on a phone, 6 from `md`). A not-approved ticket sits under Closure.
- **Complaint detail** (both sides): ticket number and status pill, a horizontal `ProgressStepper` (Registration, Assessment, Approval,
  Resolution, Closure; a rejected ticket reads Not approved at step 3 and has no Resolution), then one card per subject. Cards the dealer never sees live beside the staff
  route and carry the hairline badge "Internal only · Hidden from dealer". The pickup QR is always on white.
- **New complaint**: three numbered cards (Product, Describe the issue, Photos) and a sticky Submit bar.
- **Loose pieces** (058): one quiet `text-xs` line under a quantity that leaves loose pieces (`1 full box (6) + 2 loose pcs`, or `2 loose pcs (box of 6)`). Staff quotation lines add `· Loose-piece charge ₹250`, and the totals have that row above Taxable value. Dealer screens show the split only, never a charge. Exact cartons show nothing.
- **Dealer cart** (`/dealer/enquiry`, price-free): Add to cart flashes "Added" (`ok`) and becomes a `QtyStepper` (44px, the
  number can be typed) with View cart beside it. The dock's Cart tab carries a `CountBadge` and bounces when something is added,
  on every screen. The cart page
  is item cards and a sticky bar: Send, Share with photos. Once WhatsApp has the enquiry the cart empties and a card takes its
  place ("Sent to <name>": Open WhatsApp again, Restore to cart). Below, **Recently sent** is one panel with hairline rows (time,
  items, Send again, Add to cart): a record of messages, never an order or stock status.

### Partner onboarding (`/dealer/join/<code>`, `/dealer/login`, `/dealer/activate`, `/dealer/terms`)
A private invitation, not a form on a system. Dealers read **Partner ID** and **Verification code**, never token, session or
device binding. The door is the wordmark, one `micro` caption and one card: no install pill, footer note or code chip under it.
The one exception is a single quiet line for iPhone and iPad on an open invitation (the Home Screen app keeps its own sign-in).
- **Registration**: 48px fields; the 6-character code is 56px, centred, monospaced and widely spaced (the one monospace field).
- **Status** (after registering, and on reload on that phone): a brass `SealCheck` that draws itself, the serif headline, the
  framed **Partner ID** card with Copy, then a three-step journey (done tick, pulsing current step, hollow next step).
- **Activation**: "Step 1 of 2 · Partner Agreement" (the consent screen below), then "Step 2 of 2 · Create Password" with three
  requirement ticks (colour only, no motion while typing), then "Account Activated ✓" for 1.6s before `/dealer`.
- **Consent screen** (`LegalConsent`, activation and `/dealer/terms`), layer 1 of two: one calm sheet that scrolls with the page,
  never an inner scroll box. `micro` "INDFURN · Partner agreement", serif "Before you continue", a "Prepared for <firm> · <Partner
  ID>" strip with the version, four plain points between hairlines (bold 14px title, short text; no numerals or icons), **one**
  bordered row "Read full Partner Agreement →", then the tick (the firm's name in bold), a one-line record note and "Accept &
  Continue". No statute or section number appears on this screen. The row opens layer 2 in a full-screen reader (48rem slide-over
  from 1024px) with "Return to activation"; closing it keeps the tick and the step.
- **Partner Agreement** (`/dealer/legal/agreement`), layer 2: one printed contract, not a card. White page, `max-w-3xl`, a sticky
  Contents column from 1024px and a collapsed "Jump to part" below it. Masthead: `micro` "INDFURN · Legal & compliance", serif
  title, a control table between hairlines. Three parts, each a `micro` "Part I" plus a serif heading; clauses are numbered 1.1
  with a hanging indent, 15px at 1.75 (10pt at 1.45 on paper, about four A4 pages). The one legal warning is the one place with a
  left rule (`line-strong` on `tint`), never red. Back and Print / Save PDF in the top bar; print keeps the document only. The old
  `/terms`, `/nda` and `/privacy` addresses redirect to `#part-1` to `#part-3`.
- **Agreement record** (accepted: `/dealer/terms` and Account): "Executed Electronic Agreement Record", version, accepted time in
  IST, Partner ID, firm, then one "Partner Agreement" row.
- **Handing over**: the issued invite gives the code and the link their own Copy buttons and one Send on WhatsApp; the code is
  never in the message. The approval banner shows the Partner ID with Copy beside the welcome message.

## 7. Motion

Architectural and decisive: things settle into place, and the moments that reward an action are allowed to be seen. The curve is
`cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-arch`, Tailwind `ease-[var(--ease-arch)]`); an overshoot, where there is one, is written into
the keyframes, never into the curve. Only `transform`, `translate`, `scale`, `opacity` and `clip-path` animate (headline reveals add a blur once). `motion/react` is loaded lazily (`LazyMotion`) inside
`<MotionConfig reducedMotion="user">`, and the CSS honours `prefers-reduced-motion`.

| Moment | Spec |
| --- | --- |
| Hover and colour changes | 150 to 200ms, CSS transitions |
| Press | Down in 90ms, back over 200ms. Small controls, pills, swatches, thumbnails `press-sm` / buttons: 0.97. Cards and `lg` buttons `press`: 0.98 |
| Active pill / tab indicator | Shared `layoutId`, spring `{ bounce: 0, duration: 0.35 }` |
| Page title | `page-title`: opacity 0, y 16px, blur 6px to crisp in 520ms; `reveal` (360ms) for section headings |
| Hero headline | `mask-reveal` once per slide (re-keyed): rises 0.45em out of a `clip-path` mask, 640ms |
| Product grid entrance | `card-rise`: y 24px + fade over 560ms, 45ms apart (8 steps max); tiles below the fold rise again on scroll where `animation-timeline: view()` exists. Other grids keep `stagger-in` (6px, 25ms apart, 12 steps max) |
| Product card hover | Lift 6px and shadow bloom over 500ms, photo to 106% |
| Dock (`lg`) hover | Icon lifts 4px and grows to 112% |
| Finish (colour) change | Selection ring glides between swatches and thumbnails (`layoutId`); the new gallery springs in from x 14px and scale 1.04 while the old one fades (popLayout) |
| Product gallery (mouse) | Hover zooms the photo to 160% around the pointer (CSS variables, no re-render); each slide clips its own zoom |
| Add to quote | A luminous orb in the screen's own primary and gold arcs from the button to the draft counter in 560ms (`flyToCart`, WAAPI on a throwaway element); the counter glows on landing and springs to 122% when its number changes; the button pops (1.045, 0.985, 1) and turns `ok` |
| Filter pills, brand switcher | Active fill glides (`GLIDE`), optimistic on tap |
| Sheets (`Sheet`: shortlist, scan log, screenshot inspector, trace lookup, Alerts) | Phones: up 24px + fade, 320ms; from `lg`: scale 0.97 to 1. Backdrop fades in by opacity; its 6px blur is static and never animated. Close 180ms |
| Toast | Rises 10px in 320ms; leaves down 6px in 180ms |
| Icon swap (Bag to Check, Copy to Check) | `IconSwap`: out to 25% + blur, in from 25%, 300ms, no bounce. "Copied" shows only when the clipboard really took it |
| Quantity stepper | The number settles 3px in the tap's direction on +/- only (`settle`, WAAPI), never while typing |
| Totals (order summary, advance panel) | `SettleValue`: `tick-in` when a figure changes, never on first paint |
| QR scanner lock-on | Our four corners tighten to 0.94 and turn `scan-ok` in 180ms, 30ms vibration, result handed over after 160ms |
| Onboarding seal | Ring then tick drawn with `stroke-dashoffset` (about 1s) while the mark settles (scale and fade); reduced motion fades it in complete |
| Tablet paired (`/login?pair=1`) | 64px `ok` badge: halo scales in (0.6, 1.06, 1), ring then tick drawn with `stroke-dashoffset` (under 900ms), then `/login` by itself at 1.8s; reduced motion shows it complete and moves on at 0.9s |
| Waiting step | A slow ring spreads from the current step's dot (scale + opacity); hidden under reduced motion |
| Public staff pass | Damped pendulum sway from `top center` (~1.1s) on load, one `credential-sweep` across the holder, subtle `±6°` pointer/device-orientation tilt with `--gx`/`--gy` PVC glare, and 650ms 3D `rotateY(180deg)` flip to back (`EASE_ARCH`); revoked pass adds a crisp `.revoked-stamp` slam at 0.25s. Reduced motion replaces flip with a quick fade and disables sway, tilt and stamp slam |
| Sign-in doors | `door-in` once: wordmark, caption +120ms, card +200ms (opacity, y 6px, blur 6px, 420ms). Changing step slides the new one in 12px over 220ms (`step-in`; from the left after Change; fade only with reduced motion) |
| Drawers, slide-down search, shell menu | Height / y + opacity, 240 to 320ms, no bounce |
| Floating dialog (every short form, picker and confirmation) | Opacity + scale 0.96 to 1 + 12px up, 220ms out-expo, leaves in 160ms; `mobileFullScreen` phones use a 24px sheet rise with no scale; backdrop fades with it |
| Brand palette switch | Registered colour tokens (shadow tint and highlight included) fade over 300ms |
| Page on its way | A thin `primary` bar under the top edge (`.nav-progress`) from the tap until the address changes; the tapped dock tab highlights at once; skeletons shaped like the page hold the layout |

Never animate on keyboard input, never stagger a high-frequency interaction, and never make motion the only signal of a state change.

**Reduced motion** (`prefers-reduced-motion: reduce`): movement goes, fades stay. `reveal`, `mask-reveal`, `stagger-in`,
`card-rise` (no scroll timeline), `door-in` and `tick-in` become a plain 220ms fade; there is no add-to-quote
flight (the counter only fades its glow); cards, portals and the dock do not lift; presses do not scale; sheets fade without sliding or scaling; the hero slider jumps; card photos do not
zoom; the scanner corners change colour without tightening; `motion/react` (via `MotionConfig`) keeps opacity and drops transforms.

## Long alphabetical lists (A–Z headings and quick-jump rail)
Used by `/admin/products` in A to Z mode with 15 or more rows (short filtered lists like Out of stock hide the rail and use 100% width). Letter headings are slim `h2`s (`bg-paper/95`, `border-y border-line`, `text-[11px] font-bold tracking-wider text-muted`) that stick at `top-14`, under the 56px top bar; the card around them is `overflow-clip` (never `overflow-hidden`, which stops `sticky`). The slim A–Z rail shows from 1024px only, in its own gutter to the right of the card (`lg:pr-9`), so it can never cover a switch, pill or price. Below that it is hidden: 27 letters cannot each be 44px, and search does the job. Letters with products are `text-ink-2 font-semibold`, empty ones `text-muted/30` and inert; the rail alone is `touch-none` so the page still scrolls everywhere else. While dragging, a 44px `bg-primary text-on-primary shadow-float` bubble shows the letter beside the finger. Rejected rows follow the rest under a plain `Rejected · N` heading.

## Complaint and Team workflow components (2026-12-19)
- **SubmitTicker**: a slim `bg-tint` bar with a `primary` fill (`scaleX`, 320ms) and one line (`h-5`) that rolls up on each real step; "Sent" with a check at the end. Sits in the form's sticky footer, also inside the Assessment dialog.
- **CollapsibleCard**: one 44px+ header button (title, optional tag, summary lines that stay visible, chevron); folds on phones, open from 768px; body height + opacity 220ms.
- **Stepper**: one track behind the dots (rail `line-strong`, `primary` fill growing to the last reached stage); the current dot breathes (`breathe` keyframes, off under reduced motion). Below 420px only the current stage is named ("Step 3 of 5").
- **Urgent strip and queue pill**: `danger/8` tint with `danger` border, ink text, `danger` only on the icon; the queue pill is `bg-danger text-on-primary`, 11px. High priority rows get a 4px `danger` left edge.
- **Dealer header Bell** (replaces the Complaints icon, 2026-12-22): the same control as staff, beside the avatar, only while complaints are open for the firm.


## Colour swatches, stock line, Similar products, dealer actions (2026-12-22, Batch 3)
- **One swatch everywhere** (`ColourSwatch`): a rounded square in the true colour with a hairline edge, never blurred, dimmed or washed out. Unavailable = one corner-to-corner slash, `ink` over a `surface` edge, so it reads on black and on white. Tile squares 12px, filter chips 20px, product page 32px inside a 44px button; the chosen one is lifted (`scale-[1.06]`) inside a `paper` gap and an `ink` frame.
- **One line, "Currently unavailable"**, beside the colour name (`text-ink-2`, no red, no icon, announced politely), so the swatches never jump. No other mark on the product page: no photo veil, lightbox label, notice or "N of M available". The disclaimer "Images are for illustrative purposes; actual colours may vary slightly." closes the showcase in quiet `muted`. **Specifications** fold (`<details>`, open at first).
- **Similar products**: a serif heading over one swipe row at every width (62% cards on phones, 38% from 640px, 22.5% from 1024px so the next card peeks; a mouse keeps its scrollbar), streamed with a skeleton in the same shape. The catalogue's own cards, with the same refs, marks and price rules.
- **Dealer product actions**: Share photo and Add to cart (pinned above the dock on phones), then Enquire on WhatsApp beside a round `⋯` (48px) that holds Call salesperson and New complaint. For an unavailable colour Call salesperson takes the WhatsApp place. The `⋯` menu opens upwards when the screen has no room below.

## Made-to-order, video and assembly guide (2026-12-22, Batch 7)

**Uploading a video or guide (2026-12-22).** In the field, top to bottom: a compact 16:9 player (video only), the file row with its 44px remove, the note "Uploaded. Save the product to keep it." (or "Removed. Save the product to keep this change."), Replace / Add, then a thin progress bar with a percentage while sending. The button reads "Checking…" while a `.mov` is tested. A refusal replaces the help line, says what is wrong and what to do, and leaves the previous file in place.
- **Order of the showcase foot**: actions, then `Made to order · N shades` (three small swatches and a chevron), then `Assembly guide (PDF)`, then the colour disclaimer. Each is one 56px `surface` row with a hairline; an absent one leaves no gap.
- **Made-to-order dialog**: `FloatingDialog` size `lg`, both notices first in one `tint` block, then large 64px rounded-square swatches (photo, else the true colour) with names. View only: no selection, no add button.
- **Video**: its own section between the showcase and Specifications. A 16:9 card with the main photo and a 64px play button; the player mounts only on tap. Staff and dealer refs stay on the frame.
- **Shades screen**: a card grid (large swatch, name, product count), one `Add shade` action, editing in a small dialog.
- **Product form**: "Order details and media" sits between photos and details; media-only people see "Video and assembly guide" alone.

## Out of stock and mobile filters (2026-12-21, minimalist pass)
- Catalogue tiles of a wholly sold-out product only: subtle blur (1.75px, 24% centre / 38% edge `--scrim`, `saturate(0.96)`), so the furniture shape and finish stay recognizable behind the ivory-crimson `.oos-placard`. Home pages (Staff, Team, Dealer) leave whole-product out-of-stock items out; catalogue pages show them unless the `In stock` filter is on. The product page and full-screen photos are never covered.
- Settings rows: 1.5-stroke line icons, no filled tiles, hairline separators.
- Catalogue browsing (2026-12-21, replaces the phone Filter sheet): the **ledger line** (`CatalogueToolbar`), one quiet row of 40px pills (44px hit) under the single-row category chips, the same on staff and dealer screens: brand menu on phones, Order (New arrivals default, Recently updated for staff, A–Z, Price low / high only where a price is on screen), Colour (swatch dialog with counts), In stock, and the search chip. Chosen filters fill with `primary`; nothing else on the row is coloured. No eyebrow tagline pill under the catalogue title.


## Brand mark in card footers and BrandBadge (2026-12-21)
Staff (`ProductCard`) and dealer (`DealerProductCard`) catalogue tiles keep the top-left of every product photo completely clean and unobstructed (the former photo-overlay wordmark, halo and radial feather CSS rules were removed). When `showBrand` is true, `BrandMark` (`src/components/ui/badge.tsx`) renders the brand name directly above the product title in the card footer as pure single-line editorial typography (`truncate leading-4`, zero image/PNG, zero pill box, zero border, zero dot): **VESLA** in `--font-brand-vesla` (`Jost`, `.face-vesla`, `11px`, `500`, uppercase, `0.16em` tracking), **Wonderwud** in `--font-brand-wonderwud` (`Fraunces`, `.face-wonderwud`, `12px`, `500`, `0.01em` tracking), **General** in `--font-brand-general` (`Bodoni Moda`, `.face-general`, `12px`, `700`, `0.03em` tracking). Colour mixes 65% of the fixed `--brand-*` token into 35% `--ink` (6.38:1 to 14.31:1 across `paper`, `surface` and `tint` in Default, VESLA and Wonderwud). `BrandBadge` below remains unchanged for compare, pending, QR and lookbook surfaces.

Dot-free, compact pill in the brand's own muted tint: fill = `--brand-*` 12% into `--surface`, hairline = brand 32%, label = brand 72% into `--ink` (VESLA terracotta, Wonderwud forest, General stone), `backdrop-blur-sm`, `z-20` on tiles. The catalogue brand switcher has no dot either.

## Home banner studio (2026-12-21)

- **Link to product (optional)** (2026-12-23): one row per slide opens a price-free product search (photo, name, code) and says what the slide opens; × removes the link.
- `/admin/products/banners`: brand tabs, then one panel: the live preview (phone and desktop side by side from 768px, a Phone | Tablet switch for the small slot, one size at a time on phones; "Shown whole" on a size that does not crop the slide, a pin only where it does; a Guides switch outlines the phone dots and tablet / desktop bar and draws thirds), one action row for the chosen slide (Edit photo, move, two-tap delete), a filmstrip ending in an Add tile, and one helper line. Slide speed is a settings-style row under the panel with its choice in a small dialog.
- Photos go through the photo studio in its banner frames (16:9 Banner, Cinema = the desktop stage). The stage stays the one dark surface; the Guides overlay (thirds, the desktop band shaded with `scrim`) is never exported.


## Product page on phones: photo and colours on the first screen (2026-12-21)
Staff `/products/[id]`, `/p/[sku]` and dealer `/dealer/products/[id]`, `/dealer/p/[sku]` share one `ProductShowcase`, so one change covers both.
- **Below 768px** the order drawn is: photo, thumbnails, colour picker, name, price, actions (`order` utilities only: the markup, reading order and tab order stay name, price, colour). From `md` it is the two-column showroom as before: sticky photo left, name, price, colours, actions right.
- **Photo frame**: square at the column's full width (`w-full`: without it the browser carries the height cap over to the width and shrinks the frame), at most 36% of the screen's height and never under 15rem (`max-h-[max(36svh,15rem)]`; 44% until 2026-12-23, lowered so the name clears the pinned actions, off from `md`), `object-contain`, so the whole photo shows. Thumbnails are 48px on phones (64px from `md`) and drop away on phones shorter than 40rem (dots and swiping stay). The back row sits closer to the top bar, gaps between blocks are 12 to 16px, the name is 28px and the price 24px (from `md`: 36px and 30px as before).
- **Checked** (with the earlier 44% frame) at 375 x 667 (photo 343 x 293, swatches end about 23px above the 80px dock zone), 390 x 844 (photo 358 square, name on screen too), 360 x 640 (swatches 8px above the dock) and 360 x 560 (thumbnails hidden), 768 and 1280: no horizontal overflow, the two-column layout unchanged.
- **Colour picker**: up to six colours wrap as before; seven or more are one sideways row that runs to the screen edges, fades at the right edge while more is hidden (`scroll-fade-x`) and keeps the chosen square centred. The row has 12px of padding above and below, so the lift of the chosen square is never clipped.
- **Choosing a colour** swaps the photo where it was tapped and rewrites `?color=` with `history.replaceState` (never a push: trying five colours still leaves one Back to the catalogue). Tapping the colour already on show returns its photos to the first one.
- **Scroll to the photo** (`revealGallery`, `src/lib/reveal-gallery.ts`, phones only): after a tap, if any of the photo frame is above the sticky top bar's bottom edge or below the bottom of the screen, the page scrolls so the frame rests 8px under the bar (smooth; instant under reduced motion). The bar's edge is measured from the real sticky header, so the dealer bar's safe-area padding counts. A frame that is already whole in view, or within 2px of its resting place, never moves the page. From `md` the photo column is sticky and nothing scrolls.

## Wishlist heart and demand screen (2026-12-22, Batch 9)
- **Heart**: card = a 32px glass circle in a 44px button at the photo's top right, a sibling of the tile link; product page = a 48px outline button in the action row, before `⋯`. Saved = filled, `text-primary`; `aria-pressed`. It is the only control on a tile photo and stays on out-of-stock designs.
- **`/demand`**: "Most wanted" tiles (scrolling on phones, four across from `lg`) with an "N dealers saved" badge, then "Recently saved" rows with a dealer select and one product search. No money anywhere on it.

## Words and voice (copy upgrade, 2026-12-22)

One calm, formal voice and one term per concept. British Indian English, sentence case, no exclamation marks, "please" once per message at most, never a delivery time. Source and batch status: `docs/COPY_UPGRADE_PLAN.md`.

- **Staff screens**: short label, exact verb, no small talk.
- **Partner screens**: courteous, complete sentences, never an internal word (office, draft, admin, dispatch).
- **Customer messages and PDFs**: "Dear {name}," one clear purpose, "Warm regards, INDFURN".

### Glossary

Where an older note in `docs/COPY_UPGRADE_PLAN.md` differs, this table wins (reviewed again on 2026-12-23).

| Concept | Term | Note |
|---|---|---|
| Attending a customer | **Attend customer** (Home) · **Attend** (cards, profile) · **Attending** (strip, badge) · **Finish & follow-up**, compact **Finish** · **Save & attend** after Add customer | Internal. Toasts: "Now attending {name}", "Finished with {name}". Switching asks "Switch customer?". Never "Start visit", "Close visit" or "session" on a screen. **Visit** stays only as a noun for the past ("3 visits", "Last visit") and as a follow-up method |
| Being signed in | **Signed out** / "Please sign in again." | All |
| Price document | **Quotation** | All. Verb: Create quotation |
| Unfinished quotation | **Draft** | Internal only; never on a PDF or in a message |
| Formal invoice | **Proforma invoice (PI)** | In full on documents; PI in tight labels. The filter reads Proforma invoices, never "past" |
| Voided document | **Cancelled** | Internal |
| Customer record with gaps | **Incomplete profile** | Never a bare Incomplete outside the Profile status filter |
| Person buying | **Customer** | "Visitor" only for expo leads and ID card scans. "Retail buyer" stays as a customer type |
| Price switch | **Price: Retail / Dealer** | Internal. Never B2C / B2B. Beside a figure: "Retail price (MRP)", "Dealer price" |
| The menu of everything else | **More** | Never Workspace |
| Wishlist demand | **Saved by dealers** | Internal |
| Complaint stages | **New** · **Checking** · **Awaiting approval** · **Fixing** · **Closed** | Staff. "Now with {team} ({action})" names who has it |
| Repair that costs money | **Chargeable** / **Free of charge** | Never Paid: it does not say who has paid |
| Trade firm | **Dealer** inside INDFURN, **Partner** outside | "Dealer with / without GST" stays as a customer type |
| Dealer's login code | **Partner ID** | All |
| Extra dealer logins | **Team logins** | The legal agreement uses "team login" |
| Sales contact | **Salesperson** | The Excel export heading "Assigned salesman" is unchanged |
| INDFURN employee | **Staff** · **Staff ID** | "Employee" only on the public ID card |
| `ops_staff` role | **Operations** | "Team" then means only a manager's or a dealer's team, and the staff app's installed name, Indfurn Team. There is no Operations app: the installed apps are Indfurn Team, Indfurn Admin and Indfurn Partner (short name Indfurn) |
| Media people | **Graphics team** (the queue) · **Digital Marketing** (the role) | Internal |
| People who approve | **Management** inside, **INDFURN** outside |  |
| Dealer problem | **Complaint** · **Ticket # {no}** only for its number | All |
| Unit of Operations work | **Task** | Internal |
| Catalogue entry | **Product** | "Piece" stays in lookbook and shortlist copy |
| Colourway | **Colour** | "Shade" only in the made-to-order library; "Finish / upholstery" stays as a specification |
| Outer packing | **Carton** | Matches Pieces per carton |
| Loose-quantity charge | **Loose-piece charge** | Staff and quotation only, never on dealer screens |
| Messages from the app | **Notifications** | All |
| Showing a customer the screen | **Presentation** (button stays **Present**) | Internal |
| Moving display | **Showroom slideshow** | Internal and showroom |
| Biometric sign-in | **Face ID & fingerprint** | All |
| Person's phone or tablet | **Registered device** · "Last used {date}" | All |
| Screenshot tracing | **Reference code** · **Trace reference code** | Internal. The printed "Ref ·" mark is unchanged |
| Product not on sale | **Hidden** · **Restore** | Internal |
| Product goes on sale | **Published** · button **Publish** | Internal |

Partner screens also read **invitation** (never invite code), **setup link** (never re-install code) and **carton** (never box).

### Repeated messages

| Case | Wording |
|---|---|
| An action failed | Unable to {do it}. Please try again. |
| A save or send failed | Unable to save changes. Check your connection and try again. |
| Offline | `OFFLINE_ERROR` (`lib/net-action.ts`), never retyped |
| Signed out | `SIGNED_OUT_ERROR` (`lib/auth/messages.ts`); API routes pick 401 or 403 with `authErrorStatus()` |
| A record is missing | This {thing} could not be found. Refresh the page and try again. |
| A bad request | Unable to process this request. Please try again. |
| Form errors | Review the highlighted fields. |
| Rate limits | Too many attempts. Please wait a minute. |
| Empty search or filter | No results match. Clear a filter or the search. |
| Choosing | Select, never Pick or Tick |
| A second tap to confirm | Confirm {action}, never "Tap again" |
| Who can help | Contact your manager to… (the owner only where nobody else can act) |
| Dismiss button | Close, not Done |
| Symbols | No ✓, → or ⚠ in text; use the icon set |

## Outside-audit pass: one bar, quiet controls, work first (2026-12-23)
- **One bar at the bottom of a phone.** A form, a draft or a product page pins its own bar and the dock steps aside. Use `TaskBar` (`components/ui/task-bar.tsx`): it marks itself with `data-task-bar`, and the dock and the shortlist bar (`DOCK_ASIDE`) step aside. Cancel is a word on the left, the one primary action is on the right. Never float a second bar above the dock.
- **One solid button per view.** Switching a view is a segmented tray (`TRAY`), a filter that is on is a soft tint (`FILTER_ON`), both in `components/ui/pill-styles.ts`. Never a black pill for a filter.
- **Waiting buttons** are solid pale stone with readable text, the same on all four doors and every form (`disabled:` in `button.tsx`), never a faded outline.
- **Titles appear at once**: no entrance effect on an `<h1>`.
- **Dates** use `DateInput` (says "Select date" while empty) or `DateRangeField` with quick choices, never a bare `<input type="date">`. **Selects** use `Select` in `ui/form.tsx` (one line, one chevron). **Sideways lists** use `ScrollRail` (edge fades, no scrollbar).
- **Counts** sit in the filter pills or in one sentence under the title ("44 live, 1 hidden, 3 waiting"), never in a strip of figures above the content. A zero is left out unless it is the answer.
- **Red is a request.** A red number means this person must act. News is a small dot; housekeeping is a plain grey number.
- **Lists of people or tasks** lead with what tells rows apart (the dealer and the product), not with the action the heading already names.
- **Amber text** (`gold-ink`) marks a setting that is missing or off and should not be ("Not set", "Set up on this device").
- **No edge stripes, no chained dots** on cards and rows: a tint and a badge are enough, and facts are joined with a comma.

## 3D viewer and room view (2026-12-24, refined 2026-12-25)
- **Way in**: one `glass` pill, "View in 3D", 44px, on the top left of the photo stage at every size. It steps aside for the video slide, and a product without a model shows nothing. Never put the 3D canvas inside the swiped photos: a turn and a swipe are the same gesture.
- **Minimal 360° Studio Modal**: full-screen below 640px, a wide centred panel above. Top bar: product name, a quiet dimensions pill (`tint`, 13px) under it, one 44px Close. Distraction-free stage (soft radial studio light from `surface` to `paper`, one shadow on the floor, zero watermarks, zero `Ref ·` tags, zero prices). Bottom bar: 44px Reset view and Auto-spin icon buttons on the left, and one primary pill on the right, **View in your room**, at every size.
- **Opening the room**: the pill keeps its colour and place and reads `Opening AR camera…` with a spinner until the camera is up, then returns to normal when the person comes back. On Android the camera opens inside the page (WebXR); on iPhone it is Apple Quick Look.
- **Over the camera (Android)**: a 48px `glass-scrim` Close at the top right, one `glass-scrim` line ("Point at the floor and move slowly", then "Move slowly · Pinch to resize", gone after 6 seconds) and, once the piece stands, one shutter at the bottom centre: a 64px `on-scrim` ring with a solid disc that shrinks to 86% while pressed. Nothing else: no menu, slider, lock, price or watermark.
- **Taking a photo**: white flash (160ms, left out under reduced motion) and a short vibration, then the photo on `scrim` over a `surface` panel: **Save to gallery** (turns into "Saved to gallery"), Share where the phone can, Take another. The room stays open behind it. A phone that cannot read its camera shows one notice, "Press Power + Volume Down to save a photo on this phone", with **Clean view**, which empties the screen for 3 seconds.
- **Computer**: the same pill opens a small card with a QR code, "Continue on your phone".
- **When it cannot open**: one card above the bar with what happened, how to fix it and a single button (Copy link or Reload page). Never a silent button and never a technical word.
- **Loading & Motion**: the main photo (`poster`) stays until the model is ready, with a 2px progress line along the foot of the stage (or a clean Retry card on network failure), then fades over 500ms. Gentle 14°/s turn after a 1200ms delay (stops on interaction; off under reduced motion); Reset view glides back the short way round.
- **Upload**: the file row of the video and guide, with a turnable 4:3 preview above it and "Size in a room" under it.

## V3 polish pass (2026-12-24)
- **Settings `Profile & ID card` / `Your details` modal**: opens full-screen on phones (`mobileFullScreen`). Staff passes use `Credential compact` inside the modal so the portrait, 2×2 details (`10px / 0.08em` uppercase labels so `ORGANISATION` never touches its cell divider), barcode and `View details` flip control fit cleanly above the fold on `375×812`. `Save number` renders only once the mobile input has been edited. Owner accounts (no staff pass) see `"Your details"` with a `UserRound` icon, and `/account` carries `pb-32` below `Sign out` so it clears the floating dock cleanly.
- **Permanent ID cards (`/admin/cards`)**: combines the 1-line Vinmore logo notice (naming affected card count + `"Print without logo"` route) and the print-permission status inside one compact bordered strip; status filters sit on one horizontal `ScrollRail`; on phones `⋯` sits on the name line so Card 1's `Pause` and `⋯` clear the dock; from `md` (`768px`) `Pause` + `⋯` lock on the right rail (`md:flex-row md:items-center md:justify-between`, `min-w-0 flex-1` left).
- **Bounded A–Z jump rail (`/admin/products`)**: measures visible viewport clearance between the list top (clamped to `72px`) and the floating bottom dock (`92px` phone / `112px` desktop, plus selection `ActionBar`) on mount, scroll and resize so all 27 characters (`#`–`Z`) stay visible above the dock from scroll `0`. Product rows place Brand (`shrink-0`) ahead of the truncated code so long codes never clip Brand on `375px`.
- **Home Banners & Admin Hub**: banner slides display the linked product's thumbnail, name and code directly on the slide card and highlight the active `Photo position` (`Top | Centre | Bottom`) preset with `FILTER_ON`. On `/admin` and in `More`, `Permanent ID cards` uses `IdCard` and `Staff photos & IDs` uses `UserRound` (`account`), so every item has a distinct icon.

## AI assistant access (2026-12-24)
- **Owner page** (`/admin/ai-access`): `TabLinks` Keys / Requests / Activity, a red `CountBadge` on Requests only while something waits.
- **Keys**: Give access (filled) and Setup steps, then Active and Revoked keys as hairline rows: name, role line, quiet scope pill, a ChatGPT pill when it signed in that way, the first characters in mono, one line of dates. Revoke is an outline button in `danger` text at the right of the row at every width, and always asks first. A key that stopped by itself says why in `gold-ink`.
- **Requests**: grouped Waiting for you / Approved, key not opened yet / Earlier. Approve filled, Decline outline, side by side.
- **Activity**: Person and Action selects, then rows in plain words ("Searched the catalogue: table frame"), the outcome as a pill on the right, time in India. No tool name, key or code word is ever printed.
- **Give access**: a dialog that first asks who it is for. Scopes are radio cards (`ScopeChoice`, `border-primary bg-primary/5` when chosen); Catalogue & stock check is chosen first. A manager who may hold one scope only sees it as text.
- **Manager page** (`/account/ai-access`): one card with one job at a time: ask, waiting, activate, connected.
- **Allow ChatGPT** (`/account/ai-access/connect`): one centred card, who is signed in, what it can read, Allow, Cancel.
- **New key**: shown once, full screen on phones, on a `tint` panel with Copy access key as the one filled button beside it. Closing with × or Escape first asks whether the key was copied; a tap outside does nothing.
- **Setup steps**: one assistant at a time through `RadioPills`, numbered steps, then the value to copy. Settings blocks scroll inside their own frame, never the page. Commands and settings files stay folded under Advanced / desktop setup.

## Promotions & stock (2026-12-25)
- **Strict visual separation from the 3 brands**: regular `/catalogue` and `/dealer/catalogue` stay strictly 3-brand (`VESLA`, `Wonderwud`, `General`). Promotions is never tucked inside the 3-brand segmented switcher; instead it opens on dedicated `/promotions` and `/dealer/promotions` routes, linked via one quiet warm-gold `PromoEntryBanner` card outside the brand strip, the top-bar `More` menu (and Dealer top bar), and Home banners.
- **Staff `/promotions` vs Dealer `/dealer/promotions`**:
  - Staff see live piece balances (`18 left`, warm `gold-ink` `1–2 left`, centered `Sold out` plaque so showroom teams pull cleared G3 floor displays) plus a quiet staff-only `· N in drafts` note on product detail pages (never shown in Present mode or Dealer Portal).
  - Dealers auto-hide `0`-stock promo models from `/dealer/promotions`, see slashed unavailable swatches only on partially in-stock models, and never see raw stock counts unless the Owner explicitly turns them on.
- **Manager & Owner workspace (`/admin/promotions`)**: one filled `+ Add` button and `⋯` (New product, Settings, Stock activity, View live page), a 4-cell hairline figure strip (`Models`, `Pieces`, `In drafts`, `Sold out` in `tabular-nums`; the last two filter the list), search, a filter rail, and direct inline per-colour `44px` fixed-stock steppers (`− [ qty ] +`) with contextual `Save stock` / `Reset` controls appearing only on edited rows. Light-only Gallery Alabaster tokens throughout.

## Selling screens on phone and tablet (Wave 1, 2026-12-26)
Measured at 390 x 844 and 768 x 1024. Newer than the sections above: where they differ, this is right.
- **One floating bar at a time.** The shortlist bar shows only on the catalogue, Promotions and product pages of a phone. Everywhere else, and on a tablet, the shortlist is one 44px top-bar button with its count. The dock is `rounded-gallery` with concentric tabs, and the current tab has its own fill.
- **Furniture first.** On `/catalogue` the first row of products starts within about 30% of a phone screen. Below 1024px there is one row: Filter (sort, colour and stock inside it), brand, then categories. Rails run to the screen edge and fade over the last 28px.
- **Home**: greeting and search share the page with no box around them, no helper sentence, a banner 150 to 168px tall (200 to 232px on a tablet), and New arrivals follow the brand chosen above it. On a tablet its first row is above the dock. While search results are open on a phone the greeting steps aside.
- **Lists**: a customer, quotation or complaint card has at most two badges, one main button and `⋯` for the rest. Two columns from 768px. Phones are printed `90000 80010`; initials are always two letters (`initialsOf`).
- **Rupees**: quotations print two decimals everywhere, the catalogue prints whole rupees.
- **Quotation page**: lines, Summary, then Download PDF and Share on WhatsApp side by side. Delivery and tax wording sits in the Summary, never in Notes.
- **Watermark**: 2.2%, drawn above the page and below its controls. Buttons and totals carry `above-mark`. A list animation must not keep its end state (`backwards`, never `both`), or it traps `above-mark` items underneath. Re-test on a compressed screenshot before making it any lighter.
- **Colours**: read a finish with `colourLabel` and choose one with `ColourPicker` (search plus families). A supplier's letters (RDB, WB) stay as recorded until someone says what they mean.
- **Measurements** come from the 3D model when the product has one and no typed size (`ModelSizeOr`), once the person has opened 3D.
- **Every control is 44px**, including switches, the % / ₹ toggle and banner dots: extend the hit area, not the drawing.

## Manager and Operations screens on phone and tablet (Wave 2, 2026-12-26)
Measured at 390 x 844 and 768 x 1024. Newer than the sections above: where they differ, this is right.
- **Header**: title, one filled button, `⋯`. Promotions reaches its first product at 35% of a phone screen.
- **Figure strips** are an exception kept for the Promotions stock board only. Other screens use count pills or one sentence under the title, and do not repeat a total the pills already show.
- **Cards**: at most two badges, one main button, the rest in `⋯`. Two columns from 768px; the last card of an odd list takes the full width (`md:last:odd:col-span-2`), except people and dealer cards, which keep their size.
- **Brand** is `BrandMark`, never a filled pill. Code and variant code always show (`No code` when there is none).
- **Stock switch**: amber track and chip when only some colours are out; 44px hit area without enlarging the drawing.
- **Empty queues** fold into small links under one line ("Nothing else waiting in"), so only work that is waiting gets a card.
- **Operations home** never repeats a dock tab (Scan, Catalogue). On a tablet: urgent work across the top, then tasks beside pickups.
- **Driver pickups**: Item and Vehicle as two hairline rows; Maps, Call and WhatsApp as three equal icon-over-word buttons; the typed code and its Open button on one row, above the dock.
