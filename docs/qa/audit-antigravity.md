# INDFURN Smart Catalogue — Live E2E QA & UX Audit Report (Antigravity)

**Target URL:** `https://catalogue-iota-two.vercel.app`  
**Audit Date:** 2026-12-19 (IST)  
**Mode:** Strict audit-only (zero edits to `src/`, `supabase/`, `public/`, or `scripts/`; zero real staff/product/price mutations; zero local DB scripts executed)  
**Accounts Used:** Sevak QA accounts only (`EMP-901`..`EMP-911`) + isolated persistent test dealer (`DL1001` / `QA-AG-Dealer Furniture`)  
**Viewports Tested:** Mobile (`375×812`, `2×` DPR) and Desktop (`1280×800`, `2×` DPR) in headless Google Chrome via Playwright `1.65.2`  
**Git HEAD Inspected:** `cded384` (*Add reversible CLI script for 11 Sevak QA staff accounts*)

---

## 1. Executive Health Summary

All three tracks (`A`, `B`, `C`) ran end-to-end against the live Cloud deployment with **zero console errors**, **zero React hydration warnings**, **zero uncaught page errors**, and **zero `4xx`/`5xx` network responses** across all final runs. `app_settings.dealer_complaints` is currently **OPEN**, enabling full live verification of both the **Return/Credit Note** and **On-Site Service** complaint lifecycles across all 8 roles.

| Track / Area | Pass | Warn | Real Product Fail | Console / Hydration / Net Errors | Notes |
| --- | :---: | :---: | :---: | :---: | --- |
| **Track A** — Dealer Onboarding & Portal E2E | 25 | 1 | 0 | 0 / 0 / 0 | Full flow from `EMP-902` B2B customer → invite → `DL1001` registration → `EMP-901` approval → activation (Agreement v3.0 + password) → full portal sweep at `375px` & `1280px` + valid Lookbook PDF (`57,533 B`). |
| **Track B** — Complaints (Return + Service) & Team Role Boundaries | 37 | 0 | 0 | 0 / 0 / 0 | Full 9-step Return (`CMP-2026-0001` → `QA-CN-001` → `CLOSED`) & Service (`CMP-2026-0002` → `ON_SITE`/`FOC` → `CLOSED`), valid Handover Voucher PDFs (`4,337 B` & `4,422 B`), zero-price checks on all `ops_staff`, and route blocks on `EMP-910`/`EMP-911`. |
| **Track C** — Top Bar, `/account`, Public 3D ID Pass, Present Mode, `/kiosk`, PWA | 91 | 13* | 0† | 0 / 0 / 0 | All 4 manifests (`#F4F1EB`) & 16 PNG icons verified (`any` = transparent squircle corners `alpha=0`; `maskable` = opaque `alpha=255`). Card scan bot filter (`HeadlessChrome`) + real mobile Safari UA scan log (`Malappuram, KL · iPhone · Safari`) both verified. |
| **Total (final verified)** | **153** | **14** | **0 P0** | **0** | Plus **3 P1 workflow/feedback gaps** and **16 P2 UI/copy/polish findings** documented below. |

*\*Most automated Track C warnings were unloaded below-the-fold `loading="lazy"` images checked at `networkidle` before scrolling (re-verified via full scroll test on VESLA catalogue: **36/36 images loaded, 0 broken**) and `40×44px` top-bar icon widths below `560px` (intentional density rule in `CLAUDE.md`).*  
*†Initial Track C1/C2 script failures (5 transient entries in raw logs) were test-selector/UA artifacts (clicking `with mrp` instead of `Start presenting`, leaving Present Mode active before `/kiosk`, and default `HeadlessChrome` UA rightly filtered by `BOT_UA_RE`); all were re-run and passed 100% in Track C3.*

