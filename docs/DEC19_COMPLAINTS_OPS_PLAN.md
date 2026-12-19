# Complaints, dealer and Team workflow upgrade (plan, 2026-12-19)

Written by the planning session (Opus). It changes no app code. A Sonnet session builds it **one phase at a time**, in order, and runs the gate at the end of each phase.

## Ground rules (every phase)

- Cloud only: never `dev:local`, `local:reset`, `local:smoke` or PGlite. Run with `npm run dev`.
- **No SQL migration, no new npm dependency.** `motion/react` is already installed (use `m.*` and `AnimatePresence` inside the existing `LazyMotion strict` provider, never `motion.*`).
- **Price-free stays price-free.** Nothing new on `/ops/*` or any dealer screen may select or carry `dp_price`, `mrp_price`, `gst_rate`, `price_delta`, `approved_cost` or `estimated_cost`. Run `assertPriceFree` on every new ops payload.
- `DESIGN.md` tokens only (Gallery Alabaster on staff, Team and dealer shells), radius tokens, 44px touch targets, no horizontal overflow at 375 / 768 / 1280.
- Never touch `docs/qa/*`, staff or product data, or the Cloud database.
- Do not commit. At the end list the files changed.

## What I checked before writing this

| Question | Answer | What it means for the build |
|---|---|---|
| Does `ops_list_tasks` return finished jobs? | Only with `p_id`. With `p_id = null` it returns `status = 'OPEN'` only (054, line ~628). | The Completed view cannot come from the list call. |
| Can a Team person read `complaint_tasks` directly? | Yes. `complaint_tasks_select` (002) allows `session_ok` + internal + `has_ops_duty(duty)` or approver. The table holds no amount. | Read done task ids from the table, then each row's text through `getOpsTask(id)` (which uses `ops_list_tasks(p_id)` and returns any status). No SQL. |
| Return history? | `ops_list_returns` returns the last 20 confirmed (`history`, `confirmed_at`). | Receiving / warehouse "Done" comes from `history`. |
| Is `listCatalogue` price-free for `ops_staff`? | Yes: `isPriceBlocked` gives `viewer.priced = false`, so it reads `products_public` with `CARD_COLS` only and sets no `price`. | Reuse it for the Team Home strip. |
| Does `ProductCard` carry anything the Team must not have? | It renders `ShortlistToggle` (the shortlist is closed to `ops_staff`). | Add a `shortlist?: boolean` prop (default true) and pass false. |
| Where is `PasskeyPrompt` mounted? | Only `src/app/(internal)/layout.tsx:118`. The dealer shell does not mount it. | Remove that one mount. |
| Dealer Complaints entry today | The dock's fifth tab shows Complaints only for `dealer_staff`; the layout only asks `dealerComplaintsOpen()` for them. A firm owner reaches complaints only from Home. | The top-bar icon fixes the owner's gap. |

---

## Phase A: quick wins (items 1 and 8)

**Read first**: `customers/new/onboarding-form.tsx`, `components/passkey-prompt.tsx`, `(internal)/layout.tsx`.

1. **Default salesperson** (`onboarding-form.tsx:75`): `useState(() => (executives.some((x) => x.id === userId) ? userId : ''))`. Nothing else changes: the select stays editable and `updateCustomerDetails` / the create action still re-check the pick against `listSalesExecutives`. Also check the quick-capture path in the same file uses the same state.
2. **Passkey prompt**: remove the `<PasskeyPrompt userId={profile.id} />` line and its import from `(internal)/layout.tsx`. Delete `components/passkey-prompt.tsx` only if `grep` finds no other import; leave `PasskeyManager` on `/account` untouched. Any `localStorage` key the prompt wrote is simply no longer read (no clean-up needed).

Gate: typecheck, lint.

---

## Phase B: fast complaint photos + real-step ticker (item 3)

**Read first**: `lib/images/compress.ts`, `components/complaints/photo-picker.tsx`, `lib/complaints/upload.ts`, `dealer/complaints/new/complaint-form.tsx`, `complaints/[id]/working-panels.tsx` (`InspectionForm`), the staff `/complaints/new` form (find it with `grep -rn sales_register_complaint src/app`).

