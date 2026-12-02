# Design system: INDFURN Smart Catalogue

The source of truth for how the app looks, reads and moves. Tokens live in `src/app/globals.css`; this file explains them.
If the two disagree, fix whichever is wrong and keep them in step.

## 1. Atmosphere

An architectural furniture gallery, not a SaaS dashboard. Calm stone surfaces, hairline structure, generous air, and the
product photo as the loudest thing on every screen. Staff present to buyers on phones and tablets, so every screen has to
read at arm's length and work with one thumb. Nothing glows, bounces or competes with the furniture.

- One brand pool per screen, one palette per pool (`data-brand-theme`). Light and dark mode for each (`html.dark`).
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

### Default: Warm Limestone (light) / Obsidian Umber (dark)
Used for All brands, General, and every neutral screen (orders, customers, admin).

| Role | Light | Dark |
| --- | --- | --- |
| paper | Warm Limestone `#EAE7E0` | Matte Obsidian Umber `#131210` |
| surface | Soft Alabaster `#F4F2EC` | Smoked Walnut `#1C1A17` |
| tint | Pebble Stone `#DFDCD3` | Deep Taupe `#26231F` |
| ink / ink-2 / muted | `#1F1C18` / `#4A443C` / `#655F56` | `#EFECE6` / `#C8C2B8` / `#948D83` |
| primary / on-primary | Deep Espresso Bronze `#3A332C` / `#F5F2EC` | Champagne Sand `#D5C6B0` / `#151310` |
| gold | `#9A7442` | `#D4B483` |

### VESLA: Terracotta and Porcelain (*Vividly Modern*)

| Role | Light | Dark |
| --- | --- | --- |
| paper | Warm Matte Porcelain `#EFE9E0` | Smoked Terracotta Umber `#171210` |
| surface | Porcelain `#F8F4EE` | Dark Clay `#221B17` |
| tint | Porcelain Sand `#E5D9CD` | Clay Mat `#2E241E` |
| ink / ink-2 / muted | `#231915` / `#524139` / `#6E5B52` | `#F3ECE5` / `#D0C2B7` / `#9C8B80` |
| primary / on-primary | Couture Terracotta `#A34321` / `#FAF5F0` | Luminous Terracotta `#D97752` / `#1A120E` |

### Wonderwud: Linen, Deep Forest, Burnished Brass (*Furniture with natural character*)

| Role | Light | Dark |
| --- | --- | --- |
| paper | Raw Linen `#EAE6DC` | Deep Forest Umber `#0F1612` |
| surface | Pressed Linen `#F5F2EA` | Botanical Pine `#17211B` |
| tint | Woven Oat `#DFDBD0` | Moss Slate `#202D25` |
| ink / ink-2 / muted | `#16211B` / `#3F4E45` / `#556259` | `#EFECE4` / `#C5CFC8` / `#8A9A90` |
| primary / on-primary | Botanical Forest `#183929` / `#F5F2EA` | Luminous Sage `#7FA990` / `#0E1612` |
| gold | Burnished Brass `#B57F3E` | Champagne Brass `#D9A862` |

### Fixed tokens (never theme-dependent)
- Brand identity dots: `brand-vesla` `#A34321`, `brand-wonderwud` `#183929`, `brand-general` `#6B6E62`.
- `scrim` `#131210` and `on-scrim` `#F5F2EC`: captions over photos and the camera viewport, which stay dark in every theme.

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
- **Cards**: image-first, 1:1 photo crop biased low on a `tint` mat, hairline edge, name and price under the photo.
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
