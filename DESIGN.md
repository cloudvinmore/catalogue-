# Design system: INDFURN Smart Catalogue

The source of truth for how the app looks, reads and moves. Tokens live in `src/app/globals.css`; this file explains them.
If the two disagree, fix whichever is wrong and keep them in step.

## 1. Atmosphere

An architectural furniture gallery, not a SaaS dashboard. Calm alabaster and carbon surfaces, hairline structure, generous air, and the
product photo as the loudest thing on every screen. Staff present to buyers on phones and tablets, so every screen has to
read at arm's length and work with one thumb. Nothing glows, bounces or competes with the furniture.

- One app palette everywhere; the VESLA / Wonderwud palettes only on catalogue and product screens (`data-brand-theme`).
- **Light only.** There is no dark mode and no Appearance setting (removed 2026-12-04, owner's decision): the catalogue photos are pale
  gallery interiors, so on a dark canvas every card glared like a lightbox, and a phone in dark mode silently showed staff a different app.
  The only dark surfaces are the fixed `scrim` ones: the camera viewport, captions over photos and glass controls over media.
- Surfaces never use stark `#FFFFFF`.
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
All brands and General. Neutral grey with no yellow or brown cast, never stark white; one brushed champagne accent.

| Role | Value |
| --- | --- |
| paper | Gallery Alabaster `#F4F4F2` |
| surface | `#FCFCFB` |
| tint / soft | `#ECECE8` / `#E4E4DF` |
| line / line-strong / field | `#E2E2DC` / `#C8C8C0` / `#8A8A82` |
| ink / ink-2 / muted | Architectural charcoal `#141413` / `#3A3A37` / `#63635E` |
| primary / primary-hover / on-primary | `#161615` / `#2C2C2A` / `#F7F7F5` |
| gold / gold-ink / gold-soft | Brushed champagne `#A6895B` / `#785F37` / `#EFEBE2` |
| shadow-tint / highlight | Graphite `#1A1A17` / white at 72% |

`field` is `#8A8A82` rather than a lighter grey so input outlines keep 3:1 on both `paper` and `surface`.

### Brand palettes: catalogue and product screens only
`data-brand-theme="vesla" | "wonderwud"` is applied ONLY on `/catalogue` (when that pool is chosen) and on `/products/*` and `/p/*`
(the product's own brand). `isBrandThemedPath` in `src/lib/catalogue-shared.ts` is the one rule; `BrandThemeScope` and the top-bar mark
both use it. Every other screen, Home included, renders `data-brand-theme="default"`.

### VESLA: Refined Terracotta and Porcelain (*Vividly Modern*)

| Role | Value |
| --- | --- |
| paper / surface | `#F3EEE9` / Porcelain `#FAF7F4` |
| tint / soft | `#ECE4DD` / `#E5D8CE` |
| line / line-strong / field | `#E5DAD1` / `#CCBBAF` / `#988477` |
| ink / ink-2 / muted | `#1F1714` / `#4D3D36` / `#69584F` |
| primary / primary-hover / on-primary | Clay terracotta `#9A4330` / `#823627` / `#FBF7F3` |
| gold / gold-ink / gold-soft | `#A8764C` / `#7C5232` / `#F3E7DC` |
| shadow-tint / highlight | Warm umber `#3A1D13` / porcelain glaze `rgb(255 251 247 / 0.8)` |

### Wonderwud: Refined Linen, Deep Forest, Brushed Brass (*Furniture with natural character*)

| Role | Value |
| --- | --- |
| paper / surface | Gallery linen `#F5F3EC` / `#FBFAF6` |
| tint / soft | `#ECE9DF` / `#E2DFD2` |
| line / line-strong / field | `#E1DDD1` / `#C8C3B4` / `#8C877A` |
| ink / ink-2 / muted | `#14201A` / `#384840` / `#53625A` |
| primary / primary-hover / on-primary | Botanical forest `#1E4D3B` / `#163B2D` / `#F7F5EF` |
| gold / gold-ink / gold-soft | Brushed brass `#A88B54` / `#76602F` / `#EFE9D9` |
| shadow-tint / highlight | Forest umber `#13241B` / linen `rgb(255 253 245 / 0.8)` |

All three palettes were checked: `ink`, `ink-2`, `muted` and `gold-ink` reach 4.5:1 on `paper`, `surface`, `tint` and `soft`;
`on-primary` 4.5:1 on `primary` and `primary-hover`; `primary` 4.5:1 on `paper` and `surface`; `field` 3:1 on both.

### Fixed tokens (never theme-dependent)
- Brand identity dots: `brand-vesla` `#9A4330`, `brand-wonderwud` `#1E4D3B`, `brand-general` `#6B6E62`.
- `scrim` `#111214` and `on-scrim` `#F5F5F2`: captions over photos and the camera viewport, which stay dark in every palette.
  Glass controls over photos or video use the `glass-scrim` utility (scrim at 62%, 78% without backdrop-filter): `on-scrim` text
  stays at 4.5:1 even over a white banner; blur adds no contrast. Indicators on it are `on-scrim` (gold failed 3:1 there).
- `scan-ok` `#8FDCAE`: the scanner corners at lock-on, on the dark camera viewport only (never text, never on a light surface).

## 3. Typography

One family, **Plus Jakarta Sans** (variable 400 to 700), for display and UI. Sentence case everywhere ("Save product",
"New customer visit"). The only uppercase is the `micro` caption utility (data captions, table heads, group labels), and the
VESLA wordmark. Brand names are printed through `formatBrandLabel` / `BRAND_DISPLAY`: **INDFURN**, **VESLA**, **Wonderwud**,
**General**. The stored enum values (`WESTLA`, `WONDERWOOD`) never reach the screen.

| Style | Spec | Use |
| --- | --- | --- |
| `page-title` | 34px / 0.98, 700, -0.04em; 44px from 768px; balanced | One per page |
| Section heading | 20 to 24px, 700, -0.03em | Card and section titles |
| Body | 15px / 1.55, 400, -0.006em; `text-wrap: pretty` | Paragraphs |
| Label | 13px, 600, `ink-2` | Form labels |
| Helper | 12 to 13px, `muted` | Hints, meta |
| `micro` | 11px, 600, 0.16em, uppercase | Captions only |
| Numbers | `tabular-nums` | Prices, quantities, counts, SKUs |

## 4. Shape, depth, spacing

- 4px rhythm. Page gutters 16px (phone), 32px (768px), 40px (1024px). Sections 24 to 28px apart; card padding 16 to 20px.
- Radius: 8 (tags), 12 (inputs), 16 (cards), 20 (panels), 28 (gallery and hero), full (buttons, chips, pills). Nested corners are concentric.
  Tokens: `rounded-tag`, `rounded-field`, `rounded-card`, `rounded-panel`, `rounded-gallery`, `rounded-full`, and nothing else: no
  `rounded-sm/md/lg/xl/2xl/3xl`, no `rounded-[Npx]`. A concentric inner corner is written from its token,
  `rounded-[calc(var(--radius-gallery)-6px)]` (the dock's tabs and capsule, the door mat, the credential mat). The dock is `gallery`.
- Depth is whisper-soft and palette-matched: every shadow is mixed from `--shadow-tint` (graphite, warm umber, forest umber), never from
  `ink`. `shadow-contact` (resting surfaces), `shadow-sm` (same scale, small controls), `shadow-lift` (raised cards), `shadow-float`
  (menus, sheets, the dock, the toast; carries the specular top edge), `shadow-sheen` (the top edge alone). Structure comes from `line` hairlines.
- **Glass** is for chrome that floats over moving content, never decoration, never on a surface with nothing behind it:
  `glass` (the palette's surface at 78%, `blur(20px) saturate(170%)`, near-solid without backdrop-filter) on the top bar, the
  bottom dock and small tags over photos (`BrandBadge`, "Switched off"); `glass-scrim` over photos and video. The one exception
  is the public staff credential, a frosted card on its own soft backdrop (it is the object, not chrome). Text on `glass` is `ink` or `ink-2` (never `muted`, `gold-ink` or `primary`
  text: content scrolling beneath can be dark, and those drop under 4.5:1). Text-heavy floating panels (slide-down search, admin
  save bars) stay near-solid instead.
- Touch: every control is at least 44 x 44px on phones and tablets (chips extend their hit area; icon buttons are `size-11`).

## 5. Devices and layout

| Device | Width | Shell | Layout |
| --- | --- | --- | --- |
| Phone | 375 to 430px (base) | 56px glass top bar, floating glass dock (5 tabs) | One column; 2-up product grid; the quote card stays in the page flow |
| Tablet portrait | 768px (`md`) | Same dock, centred at 512px | 3-up grid; gallery and details side by side on the product page |
| Tablet landscape | 1024px (`lg`) | 256px sidebar replaces the bottom bar | 3-up grid (names stay readable beside prices); split panels on orders and customers |
| PC admin | 1280px+ (`xl`) | Sidebar | 4-up grid; back office: multi-column forms and tables, `max-w-6xl` content |

The shell switches at `lg`, never `md` (the sidebar left too little room at 768px). The dock floats 8px above the safe area and is
64px tall (72px in all); the layout's `main` keeps 104px + safe area of bottom padding, long pages add `pb-24 lg:pb-10`, and the
toast sits at 96px, so the dock never covers a primary action. Nothing else floats above the dock on phones except the admin save bars.

### One control per job
Each action has one obvious home per viewport:
- **Navigation** lives in the dock (phone, tablet) or sidebar (1024px+). Home quick links list only what the dock does not.
- **Scan** is the dock / sidebar tab (and the shortcut inside search). No separate top-bar scan button.
- **Lock now** and **sign out** live in the account menu on phones and tablets and in the sidebar footer on desktop. There is no appearance setting.
- **Search** is the top-bar slide-down. Pages do not add a second product search box.
- **Active customer**: the slim strip under the top bar, except on Home and the customer pages, which show the full customer card instead.

## 6. Components

- **Buttons**: pill-shaped, `primary` fill or `surface` outline, 44px tall (36px `sm` only inside dense rows), press scales to 0.97 (0.98 for `lg`).
- **Chips and filter pills**: pill-shaped; the active one carries the `primary` fill on a gliding indicator (one `layoutId` per row).
- **Brand switcher**: one segmented rail (`surface`, hairline, `shadow-contact`) with a gliding `primary` pill; scrolls sideways on a phone and keeps the active segment centred.
- **Catalogue chooser** (quick reference, no visit): VESLA and Wonderwud as two portal cards, each in its own palette with an inset mat
  (terracotta / brass) and the brand lettering (VESLA spaced caps, Wonderwud tight bold), tagline in `ink-2`, a diagonal arrow that
  glides on hover. All brands and General only sit below as two compact tiles. One typeface: the brand voice comes from lettering, not a serif.
- **Sign-in doors**: the INDFURN wordmark, caption and card arrive once (`door-in`); the owner door's double mat is brass (`gold` 45% / 25%), the staff door's a neutral hairline.
- **Dock**: `glass` + `shadow-float`, `gallery` radius, inset 12px from the screen edges. The active tab sits on a soft capsule
  (`primary` at 9% + `shadow-sheen`) that glides between tabs; its icon takes `primary`, its label stays `ink` (AA over any content).
- **Top bar**: `glass` with a `line` hairline below. The brand mark alone carries VESLA / Wonderwud; no decorative stripe.
- **Hero controls**: `glass-scrim` pill (Explore collection) and dots on phones; on tablets and desktop a small `glass-scrim` capsule
  holds the slide progress (light fill on a faint track).
- **Product cards**: a square photo cropped low (`object-[50%_82%]`: brochure shots carry their headline at the top) on a `tint` mat with a neutral 10% black inset photo edge (gold on hover), then the name (two lines max), the price (DP with MRP beside it for dealers) and finish dots. In the All brands view a `glass` `BrandBadge` sits top left on the photo. No arrow chip.
- **Ledgers** (orders, customers, claims; `LedgerPanel` in `src/components/ledger.tsx`): one `surface` panel, `panel` radius, a quiet `micro` month caption on a `tint` band over each group, rows split by `line` hairlines. The document number (customer name on Customers) is the anchor in bold; amounts sit right-aligned in `tabular-nums`; metadata is muted. Statuses are a small dot and the word (`StatusDot`); only **PI locked** and **Paid in full** are filled badges. Never a stack of separately bordered boxes.
- **Staff consoles** (`/admin/employees`, `/team`): one bordered `panel` per team, hairline rows; an opened row edits in place under a hairline, with no box of its own (feature switches and the card preview sit on a borderless `tint` well).
- **Staff photos studio**: a contact sheet of 4:5 portraits (`PortraitFrame`, the ID card's proportion, faces kept high), a dashed initials frame for a missing photo, name, Staff ID and a photo status dot under each; tapping opens the `Sheet`.
- **Staff credential** (`Credential` in `src/components/staff/credential.tsx`): the public `/id/<token>` page and the `/account` preview render the same card, so staff see what outsiders see. Frosted `glass` on a soft CSS backdrop (`credential-backdrop`: alabaster with brass and shade light pools), `gallery` radius, brass hairline plus an inner brass mat, 4:5 portrait, details in a hairline list. One brass-tinted light sweep (900ms) on the public page only. It never links into the app.
- **Quote card** (product page): in the normal flow, never fixed or sticky. Unit, quantity stepper and line total in one row, Discount as an in-flow disclosure, then the full-width "Add to draft" button.
- **Home quick start**: one bar with a Walk-in | Phone call segmented pill; Phone call shows the caller panel inline (continue draft, start phone order, repeat a recent order, call or WhatsApp).
- **Password fields**: `PasswordInput` everywhere (eye / eye-off toggle on the right, 44px target, `aria-pressed`).
- **Inputs**: 44px, 12px radius, `field` outline, `primary` focus ring at 14% opacity.
- **Strips and sheets**: the account menu, sheets and install sheet float on `surface` with `shadow-float`.

## 7. Motion

Restrained and architectural: things settle into place, they never bounce. The curve is
`cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-arch`, Tailwind `ease-[var(--ease-arch)]`). Only `transform` and `opacity`
animate (headline reveals add a 4px blur once). `motion/react` is loaded lazily (`LazyMotion`) inside
`<MotionConfig reducedMotion="user">`, and the CSS honours `prefers-reduced-motion`.

| Moment | Spec |
| --- | --- |
| Hover and colour changes | 150 to 200ms, CSS transitions |
| Press | Down in 90ms, back over 200ms. Small controls, pills, swatches, thumbnails `press-sm` / buttons: 0.97. Cards and `lg` buttons `press`: 0.98 |
| Active pill / tab indicator | Shared `layoutId`, spring `{ bounce: 0, duration: 0.35 }` |
| Page title and hero headline | `reveal`: opacity 0, y 8px, blur 4px to crisp in 360ms |
| Product grid entrance | `stagger-in`: 25ms apart, capped at 12 steps (300ms max) |
| Finish (colour) change | Selection ring glides between swatches and thumbnails (`layoutId`); photo crossfades in 300ms from scale 1.015; finish name and price fade in |
| Filter pills, brand switcher | Active fill glides (`GLIDE`), optimistic on tap |
| Sheets (`Sheet`: handover, phone order, staff media, QR print) | Phones: up 24px + fade, 320ms; from `lg`: scale 0.97 to 1. Backdrop fades in with a 6px blur. Close 180ms |
| Toast | Rises 10px in 320ms; leaves down 6px in 180ms |
| Icon swap (Bag to Check, Copy to Check) | `IconSwap`: out to 25% + blur, in from 25%, 300ms, no bounce. "Copied" shows only when the clipboard really took it |
| Quantity stepper | The number settles 3px in the tap's direction on +/- only (`settle`, WAAPI), never while typing |
| Totals (order summary, advance panel) | `SettleValue`: `tick-in` when a figure changes, never on first paint |
| QR scanner lock-on | Our four corners tighten to 0.94 and turn `scan-ok` in 180ms, 30ms vibration, result handed over after 160ms |
| Public credential | One `credential-sweep` across the card, 900ms after a 420ms wait (transform + opacity); none under reduced motion |
| Sign-in doors | `door-in` once: wordmark, caption +120ms, card +200ms (opacity, y 6px, blur 6px, 700ms) |
| Drawers, slide-down search, account menu | Height / y + opacity, 240 to 320ms, no bounce |
| Brand palette switch | Registered colour tokens (shadow tint and highlight included) fade over 300ms |

Never animate on keyboard input, never stagger a high-frequency interaction, and never make motion the only signal of a state change.

**Reduced motion** (`prefers-reduced-motion: reduce`): movement goes, fades stay. `reveal`, `stagger-in`, `door-in` and `tick-in`
become a plain 220ms fade; presses do not scale; sheets fade without sliding or scaling; the hero slider jumps; card photos do not
zoom; the scanner corners change colour without tightening; `motion/react` (via `MotionConfig`) keeps opacity and drops transforms.
