# Design system: INDFURN Smart Catalogue

The source of truth for how the app looks, reads and moves. Tokens live in `src/app/globals.css`; this file explains them.
If the two disagree, fix whichever is wrong and keep them in step.

## 1. Atmosphere

An architectural furniture gallery, not a SaaS dashboard. Calm alabaster and carbon surfaces, hairline structure, generous air, and the
product photo as the loudest thing on every screen. Staff present to buyers on phones and tablets, so every screen has to
read at arm's length and work with one thumb. Nothing glows, bounces or competes with the furniture.

- One app palette everywhere; the VESLA / Wonderwud palettes only on catalogue and product screens (`data-brand-theme`). Light and dark mode for each (`html.dark`).
- Light surfaces never use stark `#FFFFFF`; dark surfaces never use pure `#000000`.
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

### Default: Gallery Alabaster (light) / Obsidian Carbon (dark)
The app palette. Used on the sign-in doors, Home, customers, orders, claims, admin, team, account, and on the catalogue for
All brands and General. Neutral grey with no yellow or brown cast, never stark white or pure black; one brushed champagne accent.

| Role | Light | Dark |
| --- | --- | --- |
| paper | Gallery Alabaster `#F4F4F2` | Obsidian `#0D0E10` |
| surface | `#FCFCFB` | Carbon `#15171A` |
| tint / soft | `#ECECE8` / `#E4E4DF` | `#1D2024` / `#25292E` |
| line / line-strong / field | `#E2E2DC` / `#C8C8C0` / `#8A8A82` | `#272B31` / `#3A4049` / `#5E6673` |
| ink / ink-2 / muted | Architectural charcoal `#141413` / `#3A3A37` / `#63635E` | `#F2F2EF` / `#C8CBD0` / `#8E95A0` |
| primary / primary-hover / on-primary | `#161615` / `#2C2C2A` / `#F7F7F5` | `#F0EFEA` / `#DFDDD6` / `#111214` |
| gold / gold-ink / gold-soft | Brushed champagne `#A6895B` / `#785F37` / `#EFEBE2` | `#C9AD7D` / `#DEC496` / `#211E18` |

`field` is `#8A8A82` rather than a lighter grey so input outlines keep 3:1 on both `paper` and `surface`.