### B1. `compressComplaintPhoto(file)` in `src/lib/images/compress.ts`
- `createImageBitmap(file, { imageOrientation: 'from-image' })` (fall back to the call without options if it throws), scale so the long edge is at most **1080**, draw once on a `<canvas>` (`OffscreenCanvas` + `convertToBlob` when present, else a DOM canvas + `toBlob`), `imageSmoothingQuality = 'high'`, encode `image/webp` at **0.74**. `bitmap.close()` in `finally`.
- If the result is not `image/webp` (Safari before 17 encodes PNG instead) or is over 900 KB, or `createImageBitmap` fails (HEIC on some browsers): fall back to the existing `compressToWebp(file, { maxDimension: 1080, targetMB: 0.25 })`. The bucket limit is 1 MB; keep the 900 KB guard.
- No watermark (complaint evidence is not catalogue media).
- Export it; leave `compressToWebp` unchanged (product photos and banners still use it).

### B2. `PhotoPicker`
- Use `compressComplaintPhoto` and compress the picked files with `Promise.all` (at most 3), keeping order. One failure = the existing "That photo could not be read" message, the good ones still added.
- The `max` prop and the 3-slot grid are unchanged.

### B3. Parallel uploads
- Dealer `complaint-form.tsx` `submit`: start the voice note and all photos together with `Promise.all`; each settles into `uploaded` as it finishes (so a failure still removes everything that landed). Use `Promise.allSettled`, then if any failed: remove every fulfilled path and show the first error. Same in `InspectionForm.save` and the staff register form.

### B4. `SubmitTicker` (`src/components/complaints/submit-ticker.tsx`, new, client)
- Props: `steps: string[]` (labels in order), `index: number`, `done?: boolean`. Renders a slim progress bar (`h-1 rounded-full bg-tint`, fill `bg-primary`, width = `(index + 1) / steps.length`, animated with `scaleX` from the left, `origin-left`, 320ms `EASE_ARCH`) and under it one line of text in a fixed-height `overflow-hidden` box (`h-5`) where `AnimatePresence mode="wait" initial={false}` swaps an `m.span key={label}`: enter `y: '100%' → 0, opacity 0 → 1`, exit `y: 0 → '-100%', opacity → 0`, 200ms. Under reduced motion `MotionConfig reducedMotion="user"` already drops the `y`; the fade stays.
- `role="status"` + `aria-live="polite"` on the wrapper so a screen reader hears each step once.
- Each step is set by real code just before the await it names (no timers, no fake steps). Upload progress counts finished uploads: keep a counter incremented in each upload's `.then`, and set the label `Uploading evidence (n/N)…`.
- Dealer register steps: `Optimising photos…` (only if a compression is still running when Submit is tapped; normally photos are already compressed at pick time, so skip this label then) → `Uploading evidence (n/N)…` (voice + photos, skipped when none) → `Registering ticket…` (the `submitComplaint` call) → `Notifying INDFURN team…` is **not** a separate await (alerts run in `after()` on the server), so do not show it as a step. Show `Sent` with a check for the moment before `router.push`.
- Assessment steps: `Uploading assessment photos (n/N)…` → `Saving assessment…` → `Sent`.
- Replace the existing `step` string in `complaint-form.tsx` with this component. The submit button stays disabled while `pending`.

Gate: typecheck, lint. In the browser (DevTools Slow 4G): three phone photos from pick to "Sent" in a few seconds; the ticker never shows a step out of order; a forced offline submit removes uploaded files and shows the error.

---

## Phase C: staff complaint page (items 2 and 4)

**Read first**: `complaints/[id]/page.tsx`, `working-panels.tsx`, `internal-cards.tsx`, `components/complaints/complaint-details.tsx`, `components/floating-dialog.tsx`, `components/motion/*`, `lib/complaints/shared.ts` (`hasVoucher`, labels).

### C1. "I'm on it" gate
- `REGISTERED`: the Assessment card holds only a short line ("Tell the office you have this ticket. The assessment form opens next.") and `AcknowledgeButton`. **No `InspectionForm` rendered.**
- After `acknowledgeComplaint` succeeds the page refreshes into `AWAITING_INSPECTION`.
- `AWAITING_INSPECTION`: the card shows "With <inspector name or you>" and a **Submit assessment** button that opens `InspectionForm` inside `FloatingDialog` (title "Assessment", `busy={pending}` so Escape / backdrop cannot drop a half-uploaded form). The dialog's body scrolls; put the submit button in a sticky footer inside the dialog (`sticky bottom-0 bg-surface pt-3 border-t border-line`). Keep `FloatingDialog`'s own max width; at 375px it must not overflow (the photo grid is 3 columns at `gap-2`, which fits).
- To open the dialog straight after acknowledging, `AcknowledgeButton` can push `?assess=1` and the page passes `defaultOpen` to the dialog wrapper; strip it with `replaceState` once opened. Optional: only if it stays simple.
- `InspectionForm` needs no change except accepting `onDone` (close the dialog before `router.refresh()`).