### Honest Coverage Notes (Untested Paths)
- **Voice note audio upload (`VoiceRecorder`):** Visually verified on `/dealer/complaints/new` (`Record a voice note · Up to 90 seconds.`), not recorded with a live microphone stream in headless Chrome. WebP photo upload was executed end-to-end on both complaints (`CMP-2026-0001`, `CMP-2026-0002`) and on `EMP-902`'s field inspection.
- **Emergency info toggle ON → OFF on `/account`:** `EMP-902` has no `blood_group` or `emergency_phone` populated on Cloud, so the switch is correctly disabled (`Add blood group or emergency phone first.`), and the emergency block is properly omitted on the public `/I/<TOKEN>` & `/id/<token>` card back. We did not mutate `EMP-902`'s profile record.
- **Real owner (`super_admin`) screens:** Intentionally excluded per strict audit rules (only `EMP-901`..`EMP-911` used).
- **Dealer password-reveal modal (`Show prices`):** `EMP-901` approved `DL1001` with `MRP`, which defaults to prices visible (`Hide prices` button shown). We verified `Hide prices` renders clearly alongside watermark + `Ref`, and did not re-enter the hide/reveal cycle.
- **Price-free audit confirmation:** Zero prices (`₹` amounts, `dp_price`, `mrp_price`, `price_delta`, `estimated_cost`, `approved_cost`, `markup_pct`) appeared on `/ops`, `/ops/jobs`, `/ops/jobs/[id]`, `/ops/returns/[id]`, `/pickup`, `/catalogue` (for `EMP-910`/`EMP-911`), or `/kiosk` (outside Present Mode).

---

## 2. P0 — Critical / Blocker Bugs

**None found.** All core flows, security boundaries, price projections, anti-leak watermarks/refs, single-device dealer onboarding, PDF endpoints, and complaint handoffs succeeded end-to-end with zero crashes or data leaks.

---

## 3. P1 — Functional & Workflow Gaps

### P1-1 — Stale Pending List, Tab Count & Top Banner Immediately After Approving a Dealer
- **Route / Role:** `/admin/dealers` · `EMP-901` (Sevak Manager)
- **Reproduction Steps:**
  1. Sign in as `EMP-901` → open `/admin/dealers` (tab `Pending 1`).
  2. Click **Approve** on `QA-AG-Dealer Furniture` (`DL1001`).
  3. Select brands + salesperson + `MRP` price policy → click **Approve dealer**.
- **Observed Behaviour:**
  - The green banner correctly updates to: `"QA-AG-Dealer Furniture is approved. Partner ID DL1001 · Copy · Send on WhatsApp"`.
  - **Simultaneously on the exact same screen:**
    - Filter pills still read **`Pending 1`** and **`Active 0`**.
    - The `QA-AG-Dealer Furniture` card **remains visible inside the `Pending` tab with active `Approve` and `Reject` buttons**.
    - The top Pending banner still reads **`"213 Pending · … · 1 dealer to approve"`** (`Pending 99+` in header & dock).
  - After navigating to `/admin/dealers` fresh ~2 seconds later (`375px`), counts updated properly to `Pending 0`, `Active 1`, and `"1 dealer needs a logo"`.
- **Risk / Impact:** A manager who doesn't manually refresh may double-click **Approve** or accidentally click **Reject** on a just-approved firm.
- **Evidence:** Screenshot `A-emp901-after-approve-1280.png` vs `A-emp901-admin-dealers-375.png`; `src/app/(internal)/admin/dealers/dealers-view.tsx` (`decideDealer` triggers server `revalidatePath('/', 'layout')`, yet client UI lacked immediate optimistic transition / `router.refresh()` sync).
- **Recommended Fix:** Call `router.refresh()` after `decideDealer` resolves (and/or optimistically move the approved/rejected firm out of the displayed `Pending` list immediately, keeping the welcome/Partner ID banner visible above the list).

---

