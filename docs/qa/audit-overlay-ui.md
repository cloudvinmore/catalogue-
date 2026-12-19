# App-Wide Overlay & Floating-Layer UI Audit

> **Mode:** Strict audit-only discovery. Zero files in `src/`, `supabase/`, `public/`, or `scripts/` were modified. No DB or real data touched.
> **Scope:** All **63** Next.js App Router pages (`src/app/**/page.tsx`), **1** existing `FloatingDialog`, **33** `<Sheet>` call sites, **4** other native `<dialog>` elements, all `fixed inset-*` layers, `<Expand>` accordions, `<details>` disclosures, inline forms, and media upload/edit studios.
> **Reference Standard:** `FloatingDialog` (`src/components/floating-dialog.tsx`) + `.modal-dialog` (`src/app/globals.css:965-1007`) — centered floating card at **every** viewport width, rounded-gallery (`28px`) border, `shadow-float` elevation, blurred dim backdrop (`scrim` + blur), crisp 220ms pop-in / 160ms exit, locked background scroll, and unmistakable separation from the page underneath (plus always-visible sticky `Save / Apply` footer where relevant).

---

## 1. Executive Summary & Quick-Win Count

| Category | Count | How It Upgrades |
| --- | ---: | --- |
| Total routes audited (`page.tsx`) | **63** | All internal, admin, ops, pending, dealer, public ID, kiosk, and sign-in routes scanned |
| Already using `FloatingDialog` (reference) | **1** | Staff `/account` Change password (`src/components/own-password-form.tsx:158`) |
| Shared design-system primitives to upgrade | **3** | `globals.css` (`.sheet-dialog` / `.modal-dialog` / `--shadow-modal`), `floating-dialog.tsx`, `sheet.tsx` |
| **Immediate global lift via shared CSS/component upgrade** | **35+ overlays** | Every `<Sheet>` (33), `ProductPhotoEditor` (1), `LegalReader` (1), and `FloatingDialog` (1) instantly gain unified blur, deeper modal shadow, scroll lock, pinned header, and optional sticky `footer` slot |
| Media studios & uploaders needing overlay/sticky-Save polish | **7** | `ProductPhotoEditor`, `PortraitCropper`, `StaffMediaSheet`, `DealerLogos`, `NewRequestSheet`, `PhotoField`, `BannerManager` (plus `VariantImages` / `UpdateRequest` interplay on product edit pages) |
| Existing `<Sheet>` call sites → **Convert to `FloatingDialog`** | **27** | Short forms, confirmations, password/price reveals, invites, device resets, approvals, handover, end visit, QR print, and all 4 staff media sheets + `PortraitCropper` |
| Existing `<Sheet>` call sites → **Keep as `Sheet` (Upgrade Depth + Sticky Footer)** | **6** | Long scrollable lists/drawers and wide forensic/search panels (`CardScansSheet`, `Shortlist`, `MakeQuotation`, `PhoneOrderSheet`, `TraceRefCode`, `ScreenshotInspector`) |
| Inline forms / `<Expand>` / native `confirm()` → **`FloatingDialog` candidates** | **12 high/medium + 6 optional** | Includes **1 remaining native `window.confirm()`**, **1-line `modal` prop flip** on `/dealer/account`, **competing double sticky `ActionBar`** on `/admin/products/[id]` media view, and heavy staff/team accordions |
| Full-page quick-action routes assessed | **6** | **Keep all primary heavy flows as full pages** (`/admin/products/new`, `/customers/new`, `/complaints/new`, `/dealer/complaints/new`); 1 optional quick-capture overlay; `/admin/products/draft` is already a pure redirect |
| **Bonus layout/CSS bugs caught during scan** | **3** | (1) `global-search.tsx:115` leftover `lg:left-64` from removed sidebar; (2) `globals.css:1005` missing scroll lock for `.sheet-dialog`; (3) `update-request.tsx:206` renders a **second competing sticky `ActionBar`** above `MediaForm`'s `ActionBar` |

---

## 2. Priority 1 — Media, Image Upload & Studio Overlays

> **Core finding:** Only `ProductPhotoEditor` has a pinned footer, and **zero** of the other media overlays pin their `Save / Upload / Confirm` button. On `375×812` mobile, `ProductPhotoEditor` covers `100dvh × 100dvw` flat (no floating margin/blur/shadow), while `PortraitCropper`, `StaffMediaSheet`, `DealerLogos`, and `NewRequestSheet` sit inside bottom `<Sheet>`s whose underlying page can still scroll (`globals.css:1005` only locks `html:has(.modal-dialog[open])`).