### C2. Collapsible cards on phones
- New client `CollapsibleCard` (`src/components/complaints/collapsible-card.tsx`): a `<details>`-like section built on a `button aria-expanded aria-controls` header (44px+), summary line(s) always visible, body inside `AnimatePresence` + `m.div` (height auto, opacity, 220ms). Prop `defaultOpen`. Below `md` it starts closed; from `md` it starts open (read `matchMedia('(min-width: 768px)')` in a `useLayoutEffect`-safe way: render open on the server, close on mount only below md, so desktop never flashes). Keep the server-rendered children inside it (the card stays a Server Component that passes children).
- Summaries (server-built strings, passed as props):
  - Reported by the dealer: item name, first line of the description (cut at ~80 chars, CSS `line-clamp-1`), `N photos · voice note`, `complaintStamp(created_at)`.
  - Assessment report: recommendation label, priority, `inspector_name`, stamp, photo count. **The estimated cost stays inside the body only**, never in the summary.
  - Office record: decision label, who decided and when, open task count ("2 team tasks open").
- A "Now with" line under the page header (all statuses): REGISTERED → "Waiting for the firm's salesperson", AWAITING_INSPECTION → inspector name, INSPECTED → "Office approval", APPROVED → the open OWNER task duties (`PERMISSION_LABEL[duty].label`, from `c.tasks`), CLOSED / REJECTED → nothing. Build it in one pure helper `nowWith(c)` in `lib/complaints/shared.ts` (no React) so the dealer page can reuse the duty-free parts.
- `InternalCard` keeps its "Internal only · Hidden from dealer" pill inside the collapsible header.

### C3. Waiting-on strip before closing
- When `approver && !c.closable && !['CLOSED', 'REJECTED'].includes(c.status) && c.status !== 'INSPECTED'`: a `tint` strip with a `Clock` icon above where `CloseButton` would be: "Waiting on <Service team / Dispatch / Receiving / Warehouse / Accounts> to finish <task label> before this ticket can be closed." One sentence per open OWNER task (from `c.tasks` where `role === 'OWNER' && status === 'OPEN'`). Reuse `TASK_LABEL` (move it from `internal-cards.tsx` into `lib/complaints/shared.ts` or export it). Duty names: `PERMISSION_LABEL`.
- If no OWNER task is open but `closable` is still false (should not happen), say "Waiting on the Team before this ticket can be closed."

### C4. Voucher
- Show `VoucherButton` only when `approver && hasVoucher(...)` (as today) **and** an open or done task of kind `PICKUP`, `REPLACEMENT_DELIVERY` or `SPARE_DELIVERY` exists (a physical handover with the dealer). Render it as `variant="outline" size="sm"` in a quiet row ("Handover voucher"), after the cards, never above them. RECEIVE / TRIAGE screens (`/ops/returns/*`) keep no voucher. Do not change the route's own check (`canPrintVoucher` + `get_complaint_voucher_data`).

### C5. Paid / FOC cost field (item 4, `DecisionPanel`)
- `needsCharge && chargeMode === 'PAID'`: under the Charge choice, `AnimatePresence initial={false}` + `m.div` (`height: 0 → 'auto'`, `opacity 0 → 1`, `y: -4 → 0`, 220ms, `overflow-hidden` on the animated box only) holding **"Charge to the dealer (₹)"**, required: `ask()` refuses an empty or invalid amount with "Enter the charge in rupees." It writes `approvedCost` (the same field the action already takes; no new key).
- `chargeMode` switched to `FOC`: clear `approvedCost` in the same handler, and `run()` sends `approvedCost: null` whenever `needsCharge && chargeMode !== 'PAID'`. Also clear it when the decision changes to one where `needsCharge` is false only if the previous value came from the Paid field (simplest: keep one `approvedCost` state and clear it on every decision or charge change that hides the Paid field).
- Inside the Internal block, the optional "Approved cost (₹)" field shows only when `!rejecting && !needsCharge` (Return, Replacement, Technical Guidance). For Repair / Spare it is the Paid field above or nothing.
- The confirm sheet adds ", Paid · ₹X" only for the office (it is staff-only). The dealer still sees FOC / Paid without an amount (unchanged server side).