### P1-2 — Driver Fallback Copy Tells Collector to Type a Code That Does Not Exist on the Dealer's Phone
- **Route / Role:** `/pickup` · `EMP-907` (Driver), `EMP-904` (Dispatch), `EMP-905` (Receiver), `EMP-906` (Warehouse)
- **Reproduction Steps:**
  1. Open `/pickup` as `EMP-907`.
  2. Inspect the manual fallback field below the QR scanner (**Or type the code**).
  3. Compare with the dealer's actual Pickup QR card on `/dealer/complaints/330611bf-1932-46f9-8019-ac189d3447d8`.
- **Observed Behaviour:**
  - `/pickup` (`src/app/(internal)/pickup/pickup-scanner.tsx:45`) tells drivers: **`"The 48 letters and digits under the QR, or the pickup link."`**
  - The dealer's Pickup QR screen (`src/components/complaints/pickup-qr.tsx:10` & `B-dealer-cmp1-qr-375.png`) intentionally renders **only `Ticket # CMP-2026-0001`** and **no 48-character token or link text** anywhere.
- **Risk / Impact:** If a driver's phone camera fails or refuses permission in a dimly lit dealer showroom, the UI directs them to look for a 48-character string that does not exist, leaving them stuck.
- **Recommended Fix:** Either update the copy to match reality (e.g., *"Paste the pickup code if shared by the office, or use **Scan from photo** with a screenshot from WhatsApp."*) and make **Scan from photo** visually primary when camera fails, OR add a deliberately short copyable confirmation fallback if offline/broken-camera pickups are common.

---

### P1-3 — Completed Accounts Credit-Note Screen Keeps Imperative Heading & Hides the Saved Credit Note Reference
- **Route / Role:** `/ops/jobs/[id]` (Accounts task after closure) · `EMP-909` (Sevak Accounts)
- **Reproduction Steps:**
  1. Sign in as `EMP-909` → open the `CMP-2026-0001` Accounts task.
  2. Enter `QA-CN-001` and click **Record credit note & close**.
  3. Inspect the refreshed task page.
- **Observed Behaviour:**
  - Banner updates to `"Done on 19 Dec, 12:17 pm by Sevak Accounts."`
  - **The `<h1>` title still reads `"Record the credit note"`** (imperative action title for an already-completed job).
  - **The credit note number `QA-CN-001` is completely absent from the page** — Accounts cannot verify or re-read what credit note reference they recorded on the ticket.
- **Evidence:** Screenshot `B-emp909-closed-375.png`.
- **Recommended Fix:** Switch the heading to `"Credit note recorded"` once complete and render **`Credit note no.: QA-CN-001`** inside the **Details** card (and/or the green completion banner). Also show **`Received at warehouse`** timestamp *before* closure so Accounts knows the physical return cleared warehouse triage before issuing the CN.

---

## 4. P2 — Subtle UI, Feedback & Clarity Issues