### Brand palettes: catalogue and product screens only
`data-brand-theme="vesla" | "wonderwud"` is applied ONLY on `/catalogue` (when that pool is chosen) and on `/products/*` and `/p/*`
(the product's own brand). `isBrandThemedPath` in `src/lib/catalogue-shared.ts` is the one rule; `BrandThemeScope` and the top-bar mark
both use it. Every other screen, Home included, renders `data-brand-theme="default"`.

### VESLA: Refined Terracotta and Porcelain (*Vividly Modern*)

| Role | Light | Dark |
| --- | --- | --- |
| paper / surface | `#F3EEE9` / Porcelain `#FAF7F4` | Smoked terracotta obsidian `#120F0E` / `#1B1715` |
| tint / soft | `#ECE4DD` / `#E5D8CE` | `#241E1B` / `#2E2522` |
| line / line-strong / field | `#E5DAD1` / `#CCBBAF` / `#988477` | `#2F2724` / `#463B36` / `#76675F` |
| ink / ink-2 / muted | `#1F1714` / `#4D3D36` / `#69584F` | `#F3EDE8` / `#D3C7BF` / `#A39188` |
| primary / primary-hover / on-primary | Clay terracotta `#9A4330` / `#823627` / `#FBF7F3` | `#DC8770` / `#E69A85` / `#1A100D` |
| gold / gold-ink | `#A8764C` / `#7C5232` | `#D8A47B` / `#EBBF9B` |

### Wonderwud: Refined Linen, Deep Forest, Brushed Brass (*Furniture with natural character*)

| Role | Light | Dark |
| --- | --- | --- |
| paper / surface | Gallery linen `#F5F3EC` / `#FBFAF6` | Forest obsidian `#0E1311` / `#151C19` |
| tint / soft | `#ECE9DF` / `#E2DFD2` | `#1C2521` / `#23302A` |
| line / line-strong / field | `#E1DDD1` / `#C8C3B4` / `#8C877A` | `#26302B` / `#3A4741` / `#62726A` |
| ink / ink-2 / muted | `#14201A` / `#384840` / `#53625A` | `#EEF0EA` / `#C6CFC9` / `#8E9C94` |
| primary / primary-hover / on-primary | Botanical forest `#1E4D3B` / `#163B2D` / `#F7F5EF` | `#8FBAA2` / `#A2C8B3` / `#0D1411` |
| gold / gold-ink | Brushed brass `#A88B54` / `#76602F` | `#CDB07A` / `#E0C797` |

All six palettes were checked: `ink`, `ink-2`, `muted` and `gold-ink` reach 4.5:1 on `paper`, `surface`, `tint` and `soft`;
`on-primary` 4.5:1 on `primary` and `primary-hover`; `primary` 4.5:1 on `paper` and `surface`; `field` 3:1 on both.

### Fixed tokens (never theme-dependent)
- Brand identity dots: `brand-vesla` `#9A4330`, `brand-wonderwud` `#1E4D3B`, `brand-general` `#6B6E62`.
- `scrim` `#111214` and `on-scrim` `#F5F5F2`: captions over photos and the camera viewport, which stay dark in every theme.
  Glass controls over photos or video (hero Explore pill) use at least `bg-scrim/60`: that keeps `on-scrim` text at 4.5:1 even over a white banner; blur adds no contrast.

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
- Depth is whisper-soft: `shadow-lift` for raised cards, `shadow-float` for menus, sheets and the quote bar. Structure comes from `line` hairlines.
- Touch: every control is at least 44 x 44px on phones and tablets (chips extend their hit area; icon buttons are `size-11`).

## 5. Devices and layout

| Device | Width | Shell | Layout |
| --- | --- | --- | --- |
| Phone | 375 to 430px (base) | 56px top bar, 5-tab bottom bar | One column; 2-up product grid; quote bar docks above the tabs |
| Tablet portrait | 768px (`md`) | Same bottom bar, full width | 3-up grid; gallery and details side by side on the product page |
| Tablet landscape | 1024px (`lg`) | 256px sidebar replaces the bottom bar | 3-up grid (names stay readable beside prices); split panels on orders and customers |
| PC admin | 1280px+ (`xl`) | Sidebar | 4-up grid; back office: multi-column forms and tables, `max-w-6xl` content |

The shell switches at `lg`, never `md` (the sidebar left too little room at 768px). Page bodies keep `pb-24 lg:pb-10` so the
bottom bar never covers a primary action.

### One control per job
Each action has one obvious home per viewport:
- **Navigation** lives in the bottom bar (phone, tablet) or sidebar (1024px+). Home quick links list only what the bar does not.
- **Scan** is the bottom-bar / sidebar tab (and the shortcut inside search). No separate top-bar scan button.
- **Appearance** (light / dark) and **sign out** live in the account menu on phones and tablets and in the sidebar footer on desktop.
- **Search** is the top-bar slide-down. Pages do not add a second product search box.
- **Active customer**: the slim strip under the top bar, except on Home and the customer pages, which show the full customer card instead.

## 6. Components

- **Buttons**: pill-shaped, `primary` fill or `surface` outline, 44px tall (36px `sm` only inside dense rows), press scales to 0.98.
- **Chips and brand switcher**: pill-shaped; the active one carries the `primary` fill on a gliding indicator.
- **Product cards**: a 4:5 photo crop biased low on a `tint` mat with a faint inset photo edge (gold on hover), then the name (two lines max), the price (DP with MRP beside it for dealers) and finish dots. No arrow chip.
- **Lists** (orders, customers, claims): one `surface` panel, 20px radius, rows split by `line` hairlines; bold doc number or customer name, muted metadata, a status pill. Never a stack of separately bordered boxes.
- **Quote card** (product page): in the normal flow, never fixed or sticky. Unit, quantity stepper and line total in one row, Discount as an in-flow disclosure, then the full-width "Add to draft" button.
- **Home quick start**: one bar with a Walk-in | Phone call segmented pill; Phone call shows the caller panel inline (continue draft, start phone order, repeat a recent order, call or WhatsApp).
- **Password fields**: `PasswordInput` everywhere (eye / eye-off toggle on the right, 44px target, `aria-pressed`).
- **Inputs**: 44px, 12px radius, `field` outline, `primary` focus ring at 14% opacity.
- **Strips and sheets**: the quote bar, account menu and install sheet float on `surface` with `shadow-float`.

## 7. Motion

Restrained and architectural: things settle into place, they never bounce. The curve is
`cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-arch`, Tailwind `ease-[var(--ease-arch)]`). Only `transform` and `opacity`
animate (headline reveals add a 4px blur once). `motion/react` is loaded lazily (`LazyMotion`) inside
`<MotionConfig reducedMotion="user">`, and the CSS honours `prefers-reduced-motion`.

| Moment | Spec |
| --- | --- |
| Hover and colour changes | 150 to 200ms, CSS transitions |
| Press (buttons, cards, chips, swatches) | `scale(0.98)`, 200ms (`press` utility) |
| Active pill / tab indicator | Shared `layoutId`, spring `{ bounce: 0, duration: 0.35 }` |
| Page title and hero headline | `reveal`: opacity 0, y 8px, blur 4px to crisp in 360ms |
| Product grid entrance | `stagger-in`: 25ms apart, capped at 12 steps (300ms max) |
| Colour swatch change | Gallery crossfade, 260ms |
| Drawers, slide-down search, install sheet | Height / y + opacity, 240 to 320ms, no bounce |
| Theme switch | Registered colour tokens fade over 300ms |

Never animate on keyboard input, never stagger a high-frequency interaction, and never make motion the only signal of a state change.
