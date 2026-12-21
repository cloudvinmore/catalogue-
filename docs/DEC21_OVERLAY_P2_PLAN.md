# Dec 21 · Batch 2: one floating overlay system + remaining P2 polish

Planning document (Opus). Builder: Sonnet, in **3 runs** (Run 1 = Phases 1–2, Run 2 = Phases 3–5, Run 3 = Phases 6–8).
Sources: `docs/qa/audit-overlay-ui.md`, `audit-antigravity.md`, `audit-part2.md`, `audit-all-complaints-live.md`, checked against the code at `c82a3a5` on 2026-12-21.

## Guardrails (every phase)

- **Cloud-first only.** Never start `dev:local`, `local:reset`, `local:smoke` or any PGlite process. Preview with `npm run dev` (Cloud) only if a visual check is needed.
- **Zero SQL migrations, zero new npm dependencies.** Nothing in `supabase/` changes; `npm run cloud:sql` is not needed.
- **Never edit** `docs/qa/*`, real staff / product data, manifest `id` / `start_url` / `scope`, or icons.
- **Design tokens only** (`DESIGN.md`, Gallery Alabaster): `surface`, `line`, `scrim`, `primary`, `danger`… no hex, no `bg-ink` for actions. Motion through the existing CSS (`.modal-dialog`, `.sheet-dialog`) or `m.*` + `AnimatePresence` inside the existing `LazyMotion strict` (never `motion.*`). Animate transform / opacity only.
- **Every control ≥ 44px**, zero horizontal overflow at **375×812, 768×1024, 1280×800**, `prefers-reduced-motion` respected (the CSS already drops transforms for both dialog classes; keep it that way).
- **No price, customer or code may reach a new payload.** These are presentation changes only: no server action, RPC or select changes, except where a phase says so explicitly (none does).
- After **each phase**: `npm run typecheck` and `npm run lint`. After Phases 5 and 8 also `npm run build`.

## What the audit found already fixed (skip)

| QA item | Where it was fixed |
| --- | --- |
| `PricingReview` "Without GST" labels (part2 P1-2) | Already gone from `pricing-review.tsx` |
| Discount cap, OOS on order lines, price author, credit-note amount, card RPC `profile_id` (part2 P0-1/P0-2, P1-4/12/13/14) | Migration 054 |
| `changePassword` without `mustChangePassword` (part2 P0-3) | `mayReplaceTemporaryPassword` (2026-12-19) |
| Shortlist leaking across customers (part2 P1-8) | `scopeShortlistToVisit` (2026-12-19) |
| Compare page fake defaults / showroom guard (part2 P1-7/P1-11) | Earlier QA fix pass |
| Credit note heading + CN number for Accounts (antigravity P1-3) | Complaints/Ops Phases A–F (live audit confirms "Credit note recorded") |
| `/admin/products` filter retention, A–Z rail | `3a3ff5f`, `432b8f2` |
| `FloatingDialog` `busy` guard and the `e.target === e.currentTarget` close guard | Already in `floating-dialog.tsx` (do not re-add) |
| `/customers/new` mobile keypad | Has `inputMode="tel"` already; only `type="tel"` is missing (cosmetic, kept in Phase 7) |
| Salesperson approval switch double-tap | The `Switch` is already `disabled={pending}`; the extra `if (pending) return` is belt-and-braces only |

## Surprises and edge cases found while auditing (read before building)