| # | Severity / Area | Route / Role | Issue & Evidence | Suggested Fix |
| --- | --- | --- | --- | --- |
| 1 | **P2 · Badge Clipping** | Top bar & bottom dock on `375px` (`EMP-901`, `EMP-903`) | The terracotta **`99+`** `CountBadge` sits so high over the `Pending` tray icon that it covers most of the icon and sits ~2px from the top viewport edge on phones; also repeats **3×** on the same screen (top bar, Pending card, bottom dock). Evidence: `C-emp901-home-375.png`, `C-EMP-903-home-375.png`. | Adjust badge offset (`-top-1 -right-2` or compact dot/count scale for `99+`) and suppress the duplicate top-bar Pending icon when `Pending` is already visible in the bottom dock on phones. |
| 2 | **P2 · Hero Media Crop** | `/` (`EMP-901`, `EMP-902`) & `/dealer` (`DL1001`) at `375px` | The active Home hero banner artwork contains baked-in caption text (**`"Now Modular Sofa Coming..."`**) that is **sliced in half at the bottom edge** of the rounded mobile hero frame right between the pagination dots and `Explore` pill. Evidence: `C-emp901-home-375.png`, `C-emp902-home-375.png`, `A-dealer-home-375.png`. | Use `object-contain` / top-or-centre framing for banners with text, set a mobile focal-point check in `/admin/products/banners`, or upload text-free hero artwork matching the mobile aspect ratio. |
| 3 | **P2 · Switch State Clarity** | `/account` (`EMP-902`) & shared `Switch` | OFF-state switches (`Notifications`, tappable: `swDisabled: false`) and disabled switches (`Show emergency info on card back`, untappable: `swDisabled: true`) look **nearly identical** on white cards (`bg-tint` vs `bg-tint` + `opacity-45`). Evidence: `C2-account-rendered-375.png`, `src/components/ui/switch.tsx:18-19`. | Give interactive OFF switches a crisp darker border/track or subtle `On`/`Off` micro-label next to the switch, and style disabled switches distinctly (dashed or flatter muted border + `Locked` / reason pill). |
| 4 | **P2 · Actionable Hint Missing** | `/account` (`EMP-902`) | `"Show emergency info on card back"` says **`"Add blood group or emergency phone first."`** (`src/app/(internal)/account/profile-card.tsx:35`, `card-settings.tsx:23`) without telling staff **who** can add it — unlike the ID photo note right above it (`"ID photos are managed by the Graphics & Digital Marketing team."`). | Clarify ownership (e.g., *"Ask your manager or admin to add your blood group or emergency phone."*). |
| 5 | **P2 · Contradictory Push Prompt** | `/ops` (`EMP-910` Production, `EMP-911` Support) | Users with zero `ops_*` duties and zero pickup access see **`"Turn on instant alerts · Your phone tells you when a job comes in for you."`** immediately above **`"No jobs for your account"`**. Evidence: `B-EMP-910-ops-375.png`, `src/app/(internal)/ops/page.tsx:94`. | Gate `<PushOptIn>` on `queues.length > 0` so no-duty roles are not asked to enable alerts they will never receive. |
| 6 | **P2 · Wrong Shared Scanner Copy** | `/dealer/scan` (`DL1001`) | Camera-off fallback text says **`"Camera access lets you scan stickers and ID cards instantly."`** (`src/components/qr-scanner.tsx:34`). Dealers never scan staff ID cards. Evidence: `A-dealer-scan-375.png`. | Pass a portal-aware copy prop (e.g., `"product and box stickers"` for dealer portal). |
| 7 | **P2 · Misleading Helper Text** | `/customers/new` (`EMP-902`) | When **`Dealer without GST`** is selected, the field hint under **Business or firm name** still reads **`"Skip this for a walk-in retail buyer"`** (`src/app/(internal)/customers/new/onboarding-form.tsx:423`). Evidence: `A-customers-new-filled-375.png`. | Swap hint dynamically based on segment (e.g., `"Shown on quotations and the Dealer Portal"` for B2B segments). |
| 8 | **P2 · Enum Value in URL** | `/dealer/catalogue` (`DL1001`) | Clicking the **VESLA** brand filter navigates to `?brand=WESTLA` (exposes internal DB enum name `WESTLA` instead of `vesla`, inconsistent with staff `/catalogue?brand=vesla`). | Use lowercase display slugs (`?brand=vesla`, `?brand=wonderwud`) on dealer catalogue links too. |
| 9 | **P2 · Manifest Casing Drift** | `/owner/manifest.webmanifest`, `/dealer/manifest.webmanifest` | Live manifest `name`/`short_name` are lowercase **`"indfurn admin"`** and **`"indfurn partner"`** (`short_name: "indfurn"`), while staff/ops manifests are **`"INDFURN Staff"`** and **`"INDFURN Team"`** (`CLAUDE.md` documents Title Case for all four). | Standardise casing (`"INDFURN Admin"`, `"INDFURN Partner"`, `"INDFURN"`) if unintended, or update docs to confirm intentional lowercase styling. |
| 10 | **P2 · Word "verified" on Card Back** | `/I/<TOKEN>`, `/id/<token>`, `/account` preview | Back-side footer says **`"Status is verified live at scan time."`** (`src/components/staff/credential.tsx:257`). Minor wording mismatch against `DESIGN.md` rule *"never says Verified"*. Evidence: `C2-public-upper-I-back-375.png`. | Consider `"Status is checked live at scan time."` to match the front's `"Checked 19 Dec 2026"` wording consistently. |
| 11 | **P2 · Ticket Number Line Wrap** | `/dealer/complaints/[id]`, `/complaints/[id]`, `/pickup/[token]` at `375px` | `Ticket # CMP-2026-0001` breaks mid-code across two lines (`Ticket # CMP-` / `2026-0001`). Evidence: `B-dealer-cmp-return-registered-375.png`, `B-emp902-after-insp-375.png`, `B-emp907-pickup-confirmed-375.png`. | Add `whitespace-nowrap` around `CMP-2026-0001` so the ticket ID stays intact on one line. |
| 12 | **P2 · Orphan `IST` & `·` Wraps** | `/dealer/activate`, `/dealer/terms`, `/dealer/account` at `375px` | `"Accepted: 19 December 2026 at 12:06 pm"` / orphan **`"IST"`** on line 2; on Step 1 agreement, **`"· DL1001"`** starts line 2 with a dangling middle dot. Evidence: `A-dealer-activate-step1-375.png`, `A-dealer-terms-375.png`, `A-dealer-account-375.png`. | Use non-breaking spaces (`\u00A0`) before `IST` and around `·`. |
| 13 | **P2 · Mid-word URL Break & Stale Subtitle** | `/customers/[id]` Invite sheet (`EMP-902`) | Issued invite URL wraps mid-word (`.../deal` / `er/join/T2HNZZVA34`), and the dialog header still displays **`"A new invite for the same mobile number replaces the earlier one."`** even after the invite is already issued. Evidence: `A-issued-invite-375.png`. | Swap subtitle to `"Share the link and code separately."` once issued, and use `overflow-wrap: anywhere` / smaller `text-[13px]` on the link. |
| 14 | **P2 · Card Scans Count Ambiguity** | `/team` → `Card scans` drawer (`EMP-901`) | Header tile reads **`Scans (30d): 1`**, while the default filter chip right below reads **`All 2`** (`Scanned` + `Flipped card` events both appear under `All`). Evidence: `C3-emp901-card-scans-1280.png`. | Rename `"All"` pill to `"All events"` (or note `"1 scan · 1 interaction"`), so managers don't wonder why `All` ≠ `Scans (30d)`. |
| 15 | **P2 · `Ref` Formatting & Duplicate Visuals** | `/dealer/catalogue` vs staff `/catalogue` vs `/dealer/products/[id]` | Dealer catalogue cards print `Ref RMDBC5-J8XH` (no dot), while staff cards & dealer product pages print `Ref · 4JGCP8-HBQQ` (with dot). On desktop staff cards (`C-emp902-cat-vesla-1280.png`), `Ref` appears both as a photo pill and on the price line (good for independent cropping, slightly dense). Also `VIVIDLY MODERN` repeats under the `VESLA` pill right below the top bar's `VESLA | VIVIDLY MODERN`. | Unify `Ref · <code>` formatting across all card surfaces; drop the redundant tagline badge on `/catalogue` desktop where the top bar already prints it. |
| 16 | **P2 · Minor Polish & Brochure Artifacts** | Multiple screens | (a) `A-dealer-team-375.png` has a blank lower 65% with no empty-state card explaining what team logins can do; (b) `A-dealer-account-375.png` keeps an inline password form while staff `/account` uses the compact floating modal, and `Sign out` is a bare text link beside the `Install App` pill; (c) `B-emp902-complaints-list-375.png` floats `"Today"` on its own right-aligned line; (d) `C-emp901-home-375.png` & `A-emp901-admin-dealers-375.png` clip horizontally scrolling pill rails (`Gene`, `Rev`) with no subtle right-edge fade cue; (e) `A-emp901-admin-dealers-375.png` stacks 3 large header buttons vertically on mobile (`Trace ref code`, `Inspect screenshot`, `+ Invite dealer`); (f) Catalogue photos for **Motif Cafeteria Chair** and **Ziller Upholstered Chair** contain leftover brochure text specks (`h M ...`, top-right black squares) — media cleanup note. | Address incrementally during polish sprints; media team should re-export/clean Motif and Ziller brochure images. |