Gate: typecheck, lint; browser at 375 / 768 / 1280: REGISTERED shows only the button; AWAITING opens the dialog; cards collapse on 375 and are open at 1280; Paid opens the field, FOC closes and empties it; a waiting strip appears on an APPROVED repair ticket.

---

## Phase D: dealer app (item 5)

**Read first**: `dealer/layout.tsx`, `dealer/page.tsx`, `dealer/complaints/[id]/page.tsx`, `components/complaints/status-timeline.tsx`, `resolution-card.tsx`, `pickup-qr.tsx`, `components/dealer/dock.tsx`, `components/count-badge.tsx`, `lib/dealer/features.ts`.

### D1. Top-bar Complaints icon (both dealer roles)
- `dealer/layout.tsx`: ask `dealerComplaintsOpen()` whenever `ready` (not only for `dealer_staff`). When open, read two cheap numbers with the dealer session, in the same `Promise.all`:
  - open tickets: `supabase.from('dealer_complaints').select('id', { count: 'exact', head: true }).not('status', 'in', '(CLOSED,REJECTED)')`;
  - attention: unread `user_notifications` of kind `COMPLAINT_DECIDED` / `COMPLAINT_ASSIGNED` / `CREDIT_NOTE_DONE` (`count: 'exact', head: true`, `read_at is null`), plus whether `dealerPickupTokens()` has any token (it is already used by Home; it returns codes for this firm only and they are never rendered here, only `size`).
- New `DealerComplaintsButton` (server-renderable link, `components/dealer/complaints-button.tsx`): `Link href="/dealer/complaints"`, `size-11` round, `MessageSquareWarning` icon, `CountBadge` with the open count, `aria-label` "Complaints, N open[, update waiting]". When attention > 0 or a pickup QR waits: a `primary` ring with the `breathe` pulse (CSS, `motion-reduce:animate-none`). Active state (`aria-current`) needs the path, so make only the ring / active bit a tiny client leaf using `usePathname`.
- Header right cluster becomes `flex items-center gap-1`: Complaints button, then the avatar. Measure at 375: INDFURN wordmark + two 44px buttons fits (`h-14`, `px-4`).
- Keep the dock's Complaints tab for `dealer_staff` (one control per job: the dock is the tab, the top-bar icon carries the attention). If that reads as duplication in review, drop the dock tab, not the icon. **Decide in the build session by looking at 375px**; default: keep both, since a firm owner has no dock tab.
- `NotificationBridge` already refreshes on alerts, so the badge updates without polling.

### D2. Dealer Home
- Remove the big `complaintBanner` block and the `news` notification read from `dealer/page.tsx`. Keep a slim chip **only** when a pickup QR is waiting: one line, `min-h-11`, `rounded-full border border-primary/40 bg-surface px-4`, `QrCode` icon, "Ticket # 123 · Pickup QR ready", linking to that ticket, placed under the firm header (not above it). The unread decision is carried by the top-bar badge. Keep the Complaints tile count in `HomeActions` as is.

### D3. Dealer complaint detail
- **Current stage card** (`components/complaints/stage-card.tsx`, shared, server): under the header. Big line = what is happening, small line = what happens next. Text from one pure function `dealerStageText(c)` in `lib/complaints/shared.ts`, fixed sentences only (no staff names, no internal notes, no amounts, no service location):
  - REGISTERED: "Your complaint is with our sales team." / next: "They will contact you to assess it."
  - AWAITING_INSPECTION: "Our team is assessing the item." / "The office decides once the assessment is done."
  - INSPECTED: "Assessment done. Our office is choosing the best resolution." / "You will be told the decision here."
  - APPROVED: "Approved for <DECISION_LABEL>[ (<decisionTerms>)]." / by decision: pickup needed + token → "Show the pickup QR below when our team arrives."; else "Our team will coordinate with you."
  - PICKED_UP: "Collected by our team." (+ "Received at warehouse" when `received_at`) / "We will close the ticket once it is resolved."
  - REJECTED: "Not approved." + the dealer message if any / nothing next.
  - CLOSED: "Resolved and closed." (+ credit note no. when present).
