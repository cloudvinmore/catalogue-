# Live E2E Walkthrough Audit — All 6 Complaint Types (7 Scenarios)

- **Target:** `https://catalogue-iota-two.vercel.app` (from `.env.local` `NEXT_PUBLIC_APP_URL`)
- **Date:** 2026-12-19 (IST)
- **Mode:** Visible Chrome (`headless: false`, `slowMo: 850`), floating bottom-left status pill, `2500ms` pause on key screens, real synthetic WebP photo uploads (`photo1.webp`, `photo2.webp`), real pixel-decoded Pickup QR (`jsQR` + `sharp`).
- **Repo Code Edits:** **ZERO** (`src/`, `supabase/`, `public/`, `scripts/` untouched). All Playwright scripts and screenshots kept in external scratch directory.
- **Test Dealer Used:** `DL1007` (`QA-WF-Live 124078`, mobile `9922124078`, persistent single-device session).

## Overall Health Summary

| Metric | Result |
| --- | --- |
| Total assertions recorded | 83 (all 7 scenarios re-verified end-to-end) |
| Console errors | **0** |
| Hydration warnings | **0** |
| `4xx` / `5xx` network responses | **0** |
| `/ops` Home zero-price (`₹`) check | **PASS** (zero `₹` / prices) |
| Accounts (`/ops/jobs/[id]`) zero-price check | **PASS** (zero `₹` / prices) |
| Dealer Paid screen zero-amount leak check | **PASS** (`On-site · Paid`, zero `₹1,500`) |
| Handover Voucher PDFs checked | **PASS** (S1 `4341` B, S2 `4348` B, S3 `200`, S6 `4398` B — valid `%PDF`) |
| S5 `TECHNICAL_GUIDANCE` Voucher button omitted | **PASS** |
| S7 `REJECT` creates zero `/ops` tasks | **PASS** |

> **Note on 3 earlier script-run assertion retries:** The raw `results.json` kept 3 earlier failures from initial selector/URL mismatches in the Playwright script (`Pickup URL available for driver` before adding `jsQR` pixel decoding, `Receiver found S1 return` prior to pickup confirmation, and `S3 job appears under Completed (Today)` which used `?state=done` instead of the real `?show=done`). All 3 **PASSED** on the corrected live runs against the exact same tickets.

## Scenario Pass / Fail Matrix

| # | Scenario / Type | Ticket # | Complaint ID | Key Verifications | Submit / Photo Timing | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `RETURN` (High · Credit Note) | `CMP-2026-0004` | `00ccb0af-697c-46ff-8924-b6eb077b98cf` | Dealer top-bar Complaints icon & `SubmitTicker` with 2 WebP photos; Sales `REGISTERED` shows only `I'm on it` (no open form), mobile `Reported by the dealer` collapsed→expanded, `FloatingDialog` auto-opens; Manager approves High + Credit Note; Dealer Stage Card + 5-stage stepper + Pickup QR + Home slim QR chip; Dispatch `/ops` Home Urgent strip & zero `₹`, assigns `EMP-907` + `KL-10-WF-0001`, valid Voucher PDF; Driver confirms pickup via **real QR pixels**; Receiver `Repair, then stock` → Warehouse confirms; Accounts zero `₹`, `"Received at warehouse"`, enters `QA-CN-WF1` → `"Credit note recorded"` + `QA-CN-WF1`; Dealer sees `Closed` + `QA-CN-WF1`. | Compress: `2723 ms` · Upload + submit: `1537 ms` | **PASS** |
| 2 | `REPLACEMENT` (Normal · No CN) | `CMP-2026-0005` | `62489f71-3f8b-4960-87ac-76667747e23f` | Dealer register → Sales assess → Manager approve (no CN) → Dispatch assigns + valid Voucher PDF (`4348` B) → Driver confirms pickup via real QR → Receiver recommends `Back to stock` → Warehouse confirms → Dispatch marks replacement delivery done → Manager closes → Dealer sees `Closed`. | Submit: `3182 ms` | **PASS** |
| 3 | `REPAIR_SERVICE` (`ON_SITE` · `PAID` ₹1,500) | `CMP-2026-0006` | `f4fdf705-a008-4c14-a6f8-6f678526c716` | Manager selects `On-site` + `Paid`, animated Charge (`₹`) field appears (`1500`); Manager sees waiting-on-Service state with Close button hidden; Dealer sees `On-site · Paid` with **zero `₹1,500` leaked**; Service `/ops/jobs` has `Today / Last 7 days / All` & `Open / Completed` tabs, valid Voucher PDF, marks done → appears under `Completed (Today)` (`?show=done&range=today`); Manager closes → Dealer sees `Closed`. | Submit: `901 ms` | **PASS** |
| 4 | `REPAIR_SERVICE` (`OFF_SITE` · `FOC`) | `CMP-2026-0007` | `72407216-de1a-4b9b-9922-890d1a37c6db` | Manager selects `Off-site` → `Paid` (types `999`) → switches to `FOC` → **Charge field collapses & clears cleanly**; approves → Service marks done → Manager closes → Dealer sees `Closed` (`Off-site · FOC`). | Submit: `1401 ms` | **PASS** |
| 5 | `TECHNICAL_GUIDANCE` (Staff on Behalf) | `CMP-2026-0008` | `8b37a8fc-baf1-4083-996a-473982b4eb6c` | `EMP-902` registers on behalf of `DL1007` via `/complaints/new` → assesses → `EMP-901` approves → **NO Handover Voucher button** shown → `EMP-908` marks done → `EMP-901` closes → Dealer sees `Closed`. | Staff form submit OK | **PASS** |
| 6 | `SPARE_SUPPLY` (`FOC`) | `CMP-2026-0009` | `da06b721-a1c9-43d8-a793-c0936dc6f5de` | Dealer register → Sales assess → Manager approves (`FOC`) → `EMP-908` marks spare identified/done → `EMP-904` verifies valid Voucher PDF (`4398` B) & marks delivery done → Manager closes → Dealer sees `Closed`. | Submit: `900 ms` | **PASS** |
| 7 | `REJECT` | `CMP-2026-0010` | `4630b16d-7174-4e4d-8a21-09715f8aee58` | Dealer register → Sales assess → Manager rejects with `"Outside warranty period — QA test"` → Dealer immediately sees `Not approved` + exact message → **ZERO `/ops` tasks** created → Manager closes cleanly. | Submit: `911 ms` | **PASS** |