1. **Size scale conflict.** The overlay audit proposed default `sm = max-w-md`; the brief says `md = max-w-md` is the default. **Use the brief**: `sm` `max-w-sm`, `md` (default) `max-w-md`, `lg` `max-w-xl`, `studio` `max-w-3xl`. `own-password-form.tsx` keeps exactly today's width.
2. **`studio` (48rem) is too narrow for `ProductPhotoEditor`** (72rem today on desktop). Do **not** wrap the product photo studio in `FloatingDialog`: it owns its `<dialog>` lifecycle (mounted = open, `showModal` in an effect, a multi-file queue, `leaving` ref). Restyle its own `<dialog>` classes instead (Phase 2.1). `studio` is used by `PortraitCropper` only (44rem today ≈ 48rem).
3. **`ProductPhotoEditor` Escape ignores `busy`.** `busy` lives in `Studio`; the dialog's `onCancel` calls `onCancel()` mid-export. Lift it (Phase 2.1).
4. **`PortraitCropper`'s footer lives inside `CropperBody`** (which owns `busy`, `ready`, `confirm`). A `footer` slot sits outside `children`, so state must be lifted (Phase 2.2). Keep the `shown` lingering-file logic: the dialog still needs content for its exit.
5. **Footer buttons outside `<form>`.** Most converted dialogs wrap their fields in a `<form>`. A pinned `footer` renders outside it, so the submit button needs the HTML `form={formId}` attribute (`useId()`), not an `onClick` that re-implements submit. Enter-to-submit keeps working inside the form.
6. **A `<dialog>` rendered inside a parent `<form>` is still inside that form.** `AddColour` sits inside `MediaForm`'s `<form>`: its dialog must not add a nested `<form>` (React nesting warning, broken submit) and must keep the existing Enter interception, or Enter in the colour name submits `Save photos`. Check every conversion for an ancestor `<form>` (the audit found only `AddColour`; `PricingReview`'s Send Back sits after its `</form>`).
7. **Hiding the top-bar Pending on phones breaks a `:has()` rule.** `top-bar.tsx` hides the phone-order icon with `:has(>[data-pending]):has(>[data-complaints])` below 520px. A Pending link hidden by CSS still matches `[data-pending]`, so the phone icon would vanish for no reason. Change the selector (Phase 7.2).
8. **`/customers` date box says "Today" for every view except week / range.** Not only during a search: `All` and `Incomplete` also print the "Today" eyebrow and today's long date (`customers/page.tsx:132`). Fix all three (Phase 7.3).
9. **Ops job pages carry no dealer phone.** `getOpsTask` has none; only `ops_my_assigned_pickups()` returns `dealer_phone`. With zero SQL, the WhatsApp button goes on `AssignedPickups` only.
10. **`ticketLabel()` is a plain string** also used by notifications, the voucher PDF and WhatsApp text. Do not put `\u00A0` / non-breaking hyphens in it (search and copy break); wrap the UI renders instead (Phase 7.3).
11. **Two doc rules change on purpose** and must be rewritten in `CLAUDE.md`: "The dealer account keeps the open card (`modal` off)" (Phase 6.3 flips it) and "Everyone with a list … also has the top-bar Pending button" (phones lose the duplicate in Phase 7.2).
12. **Centred dialogs and phone keyboards.** iOS does not shrink `dvh` for the keyboard. With the body as the only scroller and the header / footer pinned, a focused field can sit under the keyboard in a tall dialog. Mitigation in Phase 1: the body scrolls a focused field into view (`focusin` → `scrollIntoView({ block: 'nearest' })`). Password dialogs (1 field) are fine either way; check `EditCustomer` and `InviteSheet` at 375px with the keyboard.
13. **Nested dialogs.** `PortraitCropper` opens over `StaffMediaSheet` / `NewRequestSheet` / `/team` Add staff. Both become `.modal-dialog`; Escape closes only the top one (native), the close guard already ignores bubbled `close` events. Keep the cropper element **outside** the parent's `<form>` (existing rule).
14. **Scroll lock for `.sheet-dialog`** also covers `LegalReader` (dealer agreement), which is wanted. The lightbox keeps its own `body.style.overflow`; no conflict.

---

## Run 1

### Phase 1 · Shared overlay foundation (+ three one-liners)

**Files:** `src/app/globals.css`, `src/components/floating-dialog.tsx`, `src/components/sheet.tsx`, `src/components/global-search.tsx`, `src/components/ui/switch.tsx`, `src/components/staff/credential.tsx`.