- **Stepper** (`status-timeline.tsx`), kept as one component for staff and dealer:
  - Replace the per-segment lines with one track behind the dots: `bg-line-strong` rail + `bg-primary` fill whose `scaleX` = reached index / 4, animated with `m.span` (`initial={false}`, 420ms `EASE_ARCH`; so a page opened later shows it full, a live refresh animates it).
  - Done dot: filled `primary` with `Check`; current: `surface` with a `primary` border and a soft pulse ring (`animate-[breathe_2.4s_ease-in-out_infinite]`, `motion-reduce:animate-none`; add the `breathe` keyframes to globals.css next to the others if missing); upcoming: hairline; rejected: `danger`.
  - Labels: below 420px show only the current stage's label under the track plus "Step 3 of 5"; from 420px show all five labels at `text-xs` with `whitespace-nowrap` and no `hyphens-auto` / negative tracking. Every label stays in the DOM for screen readers (`sr-only` on the hidden ones).
- Order of cards: header, Stage card, Stepper, Pickup QR (when waiting), Resolution card, Return pickup, then **Submitted details** as `CollapsibleCard` (closed on phones; summary: item, photo count, voice note, date).
- Staff page uses the same new stepper (no other change there).

Gate: typecheck, lint; browser at 375 / 768 / 1280 as a dealer owner and a dealer team login (complaints open for the firm): icon + badge in the header, Home without the banner, chip only with a waiting QR, stage card wording per status, no label wraps or hyphenates at 375.

---

## Phase E: Team app Home and Jobs (items 6 and 7)

**Read first**: `(internal)/ops/page.tsx`, `ops/jobs/page.tsx`, `lib/ops/tasks.ts`, `lib/ops/returns.ts`, `lib/ops/triage.ts`, `lib/ops/queues.ts`, `components/home-hero.tsx`, `(internal)/(home)/recent-strip.tsx`, `components/product-card.tsx`, `lib/catalogue.ts` (`getViewer`, `listCatalogue`, `getHeroBannerSlides`), `lib/ist-date.ts`.

### E1. Done tasks without SQL (`lib/ops/tasks.ts`)
```ts
/** Finished tasks of this person's duties since `sinceIso` (newest first, at most `limit`). Read-only, RLS decides rows. */
export async function listDoneOpsTasks(sinceIso: string, duty?: OpsDuty, limit = 40): Promise<OpsTask[]>
```
- `supabase.from('complaint_tasks').select('id').eq('status', 'DONE').gte('done_at', sinceIso)` (+ `.eq('duty', duty)` when given) `.order('done_at', { ascending: false }).limit(limit)`. Select **only `id`** (never `details` or `*`).
- Then `Promise.all(ids.map(getOpsTask))` (each is `ops_list_tasks(p_id)`, price-free, `assertPriceFree` already runs), drop nulls. Cap 40 keeps it to 40 small RPCs on the "Last 7 days" view; "Today" is usually a handful.
- If the select errors (policy changes later), return `[]` and let the page say "Finished jobs could not be loaded", never throw the board away.

### E2. `/ops/jobs` Today's work, range and Completed
- Search params: `range=today|week|all` (default `today`), `show=open|done` (default `open`). Keep `duty`. Links (pills) are `Link`s that keep the other params; 44px pills like the queue pills.
- Strip at the top, one line on phones: **Open today** (open OWNER tasks / pending returns created since `istDayStart(istDay())`), **Open in all** (all open for this queue), **Done today** (done tasks since today start; for receiving / warehouse: `history` rows with `confirmed_at` today).
- `show=open`: today's sections as now, filtered by `created_at >= range start` for `today` / `week` (`week` = 7 days back from now, not Monday; label "Last 7 days"); `all` = no filter (the current board). Overdue returns always show, whatever the range (`isOverdue`), with the existing `DueBadge`.
- `show=done`: one section "Completed" listing `listDoneOpsTasks(rangeStart, queue.key)` rows (`done_at` stamp, `done_by_name`); receiving / warehouse use `history` filtered by `confirmed_at`. `all` for done = last 7 days capped at 40, with a note "Showing the last 40 finished jobs." (The returns history is only the last 20 confirmed: say so for warehouse.)
- High priority: rows with `priority === 'HIGH'` get `border-l-4 border-l-danger` (inner `pl` reduced by 3px so text does not move) and the existing `ComplaintFlags` pill (it already says High priority). Do not invent priority on return rows (they have none).