*Additional Doc Drift Noted:* `CLAUDE.md` line 386 mentions `"Auto-Kiosk after 10 min idle"`, while the live `More` menu displays **`"Auto-Kiosk (5 min) This device only"`** (`src/components/shell-menu.tsx:248`, `src/lib/kiosk-shared.ts:9`). Top-bar icons on `< 560px` measure `40×44px` (4px narrower than `44px`, intentional compact rule noted in `CLAUDE.md`).

---

## 5. High-Impact UX & Feature Improvement Ideas (Ranked by Value)

1. **Add Dealer City / Address & `WhatsApp` + `Open in Maps` to Ops Job & Pickup Cards (`EMP-904`, `EMP-907`, `EMP-908`)**  
   Currently `My assigned pickups`, Dispatch, and Service job cards show only a **Call** button and firm name — no WhatsApp button, no city/address, and no map pin link. Adding one-tap `WhatsApp` + address/`Maps` drastically reduces phone tag during field pickups and on-site repairs.
2. **Show Return Warehouse Receipt & Triage Status Summary to Accounts (`EMP-909`) Before Credit Note Issuance**  
   On `/ops/jobs/[id]`, Accounts currently sees the dealer name, decision, driver, and vehicle number — plus a blank CN input — without confirming whether warehouse physically received the return (or on what date) and without seeing the recorded CN number afterwards. Showing `"Received at warehouse: 19 Dec, 12:17 pm"` (still zero prices/triage internals if restricted) + displaying the saved `credit_note_ref` post-closure makes auditing effortless.