1. **`globals.css`**
   - In `@theme inline` next to `--shadow-float` (line ~213), add `--shadow-modal` mixed from `--shadow-tint` only (never `--ink`):
     `inset 0 1px 0 var(--highlight), 0 2px 4px color-mix(in srgb, var(--shadow-tint) 10%, transparent), 0 12px 28px -10px color-mix(in srgb, var(--shadow-tint) 22%, transparent), 0 32px 64px -24px color-mix(in srgb, var(--shadow-tint) 38%, transparent)`. Confirm the `shadow-modal` utility is generated.
   - `.sheet-dialog::backdrop` and `.modal-dialog::backdrop`: one rule body, `color-mix(in srgb, var(--scrim) 50%, transparent)` + `blur(6px)` (`-webkit-` too). Only the backdrop's opacity animates (unchanged).
   - Scroll lock: `html:has(.modal-dialog[open]), html:has(.sheet-dialog[open]) { overflow: hidden; }`.
   - Update the two comment blocks (45% / 4px → 50% / 6px).
2. **`floating-dialog.tsx`** (backwards compatible; `own-password-form.tsx` must render identically except shadow / backdrop):
   - `size?: 'sm' | 'md' | 'lg' | 'studio'` (default `'md'`): `sm` `max-w-sm`, `md` `max-w-md`, `lg` `max-w-xl`, `studio` `max-w-3xl`. All keep `w-[calc(100%-2rem)]`; `studio` uses `w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)]` and `max-h-[calc(100dvh-1.25rem)] sm:max-h-[calc(100dvh-2rem)]` so it floats with a visible margin on a 375px phone.
   - Layout: the `<dialog>` becomes `flex flex-col overflow-hidden` (no scroll on the dialog itself). Inner: **header** `shrink-0 px-5 pt-5 sm:px-6 sm:pt-6` (title, note, 44px ×), **body** `min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-6 sm:pb-6` (gap-4), optional **footer** `shrink-0 border-t border-line bg-surface px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6`. With no footer the body keeps its bottom padding (today's look).
   - `footer?: React.ReactNode`, `closeOnBackdrop?: boolean` (default `true`; when false only the backdrop click is ignored, Escape and × still work unless `busy`), `focusSelector?: string | null` (`null` = no field is focused, so no phone keyboard: focus the title `h2` with `tabIndex={-1}` instead, so `showModal` does not land on the ×), `bodyClassName?: string` (studios need `p-0`).
   - Export `DialogActions` (same file): `flex flex-col-reverse gap-2 sm:flex-row sm:justify-end` with `[&>*]:max-sm:w-full`, so every footer is "primary on top on phones, right-aligned from sm" per `DESIGN.md`.
   - Exit timer: only start the 200ms `leaving` timer when `open` goes true → false (track the previous value in a ref), not on first mount closed.
   - Body `onFocus` (capture) → `scrollIntoView({ block: 'nearest' })` on the focused field (surprise 12).
   - `shadow-float` → `shadow-modal`.
3. **`sheet.tsx`** (the 6 kept drawers): same three-part layout (header `shrink-0 border-b border-line/60 px-5 py-4`, body `min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4`, optional `footer` like the dialog's), `busy?: boolean` (adds `onCancel` with `preventDefault` + `if (!busy) onClose()`, refuses backdrop and ×), `shadow-modal`, `rounded-t-gallery lg:rounded-gallery`. Without a footer the body keeps `pb-[calc(1.25rem+env(safe-area-inset-bottom))]`. Keep `focusField` and `closeOnBackdrop`.
4. **Bonus bug #1** `global-search.tsx:115`: drop `lg:left-64`.
5. **`Switch`** (`ui/switch.tsx`): interactive off = `border-line-strong bg-tint` (a crisp ring on white); disabled = `disabled:border-dashed disabled:border-line disabled:bg-soft disabled:opacity-60 disabled:[&>span]:shadow-none`, so a locked switch reads flatter than an off one. Check AA of the off border on `surface` and the on state in all three palettes. No API change.
6. **Credential copy** (`credential.tsx:257`): "Status is verified live at scan time." → "Status is checked live at scan time."

**Verify:** staff `/account` Change password looks the same apart from the deeper shadow / blur; the Shortlist sheet header stays pinned while its list scrolls; page behind any open Sheet no longer scrolls (375, 1280); global search panel spans full width at 1280; `/account` switches (Notifications off vs Emergency disabled) read differently. `typecheck` + `lint`.

### Phase 2 · Media studios and staff-media overlays

**Files:** `src/components/products/product-photo-editor.tsx`, `src/components/staff/portrait-cropper.tsx`, `src/app/(internal)/admin/staff-media/staff-media-sheet.tsx`, `dealer-logos.tsx`, `new-request-sheet.tsx`, `src/app/(internal)/admin/products/variant-images.tsx` (one line).

1. **`ProductPhotoEditor`** (keep its own `<dialog>`, surprise 2):
   - Classes below 1024px: `inset-0 m-auto h-[calc(100dvh-1.25rem)] w-[calc(100vw-1.25rem)] rounded-panel border border-line shadow-modal` (a floating card with the dimmed, blurred form visible around it). From `lg`: today's size, `lg:rounded-gallery`. Remove `backdrop:bg-scrim/60` so it uses the unified backdrop. Keep `overflow-hidden`, `bg-surface`.
   - Header: drop `pt-[max(0.5rem,env(safe-area-inset-top))]` (the card no longer touches the notch).
   - `busy`: `Studio` reports it (`onBusyChange`) into a ref in `ProductPhotoEditor`; `onCancel` on the `<dialog>` refuses while busy (Escape mid-export).
   - Phones: stage `min-h-[10rem] sm:min-h-[14rem]`, tools `h-[35dvh] sm:h-[38dvh]` so header + stage + tools + footer fit 375×667.
   - `replacing`: header sub-line adds "Replaces in the form · Save to keep it"; `variant-images.tsx` after a successful replace calls the existing `showFlash('Photo updated. Tap Save to keep it.')` (both are copy only; no change to upload paths, `onUploaded` or the orphan clean-up).
2. **`PortraitCropper`** → `FloatingDialog size="studio" closeOnBackdrop={false} focusSelector={null} busy={busy} bodyClassName=…`:
   - Lift `busy`, `ready`, `errored` and a `confirm` handle out of `CropperBody` (a `useRef<{ confirm(): void }>` + `onState({ ready, busy, errored })`), and render Cancel + "Use this photo" in `footer` via `DialogActions`. Delete the sticky negative-margin div.
   - Stage mat: `bg-tint` → `bg-scrim` (white portraits keep their edge; the dashed ring and thirds are already light-over-dark). Container queries (`@container`, `@xl:`) keep working inside the dialog body.
   - The `Sheet` prop docs (`closeOnBackdrop` comment) stay valid for the kept sheets.
3. **`StaffMediaSheet`** → `FloatingDialog size="lg" focusSelector={null} busy={saving}`; footer = Cancel + `Save changes` (queue mode: `Confirm & Next` + `Confirm & Save`) with the error line just above the buttons. Card preview and `Download card PDF` stay in the body below the fields. Submit through `form={formId}`.
4. **`DealerLogos`** sheet → `FloatingDialog size="md" focusSelector={null} busy={busy}`, footer Cancel + Save. (Logo framing studio: out of scope.)
5. **`NewRequestSheet`** → `FloatingDialog size="lg" focusSelector={null} busy={sending}`, footer Cancel + `Send to manager`.

**Verify:** at 375×812 the product studio shows a margin of blurred page on all four sides and `Apply & Upload` without scrolling; Escape during "Working…" does nothing; the portrait cropper opened from Staff media floats above the staff dialog, a drag ending on the backdrop keeps the crop, `Use this photo` is pinned; Save in all three staff-media dialogs is visible without scrolling at 375 and 1280. Re-run nothing in `check-photo-edit.ts` (no maths change). `typecheck` + `lint`.

---

## Run 2

### Phase 3 · Product edit page: one save bar, no native confirm

**Files:** `src/app/(internal)/admin/products/update-request.tsx`, `product-form.tsx`, `media-form.tsx`, `availability-card.tsx`, `src/app/(internal)/pending/products/[id]/pricing-review.tsx`, `src/app/(internal)/pending/decision-panel.tsx`.

1. **Bonus bug #3, `UpdateRequest`**: keep the compact card + "Request price / detail update" trigger; `RequestForm` renders inside `FloatingDialog size="lg" busy={sending} focusSelector={null}`. Its `ActionBar` goes: Send for Manager Approval + Cancel move to `footer` (`form={formId}`), the error line above them. `FormProvider` stays around the body; the footer needs only `sending`. Closing with unsent edits: Cancel just closes (today's behaviour). Result: `MediaForm`'s `ActionBar` is the page's only sticky bar.
2. **Delete product** (`product-form.tsx:267`): replace `confirm(...)` with `FloatingDialog size="sm" focusSelector={null} busy={deleting}`: note "Its colours and photos go too. This cannot be undone.", footer Cancel + destructive `Delete product` (`variant="destructive"` or `danger` tokens). The last `window.confirm` in `src/`.
3. **`AddColour`** (`media-form.tsx`): a "+ Add colour" button opens `FloatingDialog size="sm"`; fields in the body, `Add this colour` in the footer as `type="button"` with `onClick` (surprise 6: no inner `<form>`; keep the Enter interception on the inputs so Enter adds the colour and never submits `Save photos`).
4. **`AvailabilityCard`**: turning Out of stock off opens `FloatingDialog size="sm"` ("Availability now" radios, footer Cancel + `Put back in stock`); cancelling leaves the switch on Out of stock. `AVAILABILITY_EVENT` dispatch is unchanged.
5. **`PricingReview` Send Back** and **`DecisionPanel`** Send Back / Reject notes: the note prompt moves into `FloatingDialog size="sm"` (footer: Cancel + `Send back to Graphics` / `Send back` / `Reject`). `Edit before approving` stays inline (cut line below).

**Verify:** `/admin/products/[id]` as a media-only user: open the request dialog, scroll, only one sticky bar exists on the page; delete dialog at 375 and 1280; add a colour with Enter (no photo save fires). `typecheck` + `lint`.

### Phase 4 · Sheet → FloatingDialog: confirmations and password prompts (10)

Mapping rule: `focusField={false}` → `focusSelector={null}`; `focusField` default → keep `'input'`; any `pending` / `busy` state → `busy`; primary action in `footer` via `DialogActions` when the body would otherwise scroll on 375×667.

| File | Size | Footer | Notes |
| --- | --- | --- | --- |
| `customers/quick-start-button.tsx:38` | sm | Cancel + Start new session | `busy={pending}` |
| `complaints/[id]/working-panels.tsx:361` (approve / do not approve) | sm | Cancel + confirm | the Assessment dialog there is already a FloatingDialog |
| `admin/employees/employees-view.tsx:809` Reset device | sm | Cancel + Reset device | keep the passkey checkbox in the body |
| `team/team-view.tsx:415` Reset device | sm | same | twin of the row above |
| `components/visit-lock.tsx:66` End active visit | sm | Cancel + End visit | |
| `components/shell-menu.tsx:197` Present confirm | sm | Cancel + Start presenting | the menu popover closes first |
| `components/dealer/price-toggle.tsx:73` Show prices | sm | Cancel + Show prices | focuses the password box |
| `components/exit-present.tsx:63` Exit Present mode | sm | Cancel + Exit | Present mode allows only these screens: no new link |
| `components/end-visit-sheet.tsx:80` Close session | md | Schedule follow-up & close + Close without follow-up | lookbook share stays in the body |
| `components/handover-sheet.tsx:49` Handover | md | step 2 only: Cancel + Hand over | colleague list scrolls in the body |

**Verify:** each dialog at 375 / 768 / 1280; Escape refused while saving; password dialogs keep the limiter wording. `typecheck` + `lint`.

### Phase 5 · Sheet → FloatingDialog: forms and one-time reveals (13) + the 6 kept drawers

| File | Size | Footer |
| --- | --- | --- |
| `admin/dealers/dealers-view.tsx:319` Assigned salesperson | sm | Cancel + Save |
| `dealers-view.tsx:333` Approve dealer (`ApproveForm`) | md | Cancel + Approve dealer (`form=`) |
| `dealers-view.tsx:348` Prices | sm | Cancel + Save |
| `dealers-view.tsx:362` Re-install code | sm | none (one-time reveal; Copy / WhatsApp in the body) |
| `pending/dealer-queue.tsx:102` Approve dealer | md | shares `ApproveForm`: build its footer once |
| `pending/own-dealer-queue.tsx:63` Approve (MRP only) | sm | Cancel + Approve (MRP only) |
| `admin/employees/retired-staff.tsx:74` Activate as Team | md | Cancel + Activate |
| `pending/staff-requests.tsx:83` New staff request | lg | Reject request + Approve & create |
| `customers/[id]/edit-customer.tsx:103` Edit details | md | Cancel + Save details |
| `components/dealer/invite-sheet.tsx:122` Invite dealer | md | Cancel + Create invite; none once issued |
| `components/product-qr-print.tsx:89` Print QR | md | label / page count + Download QR sheet |
| `dealer/team/team-view.tsx:74` Invite person | sm | Cancel + Send invite; none once issued |
| `dealer/team/team-view.tsx:77` New phone code | sm | none (one-time reveal) |

Invite sheet copy (antigravity P2-13) lands here: once issued the note reads "Share the link and code separately."; `issued-invite.tsx:32` link `break-all` → `[overflow-wrap:anywhere] text-[13px]` (the code at line 25 keeps `break-all`).

**Kept drawers** (upgraded `Sheet`):
- `shortlist.tsx`: Make quotation / Compare / Lookbook PDF / Clear move into `footer`.
- `shortlist-quote.tsx`: QuickAdd's `Save and make quotation` into `footer` (`form=`) while QuickAdd is shown.
- `staff/card-scans-sheet.tsx`: `SCAN_FILTERS` `'All'` label → "All events" (keep the stored value `'All'` or rename the type consistently, incl. `openSheet('All')` at line 386); the background fetch gets an `alive` flag / `AbortController`, ignored after unmount or close.
- `admin/dealers/screenshot-inspector.tsx`: `Actual size` / `Close` into `footer`.
- `trace-ref.tsx`, `phone-order-sheet.tsx`: no code change beyond what Phase 1 gives them.

**Verify:** 27 conversions done (`rg "<Sheet\b" src` lists exactly the 6 kept files); dealer approve from `/admin/dealers` and `/pending`; issued invite at 375 (no mid-word break). `typecheck` + `lint` + **`build`**.

---

## Run 3

### Phase 6 · High-impact inline forms + dealer account / team parity

**Cut line.** Converted: `CreateEmployee` (`/admin/employees`), `AddMember` (`/team`, only when the team has people), plus the Phase 3 product-page prompts. **Kept inline on purpose:** the `EmployeeItem` / `Member` `<Expand>` editors (13+ switches, card preview, device controls and a nested cropper: a separate, larger job with high regression risk on permission switches; revisit as its own task), `CompleteProfileForm`, `FollowupScheduler`, `DecisionPanel`'s "Edit before approving", ops task forms (they are the page's one job), settings forms, single-field rows (`/account` mobile number), every simple switch.

1. **`CreateEmployee`** → `FloatingDialog size="lg" busy`; footer Cancel + Create account. "Add staff to X's team" opens it with the manager preset and **no longer calls `window.scrollTo({ top: 0 })`** (`employees-view.tsx:325`), so the list keeps its place. A nested `PortraitCropper` (if used there) stays outside the form.
2. **`AddMember`** (`team-view.tsx:158`): with `team.length > 0` it opens in `FloatingDialog size="lg"` (footer Cancel + Add staff); with an empty team it stays open on the page as today's first-run flow.
3. **`/dealer/account`**: `<OwnPasswordForm … modal />` (line 83). `Sign out` becomes an outline pill matching `InstallAppButton` (44px).
4. **`/dealer/team`**: when `staff.length === 0` and no open invites, an empty-state card (existing `EmptyState` component): what a team login can do (browse, cart, complaints; prices only as INDFURN allows) and the Invite person button if a seat is free, else "Ask INDFURN for more team logins" pointing at the existing `Seats` form. `PricingForm`: after a successful save show "Saved" (`role="status"`, fades after 2.5s, reset when the value changes).

**Verify:** add staff from a manager card mid-list at 375 and 1280 (no jump); dealer account and team at 375. `typecheck` + `lint`.

### Phase 7 · Remaining P2 UI, state feedback and copy

1. **`/ops`** (`ops/page.tsx:162`): render `<PushOptIn>` only when `queues.length > 0`.
2. **Badges and top bar** (`count-badge.tsx`, `pending-count.tsx`, `top-bar.tsx`):
   - `CountBadge`: `99+` gets `px-1.5 text-[10px]`; in `PendingButton` move the floating badge to `-top-0.5 -right-1` so it clears the icon and the viewport edge.
   - Phones (`< 640px`): when the dock already has Pending (everyone with `pendingButton` except `ownOnly`), the top-bar Pending link is `max-sm:hidden`. Tablet and desktop unchanged. Mark it `data-pending-dock` and change the phone-order rule to `:has(>[data-pending]:not([data-pending-dock]))` for `< 520px` (surprise 7). Re-measure 375 / 520 / 560 / 768 / 1280 for every queue combination (owner, sales + complaints, Graphics, `ownOnly` salesperson).
3. **Copy and wrapping**
   - `qr-scanner.tsx:34`: the camera-off body takes the scanner `mode` (or a `portal` prop): `'qr'` / dealer → "scan product and box stickers instantly", `'id'` keeps "stickers and ID cards". Pass it from `/dealer/scan`.
   - `customers/new/onboarding-form.tsx`: `type="tel"` on mobile and WhatsApp inputs; the Business / firm hint follows the segment (`isB2B` → "Shown on quotations and the Dealer Portal", else today's line).
   - `complaints/new/register-form.tsx`: form wrapper `pb-24 lg:pb-12` so `Register complaint` clears the dock at 1280×800.
   - Ticket numbers: a small `TicketNo` (`components/complaints/ticket-no.tsx`, `<span className="whitespace-nowrap">{ticketLabel(t)}</span>`) used where the UI renders a ticket (dealer complaint page, staff complaint page, `/pickup/[token]`, `complaint-list.tsx`, ops pages, `assigned-pickups.tsx`, `pickup-qr.tsx`). Strings for PDFs, alerts and WhatsApp untouched.
   - `agreement-record.tsx:10` and the dealer activate / terms / account lines: `\u00A0IST`, and `\u00A0·\u00A0` before the DL code.
   - `/complaints` "Today" label alignment at 375 (inline with the count, not its own right-aligned line).
   - `dealer-card.tsx:54`: `Ref {card.ref}` → `Ref · {card.ref}` (every other surface already has the dot).
   - `/login` footer (`login/page.tsx:63`): "dealer portal" becomes a quiet underlined link to `/dealer/login`. **Never `/owner/login`.**
   - `orders/[id]/order-actions.tsx:98`: no GSTIN + `INTER_STATE` → "No GSTIN on file, switched to IGST by hand." (no em dash); no GSTIN + intra → today's line.
   - `customers/page.tsx:132`: eyebrow + big line per view: search with `all` → "Search results" / "Across all customers"; `all` → "All customers"; `incomplete` → "Incomplete profiles"; today / week / range unchanged (surprise 8).
   - `qr-studio.tsx:305`: the `Label format` field spans the row (`sm:col-span-2` or `min-w-[18rem]`) so "A4 sheet · 24 labels (70 × 37 mm)" is not clipped at 1280; check 375.
   - `/admin/dealers` header (`page.tsx:58-59` + `dealers-view.tsx:113`): at `< 640px` `Invite dealer` full width on top, `Trace ref code` + `Inspect screenshot` as a 2-column row under it (both ≥ 44px); unchanged from `sm`.
   - Pill rails (`brand-switcher.tsx`, dealer status pills in `dealers-view.tsx`): a `scroll-fade-x` utility in `globals.css`: `mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent)` only while the rail overflows (set `data-overflow` from a `ResizeObserver`, or CSS scroll-driven `animation-timeline: scroll(self inline)` to drop the fade at the end with the static mask as fallback). Keep focus rings unclipped (`py-1`). Gliding `layoutId` pills unaffected.
4. **Ops**
   - `ops/jobs/[id]/page.tsx:111`: drop the `driver_name|vehicle_no` key on `AssignForm` (it remounts and wipes "Saved."); sync from props with the "adjust state on prop change" pattern inside `task-panels.tsx` only while the form is not dirty.
   - `assigned-pickups.tsx`: a WhatsApp button beside Call (`whatsappHref` from `lib/customer-shared.ts`, same outline style, 44px, two-column row). Fixed text only, no ticket token. Ops job pages get nothing (no phone in that payload, surprise 9).
5. **`/admin/settings`**: `role="status"` on the `settings-form.tsx:103` message; `if (pending) return;` in `salesperson-approval-card.tsx`; in `dealer-complaints-card.tsx` the pilot list gets `opacity-60` + a line "Every dealer has complaints while this is on" when `gate.enabled` (checkboxes stay usable so the list is kept for later).

**Verify:** the full list above at 375 / 768 / 1280. `typecheck` + `lint`.

### Phase 8 · Docs and final verification

1. **`CLAUDE.md`**: "Auto-Kiosk after 10 min idle" → "5 min"; `FloatingDialog` props (`size`, `footer`, `closeOnBackdrop`, `focusSelector`, `DialogActions`) and "Sheet = the 6 tall drawers"; dealer account now `modal`; top-bar Pending hidden on phones when the dock has it; `PortraitCropper` is a `FloatingDialog` (fix the "cropper's `Sheet` is a second native `<dialog>`" sentence); unified backdrop `scrim 50% + blur(6px)`, `shadow-modal`.
2. **`DESIGN.md`**: Floating dialog line 261 (sizes, pinned header / footer, 50% + 6px, `shadow-modal`), line 253 (product studio floats on phones too), line 254 (staff photos open a dialog), line 260 / 274 / 341 (sheets), the `Switch` off vs disabled look, `scroll-fade-x`.
3. **`docs/TASKS.md`**: one `- [x]` block for Batch 2 listing the phases.
4. `npm run typecheck`, `npm run lint`, `npm run build`.
5. Visual pass at **375×812, 768×1024, 1280×800** (Cloud `npm run dev`, Sevak QA accounts only): every converted dialog opens, floats, pins its action, refuses Escape while busy, returns focus to its opener; no horizontal scroll; reduced motion (DevTools emulation) shows fades only.

## Out of scope (noted, not planned)

- P1 items from `audit-part2.md` that need SQL or server logic (GST adapter caching, TOCTOU customers, banner RMW race, `decideDealer` atomicity, `router.refresh()` after dealer mutations, bulk `planUpdate` collisions). `router.refresh()` on `/admin/dealers` is client-only and cheap: worth its own small task.
- Dealer `PhotoField` crop, dealer logo framing studio, `EmployeeItem` / `Member` editors in dialogs, quick-capture as an overlay, Home caller panel overlay, iOS install guide as a dialog.
- Hero banner text crops and brochure specks in product photos (media work, not code).