## Minor UX / Label Observations

1. **Mobile input attribute on `/customers/new`:** The mobile input (`placeholder="98470 12345"`) has no explicit `type="tel"` attribute in the rendered DOM snapshot; adding `type="tel"` improves mobile keypad & accessibility.
2. **Receiver triage label wording:** The UI option is **`Back to stock`** (matching `src/lib/ops/triage.ts`), whereas the test prompt referred to it as `Direct to stock`.
3. **Staff `/complaints/new` submit button scroll clearance:** On `1280×800` desktop right after filling the form, Playwright hit-testing reported the `Register complaint` button needed scrolling above the floating bottom dock area before dispatching a click (`sameEl: false` pre-scroll, `same: true` post-scroll). Adding slightly extra bottom scroll margin or verifying `scroll-margin-bottom` ensures smooth clicking.
4. **Password rule check confirmed:** Dealer activation correctly enforces the 10-character minimum (`Sevak@123` kept button disabled; `Sevak@1234` activated immediately).

## Created QA Data for Cleanup

### Complaint Tickets (`DL1007` · `QA-WF-*`)
- `CMP-2026-0004` — `00ccb0af-697c-46ff-8924-b6eb077b98cf` (`QA-WF-1 Return`, credit note `QA-CN-WF1`)
- `CMP-2026-0005` — `62489f71-3f8b-4960-87ac-76667747e23f` (`QA-WF-2 Replacement`)
- `CMP-2026-0006` — `f4fdf705-a008-4c14-a6f8-6f678526c716` (`QA-WF-3 Repair Paid`)
- `CMP-2026-0007` — `72407216-de1a-4b9b-9922-890d1a37c6db` (`QA-WF-4 Repair FOC`)
- `CMP-2026-0008` — `8b37a8fc-baf1-4083-996a-473982b4eb6c` (`QA-WF-5 Tech Guidance`)
- `CMP-2026-0009` — `da06b721-a1c9-43d8-a793-c0936dc6f5de` (`QA-WF-6 Spare Supply`)
- `CMP-2026-0010` — `4630b16d-7174-4e4d-8a21-09715f8aee58` (`QA-WF-7 Reject`)

### Test Dealer Accounts Created During Setup
- **Active dealer used for all 7 scenarios:** `DL1007` (`QA-WF-Live 124078`, mobile `9922124078`, customer `0c870a48-b420-482d-b8fe-78698dccc23e`)
- **Unused setup dry-run dealers (can be removed during cleanup):**
  - `DL1003` (`QA-WF-Dealer 416086`, mobile `9911416086`, pending approval)
  - `DL1004` (`QA-WF-Live 804633`, mobile `9922804633`, pending approval)
  - `DL1005` (`QA-WF-Live 904652`, mobile `9922904652`, approved / not activated)
  - `DL1006` (`QA-WF-Live 012356`, mobile `9922012356`, approved / not activated)