3. **Give `/dealer/account` Parity with Staff `/account` (Floating Change Password Modal + Outlined `Sign out` Pill + Empty State on `/dealer/team`)**  
   Moving dealer password changes to the compact `FloatingDialog` keeps `/dealer/account` scannable on phones, aligns with staff `/account`, and replacing the bare `Sign out` text link with a matching outline pill improves tap clarity. Pairing `/dealer/team` with an empty-state explainer card guides firm owners on inviting staff.
4. **Optimistic Queue Updates + Inline Toast Confirmations on All Manager/Ops Mutations**  
   Approving a dealer (`P1-1`), toggling `Show emergency info` / `Notifications` on `/account`, or saving a driver assignment (`Saved.` muted text only) would feel far snappier with optimistic row transitions and crisp toast feedback (plus clear disabled-state tooltips).
5. **Group Secondary Action Buttons on `/admin/dealers` Mobile Header**  
   On `375px`, `Trace ref code`, `Inspect screenshot`, and `+ Invite dealer` stack vertically and push the dealer list below the fold. Keep `+ Invite dealer` primary and tuck `Trace ref code` + `Inspect screenshot` into a compact two-up row or overflow `Tools` menu.
6. **Add Horizontal Scroll Fade Hint on Pill Rails (`BrandSwitcher`, Dealer Status Pills, Category Chips)**  
   At `375px`, clipped tokens like `Gene` and `Rev` look slightly truncated rather than scrollable. A subtle 24px CSS mask/gradient fade on the overflow edge immediately signals horizontal scrolling.
7. **Self-Service "Request ID Info Update" Link on `/account` Emergency Toggle**  
   When `blood_group` or `emergency_phone` is blank, a small `"Request update"` (or `"Contact HR / Manager"`) action beside the disabled switch turns a dead end into a clear next step.