### E3. `/ops` Home
- Order: greeting → denied note → **urgent strip** → assigned pickups → pickup card → queues → push opt-in → hero → recently added.
- Urgent strip: count of open OWNER tasks with `priority === 'HIGH'` (from the `tasks` already loaded) plus overdue returns (`isOverdue`). When > 0: `rounded-card border border-danger/30 bg-danger/8 p-4`, `AlertTriangle` in `danger`, "N urgent jobs" + "High priority or past due", one button "Open jobs" to the first queue holding one (`/ops/jobs?duty=<slug>&range=all`). Text contrast must stay AA on that tint (ink text, danger only for the icon and a small label).
- Queue rows: a red pill "N high priority" (`bg-danger text-on-primary text-[11px] rounded-full px-2`) beside the title when that queue has HIGH open OWNER tasks; warehouse shows "N overdue" in the same pill style.
- Hero and recently added, **below the queues**, in their own `<Suspense>` so the queues never wait:
  - `const viewer = await getViewer()`. A Team login already gets `priced: false`, but the owner can open `/ops` too and would get priced cards. So **always force a price-free viewer**: build the strip with `listCatalogue({ ...viewer, priced: false, priceMode: null }, { view: 'BOTH', limit: 8, sort: 'newest' })` so even the owner gets price-free cards here, then `assertPriceFree(cards, 'ops home')`.
  - `getHeroBannerSlides('BOTH')` → `<HomeHero view="BOTH" slides delayMs ctaHref="/catalogue" />` (check the prop name `HomeHero` uses for the Explore link; it reads no price).
  - Reuse `RecentStrip` with a new optional prop `shortlist={false}` passed down to `ProductCard` (new optional prop, default true, hides `ShortlistToggle`). Title "Recently added". "View all" goes to `/catalogue?sort=newest` (the Team has `view_catalogue`).
  - Verify the RSC payload: `curl`-free check in the browser: `document.documentElement.outerHTML` and the `self.__next_f` chunks contain no `mrp`, `dp_price`, `gst_rate`, `price_delta` or `₹` on `/ops`.
- Staff watermark and refs: `/ops` is inside `(internal)`, so `StaffWatermark` / `PhotoMark` already apply; `listCatalogue` sets `ref` for marked staff. Nothing extra.

Gate: typecheck, lint; browser as a Team login with Dispatch (and one with Receiving + Warehouse): Home order, urgent strip and pills, hero, strip with no shortlist heart and no price; Jobs: Today / Last 7 days / All, Open / Completed, red accents.

---

## Phase F: docs and final gate

- `CLAUDE.md`: short notes under Complaints (gate + dialog, collapsible cards, waiting strip, voucher rule, Paid field), Dealer portal (top-bar icon for both roles, Home chip, stage card + stepper), INDFURN Team (Home hero + strip price-free via `listCatalogue` with a forced price-free viewer; `listDoneOpsTasks` reads only `complaint_tasks.id` then `getOpsTask`), Images (`compressComplaintPhoto`), Sign-in (no passkey prompt; `/account` only). Keep it terse.
- `DESIGN.md`: `SubmitTicker`, `CollapsibleCard`, the stepper's single track and pulse, the urgent strip and red queue pill, the dealer top-bar icon.
- `docs/TASKS.md`: one checked line per item.
- `npm run typecheck`, `npm run lint`, `npm run build`: all three exit 0.
- Browser pass at 375×812, 768×1024, 1280×800 on: `/customers/new`, `/complaints/[id]` (REGISTERED, AWAITING, INSPECTED, APPROVED repair), dealer `/dealer`, `/dealer/complaints/[id]`, `/ops`, `/ops/jobs`. No horizontal overflow (`document.documentElement.scrollWidth <= innerWidth`), no console errors, tap targets ≥ 44px.
- Stop without committing; list every changed file.

## Limits I am stating up front

- **Done jobs** come from a direct read of `complaint_tasks` ids plus one `ops_list_tasks(p_id)` call per job (capped at 40). It works today with no SQL; a later migration could add a `p_status` / `p_since` argument to `ops_list_tasks` to make it one call. Not part of this work.
- **Warehouse history** is the last 20 confirmed returns (`ops_list_returns`), so "Last 7 days" for warehouse can be short on a busy week.
- **"Notifying INDFURN team…"** is not shown as a step: alerts are sent in `after()` on the server, so there is no await to tie it to, and the brief says no fake steps.
- **Nothing was run** in this planning session (no build, no browser): the gates above are for the build session.