| Component / Route | Exact `file:line` | Current Appearance & Issues (`375×812` mobile & `1280×800` desktop) | Sticky `Save / Apply` Today? | Recommended Floating-Card + Sticky-Save Upgrade |
| --- | --- | --- | --- | --- |
| **`ProductPhotoEditor`** (`/admin/products/new`, `/admin/products/[id]`, `/pending/products/[id]`) | `src/components/products/product-photo-editor.tsx:89-102, 383-515` | Uses `.modal-dialog` (`blur(4px)`), **but** overrides `backdrop:bg-scrim/60` and sets `fixed inset-0 m-0 h-dvh w-dvw` below `1024px`. On **`375×812`**, it reads as a **flat full-screen page replacement** with zero margin, zero rounded corners, zero shadow, and zero visible dimmed/blurred product form behind it. On **`1280×800`**, it floats nicely (`752px` tall × `1152px` wide) but uses `lg:rounded-panel` (20px) instead of `FloatingDialog`'s `rounded-gallery` (28px). Also on `375×667`/browser-bar heights, `header (~60px) + stage min-h-[14rem] (224px) + tools 38dvh (253px) + 2-row footer (~116px) = 653px` hits the viewport ceiling. **`onCancel` (line 94) ignores `busy`** so Escape can abort mid-export. | **Yes** (`footer` line 496 pinned outside scrollable toolpanel) — good! | Wrap/align with `FloatingDialog` (`size="studio"`, `closeOnBackdrop={false}`, `busy={busy}`). **Mobile `375×812`:** give outer card `m-2.5 h-[calc(100dvh-1.25rem)] w-[calc(100vw-1.25rem)] rounded-panel border border-line shadow-modal` (or `rounded-gallery` on `lg+`) so the dimmed blurred page frames the studio on phones too! Drop stage `min-h-[14rem]` → `min-h-[10rem]` on `<640px` and make tools `h-[35dvh]` so `Apply & Upload` always breathes cleanly. Keep `bg-scrim` stage so white furniture stays sharp. |
| **`VariantImages`** (photo strip inside `ColourCard`) | `src/app/(internal)/admin/products/variant-images.tsx:257-275, 336` | Crop/Edit chip (`line 259`) opens `ProductPhotoEditor` with `replacing={true}` → button says **`Apply & replace`**, which uploads the edited file and swaps its slot in form state **without saving the product**. Users can think `Apply & replace` committed the change to the live product and leave without pressing the page's separate sticky `ActionBar` (`Save product` / `Save photos`). Also `editSaved` downloads the old image first (`opening` spinner on tiny 28px disc). | N/A (inline strip; relies on parent `ActionBar`) | After `finishEditing` swaps a photo (`variant-images.tsx:136`), trigger `showFlash('Photo updated — tap Save product to keep changes')` (or `Save photos`) and clarify subtitle in `ProductPhotoEditor` header when `replacing` ("Replaces in form · Save product to publish"). |
| **`PortraitCropper`** (`/admin/staff-media`, `/pending`, `/admin/employees`, `/team`) | `src/components/staff/portrait-cropper.tsx:55, 250-351` | Opens inside **`<Sheet>`** (`closeOnBackdrop={false}`, `lg:w-[44rem]`). On **`375×812`**, it renders as a **bottom sheet** (`max-h-[85dvh] rounded-t-panel`) docked flat to the bottom edge; when opened from inside `StaffMediaSheet` or `NewRequestSheet`, it **stacks a bottom sheet on top of a bottom sheet**! Its stage (`line 268`) uses `bg-tint` (light stone), so white-backdrop portraits fade into the frame edges (unlike `ProductPhotoEditor`'s `bg-scrim`). Sticky footer (`line 341`) relies on a brittle negative-margin hack (`-mx-5 -mb-[calc(1.25rem+env(safe-area-inset-bottom))]`) because `Sheet` has no `footer` slot. | **Yes (via hack)** — sticky div inside scrolling body | Convert to **`FloatingDialog`** (`size="studio"` or `"lg"`, `closeOnBackdrop={false}`, `busy={busy}`, `focusSelector={null}`) with a **real `footer` slot** (`Cancel` + `Use this photo`), zero negative margins. Consider `bg-scrim/90` (or subtle dark studio mat) behind the 4:5 frame so white portraits pop cleanly. Now unmistakable even when stacked above `StaffMediaSheet`. |
| **`StaffMediaSheet`** (`/admin/staff-media` & `/pending` missing-photo queue) | `src/app/(internal)/admin/staff-media/staff-media-sheet.tsx:37, 143-254` | Renders inside **`<Sheet>`** (`lg:w-[34rem]`). On **`375×812`**, portrait (`size-40`), 4 buttons, 5 form fields/switches, AND `CardPreview` + `Download card PDF` all sit inside one scrolling column. **`Save changes` / `Confirm & Save` / `Confirm & Next` sit way down at lines 211–237**, buried past all inputs! Even on **`1280×800`**, `CardPreview` below the Save button pushes total sheet height past `85dvh`, scrolling the header and Save button out of view. | **No** — must scroll past portrait + 5 fields | Convert to **`FloatingDialog`** (`size="lg"`, `focusSelector={null}`, `busy={saving}`) with pinned header and **pinned `footer`** holding `Save changes` (or `Confirm & Next` + `Confirm & Save` in Pending queue mode) + `Cancel`, plus `aria-disabled` / error summary right above the buttons so it is unmissable at both `375px` and `1280px`. |
| **`DealerLogos`** (`/admin/staff-media?tab=logos` & `/pending`) | `src/app/(internal)/admin/staff-media/dealer-logos.tsx:119-139, 184-225` | Renders inside **`<Sheet>`** (`lg:w-[30rem]`). **Two issues:** (1) `Save` button (`line 222`) sits at the very bottom below the `3:2` logo preview, buttons, City input, Address textarea (3 rows), and helper copy — requires scrolling on `375×812` (especially with soft keyboard open); (2) **zero framing/pad studio** — raw logos upload as-is with no trim/padding/backdrop choice, unlike product photos and staff portraits. | **No** — must scroll past logo + City + Address | Convert to **`FloatingDialog`** (`size="md"`, `focusSelector={null}`, `busy={busy}`) with pinned `footer` (`Cancel` + `Save`). Optional Phase 2 enhancement: let `ProductPhotoEditor` (or a lightweight `LogoFrameDialog`) offer optional transparent/white padding & crop before uploading logos. |
| **`NewRequestSheet`** (`/admin/staff-media` → "New staff request") | `src/app/(internal)/admin/staff-media/new-request-sheet.tsx:30-33, 92-181` | Very tall form (portrait `size-36` + 8 fields/pickers/switches) inside **`<Sheet>`** (`lg:w-[34rem]`). On **`375×812`** and **`1280×800`**, the user MUST scroll to the very bottom to reach **`Send to manager`** (`line 177`). Also stacks `PortraitCropper` `<Sheet>` on top of this `<Sheet>`. | **No** — buried below 8 fields | Convert to **`FloatingDialog`** (`size="lg"`, `focusSelector={null}`, `busy={sending}`) with pinned header and **pinned `footer`** (`Cancel` + `Send to manager`). |
| **`PhotoField`** (`/dealer/account` & `/dealer/team`) | `src/components/dealer/photo-field.tsx:13-84` | Inline avatar + immediate upload-on-pick with **no crop/preview overlay** (`uploadDealerPhoto` runs immediately at line 40). Users cannot frame faces for the round `DealerAvatar` or confirm before replacing. | N/A (auto-uploads on pick) | Wire `usePortraitCrop` → upgraded **`PortraitCropper`** (`FloatingDialog`) before `uploadDealerPhoto`, so dealers get a crisp floating preview + pinned `Use this photo` confirmation just like staff portraits. |
| **`BannerManager`** (`/admin/products/banners`) | `src/app/(internal)/admin/products/banners/banner-manager.tsx:325-454` & `banner-preview.tsx` | Dedicated full-page studio (correct — wide desktop/tablet/phone preview stages need room). Focal-point pin auto-saves after 450ms (`banner-preview.tsx:26,156`) with inline `Saved` status (`line 300`). Note: uploads commit immediately without a framing confirmation overlay, and wide preview can be tall on `375px`, though delete uses 2-tap inline confirmation. | Auto-save (focal pin) / immediate upload | **Keep full page.** Optional polish: add a lightweight confirmation status bar or reuse `FloatingDialog size="studio"` only if pre-upload cropping is ever requested (do NOT move the whole page into a modal). |

### Product Add / Edit Pages — Image Actions & Save Bar Conflicts

1. **Competing Double Sticky `ActionBar` (HIGH BUG):** On `/admin/products/[id]` for **media-only users** (`src/app/(internal)/admin/products/[id]/page.tsx:125-142`), `UpdateRequest` sits *above* `ProductQrCard` and `MediaForm`. When the user taps **`Request price / detail update`**, `src/app/(internal)/admin/products/update-request.tsx:206` renders `<ActionBar>` (`Send for Manager Approval` + `Cancel`, `sticky bottom-[5.75rem] z-30`), **while `MediaForm` below it (`media-form.tsx:198`) ALSO renders `<ActionBar>` (`Save photos` + `Cancel`, `sticky bottom-[5.75rem] z-30`)**. Two sticky bars collide/overlap on scroll and blur which button saves photos vs price requests! → **Fix:** Move `UpdateRequest`'s `RequestForm` into a `FloatingDialog` (`size="lg"` with pinned `footer`).
2. **Inline `AddColour` inside `<form>` (`media-form.tsx:278-363`):** Opens a `bg-tint/50` box right inside `MediaForm`'s `<form>` above the sticky `ActionBar` — easy to confuse `Add this colour` with `Save photos` (even has a special `onKeyDown` Enter hack because it cannot be a nested `<form>`!). → **Fix:** Move `AddColour` into a clean `FloatingDialog` (`size="sm"` with pinned `Add this colour` footer).
3. **`AvailabilityCard` inline radio expander (`availability-card.tsx:72-90`):** Switching a live product back from Out of stock opens an inline radio group inside the top card, pushing `ProductForm` down; `ProductForm` silently listens to `AVAILABILITY_EVENT` (`product-form.tsx:151`) while its own `Save product` bar stays visible below. → **Fix:** Show the "Availability now" picker inside a compact `FloatingDialog` (`size="sm"`).
4. **Native `window.confirm()` on Delete Product (`product-form.tsx:263`):** The **only** browser native `confirm()` dialog remaining in the entire codebase! Feels jarring compared to `FloatingDialog` and cannot show palette-matched destructive button/focus rules. → **Fix:** Replace with `FloatingDialog` (`size="sm"`, destructive `Delete product` button).
5. **Draft photo vs saved product clarity (`/admin/products/new`, `/admin/products/[id]`, `/pending/products/[id]`):** `ProductPhotoEditor`'s `Apply & Upload` / `Apply & replace` uploads blobs to Storage immediately (`variant-images.tsx:149,181`) while only updating form state until `ActionBar`'s `Save product` / `Save photos` runs. Add the one-line flash/helper note noted above so staff never close the tab thinking `Apply & replace` saved the product.
6. **`ProductForm` `ActionBar` (`action-bar.tsx:11`):** Keep as the page's single sticky footer (`z-30`, above the dock). Its bottom clearance (`bottom-[calc(5.75rem+env(safe-area-inset-bottom))] lg:bottom-28`) is clean once `UpdateRequest` stops competing with it.

---

## 3. Priority 2 — Inline Forms, `<Expand>` Accordions & Confirmations → `FloatingDialog` Candidates

Ranked by user impact, page clutter removed, and Save-button visibility improvement:

| Rank | Route | Role | File & Lines | Current Behavior | Why `FloatingDialog` Is Better & Size |
| ---: | --- | --- | --- | --- | --- |
| **1** | `/admin/products/[id]` (media-only) | Media / Digital Marketing | `src/app/(internal)/admin/products/update-request.tsx:37-215` | Replaces compact card inline with a full second multi-section form **with its own sticky `ActionBar`**, competing with `MediaForm`'s `ActionBar` below it. | Eliminates double sticky Save bars immediately; keeps photo editing and price/detail requests clearly separated. **`size="lg"` + sticky `footer`.** |
| **2** | `/admin/products/[id]` (full) | Owner / `manage_products` | `src/app/(internal)/admin/products/product-form.tsx:263` | Uses browser-native **`confirm('Delete this product…')`** — only one left in the entire app. | Palette-matched destructive modal with focus trap and clear cancel. **`size="sm"`.** |
| **3** | `/dealer/account` | Dealer owner & staff | `src/app/(dealer-app)/dealer/account/page.tsx:83` | Renders `OwnPasswordForm` **open inline** (3 password inputs dumped right on the page). Staff `/account` already uses `modal`! | **1-line win:** pass `modal` prop to `<OwnPasswordForm>` — instant parity with staff `/account`, dramatically cleaner dealer account page. **`FloatingDialog` (existing default `sm`).** |
| **4** | `/admin/employees` | Owner (`super_admin`) | `src/app/(internal)/admin/employees/employees-view.tsx:202-204, 323-326, 394-558` | `CreateEmployee` dumps a 3-column form card at the top of the page above filters & all teams; clicking "Add staff to X's team" even forces `window.scrollTo({ top: 0 })` (`line 325`), losing scroll position! | Keeps filter bar & team list anchored in place; pinned `Create account` + `Cancel` footer stays unmissable on `375px` & `1280px`. **`size="lg"` + sticky `footer`.** |
| **5** | `/admin/employees` | Owner (`super_admin`) | `src/app/(internal)/admin/employees/employees-view.tsx:660-760` | `<Expand open={open}>` opens an enormous inline panel inside the `<li>` containing 13+ permission switches, 10 detail fields, `Save details`, inline `New password` + `Set password`, `DeviceControls`, `CardSettings`, live `CardPreview`, and `Print this card`. Pushes all teams below off-screen. | Keep the row's quick `Active` switch inline; open the full editor (or tabbed/sectioned modal: Details / Features / Security / ID Card) in a centered **`FloatingDialog size="lg"` + sticky `Save details` footer** (with nested `Reset device` & `PortraitCropper` floating cleanly above it). |
| **6** | `/team` | Manager / Owner | `src/app/(internal)/team/team-view.tsx:120-131, 158-394` | `AddMember` pushes the whole team list down when toggled open (and mounts `PortraitCropper` inside). Note: when `team.length === 0`, leaving it open on-page as the empty-state flow is fine, or keep a clean button. | When `team.length > 0`, opening `Add staff` in **`FloatingDialog size="lg"` + sticky `footer`** keeps the team list calm and preserves scroll position. |
| **7** | `/team` | Manager / Owner | `src/app/(internal)/team/team-view.tsx:509-573` | `<Expand open={open}>` expands features, inline `New password` + `Reset`, `DeviceControls`, `CardSettings`, and full `CardPreview` inside each list row. | Same win as `/admin/employees`: compact row stays scannable, **`FloatingDialog size="lg"`** gives the editor room, clear close/save framing, and zero list jumping. |
| **8** | `/customers/[id]` | Sales / Manager / Owner | `src/app/(internal)/customers/[id]/complete-profile-form.tsx:148-270` | Clicking `Complete profile` expands a 7-field form (with GSTIN check + 2 visiting card photo uploaders) **inline inside the warning banner**, shoving Contact, GST, Follow-ups, and Visits far down the page. | Clicking `Complete profile` opens **`FloatingDialog size="lg"` + sticky `Save profile` footer**, matching `EditCustomer` (`edit-customer.tsx`) on the very same page! |
| **9** | `/admin/products/[id]` & `/pending/products/[id]` (media editor) | Media / Graphics | `src/app/(internal)/admin/products/media-form.tsx:278-363` | `AddColour` opens an inline `bg-tint/50` block inside the parent `<form>`, with its own `Add this colour` button right above the page's sticky `Save photos` bar (requires manual Enter key interception). | Eliminates nested-form confusion and accidental wrong-button taps. **`size="sm"` + sticky `footer`.** |
| **10** | `/pending/products/[id]` (`PENDING_PRICING`) | Owner / `manage_products` | `src/app/(internal)/pending/products/[id]/pricing-review.tsx:108-122` | `Send Back` reveals a textarea + buttons inline below the `Price` form (easy to miss on mobile). | Crisp focused modal asking "What needs changing?" with **`Send back to Graphics`** pinned. **`size="sm"`.** |
| **11** | `/admin/products/[id]` (full) | Owner / `manage_products` | `src/app/(internal)/admin/products/availability-card.tsx:72-90` | Turning `Out of stock` OFF reveals an inline radio group (`Availability now`) inside the card above `ProductForm`, shifting the page. | Compact picker dialog with **`Put back in stock`** + `Cancel`. **`size="sm"`.** |
| **12** | `/pending/products/[id]` & `/pending/requests/[id]` | Owner / `manage_products` | `src/app/(internal)/pending/decision-panel.tsx:141-172` (and `98-128`) | `Send Back for Changes` and `Reject` swap inline note fields inside the decision card; `Edit before approving` expands 5 price/detail inputs inline. | Move `Send Back` / `Reject` note prompt into **`FloatingDialog size="sm"`** (keeps `Approve & Publish` uncluttered; `Edit before approving` can stay inline or become `size="md"`). |

### Lower-Priority / Optional Inline Candidates

| Route | File & Lines | Current Pattern | Assessment |
| --- | --- | --- | --- |
| `/orders/[id]` | `src/app/(internal)/orders/[id]/order-actions.tsx:151-164` | `Create quotation` (B2B) replaces the button inline with `B2B_QUOTE_REMINDER` text + second click. | **Optional → `FloatingDialog size="sm"`** — feels much more deliberate and unmistakable than swapping text inside the card. |
| `/admin/devices` | `src/app/(internal)/admin/devices/devices-view.tsx:127-161` | Inline `Add tablet` input + one-time 8-char pairing code banner rendered below the form. | **Optional → `FloatingDialog size="sm"`** for the **one-time pairing code reveal** (so it matches `IssuedInvitePanel` and can't be missed off-screen). |
| `/customers/[id]` | `src/components/followup-scheduler.tsx:57-119` | Full `FollowupScheduler` form sits always open above the follow-up list. | **Optional → `FloatingDialog size="sm"`** behind `+ Schedule follow-up` button — keeps existing open reminders front-and-center on the profile. |
| `/` (Home) | `src/components/home-customer-bar.tsx:99-103` | `Another customer` expands `CallerPanel` inline inside the active customer bar, pushing the entire Home hero down. | **Optional → open `PhoneOrderSheet` / `FloatingDialog size="md"`** — preserves Home hero layout cleanly. |
| `/account`, `/dealer/account`, doors | `src/components/install-app-button.tsx:131-155` | iOS `Add to Home Screen` guide renders as an inline `m.div` with `shadow-float` that shifts elements below it down. | **Optional → `FloatingDialog size="sm"`** — it already uses `shadow-float` visually; making it a true floating dialog prevents layout shift. |
| `/account` | `src/app/(internal)/account/profile-card.tsx:105-119` | Single inline `Mobile number` input + `Save number` button. | **Optional / low** — acceptable inline (1 field), or quiet row → `FloatingDialog size="sm"` if strict symmetry with `Password` row is desired. |
| `/dealer/team` | `src/app/(dealer-app)/dealer/team/team-view.tsx:218-291` | Inline `PricingForm` on each member card (Save button only appears when dirty) + bottom `Seats` request form. | **Optional** — `PricingForm` is clean for 1–3 seats; `Need more team logins?` reads cleaner inside `FloatingDialog size="sm"`. |
| `/dealer/enquiry` | `src/components/dealer/enquiry-list.tsx:238-251` | `<details>` "Add a customer name or location" for Lookbook PDF. | **Keep `<details>`** (tiny 2-field optional disclosure right under the Download button). |
| `/ops/jobs/[id]`, `/ops/returns/[id]` | `task-panels.tsx:52-123`, `credit-form.tsx:28-46`, `triage-forms.tsx:37-78` | Single focused form card on a dedicated task page. | **Keep on-page** (it *is* the page's primary job). Optional: `VoucherButton` (`voucher-button.tsx:43-62`) can be a compact `Print handover voucher` button opening `FloatingDialog size="sm"` (Quantity input + download) on `/complaints/[id]`. |
| `/admin/settings` | `settings-form.tsx`, `discount-caps-form.tsx`, `return-sla-card.tsx` | Full settings forms. | **Keep on-page.** Optional polish: give `settings-form.tsx:99` a sticky `ActionBar` so `Save settings` is visible while editing Company/Bank/Terms cards. |

---

## 4. Priority 3 — Complete Inventory of All Existing `<Sheet>` Usages (33 Call Sites)

Every single `<Sheet>` call in `src/` has been inspected and classified.

### A. Convert → `FloatingDialog` (27 Call Sites)

| # | File & Line | Route(s) | Current Title / Purpose | Recommended Variant & Notes |
| ---: | --- | --- | --- | --- |
| 1 | `src/components/staff/portrait-cropper.tsx:55` | `/admin/staff-media`, `/pending`, `/admin/employees`, `/team` | `Adjust photo` (4:5 portrait cropper) | **`size="studio"`**, `closeOnBackdrop={false}`, `busy`, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Use this photo`). Replaces brittle negative-margin hack. |
| 2 | `src/app/(internal)/admin/staff-media/staff-media-sheet.tsx:37` | `/admin/staff-media`, `/pending` | `{person.full_name}` (photo + card details + PDF) | **`size="lg"`**, `busy={saving}`, `focusSelector={null}`, **sticky `footer`** (`Save changes` or `Confirm & Next` / `Confirm & Save`). |
| 3 | `src/app/(internal)/admin/staff-media/dealer-logos.tsx:119` | `/admin/staff-media?tab=logos`, `/pending` | `{firm.name}` (dealer logo + city + address) | **`size="md"`**, `busy={busy}`, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Save`). |
| 4 | `src/app/(internal)/admin/staff-media/new-request-sheet.tsx:30` | `/admin/staff-media` | `New staff request` (photo + 8 fields) | **`size="lg"`**, `busy={sending}`, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Send to manager`). |
| 5 | `src/app/(internal)/pending/staff-requests.tsx:83` | `/pending` | `{request.full_name}` (verify new staff + set password) | **`size="lg"`**, `busy={busy}`, `focusSelector={null}`, **sticky `footer`** (`Approve & Create` + `Reject request`). |
| 6 | `src/app/(internal)/customers/[id]/edit-customer.tsx:103` | `/customers/[id]` | `Edit details` (7 fields + addresses + salesperson) | **`size="md"`**, `busy={saving}`, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Save details`). |
| 7 | `src/app/(internal)/customers/quick-start-button.tsx:38` | `/customers` | `Start a new session?` (switch-customer confirm) | **`size="sm"`**, `busy={pending}`, `focusSelector={null}`, stacked/right-aligned actions. |
| 8 | `src/app/(internal)/complaints/[id]/working-panels.tsx:259` | `/complaints/[id]` | `Approve / Do not approve this complaint?` | **`size="sm"`**, `focusSelector={null}`, irreversible confirm feels far clearer centered over blurred backdrop. |
| 9 | `src/app/(internal)/admin/employees/employees-view.tsx:809` | `/admin/employees` | `Reset device` (confirm + passkey checkbox) | **`size="sm"`**, `focusSelector={null}`, matches `FloatingDialog` confirm pattern. |
| 10 | `src/app/(internal)/team/team-view.tsx:415` | `/team` | `Reset device` (confirm + passkey checkbox) | **`size="sm"`**, `focusSelector={null}`, identical twin of #9. |
| 11 | `src/app/(internal)/admin/employees/retired-staff.tsx:74` | `/admin/employees` (Retired tab) | `Activate as Team` (duty chips + optional temp password) | **`size="md"`**, `busy={pending}`, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Activate`). |
| 12 | `src/app/(internal)/admin/dealers/dealers-view.tsx:305` | `/admin/dealers` | `Assigned salesperson` (1 select) | **`size="sm"`**, `focusSelector={null}`, compact centered picker. |
| 13 | `src/app/(internal)/admin/dealers/dealers-view.tsx:318` | `/admin/dealers` | `Approve dealer` (brands, salesperson, price, seats) | **`size="md"`**, `focusSelector={null}`, **sticky `footer`** (`Cancel` + `Approve dealer`). |
| 14 | `src/app/(internal)/admin/dealers/dealers-view.tsx:332` | `/admin/dealers` | `Prices` (policy + optional markup %) | **`size="sm"`**, `focusSelector={null}`, 1–2 fields. |
| 15 | `src/app/(internal)/admin/dealers/dealers-view.tsx:345` | `/admin/dealers` | `Re-install code` (one-time code + link + WhatsApp) | **`size="sm"`**, `focusSelector={null}`, one-time reveal pops sharply! |
| 16 | `src/app/(internal)/pending/dealer-queue.tsx:88` | `/pending` (Dealers tab) | `Approve dealer` (reuses `ApproveForm`) | **`size="md"`**, `focusSelector={null}`, **sticky `footer`** (same component as #13). |
| 17 | `src/app/(internal)/pending/own-dealer-queue.tsx:63` | `/pending` (Dealers tab, sales) | `Approve dealer` (brands + locked MRP pill) | **`size="sm"`**, `focusSelector={null}`, **sticky `footer`** (`Approve (MRP only)`). |
| 18 | `src/app/(dealer-app)/dealer/team/team-view.tsx:74` | `/dealer/team` | `Invite person` (name + mobile → one-time code) | **`size="sm"`**, auto-focuses Name field. |
| 19 | `src/app/(dealer-app)/dealer/team/team-view.tsx:77` | `/dealer/team` | `New phone code` (one-time code reveal) | **`size="sm"`**, `focusSelector={null}`, unmistakable one-time secret card. |
| 20 | `src/components/dealer/invite-sheet.tsx:122` | `/admin/dealers`, `/customers/[id]` | `Invite dealer / Invite to Dealer Portal` (3–5 fields) | **`size="md"`**, `busy`, **sticky `footer`** (`Cancel` + `Create invite`). |
| 21 | `src/components/dealer/price-toggle.tsx:73` | `/dealer` (all dealer pages) | `Show prices` (1 password box) | **`size="sm"`**, `busy={busy}`, direct twin of staff Change password! |
| 22 | `src/components/exit-present.tsx:63` | Present mode top bar | `Exit Present mode` (1 password box) | **`size="sm"`**, `busy={busy}`, direct twin of staff Change password! |
| 23 | `src/components/shell-menu.tsx:197` | Internal top bar (`ShellMenu`) | `Lock Present mode to {pool}?` (2-button confirm) | **`size="sm"`**, `busy={busy}`, `focusSelector={null}`. |
| 24 | `src/components/end-visit-sheet.tsx:80` | Active customer strip, Home, `/customers/[id]` | `Close session` (Lookbook WA + follow-up presets + note) | **`size="sm"`**, `busy={pending}`, `focusSelector={null}`, **sticky `footer`** (`Schedule follow-up & close` + `Close without follow-up`). |
| 25 | `src/components/visit-lock.tsx:66` | `/customers/[id]` (manager release) | `End active visit` (2-button confirm) | **`size="sm"`**, `busy={pending}`, `focusSelector={null}`. |
| 26 | `src/components/handover-sheet.tsx:49` | Active customer strip, `/customers/[id]` | `Handover customer` (colleague list → 2-button confirm) | **`size="sm"`** (or `"md"`), `focusSelector={null}`, scrollable colleague list with pinned footer on step 2. |
| 27 | `src/components/product-qr-print.tsx:89` | `/products/[id]`, `/orders/[id]`, `/catalogue` | `Print product QR / stickers` (format radios + item steppers) | **`size="md"`**, `busy={busy}`, `focusSelector={null}`, **sticky `footer`** showing label/page count + `Download / print QR sheet`! |

### B. Keep as `<Sheet>` — Upgrade Depth, Scroll Lock & Sticky Footer (6 Call Sites)

| # | File & Line | Route(s) | Current Title / Purpose | Why Keep as `Sheet` + Required Upgrade |
| ---: | --- | --- | --- | --- |
| 28 | `src/app/(internal)/admin/dealers/screenshot-inspector.tsx:21` | `/admin/dealers` | `Inspect screenshot` (wide forensic watermark canvas + sliders, `lg:w-[min(52rem,92vw)]`) | Needs maximum viewport width/height (`max-h-[92dvh]`) to inspect leaked screenshots. Upgrade `.sheet-dialog` blur/shadow + pin `Actual size` / `Close` footer bar so it never drops below `max-h-[52dvh]` canvas on `375px`. |
| 29 | `src/app/(internal)/admin/dealers/trace-ref.tsx:23` | `/admin/dealers` | `Trace ref code` (input + variable-height result card with thumbnails & `<dl>`) | Result list can show multiple matching products + full staff/dealer metadata. Keep as `Sheet` with upgraded backdrop blur, scroll lock, and pinned header (`Find login` stays near top above results). |
| 30 | `src/components/staff/card-scans-sheet.tsx:195` | `/admin/employees`, `/team` | `ID card scans` (stat tiles + filter pills + up to 120 chronological rows, `lg:w-[40rem]`) | Classic tall scrollable drawer. Keep as `Sheet` — pinned header (`ID card scans` + `×`) + upgraded blur/shadow + background scroll lock make scrolling 120 rows feel crisp and contained. |
| 31 | `src/components/shortlist.tsx:249` | All internal browsing routes | `Shortlist (N)` (up to 12 product rows + checkboxes + Compare / Lookbook PDF / Make quotation) | Tall mobile thumb drawer. Keep as `Sheet` — move the action block (`lines 289-308`: Make quotation, Compare, Lookbook PDF, Clear shortlist) into the new **`Sheet` sticky `footer` slot** so primary actions are always visible even with 12 shortlisted pieces! |
| 32 | `src/components/shortlist-quote.tsx:77` | Shortlist bar / sheet | `Who is the quote for?` (search list + nested switch into 4-field `QuickAdd`) | Fast showroom bottom sheet on phones (keeps search results under thumb). Benefits from upgraded blur/shadow + scroll lock + `Sheet` sticky `footer` (`Save and make quotation` in `QuickAdd`). |
| 33 | `src/components/phone-order-sheet.tsx:409` | Internal top bar (non-Home) | `Who's calling?` (live search + expandable `CallerCard` + recent orders) | High-frequency phone/expo lookup drawer. Keep as bottom `Sheet` on mobile (comfortable above keyboard), with upgraded backdrop blur, scroll lock, and pinned header. |

### C. Other Native `<dialog>` & Fixed/Floating Layers (Inventory Check)

| File & Line | Type | Current Behavior | Verdict |
| --- | --- | --- | --- |
| `src/components/own-password-form.tsx:158` | `FloatingDialog` | Staff `/account` Change password | **Reference standard** — unchanged! |
| `src/components/products/product-photo-editor.tsx:89` | Native `<dialog>` (`.modal-dialog`) | Product Photo Studio (covered in Priority 1) | **Upgrade to floating card on `<1024px` too + `busy` Escape guard.** |
| `src/components/dealer/legal-reader.tsx:28` | Native `<dialog>` (`.sheet-dialog`) | Partner Agreement full-height reader (right slide-over `lg:w-[48rem]`) | **Keep slide-over** — automatically inherits `.sheet-dialog` scroll-lock + backdrop blur/depth upgrade. |
| `src/components/my-card-sheet.tsx:27` | Native `<dialog>` (`bg-scrim`) | Full-screen dark contact QR card | **Keep full-screen** — camera scanning needs max contrast on `scrim`. |
| `src/components/product-lightbox.tsx:191` | Native `<dialog>` (`bg-scrim`) | Full-screen dark pinch/zoom photo viewer | **Keep full-screen** — optimal for furniture inspection. |
| `src/components/global-search.tsx:115` | `fixed` panel (`m.div`) | Top-bar slide-down product search | **Fix bug:** remove leftover `lg:left-64` (sidebar was removed; panel is clipped 256px on the left at `>=1024px`!). Optional: subtle dim scrim behind it. |
| `src/components/shell-menu.tsx:130` | `absolute` dropdown | Manage / More menu popover | **Keep anchored popover** (already `shadow-float`). |
| `src/components/idle-lock.tsx:104` | `fixed` top alert | 60s idle lock warning | **Keep alert banner** (intentional non-blocking countdown; or add subtle border-gold glow). |
| `src/components/idle-showcase.tsx:209` | `fixed inset-0 role="dialog"` | 5-min showroom screensaver | **Keep full-screen showcase.** |

---

## 5. Priority 4 — Quick-Action Full-Page Sub-Routes Assessment

| Route | File | Form Weight / Steps | Verdict | Rationale |
| --- | --- | --- | --- | --- |
| `/admin/products/new` | `src/app/(internal)/admin/products/new/page.tsx` (`product-form.tsx`, 545 lines) | Very heavy: core info, pricing, GST, dynamic colour array, multi-angle photo uploads + `ProductPhotoEditor`, specs, custom details, tags, draft keeper. | **Keep Full Page** | Too complex/long for a modal, needs `useFormDraft` + sticky `ActionBar`, and staff often add several products in a row (`Save & add another`). |
| `/admin/products/draft` | `src/app/(internal)/admin/products/draft/page.tsx` (6 lines) | Pure `redirect('/admin/products/new')`. | **Keep Redirect** | Legacy alias for old links/installed shortcuts; zero UI of its own. |
| `/customers/new` (full) | `src/app/(internal)/customers/new/page.tsx` (`onboarding-form.tsx`, 665 lines) | Heavy: duplicate lookup, segment picker, GSTIN live check + health card, addresses, salesperson, front/back visiting card camera capture, draft keeper. | **Keep Full Page** | Multi-section onboarding with live camera capture + GST check deserves a full scrollable page and safe back navigation. |
| `/customers/new?quick=1` (Quick capture) | Same file (`quick` mode: name, mobile, segment, optional firm) | **Light (4 fields)** — reachable from `CallerPanel` ("Quick capture (30 sec)") and `/customers`. | **Optional Overlay (`FloatingDialog size="sm"`)** | Keep `/customers/new?quick=1` as a bookmarkable URL, AND optionally open the exact same 4-field form inside a `FloatingDialog` when triggered from `/customers` or `CallerPanel` so staff never lose their list scroll position! (`shortlist-quote.tsx:166` already proved this 4-field `QuickAdd` fits cleanly in a dialog.) |
| `/complaints/new` | `src/app/(internal)/complaints/new/page.tsx` (`register-form.tsx`, 239 lines) | Medium-heavy: firm selector, product search, description, voice recorder, up to 3 compressed photos. | **Keep Full Page** | Voice recording + photo attachments + product lookup work best on a dedicated distraction-free page with sticky Submit bar. |
| `/dealer/complaints/new` | `src/app/(dealer-app)/dealer/complaints/new/page.tsx` (`complaint-form.tsx`, 268 lines) | Medium-heavy: 3 numbered cards (Product, Issue + voice note, Photos) + sticky Submit bar. | **Keep Full Page** | Matches `DESIGN.md:274` mobile-first 3-card flow; avoids cramped photo/voice controls inside a dialog. |
| `/admin/products/import`, `/admin/products/banners`, `/admin/qr-studio`, `/catalogue/lookbook`, `/catalogue/compare`, `/scan` | Respective `page.tsx` files | Multi-hundred-row Excel preview, multi-breakpoint hero framer, batch PDF studio, side-by-side compare, live camera scanner. | **Keep Full Page** | All require wide canvases, camera access, or full-page printing/export flows. |

---

## 6. Shared Design System Upgrade Plan (Global Polish — Zero New Dependencies)

One small upgrade to **3 shared files** automatically elevates **35+ overlays** across the app with zero SQL and zero new packages:

### 1. `src/app/globals.css` — Unified Backdrop, Depth Token & Scroll Lock
- Add a deeper palette-matched modal elevation token inside `@theme inline` (next to `--shadow-float` at line 213):
  ```css
  --shadow-modal:
    inset 0 1px 0 var(--highlight),
    0 2px 4px color-mix(in srgb, var(--shadow-tint) 10%, transparent),
    0 12px 28px -10px color-mix(in srgb, var(--shadow-tint) 22%, transparent),
    0 32px 64px -24px color-mix(in srgb, var(--shadow-tint) 38%, transparent);
  ```
- Unify **both** `.sheet-dialog::backdrop` (`line 930`) and `.modal-dialog::backdrop` (`line 986`) on `color-mix(in srgb, var(--scrim) 50%, transparent)` + `backdrop-filter: blur(6px)` (matching the unmistakable separation users love on `FloatingDialog`, while slightly richer than 45%/4px).
- **Add missing scroll lock for `.sheet-dialog`** (`line 1005`):
  ```css
  html:has(.modal-dialog[open]),
  html:has(.sheet-dialog[open]) {
    overflow: hidden;
  }
  ```
  (Note: `product-lightbox.tsx:123` uses inline `body.style.overflow`, while `Sheet` previously had NO scroll lock at all.)

### 2. `src/components/floating-dialog.tsx` — Flexible Sizes, Pinned Header & Sticky `footer`
Extend props (keeping full backwards compatibility with `own-password-form.tsx`):
- `size?: 'sm' | 'md' | 'lg' | 'studio'` (default `'sm'` = `max-w-md` `28rem`; `'md'` = `max-w-lg` `32rem`; `'lg'` = `max-w-2xl` `42rem`; `'studio'` = `w-[calc(100%-1.25rem)] max-w-[72rem] h-[min(50rem,calc(100dvh-2rem))]` so `ProductPhotoEditor` & `PortraitCropper` float visibly on **`375px` phones too**!).
- `footer?: React.ReactNode` — rendered as a `shrink-0 border-t border-line bg-surface px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6`. Switch `<dialog>` inner layout to `flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden` with:
  - **`header` (`shrink-0`)**: serif title, optional note, 44px `×` (always visible, never scrolls away).
  - **`body` (`min-h-0 flex-1 overflow-y-auto overscroll-contain`)**: form fields/controls.
  - **`footer` (`shrink-0`, optional)**: `Save / Apply / Upload` ALWAYS pinned on `375×812` & `1280×800`!
- `closeOnBackdrop?: boolean` (default `true`; pass `false` for drag/crop editors like `PortraitCropper` and `ProductPhotoEditor`).
- `focusSelector?: string | null` (default `'input'`; pass `null` to stop mobile keyboards popping up over photo/confirm dialogs).
- Add `e.target === e.currentTarget` guard inside `onClose` (line 67 already has `open` check — keep tight for nested dialogs like `PortraitCropper` inside `StaffMediaSheet`!).
- Guard `useEffect` exit timer so `leaving` only flips `true` when transitioning `true → false` (avoids an unnecessary 200ms timer on closed mount).
- Upgrade shadow class `shadow-float` → `shadow-modal`.

### 3. `src/components/sheet.tsx` — Pinned Header, Optional Sticky `footer`, `busy` Guard & Depth
For the 6 remaining tall drawers (`CardScansSheet`, `Shortlist`, `MakeQuotation`, `PhoneOrderSheet`, `TraceRefCode`, `ScreenshotInspector`):
- Switch inner layout to `flex max-h-[85dvh] flex-col overflow-hidden` (`p-0`), with:
  - **`header` (`shrink-0 border-b border-line/60 px-5 py-4`)** — title + note + 44px `×` stay pinned while scrolling 120 scan rows or 12 shortlist items.
  - **`body` (`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4`)**.
  - **optional `footer` (`shrink-0 border-t border-line bg-surface px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]`)** — instantly solves `Shortlist` actions & `ScreenshotInspector` toolbar!
- Add `busy?: boolean` + `onCancel` Escape guard (matching `FloatingDialog`).
- Upgrade `shadow-float` → `shadow-modal`.
- Add subtle `border-line` ring + `rounded-t-gallery` on mobile (`lg:rounded-gallery`) so kept sheets feel unmistakably part of the same elevated family as `FloatingDialog`.

### 4. Also Update `DESIGN.md` During Implementation
Keep `DESIGN.md` (`lines 136-138, 242-243, 250, 330`) in sync with `--shadow-modal`, `FloatingDialog` sizes/sticky `footer`, and unified `scrim 50% + blur(6px)` backdrop.

---

## 7. Recommended 2-Batch Implementation Roadmap

Zero SQL migrations. Zero new npm dependencies. Safe to verify with `npm run typecheck`, `npm run lint`, and visual checks at `375×812`, `768×1024`, and `1280×800`.

### Batch 1 — Shared Depth + Media Studios + Critical Fixes (Highest Impact)
1. **Design system foundation:** `globals.css` (`--shadow-modal`, unified `scrim/50 + blur(6px)` backdrop, scroll-lock for `.sheet-dialog`), `floating-dialog.tsx` (`size`, `footer`, `closeOnBackdrop`, `focusSelector | null`, `busy`, `e.target === e.currentTarget`), `sheet.tsx` (pinned header, `footer`, `busy`, `shadow-modal`).
2. **Bug fixes spotted in audit:**
   - Remove leftover `lg:left-64` in `global-search.tsx:115`.
   - Pass `modal` prop to `OwnPasswordForm` on `/dealer/account` (`page.tsx:83`).
   - Replace native `confirm()` in `product-form.tsx:263` with `FloatingDialog size="sm"`.
   - Move `UpdateRequest` (`update-request.tsx`) into `FloatingDialog size="lg"` + pinned `footer` (eliminates competing double sticky `ActionBar`!).
3. **All Priority 1 Media Studios:**
   - `ProductPhotoEditor` (`floating margin + rounded-gallery + shadow-modal` on `<1024px` too, `busy` Escape guard, compact stage `min-h-[10rem]` on phones) + `VariantImages` post-replace flash note.
   - `PortraitCropper` → `FloatingDialog size="studio"` with real `footer` slot & dark mat stage (drop negative-margin hack).
   - `StaffMediaSheet`, `DealerLogos`, `NewRequestSheet` → `FloatingDialog` with **pinned `Save / Send` footers**.
   - Wire `usePortraitCrop` into dealer `PhotoField` (optional quick add in Batch 1 or 2).
4. **High-impact inline conversions:** `AddColour` (`media-form.tsx`), `AvailabilityCard` (`availability-card.tsx`), `PricingReview` Send Back (`pricing-review.tsx`), `CompleteProfileForm` (`complete-profile-form.tsx`), `CreateEmployee` (`employees-view.tsx`), `AddMember` (`team-view.tsx`, when `team.length > 0`).
5. **High-impact `<Sheet>` upgrades:** `StaffRequests`, `EditCustomer`, `QuickStartButton`, `DecisionPanel` (complaint confirm), `PriceToggle`, `ExitPresent`, `PresentConfirm`, `EndVisitSheet`, `ProductQrPrint`; plus pin `Shortlist` sheet footer.

### Batch 2 — Remaining Secondary Conversions & Polish
1. **Remaining `<Sheet>` → `FloatingDialog` conversions:** `DeviceControls` (`/admin/employees` + `/team`), `RetiredStaff`, `DealersView` (4 sheets), `DealerQueue`, `OwnDealerQueue`, `Dealer Team` (2 sheets), `InviteSheet`, `EndActiveVisitButton`, `HandoverSheet`.
2. **Heavy accordion / optional inline polish:** `EmployeeItem` & `Member` `<Expand>` panels → `FloatingDialog size="lg"` (keeping row Active switch inline), `DecisionPanel` (`pending/decision-panel.tsx`) Send Back/Reject modal, `DraftActions` B2B reminder modal, `DevicesView` one-time pairing code modal, `InstallAppButton` iOS guide modal, `FollowupScheduler` modal trigger, `HomeCustomerBar` search overlay trigger.
3. **Optional DX/UX polish:** Optional lightweight crop/pad dialog for `DealerLogos`, sticky `ActionBar` on `admin/settings/settings-form.tsx`, optional `FloatingDialog` trigger for `/customers/new?quick=1` from `/customers` list.
4. **Docs sync:** Update `DESIGN.md` overlay & shadow specs and tick checks after Playwright/manual checks at `375px`, `768px`, `1024px`, and `1280px`.