8. **Show Subtle `1/48` + Corner Tap-to-Pause Hint on `/kiosk` Desktop for the First 5 Seconds**  
   A brief, auto-fading hint (`"Space to pause · Esc to exit"`) helps showroom staff unfamiliar with `/kiosk` operate a TV-mirrored laptop without hunting for hidden hover controls.
9. **Add `"Download lookbook (PDF)"` Card/Chevron Styling on `/dealer/enquiry`**  
   Right now it renders as a quiet inline text row above two bold buttons — giving it a clean secondary outline card or chevron makes it obvious dealers can generate a branded, price-free PDF for end clients right from their cart.
10. **Standardise `EMP-902` / Sales Staff Quick-Capture Return Handling & Media Brochure QA Filter**  
    Add a quick "Needs photo cleanup" flag in `/admin/products` (or `/pending`) so media staff can systematically re-export legacy brochure images carrying text artefacts like *Motif Cafeteria Chair* and *Ziller Upholstered Chair*.
11. **Surface Ticket Product Photo Fallback vs `"No product named"` Clarity on Complaints**  
    When a dealer submits a complaint without linking a catalogue product (`CMP-2026-0001`), the grey crossed-out-image icon can look like a *broken photo*. Using a neutral furniture/tag icon differentiates "Unlisted item" from "Image failed to load".
12. **Link `"dealer portal"` in `/login` Footer? (Careful Product Check)**  
    On `/login`, `"Dealers sign in at the dealer portal."` is non-clickable text. Making *dealer portal* a quiet underlined link to `/dealer/login` (safe — `/dealer/login` is public, NOT the unlisted `/owner/login`) prevents dealers who accidentally land on `/login` from getting stuck.

---

## 6. Exact List of `QA-AG-*` Test Records Created (For Cleanup)

| Record Type | Identifier / Name | ID / URL | Created By | Current State |
| --- | --- | --- | --- | --- |
| **B2B Customer** | `QA-AG-Dealer Furniture` (Contact: `QA-AG-Owner`, Mobile: `9899007701`, `B2B_UNREGISTERED`, no GSTIN) | `d868c739-65d4-4d1e-ad2a-bfdc6e67a4bd` (`/customers/d868c739-65d4-4d1e-ad2a-bfdc6e67a4bd`) | `EMP-902` | Saved (`BOTH` visit opened during creation) |
| **Dealer Invite** | Invite code `T2HNZZVA34` | Redeemed (single-use) | `EMP-902` | Used |
| **Dealer Org & Owner Login** | `QA-AG-Dealer Furniture` · Partner ID **`DL1001`** (Mobile: `9899007701`, Assigned Sales: `EMP-902`, Policy: `MRP`, Brands: `VESLA, Wonderwud, General`) | `DL1001` (Agreement v3.0 accepted) | `EMP-901` approved | `ACTIVE`, activated |
| **Complaint #1 (Return)** | **`CMP-2026-0001`** (`QA-AG-Return-Test: Left armrest crack on delivery; synthetic QA audit ticket.`) | `330611bf-1932-46f9-8019-ac189d3447d8` | `DL1001` | `CLOSED` (Decision: `RETURN` `HIGH`; Driver: `EMP-907` / `KL-10-QA-9999`; Triage: `REPAIR_TO_STOCK`; Credit Note: **`QA-CN-001`**; 2 WebP files in `complaint-media`: 1 dealer + 1 inspection) |
| **Complaint #2 (Service)** | **`CMP-2026-0002`** (`QA-AG-Service-Test: Loose leg bolt requiring on-site tightening; synthetic QA ticket.`) | `d8f1882e-a846-4578-82df-135e89ed96b5` | `DL1001` | `CLOSED` (Product: `Estello A Rotation Chair`; Decision: `REPAIR_SERVICE`, `ON_SITE`, `FOC`; Worked by `EMP-908`; Closed by `EMP-901`; 1 WebP file in `complaint-media`) |
| **Dealer Lookbook Log** | Customer: `QA-AG Lookbook Client`, Location: `Kochi`, Product: `Estello A Rotation Chair` | 1 `LB-YYYY-NNNN` ref generated via `POST /api/dealer/lookbook-pdf` | `DL1001` | Logged |
| **Staff ID Card Scan Logs** | `EMP-902` (`VIEW` + `FLIP` at `19 Dec, 12:04 PM`, `Malappuram, KL · iPhone · Safari`) | 2 rows in `staff_card_scans` | Anonymous mobile Safari UA | Logged (active card) |
| **Browser-Local Cart State** | 1 item (`Estello A Rotation Chair`) in scratch Chromium profile `localStorage` only | Not persisted to Cloud DB | `DL1001` | Local scratch dir only |

*No real staff (`IN*`, `VN*`, `super_admin`), no real customers, no real orders/quotations, no product rows, no prices, and no `app_settings` flags were created, altered, or deleted. All `EMP-901`..`EMP-911` passwords remain `Sevak@123`.*

---

## 7. Quick Screenshot Evidence Index (Local Session Scratch)

All audit screenshots and JSON run logs are stored locally under the agent scratch directory (outside the repository to keep the repo clean):
- **Track A:** `A-customers-new-375.png`, `A-customers-new-filled-375.png`, `A-customer-detail-375.png`, `A-issued-invite-375.png`, `A-dealer-join-375.png`, `A-dealer-registered-375.png`, `A-emp901-approve-ui-1280.png`, `A-emp901-after-approve-1280.png`, `A-emp901-admin-dealers-375.png`, `A-dealer-activate-step1-375.png`, `A-dealer-activate-step2-375.png`, `A-dealer-home-375.png`, `A-dealer-catalogue-1280.png`, `A-dealer-product-1280.png`, `A-dealer-prod-oos-375.png`, `A-dealer-enquiry-375.png`, `A-dealer-team-375.png`, `A-dealer-account-375.png`, `A-dealer-terms-375.png`, `A-dealer-scan-375.png`
- **Track B:** `B-EMP-910-ops-375.png`, `B-emp907-pickup-init-375.png`, `B-dealer-cmp-new-return-375.png`, `B-dealer-cmp-return-registered-375.png`, `B-emp902-complaints-list-375.png`, `B-emp902-after-insp-375.png`, `B-emp901-decide-before-1280.png`, `B-emp901-review-sheet-1280.png`, `B-dealer-cmp1-qr-375.png`, `B-emp904-jobs-p1-1280.png`, `B-emp904-assigned-1280.png`, `B-emp907-assigned-pickups-375.png`, `B-emp907-pickup-confirmed-375.png`, `B-emp905-jobs-p1-375.png`, `B-emp905-triage-375.png`, `B-emp906-triage-confirmed-375.png`, `B-emp909-credit-form-375.png`, `B-emp909-closed-375.png`, `B-dealer-cmp1-closed-375.png`, `B-emp901-service-approved-1280.png`, `B-emp908-service-done-375.png`
- **Track C:** `C-login-375.png`, `C-emp901-home-375.png`, `C-emp902-home-375.png`, `C-EMP-903-home-375.png`, `C-EMP-904-home-375.png`, `C-emp902-cat-vesla-1280.png`, `C2-account-rendered-375.png`, `C-account-1280.png`, `C-account-pw-modal-375.png`, `C-account-pass-front-1280.png`, `C-account-pass-back-1280.png`, `C-account-qr-sheet-1280.png`, `C2-public-upper-I-front-375.png`, `C2-public-upper-I-back-375.png`, `C3-emp901-card-scans-1280.png`, `C3-present-cat-mrp-1280.png`, `C3-present-cat-nomrp-1280.png`, `C3-present-prod-mrp-1280.png`, `C3-present-lb-mrp-1280.png`, `C3-present-lb-nomrp-1280.png`, `C3-kiosk-1280.png`, `C3-after-lock-375.png`
