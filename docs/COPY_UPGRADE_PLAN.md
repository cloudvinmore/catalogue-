# INDFURN Copy & Terminology Upgrade Plan

**Status: approved by the owner on 2026-12-22.** Run one batch per session, in order, and tick it here when it is finished and checked.

- [x] **Batch A**: showroom, navigation, catalogue, product, sign-in, public staff ID card
- [x] **Batch B**: customers, quotations, PDFs, WhatsApp, partner portal
- [x] **Batch C**: complaints, Operations, admin, notifications, system states, installed app names

**Owner decisions**

- [x] Sections 1 to 5 approved as proposed, with one refinement: the made-to-order note has a priced and a price-free version (section 5.3)
- [x] 6.1 Installed app names: **YES**, in Batch C, **overridden by the owner**: three apps only, with a first-letter capital: `Indfurn Team`, `Indfurn Admin`, `Indfurn Partner` (short name `Indfurn`). There is no Operations app
- [x] 6.2 Partner Agreement: **NO**, `legal-documents.ts` and `DEALER_TERMS_VERSION` stay untouched
- [x] 6.3 Public staff ID card: **YES**, all four refinements, in Batch A, with no app name or internal link
- [x] 6.4 Printed expo QR message: **NO**, untouched
- [x] 6.5 "Box dimensions" label: **NO**, untouched

**For the session running a batch**

- Read this whole file and `CLAUDE.md` first. Do only the batch you were given.
- Line numbers are from 2026-12-22 and will move. Find each string by its text.
- A "…" in a Current Text cell means the string was shortened here. Read the full string in the file before replacing it.
- A " / " between texts separates different strings, in the same order on both sides.
- Change visible text only. Before changing any string, search for code that compares it (section 7 and the code steps in section 8 list the known ones).
- When a batch and `CLAUDE.md` disagree on wording, this file wins, and that batch updates `CLAUDE.md`.
- Commit only when the owner asks.

## Context

The app was written over many milestones, so its wording drifted. One idea has several names (session / visit / attending), some screens are casual ("I'm on it", "All caught up for today."), some show developer text to the owner ("Run migration 049 in the Supabase SQL Editor"), and customer messages open with "Hello there".

This proposal covers every visible string in `src/` and `public/offline.html` (725 files scanned, 556 with visible text). The goal is one calm, formal voice and one term per concept, with **no SQL, route, column, Excel or QR change**.

How to read it:
- Sections 1 to 5 are the approved changes. Any string not listed, and not covered by a pattern rule in section 3, stays as it is.
- Section 6 records the owner's decision on each sensitive item (app names, legal agreement, public ID card, printed QR message, box dimensions).
- Paths are relative to `src/`. `(i)` = `app/(internal)`, `(d)` = `app/(dealer-app)/dealer`. `{x}` = a value filled in by the app.

---

## 1. Top 20 changes

| # | Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|---|
| 1 | Complaint, first action · `(i)/complaints/[id]/working-panels.tsx:83` | I'm on it | Accept complaint | Casual |
| 2 | Home, follow-ups · `(i)/customers/today-followups.tsx:77` | All caught up for today. | No follow-ups due today. | Casual |
| 3 | Everywhere a customer is attended | Start session / Close session / Customer in session | Start visit / Close visit / Current customer | One term; "session" is jargon |
| 4 | Product page, Home · `components/add-to-quote.tsx:26,54`, `(i)/(home)/home-actions.tsx:84` | Add to quote / In quote · view draft / New quote | Add to quotation / Added · View draft / New quotation | Matches the Quotations section |
| 5 | Product published · `media-form.tsx:36`, `product-form.tsx:248,459`, `products/[id]/page.tsx:88`, `pending/products/[id]/page.tsx:192` | Live in Catalogue! | Published to the catalogue | No exclamation mark |
| 6 | Owner setup errors, 11 places (section 3, rule 9) | This is not set up in the database yet. Run migration 049 in the Supabase SQL Editor. | This feature is awaiting a system update. Contact technical support. | Developer text on an owner screen |
| 7 | Customer lookup · `components/caller-card.tsx:218` | Nobody is saved with this number. It carries over to the new form. | No customer found with this number. It will be carried to the new form. | Formal |
| 8 | Customer lookup · `components/caller-card.tsx:288` | How did they reach us? | Enquiry channel | Label, not a question |
| 9 | Home, owner and managers · `(i)/(home)/daily-pulse.tsx:20,44,46` | Daily pulse / Top this week / Nothing this week | Daily overview / Most requested this week / No activity this week | Executive tone |
| 10 | Quotation from shortlist · `components/shortlist-quote.tsx:87` | Who is the quote for? | Select customer | Label, not a question |
| 11 | Add customer · `(i)/customers/new/onboarding-form.tsx:626` | What were they looking at? | Products of interest | Formal |
| 12 | Bell · `components/alerts-bell.tsx:125,126` | No alerts yet / Anything that needs you shows up here. | No notifications / Updates requiring your attention will appear here. | Formal empty state |
| 13 | Complaint decision · `working-panels.tsx:375` | Yes, approve / Yes, do not approve | Approve complaint / Decline complaint | Button names its action |
| 14 | Revoke dealer · `(i)/admin/dealers/dealers-view.tsx:234` | Revoke this dealer for good? | Permanently revoke this dealer? | Calm, exact |
| 15 | Presentation · `components/present-dialog.tsx:74`, `exit-present.tsx:67,77` | Lock Present mode to {VESLA only}? / Exit Present mode | Start presentation: {VESLA only} / End presentation | Reads naturally |
| 16 | Dealer cart · `components/dealer/enquiry-list.tsx:299` | Send cart on WhatsApp / Send cart to my owner | Send enquiry / Send to firm owner | A cart is not sent; an enquiry is |
| 17 | Operations app · `lib/nav.ts:37`, `(i)/ops/jobs/**` | Jobs / Finish this job / Mark as done | Tasks / Complete task / Mark complete | One term, formal |
| 18 | Quotation on WhatsApp · `(i)/orders/[id]/share-buttons.tsx:67` | Hello {first}, thank you for visiting INDFURN… ("Hello there" with no name) | Dear {first}, … Warm regards, INDFURN ("Dear Customer") — full text in 5.10 | First written impression |
| 19 | Load failure · `components/error-panel.tsx:40-49` | The tablet lost Wi-Fi while loading… / This screen could not be shown | Connection unavailable / This page is unavailable | Calm, device-neutral |
| 20 | Staff sign-in · `app/login/actions.ts:32` | Employee ID or password is incorrect. | Staff ID or password is incorrect. | The field above it says Staff ID |

---

## 2. Canonical glossary

| Concept | Current Inconsistent Variants Found | Proposed Canonical Term | Audience Note |
|---|---|---|---|
| Attending a customer | session, visit, attending, in session, with you | **Visit** (Start visit, Close visit) · **Current customer** | Internal. Replaces the "Close session" wording fixed in CLAUDE.md |
| Being signed in | session ended, session locked, locked | **Signed out** / "Please sign in again." | All |
| Price document | quote, quotation, order, price sheet | **Quotation** | All. Verb: Create quotation |
| Unfinished quotation | draft, open draft, cancelled draft | **Draft** | Internal only; never on a PDF or in a message |
| Formal invoice | PI, proforma, Proforma PDF, Earlier PIs | **Proforma invoice (PI)** | In full on documents; PI in tight labels |
| Person buying | customer, visitor, caller, buyer, lead | **Customer** | "Visitor" only for expo leads and ID card scans. "Retail buyer" stays as a customer type |
| Trade firm | dealer, partner, firm, dealer firm | **Dealer** inside INDFURN, **Partner** outside | "Dealer with / without GST" stays as a customer type |
| Dealer's login code | Dealer ID, Partner ID | **Partner ID** | All |
| Extra dealer logins | seats, team seats, team logins | **Team logins** | The legal agreement uses "team login" |
| Sales contact | salesman, salesperson, salespeople, sales contact, Sales Staff member | **Salesperson** | The Excel export heading "Assigned salesman" is unchanged |
| INDFURN employee | staff, employee, team member, colleague, people | **Staff** · **Staff ID** | "Employee" only on the public ID card |
| `ops_staff` role | Team, INDFURN Team, team account | **Operations** | "Team" then means only a manager's or a dealer's team, and the staff app's installed name, INDFURN Team (6.1) |
| Media people | Graphics, Graphics & Digital Marketing, Digital Marketing | **Graphics team** (the queue) · **Digital Marketing** (the role) | Internal |
| People who approve | the office, INDFURN office, a Manager, company | **Management** inside, **INDFURN** outside | |
| Dealer problem | complaint, ticket, that, item | **Complaint** · **Ticket # {no}** only for its number | All |
| Unit of Operations work | job, work, task, duty | **Task** | Internal |
| Catalogue entry | product, design, model, piece, item | **Product** | "Piece" stays in lookbook and shortlist copy |
| Colourway | colour, finish, swatch, shade | **Colour** | "Shade" only in the made-to-order library; "Finish / upholstery" stays as a specification |
| Outer packing | box, carton | **Carton** | Matches Pieces per carton |
| Loose-quantity charge | surcharge, charge | **Loose-piece charge** | Staff and quotation only, never on dealer screens |
| Messages from the app | alerts, instant alerts, notifications | **Notifications** | All |
| Showing a customer the screen | Present mode, presenting, Presentation | **Presentation** (button stays **Present**) | Internal |
| Moving display | kiosk, slideshow, showcase, showroom showcase | **Showroom slideshow** | Internal and showroom |
| Biometric sign-in | passkeys, Face ID / Fingerprint, sign-ins | **Face ID & fingerprint** | All |
| Person's phone or tablet | linked, bound, locked, registered | **Registered device** · "Last used {date}" | All |
| Screenshot tracing | Ref code, trace ref code | **Reference code** · **Trace reference code** | Internal. The printed "Ref ·" mark is unchanged |
| Product not on sale | hidden, switched off, retrieve, bring back | **Hidden** · **Restore** | Internal |
| Product goes on sale | live, published, Verify & Publish | **Published** · button **Publish** | Internal |

---

## 3. Pattern rules for repeated messages

These cover roughly 350 strings that repeat the same shape. Applied everywhere the shape appears, so each is not listed again below.

| # | Current shape (examples) | Proposed | Why |
|---|---|---|---|
| 1 | Could not {save the follow-up}. Try again. (157 strings start "Could not") | Unable to {save the follow-up}. Please try again. | Polite, consistent |
| 2 | That did not save. / That did not send. / Could not save that. | Unable to save changes. Check your connection and try again. / Unable to send… | Says what failed |
| 3 | No connection. Try again. / Check your signal… / Check the Wi-Fi… / The connection dropped… (38) | No internet connection. Check your network and try again. | Six wordings become one |
| 4 | Unknown customer. / Unknown visit. / Unknown feature. | This {customer} could not be found. Refresh the page and try again. | Actionable |
| 5 | Invalid request. / Send JSON. / That request was not valid. | Unable to process this request. Please try again. | No jargon |
| 6 | Check the form. / Check the highlighted fields. | Review the highlighted fields. | One wording |
| 7 | Too many attempts. Wait a minute. / Slow down. (`app/api/customers/search/route.ts:17`) | Too many attempts. Please wait a minute. / Too many searches. Please wait a moment. | Polite |
| 8 | Your session has ended. Sign in again. | You have been signed out. Please sign in again. | Needs code step C1, section 8 |
| 9 | Supabase, migration or database text, 11 places: `dealers/actions.ts:32`, `dealers/page.tsx:80`, `devices/page.tsx:54`, `employees/actions.ts:185`, `shades/page.tsx:22`, `scoreboard/page.tsx:63`, `demand/page.tsx:43-44`, `lib/staff-card-scans.ts:216`, `tracker-view.tsx:130,176`, `tracker-adapter.ts:67` | This feature is awaiting a system update. Contact technical support. | Technical detail goes to the server log |
| 10 | Nobody matches. / Nothing matches / Nobody matches these filters | No results match. Clear a filter or the search. | One wording |
| 11 | Pick {a decision} / Tick {at least one} (25) | Select {a decision} | Formal |
| 12 | Tap again to {revoke / reject / remove} | Confirm {rejection / removal} | Works on desktop and phone |
| 13 | Ask the owner to… / Ask your manager to… (19) | Contact your manager to… | Kept only where the owner is the one person able to act |
| 14 | Buttons "Done" that only dismiss | Close | "Done" is vague |
| 15 | Title Case On Buttons And Headings | Sentence case | House style |
| 16 | Saved ✓ / View in Catalogue → / ⚠ | Saved / View in catalogue / (icon from the icon set) | No text symbols |
| 17 | Database messages shown raw: "Bad invite", "Bad catalogue access", "A product with SKU % already exists", "payload must be an array", "Not allowed" | Invitation details are incomplete. / Review the catalogue access settings. / Product code {code} is already in use. / Unable to process this request. / You do not have permission for this action. | Needs code step C2, section 8 |

---

## 4. Voice, in one line each

- **Staff screens**: short label, exact verb, no small talk.
- **Partner screens**: courteous, complete sentences, never an internal word (office, draft, admin, dispatch).
- **Customer messages and PDFs**: "Dear {name}," one clear purpose, "Warm regards, INDFURN".
- British Indian English; sentence case; no exclamation marks; "please" once per message at most.

---

## 5. Surface-by-surface changes

### 5.1 Navigation, shell and global overlays

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Bell and panel title · `components/alerts-bell.tsx:85` | Alerts, {n} waiting / Alerts | Notifications, {n} unread / Notifications | Canonical term |
| Bell · `alerts-bell.tsx:103` | Mark all read / Marking… | Mark all as read / Updating… | Complete phrase |
| Bell opt-in · `components/top-bar.tsx:64` | Your phone tells you the moment something needs you. | Receive a notification when your attention is required. | Formal |
| Bell opt-in, partner · `(d)/layout.tsx:66` | Your phone tells you as soon as INDFURN decides on a complaint. | Receive a notification when INDFURN updates a complaint. | Formal |
| Opt-in card · `components/push-opt-in.tsx:95,109,113` | Turn on instant alerts / Turn on alerts / Not now | Enable notifications / Enable / Later | Shorter |
| Opt-in, iPhone · `push-opt-in.tsx:98` | In Safari tap Share, then Add to Home Screen. Open INDFURN from there and turn alerts on. | In Safari, tap Share, then Add to Home Screen. Open INDFURN from there to enable notifications. | Canonical term |
| Bell rows · `lib/notifications/inbox.ts:70,73` | Waiting for an assessment or a decision / Registered and waiting for you | Awaiting assessment or decision / Awaiting your approval | Concise |
| Bell row, owner · `inbox.ts:79` | Let in: the device lock is in audit mode / Refused by the device lock | Allowed: device lock is monitoring only / Blocked by device lock | Plain meaning |
| Bell row, partner · `inbox.ts:98` | Show it to the INDFURN driver | Present this to the INDFURN driver | Formal |
| Settings, Workspace · `components/account/workspace-group.tsx:8-17` | Browse the products / Read a product sticker or QR code / Your team's switches, passwords and ID cards / Visitors, sessions and follow-ups | View the collection / Scan a product sticker or QR code / Team permissions, passwords and ID cards / Customers, visits and follow-ups | Canonical terms |
| Admin hub notes · `lib/nav.ts:140-157` | The colours you can make to order / The photos at the top of Home / Teams, switches, passwords and ID cards / What dealers are saving | Colours available to order / Home screen photos and videos / Teams, permissions, passwords and ID cards / Products saved by dealers | Descriptive, not conversational |
| Admin hub · `lib/nav.ts:158` | Scoreboard & audit | Sales performance & price audit | Says what it holds |
| Current-customer strip · `components/active-customer-pill.tsx:72` | Close session | Close visit | Canonical term |
| Search · `components/unified-search.tsx:242` | Search could not reach the server. Check the Wi-Fi; results appear once it answers. | Search is unavailable. Check your connection. | Concise |
| Present dialog · `components/present-dialog.tsx:93` | The screen shows only this catalogue with MRP. Leaving needs your password. | Only this catalogue is shown, with MRP. Your password is required to exit. | Formal |
| Present dialog · `present-dialog.tsx:108,109` | The customer sees products and their MRP. / The customer sees products and no prices at all. | Products are shown with MRP. / Products are shown without prices. | Concise |
| Slideshow · `present-dialog.tsx:125,126` | Slideshow / New products play one after another, full screen. | Showroom slideshow / New arrivals, presented full screen. | Canonical term |
| Slideshow switch · `present-dialog.tsx:140,141` | Auto-slideshow after 5 minutes / Starts when this device is left idle. | Start automatically after 5 minutes / Begins when this device is inactive. | Clear action |
| Exit presentation · `components/exit-present.tsx:68` | Type your password to bring the staff screens back. | Enter your password to return to the staff app. | Formal |
| Presentation refusals · `(i)/actions.ts:36,67,107` | Exit Present mode to switch to dealer price. / This screen is already presenting. Exit first. / The presentation time ran out. Sign in to continue. | End the presentation to view dealer price. / A presentation is already active. End it first. / The presentation has expired. Please sign in again. | Canonical term |
| Sign-out warning · `components/idle-lock.tsx:108,110` | This screen is about to lock. Tap to stay signed in. / Locking in {n} s. | You will be signed out shortly. Tap to stay signed in. / Signing out in {n} s. | Says what happens |
| Sign-out warning · `idle-lock.tsx:117` | Lock now | Sign out now | Matches the action |
| Slideshow page · `app/kiosk/loading.tsx:13`, `kiosk-player.tsx:888` | Preparing Showroom Kiosk… / Exit Kiosk | Preparing showroom slideshow… / Exit slideshow | Canonical term |
| Slideshow card · `kiosk-player.tsx:596`, `idle-showcase.tsx:384` | Available finishes / Finishes | Available colours / Colours | Canonical term |
| Slideshow exit · `kiosk-player.tsx:390` | No connection. Reconnect, then press Exit again. | No internet connection. Reconnect, then select Exit slideshow. | Pattern |
| Idle display · `idle-showcase.tsx:212,308,455` | Showroom showcase. Tap anywhere to return. / Tap anywhere to browse | Showroom slideshow. Tap anywhere to return. / Tap anywhere to explore | One invitation |
| Offline banner · `components/connection-badge.tsx:89,90,98` | You're offline. / Photos and details already on screen stay visible; saving drafts and searching will resume when Wi-Fi returns. / Still no connection. Check the Wi-Fi, then try again. | You are offline. / Content on screen remains available. Saving and search will resume once connected. / Connection unavailable. Check your network and try again. | Concise |

### 5.2 Sign-in, onboarding and offline

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Staff sign-in · `app/login/page.tsx:64,66` | For INDFURN staff only. Dealers sign in at the dealer portal. | For INDFURN staff only. Partners may use the partner sign-in. | External audience reads this |
| Staff sign-in · `login/page.tsx:49` | Forgot password? Ask your manager or admin to reset it. | Forgotten your password? Contact your manager. | Formal |
| Unknown ID · `login-form.tsx:80` | No active staff account for {value}. Check the ID or ask the admin. | No active account found for {value}. Check the ID or contact your manager. | "Admin" removed |
| Failed step · `login-form.tsx:98` | That did not go through. Try again in a moment. | Unable to continue. Please try again shortly. | Formal |
| Scan prompt · `login-form.tsx:141,144` | Hold your ID card so the barcode or the QR code is inside the frame. / Type the Staff ID instead | Position the barcode or QR code within the frame. / Enter Staff ID instead | Concise |
| Wrong QR · `login-form.tsx:163,170` | Not an INDFURN ID card / This QR code is not an official INDFURN Staff ID. Scan your INDFURN ID card or type your Staff ID below. | ID card not recognised / Scan your INDFURN ID card or enter your Staff ID below. | Less accusatory |
| Biometric button · `login-form.tsx:244`, `owner-login-form.tsx:53` | Unlock with Face ID / Fingerprint / Sign in with Face ID / Fingerprint | Use Face ID or fingerprint | One wording, fits 375px |
| Sign-out notes · `lib/idle.ts:40-42` | Session locked. Sign in to continue. / Locked after 30 minutes without use. Sign in to continue. / Your session ended. Sign in to continue. | You have been signed out. Please sign in to continue. / Signed out after 30 minutes of inactivity. / You have been signed out. Please sign in again. | "Session" removed |
| Draft kept · `lib/idle.ts:46` | Your unsaved form inputs were saved on this device. Sign back in with your account to continue. | Your unsaved entries are kept on this device. Sign in to continue. | Concise |
| Device refused · `lib/device/lock.ts:19,24` | This account is locked to another registered device. Ask your manager to reset it. / …Ask your INDFURN salesperson for a re-install code. | This account is registered to another device. Contact your manager to reset it. / …Contact your INDFURN salesperson for a new setup link. | Canonical term |
| Device refused, owner · `lock.ts:22` | …reset it under Admin, Staff, or run the break-glass device reset. | …reset it under Admin, Staff, or contact technical support. | Jargon removed |
| Device refused, owner · `components/device-notes.tsx:13` | Sign in again. If it stays blocked, run the device reset. | Sign in again. If access is still refused, contact technical support. | Jargon removed |
| Showroom tablet · `login/pair-tablet.tsx:38,72` | Taking you to sign in… / Ask the owner for a tablet code. It works once, for 10 minutes. | Opening sign-in… / Enter the tablet code issued by the owner. It is valid once, for 10 minutes. | Formal |
| Temporary password · `change-password/page.tsx:23` | {name}, you signed in with a temporary password. Choose your own to continue. | {name}, please set a personal password to continue. | Concise |
| Password fields · `change-password-form.tsx:57`, `lib/validation/password.ts:17` | New password again / The two passwords do not match. Type the same password in both boxes. | Confirm new password / The passwords do not match. | Standard label |
| Password reuse · `(i)/account/actions.ts:91` and 3 more | Choose a password you have not just used. | Choose a password different from your recent one. | Formal |
| Partner sign-in · `dealer/login/login-form.tsx:92` | Waiting for approval / Your request is with the INDFURN office. Sign in here again once it is approved. | Approval pending / INDFURN is reviewing your registration. You may sign in once it is approved. | Prestige, no "office" |
| Partner sign-in · `login-form.tsx:121` | Forgot it? Ask your INDFURN salesperson. / Forgot it? Ask your firm's owner. | Forgotten your password? Contact your INDFURN salesperson. / …Contact your firm owner. | Formal |
| Partner sign-in · `login-form.tsx:149,179` | Paste or type the code… / Have an invite code? | Enter invitation code / Have an invitation code? | "Invite" is a verb |
| Partner signed out · `dealer/login/page.tsx:26` | You were signed out because your access or your linked phone has changed. Sign in again, or contact your INDFURN salesperson. | You have been signed out because your access or registered phone has changed. Please sign in again or contact your INDFURN salesperson. | Canonical term |
| Wrong viewer · `dealer/join/[code]/page.tsx:39` | You are signed in on this device. Send the link to the dealer and let them open it on their own phone. | You are signed in on this device. Please share the link for your partner to open on their own phone. | Formal |
| Registration · `components/dealer/register-form.tsx:71` | Phone Linked / You Are Approved / Registration Received | Phone registered / Registration approved / Registration received | Sentence case |
| Registration · `register-form.tsx:72` | Your request has been sent to the INDFURN office for verification. | Your registration has been received and is under review by INDFURN. | Partner tone |
| Registration · `register-form.tsx:145` | Submit Registration / Link This Phone | Register / Register phone | Avoids "Submit" |
| Progress · `components/dealer/onboarding-status.tsx:23-25` | Registration & verification completed / Waiting for INDFURN office approval / Accept partner agreement & set password | Registration complete / Awaiting INDFURN approval / Accept agreement and set password | Fits one line at 375px |
| Partner ID note · `onboarding-status.tsx:98` | Save your Partner ID — you will use it to sign in once approved. | Please keep your Partner ID. You will need it to sign in. | No dash |
| Activation · `dealer/activate/activate-flow.tsx:19,146` | Create Password / Activate partner access | Create password / Activate access | Sentence case |
| Invitation problems · `lib/dealer/registration.ts:21-24` | That invite code is not known. Check it with… / …already been used or replaced… / Too many wrong tries, so that invite is closed… | This invitation code is not recognised. Please confirm it with your INDFURN salesperson. / This invitation is no longer valid. Please request a new one from… / This invitation has been closed for security. Please request a new one from… | Courteous |
| Attempts left · `registration.ts:86` | …does not match. {n} tries left. | …does not match. {n} attempts remaining. | Formal |
| Offline page · `public/offline.html` | INDFURN needs Wi-Fi or mobile data to open this screen. Products, prices and customers are never stored on the device, so nothing can show until the connection is back. | A network connection is required to open this page. | One sentence |
| Offline page · `offline.html` | You're offline / Check the Wi-Fi, then tap Try again. Anything you already saved is safe on the server. / Still offline. Check the Wi-Fi and try again. | You are offline / Your saved work is secure. Reconnect, then try again. / Connection unavailable. Check your network and try again. | Reassuring, no "server" |

### 5.3 Showroom and catalogue

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Home denied notice · `(i)/(home)/page.tsx:107,110` | "{feature}" is switched off for your account / Your manager or the owner chooses which features each person can use. Ask them to switch on "{feature}" if you need it. | "{feature}" is not enabled for your account / Contact your manager if you require access. | Concise |
| Home denied notice · `page.tsx:107,111` | That page is not part of your account / It belongs to another team. Ask your manager if you need it. | This page is not available to your account / Contact your manager if you require access. | Formal |
| Home, no access · `page.tsx:209` | Nothing is switched on for your account yet. Ask your manager. | No features are enabled for your account. Contact your manager. | Formal |
| Home, media team · `(home)/pending-home.tsx:23,39-41` | Pending Verification / Nothing waiting / Hero Banners | Pending verification / No pending items / Home banners | One banner term |
| Catalogue, no match · `(i)/catalogue/page.tsx:189,201` | Nothing in {cat} for this collection. / Nothing in {colour} in stock here. | No products in {cat} for this collection. / No {colour} products in stock. | Formal |
| Catalogue, empty · `catalogue/page.tsx:225,234` | No products here yet / Products appear here as soon as the office adds them. | No products available / Products will appear here once published. | "Office" removed |
| Catalogue, reset · `catalogue/page.tsx:192` | Show everything | Show all products | Exact |
| Catalogue order · `components/catalogue-toolbar.tsx:20,110` | Order / Price, low / Price, high | Sort / Price: low / Price: high | "Order" reads as a purchase |
| Product page, no photo · `components/product-showcase.tsx:370` | No photo for this colour yet | Photo of this colour not available | Formal; promises nothing |
| Specifications pending, staff · `components/specs-updating-card.tsx:14` | Dimensions, materials and packing details for this product are currently being updated. Check with the product desk if a buyer needs exact measurements today. | Detailed specifications are being updated. Contact the product team for exact measurements. | Concise |
| Specifications pending, partner · `specs-updating-card.tsx:15` | …Contact your INDFURN salesperson if you need exact measurements today. | Detailed specifications are being updated. Contact your INDFURN salesperson for exact measurements. | Same voice |
| Made to order, **prices on screen** · `components/product-extras.tsx:49,50` | Requires extra production time. / Price may vary — please contact our sales team for a quote. | Additional production time applies. / Pricing may vary; please contact our sales team for a quotation. | Keeps the owner's pricing notice (code step A1, section 8) |
| Made to order, **price-free screens** · same file | (same text today) | Additional production time applies. / Please contact our sales team for details. | No price wording where no price is shown |
| Add to quotation error · `components/add-to-quote.tsx:40,45,65` | The server did not add the item. Nothing changed in the draft. Try again. / The connection dropped before the draft was saved. Reconnect, then try again: the draft keeps one line per colour, so nothing is added twice. / Not added to the draft | Unable to add this product. Please try again. / No internet connection. Reconnect and try again. / Product not added | Mechanics removed |
| Shortlist full · `components/shortlist.tsx:80` | The shortlist holds {n} products. Remove one first. | Your shortlist is full ({n} products). Remove one to add another. | Clear |
| Shortlist · `shortlist.tsx:281` | Tick up to {n} to compare them side by side. | Select up to {n} products to compare. | Formal |
| Create from shortlist · `components/shortlist-quote.tsx:62,88,240,250` | Make quotation / Making quote… / {n} pieces, one of each. Change quantities on the draft. / Make the quote for that customer / Save and make quotation | Create quotation / Creating quotation… / {n} pieces, quantity 1 each. Adjust quantities in the draft. / Use this customer / Save and create | One verb |
| Result · `shortlist-quote.tsx:50-52` | Added {n} to the quote. {n} already on it. {n} could not be ordered today (out of stock or no longer listed). | {n} added to the quotation. {n} already included. {n} unavailable. | Concise |
| Compare · `(i)/catalogue/compare/page.tsx:32`, `compare-view.tsx:60,102` | Side-by-side view of specifications, finishes, and pricing / Add 2 or 3 products to your shortlist… / Pick 1 or 2 more products from the catalogue for side-by-side comparison. | Specifications and colours, side by side / Shortlist 2 or 3 products to compare them here. / Select 1 or 2 more products to compare. | Shorter |
| Lookbook builder · `lookbook-builder.tsx:288,406,424,552` | 1. Pick products / 2. Chosen pieces / Your Lookbook shortlist is empty / Save to {name} | Select products / Selected pieces / No pieces selected / Save to {name} | Numbering removed |
| Lookbook builder · `lookbook-builder.tsx:426,500` | Search or tap Add from recent pieces on the left, or browse the catalogue. / Never include pricing here | Search, or add from recent products. / Do not include prices | "On the left" is wrong on phones |
| Lookbook ready · `lookbook-builder.tsx:557,262` | {file} is ready ({n} KB · price-free). / Lookbook PDF downloaded. Attach it in WhatsApp below. | Lookbook ready. / Lookbook downloaded. Attach it in WhatsApp. | File size is noise |
| Default lookbook note · `lookbook-builder.tsx:505` | Shortlisted pieces from our discussion. Happy to confirm finishes and a formal quote. | A selection of pieces from our discussion. We would be pleased to confirm colours and prepare a formal quotation. | Prints for the customer |
| Scanner · `(i)/scan/scan-view.tsx:119,125,141,175` | Not an INDFURN QR code / This QR code does not belong to INDFURN. Scan an INDFURN product display or box sticker… / The camera is off, so type the code printed under the sticker… / Search could not reach the server | QR code not recognised / Scan an INDFURN product sticker, or search below. / Enter the code printed below the sticker, or the product name. / Search is unavailable | Courteous |
| Scan intro · `scan/page.tsx:14`, `(d)/scan/page.tsx:13` | Point the camera at a product or box sticker. | Position the product sticker within the frame. | Same as the ID scan |
| Camera errors · `components/qr-scanner.tsx:34-43` | Camera needs a secure page / Browsers only allow the camera on a secure (https://) address… / Camera permission is off / Tap the lock or settings icon next to the address… | Camera unavailable / Open the app from its secure link, or scan from a photo. / Camera access required / Allow camera access in your browser settings, then select Retry camera. | Browser internals removed |
| Not found · `app/not-found.tsx:10,11`, `(d)/not-found.tsx:17` | Nothing found here / The code or page does not exist, or the product is hidden. Scan again or search by name. / This code is not open to your firm. Your salesperson can help. | Page not available / Scan again or search by product name. / This product is not in your collection. Please contact your INDFURN salesperson. | Refined |
| Image note · `product-showcase.tsx:281` | Images are for illustrative purposes; actual colours may vary slightly. | (unchanged) | Already correct |

### 5.4 Customers, visits and follow-ups

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Customer list · `(i)/customers/page.tsx:141,144` | Session in progress / In session | Visit in progress / Current customer | Canonical term |
| Customer list help · `customers/page.tsx:164` | Search your customers, or enter a 10-digit mobile number to find any returning customer | Search your customers, or enter a mobile number or GSTIN to find a returning customer. | Also true for GSTIN |
| Customer list empty · `customers/page.tsx:288,282,274` | No customers logged today yet / Every quick capture is complete / No customer has these filters | No customers today / No incomplete profiles / No results match | Formal |
| Returning match · `customers/page.tsx:200` | Start a new visit to attend them. Their earlier visits and quotations stay with the colleague who made them. | Start a visit to assist this customer. Earlier records remain with their salesperson. | Concise |
| Start buttons · `quick-start-button.tsx:41,48,57` | Start a new session? / Stay with {name} / This closes your session with {name} without saving a follow-up or their shortlist. To keep those, close that session first. | Start a new visit? / Continue with {name} / This closes your visit with {name}. Their shortlist and any follow-up will not be saved. | States the consequence |
| Customer page · `[id]/page.tsx:84,118`, `[id]/detail-actions.tsx:75` | with you / In session / You are attending {name}. Starting here switches your session. | Current customer / Visit in progress / Your visit with {name} will close when you start this one. | Canonical term |
| Follow-ups · `today-followups.tsx:51,133`, `followup-scheduler.tsx:198` | Marked {name} done / Done | Follow-up with {name} completed / Mark complete | "Done" is vague |
| Follow-ups · `followup-scheduler.tsx:112,154` | Schedule Follow-up / Reminders appear on your Home screen on the morning they fall due. | Schedule follow-up / Reminders appear on Home on the due date. | Sentence case |
| Follow-up note · `followup-scheduler.tsx:107`, `end-visit-sheet.tsx:166` | Optional note (e.g. Confirm fabric swatch & quote) | Note (optional) | Short label |
| Close visit · `components/end-visit-sheet.tsx:63,86,89` | Follow-up scheduled & session closed / Close session / {n} shortlisted pieces are saved to {name} when you close. | Visit closed. Follow-up scheduled. / Close visit / {n} shortlisted pieces will be saved to {name}. | Canonical term |
| Close visit · `end-visit-sheet.tsx:91,99,102` | Optionally schedule a follow-up for {name} before closing. / Close without follow-up / Schedule follow-up & close | You may schedule a follow-up before closing. / Close without follow-up / Schedule and close | Fits 375px |
| Handover · `components/handover-sheet.tsx:47,68,77` | Handover customer / Hand over / Hand {customer} to {colleague}? Your screen will end this visit. | Hand over customer / Hand over / Transfer {customer} to {colleague}? Your visit will close. | Grammar; consequence |
| Handover · `handover-sheet.tsx:86` | No colleague can attend customers right now. Ask the owner to switch on "Customers and visits" for them. | No colleague is available for handover. Contact your manager. | Concise |
| Home handover card · `components/handed-visits.tsx:36` | Handed to you | Transferred to you | Formal |
| Visit lock · `components/visit-lock.tsx:64,76,85-87` | End active visit / Keep it open / End {name}'s visit with {customer}? Their screen can no longer add to this customer. Use this only if it was left open by mistake. | Close active visit / Cancel / Close {name}'s visit with {customer}? Use this only if it was left open in error. | One verb |
| Visit lock · `lib/customer-shared.ts:97,98,104` | Attended by {name} / Ask {name} to hand over this customer. / This customer is currently with {name}. Ask them to hand over first. | With {name} / Request a handover from {name}. / {name} is currently assisting this customer. Please request a handover. | Formal |
| Lookup messages · `components/caller-card.tsx:91,112,142,172` | The server did not answer the customer search. / Starting the session… / {n} could not be ordered today. / Check the Wi-Fi, then tap Retry. Nothing was saved or changed. | Customer search is unavailable. / Starting visit… / {n} unavailable. / Check your connection, then select Retry. | Formal |
| Returning card · `components/returning-visitor-card.tsx:17,57,62` | Returning visitor / Already a customer of INDFURN. Start a session to attend them. / Looked at before | Returning customer / An existing INDFURN customer. Start a visit to continue. / Previously viewed | Canonical term |
| Customer type notes · `onboarding-form.tsx:30-33` | Has a GSTIN. / No GSTIN. / Walk-in buyer. / Negotiate by discount. | GST registered / Not GST registered / Individual customer / Project customer | Last one could be read by the customer |
| Catalogue choice · `onboarding-form.tsx:587,588` | Which catalogue are you showing? / The visit is locked to it. To show another one, close the session and start a new visit. | Catalogue to present / This visit will show only the selected catalogue. | Label, not a question |
| Onboarding · `onboarding-form.tsx:309,316,344,353` | Session started / Saving customer and starting the session… / {n} fields need a fix before saving. Each one is marked below. / Session started for {name} | Visit started / Saving customer… / {n} fields require attention. / Visit started for {name} | Canonical term |
| GST messages · `onboarding-form.tsx:238,247,425`, `complete-profile-form.tsx:96` | {error} You can still save the visitor. / GST check did not respond. You can still save the visitor. / GST check is not connected yet. Type the firm name and address yourself. | {error} You may still save this customer. / GST verification is unavailable. You may still save this customer. / GST verification is unavailable. Enter the firm name and address manually. | One wording |
| GST button · `onboarding-form.tsx:115` | Fetch and check GST health / Checking GST filing history… | Verify GST / Verifying GST… | 1–3 words |
| Quick capture · `customers/new/page.tsx:26,28` | Takes about a minute. Every visitor is saved, even a walk-in. / Quick capture (30 sec) / Full visit form | Complete the details to start a visit. / Quick entry / Full form | "Quick capture" is jargon |
| Paste details · `paste-details.tsx:43,87,90` | Name, firm, mobile, address and GSTIN are picked out. / Kept what was already typed for {x}. / {x} is not a valid GSTIN (check digit). Ask for it again. | Name, firm, mobile, address and GSTIN are detected automatically. / Existing entries for {x} were kept. / {x} is not a valid GSTIN. Please confirm it with the customer. | "Check digit" is jargon |
| Dealer portal card · `[id]/invite-dealer.tsx:36,39` | Not invited yet / Invite to Dealer Portal / Send a fresh invite | Not invited / Invite to partner portal / Send new invitation | External name is Partner Portal |
| Duplicate · `(i)/customers/actions.ts:85` | This GSTIN is already saved for {name}. Start a new visit for them instead. | This GSTIN belongs to {name}. Please start a visit from their profile. | Formal |
| Save failures · `customers/actions.ts:26,217` | Could not close the session. The visit is still active, try again. / Could not record interest. | Unable to close the visit. Please try again. / Unable to save the product of interest. | Pattern |

### 5.5 Quotations and pricing

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| List · `(i)/orders/page.tsx:166,175` | No quotations yet / Add a customer, then use Add to quote on any product. The drafts and quotations you create appear here. | No quotations yet / Add a customer, then add products from the catalogue. | One next step |
| List · `orders/page.tsx:98,202` | Open the catalogue to present furniture and add items straight into {name}'s draft. / Outdated prices | Open the catalogue to add products for {name}. / Prices updated since | Concise |
| Filters · `lib/orders-shared.ts:14`, `lib/orders.ts:704` | Old stock check / Earlier PIs | Stock review (archived) / Past proforma invoices | Formal |
| Issue panel · `orders/[id]/order-actions.tsx:19-21,162,174` | Quotation issued. Download or share the PDF next. / Cancelled. It stays in the list for the record. / A price sheet for the customer. / Not now | Quotation created. The PDF is ready to share. / Quotation cancelled. / Prepare the final document for the customer. / Back | Refined |
| Blockers · `order-actions.tsx:182,186,193` | Remove the unavailable item above first. / Remove the out-of-stock item above first. / Add at least one item to continue. | Remove unavailable products to continue. / Remove out-of-stock products to continue. / Add a product to continue. | Parallel |
| Failure · `order-actions.tsx:56,45` | That step did not go through / The connection dropped before the server answered. Reconnect, then check the status above before trying again. | Action not completed / Connection interrupted. Check the status above before trying again. | Keeps the vital warning |
| GST basis · `order-actions.tsx:99,101,102` | Chosen from the GSTIN ({n}). Change it if the goods ship to another state. / No GSTIN on file, switched to IGST by hand. / No GSTIN on file, so Kerala is assumed. | Based on the GSTIN ({n}). Change if delivery is to another state. / No GSTIN recorded. IGST selected manually. / No GSTIN recorded. Kerala applied by default. | Formal |
| Document notes · `order-actions.tsx:133` | Delivery floor, packing, anything agreed with the customer… | Delivery floor, packing or agreed terms | Formal |
| Archived stock check · `order-actions.tsx:210` | This quotation was waiting for a stock check, which the app no longer does. Take it back to draft to finish it as a quotation, or cancel it. | This quotation is archived at stock review. Return it to draft or cancel it. | Concise |
| Lines · `orders/[id]/order-lines.tsx:48,49,150,178` | This draft is empty. / Open a product and use Add to quote. / {name} is no longer in the catalogue. Remove it to create the quotation. / Remove? | No products added / Select Add to quotation on any product. / {name} is no longer available. Remove it to continue. / Confirm | Empty state |
| Document status · `orders/[id]/page.tsx:61,142` | Currently attending {a}. This document belongs to {b}. / This quotation was cancelled. It stays here for the record. | Your current customer is {a}. This document belongs to {b}. / This quotation has been cancelled. | Formal |
| Missing company details · `orders/[id]/page.tsx:122` | The PDF has no company {x} yet. | Company {x} is missing from the PDF. | Clear |
| Price change · `orders/[id]/price-drift.tsx:51,54,56,84` | Update to Latest Prices / The quotation you sent stays as it is; a revision gets the new prices. / Quantities and discounts stay as they are. / {n} items have a different price in the catalogue now | Update prices / The issued quotation is unchanged. New prices apply to the revision. / Quantities and discounts are retained. / Prices have changed for {n} items | Formal |
| Share · `orders/[id]/share-buttons.tsx:81,96,99` | WhatsApp opened with the message. Attach the downloaded PDF. / Building {doc}… / The {doc} could not be built | WhatsApp is open. Attach the downloaded PDF. / Preparing {doc}… / Unable to prepare the {doc} | "Build" is jargon |
| Discount limit · `lib/orders.ts:232` | The most you can discount is {n}%. Ask your manager or the owner for anything above that. | Your discount limit is {n}%. Contact your manager for a higher discount. | Formal |
| No visit · `lib/orders.ts:303` | Start a customer visit before adding to a draft. | Start a customer visit to add products. | Concise |
| While presenting · `(i)/orders/actions.ts:149`, `api/orders/items/route.ts:20` | Stop presenting before making a quote. / …before adding to a quote. | End the presentation to create a quotation. / …to add products. | Canonical term |
| Policy note · `lib/orders-shared.ts:128` | Policy reminder: avoid sharing B2B quotations unless the order is confirmed. | Policy: share B2B quotations only for confirmed orders. | Direct |

### 5.6 Partner portal (dealer-facing)

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Home, no products · `(d)/page.tsx:137` | No products are open to your firm yet. Your salesperson can tell you when they are. | Your collection is being prepared. Please contact your INDFURN salesperson. | Prestige |
| Home, contact · `(d)/page.tsx:155,159` | No salesperson is assigned to your firm yet. / Carts you send go to your firm's owner, {name}. | Your INDFURN salesperson has not been assigned yet. / Your enquiries are sent to your firm owner, {name}. | Courteous |
| Home, wishlist tile · `components/dealer/home-actions.tsx:61` | Saved designs | Saved products | Canonical term |
| Catalogue empty · `(d)/catalogue/page.tsx:163,176` | No products here yet / Nothing in {colour} here / Your salesperson can tell you when designs are open to your firm. | No products available / No {colour} products / Please contact your INDFURN salesperson for availability. | Formal |
| Product actions · `components/dealer/enquiry-actions.tsx:95,164,169` | Your cart is full (20 products). Send it first. / Ready. Tap Share now, then pick your salesperson's chat. / Message missing in WhatsApp? Send the text | Your cart is full (20 products). Send your enquiry to continue. / Ready to share. Select your salesperson in WhatsApp. / Message not attached? Send as text | Formal |
| Cart note · `components/dealer/enquiry-list.tsx:312` | Price-free list · Opens WhatsApp ready to send | Opens WhatsApp with your enquiry prepared | No price wording needed |
| Cart, unavailable · `enquiry-list.tsx:165,163,233` | Remove the unavailable or out-of-stock items to send your cart / {n} items in your cart are no longer available. Remove them to send your enquiry. | Remove unavailable products to send your enquiry / {n} products are no longer available. Remove them to continue. | Concise |
| Clear cart · `enquiry-list.tsx:180-189` | Clear all / Remove everything from your cart? / Keep cart | Clear cart / Remove all products from your cart? / Cancel | Names the action |
| Empty cart · `enquiry-list.tsx:208,215` | Your cart is empty / Open a product and choose Add to cart. | Your cart is empty / Browse the catalogue to add products. | One next step |
| Cart sent · `enquiry-list.tsx:199` | Sent. Your cart has been cleared. | Enquiry sent. Your cart is now empty. | Formal |
| Sent list · `components/dealer/sent-enquiries.tsx:51,59` | Your cart has been cleared. Didn't hit Send in WhatsApp? / Restore to cart | Message not sent in WhatsApp? / Return to cart | Slang removed |
| Carton split · `lib/carton.ts:13-15` | 1 full box (6) + 2 loose pcs / 2 loose pcs (box of 6) | 1 full carton (6) + 2 loose pcs / 2 loose pcs (carton of 6) | Canonical term; still no charge shown |
| Wishlist · `components/dealer/wishlist-grid.tsx:26`, `(d)/wishlist/actions.ts:26,27` | Save designs you're considering for upcoming orders. / This design is no longer in your catalogue. / Your wishlist is full (200 designs). Remove one to add another. | Save products you are considering for upcoming orders. / This product is no longer in your catalogue. / Your wishlist is full (200 products). Remove one to add another. | Canonical term |
| Show prices · `components/dealer/price-toggle.tsx:78,53` | Type your account password to show prices on this phone. / {n} tries left. | Enter your password to show prices on this phone. / {n} attempts remaining. | Formal |
| New complaint · `(d)/complaints/new/page.tsx:25` | Your INDFURN salesperson assesses it, then the office decides. | INDFURN will assess your complaint and confirm the resolution. | No internal routing |
| New complaint · `complaint-form.tsx:84,115,180,212,217` | That is not an INDFURN sticker. / Uploading evidence ({n}/{t})… / Search your catalogue or type a model name / Can't find it? Type its name. / Words, voice or both | Product sticker not recognised. / Uploading files ({n}/{t})… / Search your catalogue or enter a product name / Not listed? Enter the product name. / Written description, voice note or both | "Evidence" sounds legal |
| Send button · `complaint-form.tsx:237` | Submit complaint / Submitting… | Register complaint / Registering… | Avoids "Submit"; matches the stage name |
| Complaint list empty · `(d)/complaints/page.tsx:86,87` | No complaints yet / If something arrives damaged or stops working, register it here and follow what happens next. | No complaints / Register a complaint here and follow its progress. | Neutral tone |
| Complaints closed · `(d)/complaints/actions.ts:33` | Complaints are not open yet. | Complaint registration is not available. | Formal |
| Stage sentences · `lib/complaints/shared.ts:270-281` | Your complaint is with our sales team. / They will contact you to assess it. / The office decides once the assessment is done. / Assessment done. Our office is choosing the best resolution. / You will be told the decision here. / We will close the ticket once it is resolved. | Your complaint has been received. / Our team will contact you to assess it. / The resolution will be confirmed after assessment. / Assessment complete. The resolution is under review. / The decision will appear here. / The complaint will be closed once resolved. | Partner tone, no "office" |
| Pickup QR · `components/complaints/pickup-qr.tsx:97,90` | Show this code to the INDFURN collector. It works once. / The QR could not be drawn. Reload this page. | Present this code to the INDFURN driver. It is valid once. / Unable to display the QR code. Please refresh the page. | Formal |
| Team page · `(d)/team/team-view.tsx:25,72,86,102,274` | Switched off by INDFURN / Your firm has no free team login right now. / … / Their old phone is signed out. This code is shown once. / Tap again: signs out their phone | Disabled by INDFURN / All team logins are in use. / … / The previous phone has been signed out. This code is shown once. / Confirm: signs out their phone | Formal |
| Team page · `team-view.tsx:46,66,122,349,359` | Your firm has no team logins yet. / Ask INDFURN for more team logins / They register on their own phone, then INDFURN verifies and activates the login. / Need more team logins? / Ask INDFURN | No team logins included yet. / Request more team logins / They register on their own phone. INDFURN then approves the login. / Request more team logins / Send request | Formal |
| Prices for team · `team-view.tsx:297`, `lib/dealer/shared.ts:54` | Prices they see / Your price plus a markup (+ GST) | Price visibility / Your price plus markup (+ GST) | Label |
| Account · `(d)/account/page.tsx:63,78` | This phone is registered to your account; to move to a new phone, ask your INDFURN salesperson. / Forgot it? Ask for a new phone code, which also sets a new password. | To register a new phone, contact your INDFURN salesperson. / Forgotten your password? Contact your INDFURN salesperson. | Concise |
| Access removed · `(d)/layout.tsx:86,87` | Access is not available / Contact your INDFURN salesperson, then sign in again. | Access unavailable / Please contact your INDFURN salesperson. | Refined |
| Accept agreement button | Accept & continue | (unchanged) | The agreement quotes this button |

### 5.7 Complaints and Operations

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Accept · `working-panels.tsx:111` | Tell the office you have this ticket. The assessment form opens next. | Confirms you are handling this complaint. The assessment form opens next. | "Office" removed |
| Assessment · `working-panels.tsx:118,120,166,197,202` | Assessment in progress. Submit the report when you have looked at the item. / Submit assessment / … / What you found. | Assessment in progress. Complete the report after inspecting the item. / Complete assessment / … / Observations | Formal |
| Cost notes · `working-panels.tsx:194,349` | Optional. Only the office and you see this. / Optional. Not sent to the dealer or the Team app. | Optional. Visible only to you and management. / Optional. Visible only to management. | Canonical term |
| Decision notes · `working-panels.tsx:216-220` | The dealer gets a pickup QR. Dispatch collects it, and the warehouse is told. / The service team owns the job. Dispatch sees it to plan a vehicle. / The service team gets the job. Nothing is collected. | The dealer receives a pickup QR. Dispatch arranges collection and the warehouse is notified. / Assigned to Service. Dispatch is informed for vehicle planning. / Assigned to Service. No collection required. | Formal |
| Decision fields · `working-panels.tsx:297,300,301,323,330` | Where the work is done / Charge to the dealer / The dealer sees FOC or Paid, without an amount. / Required. This is the amount the dealer pays. / Optional. The dealer reads this. | Service type / Charges / The dealer sees FOC or Paid only, not the amount. / Required. Amount payable by the dealer. / Optional. Visible to the dealer. | Labels |
| Confirm · `working-panels.tsx:364,365,372` | Do not approve this complaint? / The dealer sees the result at once. It cannot be changed afterwards. / Go back | Decline this complaint? / The dealer is notified immediately. This decision is final. / Back | Calm, exact |
| Status · `lib/complaints/shared.ts:36,45,74` | Assessment done / Assessment done · needs approval / Needs approval | Assessment complete / Assessment complete · awaiting approval / Awaiting approval | Formal |
| Decision names · `shared.ts:50-56` | Repair & Service / Technical Guidance / Spare Parts Supply / Reject | Repair & service / Technical guidance / Spare parts supply / Decline | Sentence case |
| Now with · `shared.ts:248,252` | Waiting for the firm's salesperson / Office approval | Awaiting salesperson / Management approval | Concise |
| Complaint page · `complaints/[id]/page.tsx:71,82,154,173,190` | Now with / Call the dealer first, or assess now. / Office record / Waiting for the office to approve. / Waiting on the Team before this ticket can be closed. | Currently with / Contact the dealer or begin the assessment. / Management record / Awaiting management approval. / Awaiting Operations before closure. | Canonical terms |
| Internal cards · `internal-cards.tsx:93,101,77` | Team tasks / Watching / Done | Operations tasks / For information / Completed | Formal |
| Complaint list · `(i)/complaints/page.tsx:31,60,61` | Register / Nothing under {stage} / Tap the highlighted tile to see every complaint. | Register complaint / No complaints at {stage} / Select the highlighted stage to view all complaints. | Formal |
| Register for a dealer · `complaints/new/page.tsx:22,27` | For a dealer who called or told you in person. They see it in their app like one of their own. | Register on behalf of a dealer. It will appear in their app. | Concise |
| Tasks page · `(i)/ops/jobs/page.tsx:20,121,131,193,198` | Jobs / With the warehouse manager / Picked up, not checked in yet / Shows the last 20 confirmed returns. / Showing the last {n} finished jobs. | Tasks / With warehouse manager / Picked up, awaiting check-in / Last 20 confirmed returns. / Last {n} completed tasks. | Canonical term |
| Tasks page empty · `jobs/page.tsx:308,317` | Nothing finished in this period / No jobs for your account / If you should be receiving jobs here, ask the owner. | No completed tasks in this period / No tasks assigned / Contact the owner if you expect tasks here. | Formal |
| Task page · `jobs/[id]/page.tsx:67,72,116` | For planning only. Another team does this job and marks it done. / The complaint was closed, so this job was cancelled. / This job finishes by itself when the collector scans the dealer's pickup QR. | For planning only. Another team is responsible for this task. / Cancelled because the complaint was closed. / Completes automatically when the pickup QR is scanned. | Concise |
| Assign driver · `jobs/[id]/task-panels.tsx:71,126` | Someone not on this list / Optional. What was done. | Other driver / Optional. Work completed. | Label |
| Operations Home · `(i)/ops/page.tsx:76,96,103,107,140` | INDFURN Team / Urgent jobs / High priority or past due / Open jobs / Your queues | INDFURN Operations / Urgent tasks / High priority or overdue / Open tasks / Your tasks | Canonical terms |
| Queue empties · `lib/ops/queues.ts:23-32` | Nothing to dispatch / Nothing to receive / No returns waiting for you / No service jobs / When you reach the dealer to collect a return, scan the pickup QR on their phone. | No dispatch tasks / No returns to receive / No returns awaiting confirmation / No service tasks / Scan the pickup QR on the dealer's phone at collection. | Parallel |
| Return check-in · `(i)/ops/returns/[id]/triage-forms.tsx:40,41,43,48` | Confirm what happens to it / Check it in / Look at the item, then recommend what should happen to it. The warehouse manager confirms. / What should happen to the item | Confirm outcome / Check in return / Inspect the item and recommend an outcome for the warehouse manager. / Recommended outcome | Formal |
| Return outcomes · `lib/ops/triage.ts:6-9` | Good as it is. / Sells as normal stock once it is fixed. / Sells as a promotion piece once it is fixed. / Cannot be sold. | Suitable for resale. / Returns to stock after repair. / Sold on promotion after repair. / Not suitable for resale. | Formal |
| Pickup · `(i)/pickup/page.tsx:17`, `[token]/page.tsx:32,33,51` | Scan the QR on the dealer's phone to confirm you collected the item. / This pickup code is not valid. / Ask the dealer to open the complaint and show the pickup QR again. / This pickup was already confirmed. A code works once. | Scan the dealer's pickup QR to confirm collection. / Pickup code not recognised. / Ask the dealer to reopen the pickup QR from the complaint. / This pickup has already been confirmed. | Concise |
| Pickup scanner · `pickup-scanner.tsx:22,45` | That is not an INDFURN pickup code. / Or paste the pickup link / Use Scan from photo / screenshot if the camera won't open, or paste a pickup link shared by the office. | Pickup code not recognised. / Or enter the pickup link / If the camera is unavailable, scan a photo or enter the pickup link. | Slang removed |
| Assigned pickups · `components/ops/assigned-pickups.tsx:11` | No pickups are assigned to you right now. | No pickups assigned. | Concise |

### 5.8 Admin, media and demand

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Owner settings · `(i)/account/company-rules.tsx:85,94,116` | The most each person can discount a line. A bigger one is refused when it is added. You have no limit. / Applied only to dealer-price loose pieces… / If the warehouse has not confirmed a picked-up return in this time, the warehouse manager is alerted once. | Maximum discount per line for each role. The owner has no limit. / Applies to loose pieces at dealer price. MRP and issued quotations are unaffected. / The warehouse manager is notified if a return is not confirmed in time. | Concise |
| Owner settings · `company-rules.tsx:92,114` | Loose-piece surcharge / Return SLA | Loose-piece charge / Return time limit | Matches the PDF; no jargon |
| Discount fields · `settings/discount-caps-form.tsx:40,43` | Sales staff max discount (%) / Manager max discount (%) | Sales staff limit (%) / Manager limit (%) | Concise |
| Notifications settings · `components/account/notifications-card.tsx:57,67,78` | Instant alerts on this device / You get an alert when / Nothing needs an alert for your role right now. | Notifications on this device / You will be notified when / No notifications apply to your role. | Canonical term |
| Face ID row · `components/account/passkey-row.tsx:11`, `passkey-manager.tsx:47,70,82` | Face ID & passkeys / Done. Next time, unlock with Face ID or your fingerprint. / … / No devices yet. You always have your password. | Face ID & fingerprint / Enabled. Use Face ID or your fingerprint at next sign-in. / … / No devices registered. Your password remains available. | Jargon removed |
| ID card settings · `profile-card.tsx:100,131` | What anyone who scans your ID card sees. Tap the pass to flip it. ID photos are managed by Graphics & Digital Marketing. / Anyone who scans the card can see it. | This is shown when your ID card is scanned. Tap to flip. / Visible to anyone who scans the card. | Concise |
| Staff page · `employees-view.tsx:201,1012,1055,504` | Managers, their teams and what each person can use. Staff sign in with their ID card or staff ID and their own password. | Managers, teams and permissions. | One line |
| Staff page · `employees-view.tsx:349,357,587,700` | No one reports to this manager yet. / Customize permissions (defaults applied) / Features | No team members assigned. / Customise permissions / Permissions | British spelling; one term |
| Device lines · `lib/device/ua.ts:31`, `employees/page.tsx:47` | bound {date} · seen {date} | registered {date} · last used {date} | Jargon removed |
| Reset device · `employees-view.tsx:858,859`, `dealer-manage.tsx:302,310` | Unbinds the current device so {name} can sign in on a new or reinstalled device. / No device is currently bound to this account. | Signs {name} out and allows a new device to be registered. / No registered device. | Consequence stated |
| Retired staff · `retired-staff.tsx:40,79,182` | Switched off when the old departments were retired. Activating one brings them back as Team… / Activate as Team / What do they do? | Inactive accounts from former departments. Activating restores the same Staff ID and ID card. / Activate for Operations / Assigned duties | Formal |
| Driver duty · `retired-staff.tsx:220`, `permission-switches.tsx:65,71` | No desk duty. In Warehouse & Logistics they open on the pickup scanner and are listed first when dispatch picks a driver… / Make driver | No desk duties. Warehouse & Logistics drivers have access to the pickup scanner. / Set as driver | Concise |
| Permission labels · `lib/auth/permissions.ts:33,34,342-352` | See MRP / See dealer price / Not available to INDFURN Team / You do not have this yourself | View MRP / View dealer price / Not available to Operations / Not included in your own permissions | Formal |
| Role label · `lib/types.ts:22` | Team | Operations | Glossary |
| Devices page · `devices-view.tsx:21-23` | Audit / Nobody is stopped. Sign-ins from a second device are listed below, so you can see who Enforce would stop. / Enforce / A second device is refused… | Monitor / No sign-in is blocked. Sign-ins from a second device are listed below. / Enforce / Sign-ins from a second device are blocked. Existing users sign in once more. | Plain meaning |
| Devices page · `devices-view.tsx:194,204` | For a lost tablet or a leaked password. Everyone except you has to sign in again. / Done. {n} sessions ended. | Use if a device is lost or a password is exposed. Everyone except you will be signed out. / {n} sign-ins ended. | "Session" removed; the figure counts sign-ins, not people |
| Dealers page · `dealers-view.tsx:227,236,403,447` | They are signed out at once and cannot sign in until you choose Resume access… / All access ends immediately and their linked phone and team logins stop working. This cannot be undone from here. / {n}/{n} seats / Every dealer has a salesperson | They will be signed out immediately. Access can be resumed later. / All access ends immediately, including team logins. This cannot be undone. / {n}/{n} logins / All dealers have a salesperson | Calm, exact |
| Dealer access picker · `catalogue-access-picker.tsx:446-943`, `lib/dealer/catalogue-access.ts:266` | {n} of {t} models visible / Model overrides / All models · {brands} / Under min | {n} of {t} products visible / Product exceptions / All products · {brands} / Below minimum | Canonical term |
| Trace tool · `trace-ref.tsx:24,80,120`, `screenshot-inspector.tsx:28,35,197` | Trace ref code / No staff or dealer login has that code. / Dealer ID / Runs on this device. The picture is not uploaded or saved. | Trace reference code / No matching login found. / Partner ID / Processed on this device only. Nothing is uploaded. | Glossary |
| Products page · `products-manager-view.tsx:816`, `product-lifecycle-card.tsx:80,81,94` | Retrieve / Retrieve to In stock / Hide a product that will not be back for a while: it leaves every catalogue but keeps its photos, colours and prices. Delete removes it for good. | Restore / Restore to stock / Hiding removes a product from every catalogue and keeps its details. Deleting is permanent. | Common verb |
| Hide / delete dialogs · `lifecycle-dialog.tsx:65,71` | This is permanent. The product, its colours and its photos are removed from every catalogue and list and cannot be brought back… | This permanently removes the product, its colours and photos. Past quotations and complaints are unaffected. | Consequence in two sentences |
| Hide / delete dialogs · `lifecycle-dialog.tsx:71` | It disappears from the staff and dealer catalogues, search, lookbooks and the kiosk, and cannot be quoted or enquired… | The product will be removed from all catalogues. Its details are kept and it can be restored at any time. | Concise |
| Product form · `product-form.tsx:602,612,629,641` | Send for Manager Approval / Send & add another / Save + new / Keep waiting | Send for approval / Send and add another / Save and add another / Continue waiting | Sentence case |
| Product form · `product-form.tsx:568`, `products/[id]/page.tsx:83` | No photo yet. Saving sends this product to Graphics: it stays hidden and goes live when they add one. | No photo added. The product will be sent to the Graphics team and published once photographed. | Formal |
| Approval note · `approval-copy.ts:2,4` | Submitted for Manager approval — will appear in the catalogue once approved. | Sent for approval. It will be published once approved. | No dash |
| Pending tabs · `(i)/pending/page.tsx:41-50` | Product Approvals / Needs Photos / To Price / Staff Awaiting ID Photo / New Staff to Verify / Waiting on Graphics / My Submissions / Dealer Requests | Product approvals / Photos required / Pricing required / ID photos required / Staff requests / With Graphics team / My submissions / Dealer requests | Sentence case, parallel |
| Pending empties · `pending/page.tsx:114,120,241,249,341` | No product is waiting for approval / Nothing is waiting for photos / No product is waiting for a price / Everyone has an ID photo / Nothing sent yet | No products awaiting approval / No photos required / No pricing required / All ID photos complete / No submissions yet | Parallel |
| Review · `pending/decision-panel.tsx:140,158,203`, `pricing-review.tsx:103`, `my-submissions.tsx:44` | Approve & Publish / Send Back for Changes / Why is it rejected? (optional) / Verify & Publish / Edit & Resubmit | Approve and publish / Request changes / Reason (optional) / Publish / Revise and resend | Precise verbs |
| Bulk approval · `approval-queue.tsx:222,234` | ⚠ {n} selected items have DP + GST above MRP. Uncheck them or confirm if intentional. / Confirm & Approve ({n}) | {n} selected items have DP + GST above MRP. Review before approving. / Approve {n} items | Formal |
| Bulk sheet errors · `lib/bulk-products.ts:508,337,712` | Row {n}: colour SKU {x} is not valid. Give a variant_sku. / Differs from the first row of this code | Row {n}: colour code {x} is not valid. Enter it in the variant_sku column. / Does not match the first row for this product code | "SKU" removed; heading kept |
| Import page · `import/page.tsx:24`, `import-view.tsx:340,361` | Download the current catalogue, edit it in Excel and upload it again. A blank cell keeps what is stored, and photos are never touched… / Nothing here. / Start over | Download the catalogue, edit it in Excel and upload it. Blank cells and photos remain unchanged. / No rows / Choose another file | Concise |
| Banner page · `banner-manager.tsx:214,249,403`, `banner-preview.tsx:22` | Slide updated. Home shows it now. / No slides yet. Home shows a lettered panel in this brand's colours. / Center | Slide updated. / No slides added. The brand panel is shown instead. / Centre | British spelling |
| Photo editors · `product-photo-editor.tsx:733,736,764,1037` | Crop & Fit / Rotate & Flip / Apply & Upload / Apply & Next / Center | Crop and fit / Rotate and flip / Apply and upload / Apply and next / Centre | Sentence case |
| Shades · `shades/shade-manager.tsx:46,55,174` | Switched off · / Add the colours you can make to order. You choose them per product. / Offer this shade | Inactive · / Add colours available to order, then assign them to products. / Available to order | Formal |
| Sales page · `scoreboard/page.tsx:29,54,55,146,165,180,206` | Scoreboard & Audit / Live Expo Scoreboard / B2B Price Audit Log / Sales Leaderboard / Quotes / Top Viewed & Quoted Models / No product was viewed with a customer or quoted on this day. | Sales performance & price audit / Expo performance / B2B price audit / Sales team ranking / Quotations / Most viewed and quoted products / No product activity on this day. | Executive tone |
| Expo leads · `leads-view.tsx:120`, `leads/page.tsx:25,65` | Salesman / Every visitor saved at the expo. Filter, then export the rows you see. / Assigned salesman | Salesperson / Expo visitors. Filter and export the list. / Assigned salesperson | Screen only; export headings unchanged |
| Demand · `(i)/demand/page.tsx:43,44,50,123` | Nothing saved yet / Designs your dealers save in their app appear here. / Most wanted / Show everything | No saved products / Products saved by your dealers will appear here. / Most saved / Show all | Formal, price-free |
| Card scans · `components/staff/card-scans-sheet.tsx:230,345` | Newest events first · visitor IPs hashed daily / Scans and button taps on public ID cards appear here in real time. | Newest activity first / Activity on public ID cards appears here. | Jargon removed |
| Staff photo queue · `staff-photo-queue.tsx:54,68,74` | Photo Request Pending / Upload Photo / All pending ID photos have been updated. | Photo requested / Upload photo / All ID photos are complete. | Sentence case |
| Add team member · `team-view.tsx:251,324,325,339` | Assign Staff & Send Photo Request / Ready ({n} KB WebP). Photo will be saved with the staff profile. / No photo uploaded — staff will be assigned to your team immediately… / Send Photo Request to Graphics instead | Add and request photo / Photo ready. / No photo added. The Graphics team will be asked to provide one. / Request photo instead | Fits 375px |
| Media tracker · `tracker-view.tsx:27,328,338` | Done / Photo done / Details ok | Completed / Photo complete / Details complete | Formal (temporary tool) |

### 5.9 System states

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Error page, offline · `components/error-panel.tsx:40,41` | This screen needs a connection / The tablet lost Wi-Fi while loading. Nothing you saved earlier is lost. Reconnect, then tap Try again. | Connection unavailable / Your saved work is secure. Reconnect, then try again. | Device-neutral |
| Error page, slow · `error-panel.tsx:44,45` | The server did not answer in time / The showroom network or our server is slow right now. Your saved drafts and quotations are safe… | This is taking longer than expected / Your saved work is secure. Please try again shortly. | Partners see this page too |
| Error page, other · `error-panel.tsx:48,49` | This screen could not be shown / Something on this page failed to load. Try again; if it keeps happening, go back to Home and open it from there. | This page is unavailable / Please try again, or return to Home. | Concise |
| App-level error · `app/global-error.tsx:11` | Something did not load · INDFURN | Page unavailable · INDFURN | Formal |
| Generic API error · `lib/api-utils.ts:35`, `lib/orders-client.ts:8` | Something went wrong. Try again. / Could not do that. Try again. | Unable to complete the request. Please try again. | One wording |
| Slow network · `lib/use-slow-status.ts:8` | Taking longer than usual on this network… still working | Still working. This is taking longer than usual. | Formal |
| Restored form · `components/draft-keeper.tsx:155,160` | Restored your unsaved draft. / Keep draft and hide this note | Your unsaved entries have been restored. / Keep | Not a quotation draft |
| Voice note · `components/voice-recorder.tsx:85,90` | The microphone is blocked. Allow it for this app in your browser settings, or type the problem instead. | Microphone access is required. Allow it in your browser settings, or describe the issue in writing. | Formal |
| Photo picker · `components/complaints/photo-picker.tsx:52,95` | That photo could not be read. Try another. / Only {n} photos can be attached. The first {n} were kept. | Unable to read this photo. Please choose another. / Maximum {n} photos. The first {n} were kept. | Pattern |
| Present / blocked API · `middleware.ts:206,212` | Present mode ended. Sign in again. / Exit Present mode to use this. | The presentation has ended. Please sign in again. / End the presentation to continue. | Canonical term |
| Install · `components/install-app-button.tsx:95,134`, `install-row.tsx:55,56` | Install App / Choose 'Install', not 'Create shortcut', for full-screen app mode | Install app / Select Install, not Create shortcut. | Sentence case |
| Device name · `lib/device-info.ts:99` | Installed App (PWA) | Installed app | Jargon removed |

**Notifications** (`lib/notifications/*`)

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| New complaint · `complaints.ts:45` | {ticket}, {item}. Tap to call or assess. | {ticket} · {item}. Awaiting assessment. | States the need |
| Assessed · `complaints.ts:58,59` | Assessment done · {ticket} / {name} assessed {firm}'s complaint. Ready for approval. | Assessment complete · {ticket} / {firm}'s complaint is awaiting your approval. | Says who must act |
| To partner, return · `complaints.ts:67,68` | Approved for return. Your return pickup QR is ready in the app. | Your return is approved. The pickup QR is available in the app. | Courteous |
| To partner, service · `complaints.ts:69-71` | Approved for Repair & Service. INDFURN will arrange it with you. / Approved for Technical Guidance. INDFURN will help you with this. / Approved for Spare Parts Supply. | Repair and service approved. INDFURN will contact you to arrange it. / Technical guidance approved. INDFURN will contact you. / Your spare parts request is approved. | Courteous |
| To partner, other · `complaints.ts:95,145,211` | Status updated. Tap to view details. / A driver and vehicle are assigned. Open the complaint to see them. / Your credit note is issued. | Your complaint has been updated. / A driver has been assigned for your pickup. / Your credit note has been issued. | Courteous |
| Decision, salesperson · `complaints.ts:102` | Company decision · {ticket} | Decision recorded · {ticket} | Formal |
| Operations · `complaints.ts:111-115` | New dispatch work / New return to receive / A return is on its way / New service job / New accounts work | New dispatch task / Return to receive / Return in transit / New service task / New accounts task | Canonical term |
| Driver · `complaints.ts:152` | You are the driver · {ticket} | Pickup assigned to you · {ticket} | Formal |
| Returns · `complaints.ts:168,182` | Check it in when it arrives. / Receiving has checked it in. | Awaiting check-in on arrival. / Checked in. Awaiting your confirmation. | States the need |
| Overdue · `lib/ops/sla.ts:37` | {firm}. It is past the time allowed for receiving and still needs your confirmation. | {firm}. The time limit has passed. Your confirmation is required. | Concise |
| Access approved · `dealers.ts:15,16` | Access Approved · INDFURN Partner Portal / Your Partner ID {id} is ready. Tap to accept the agreement and set your password. | Partner access approved / Your Partner ID is {id}. Please accept the agreement and set your password. | Title fits a lock screen |

### 5.10 WhatsApp messages and PDFs

None of the price-free messages gains a price. "Dear Customer," replaces "Hello there," when no name is known.

| Where (Screen / File) | Current Text | Proposed Formal Luxury Text | Why |
|---|---|---|---|
| Quotation · `share-buttons.tsx:67` | Hello {first}, thank you for visiting INDFURN. Your quotation {no} for {₹} (GST included) is attached. Subject to stock availability at the time of order confirmation. | Dear {first},<br><br>Thank you for your interest in INDFURN. Please find attached your quotation {no} for {₹} (GST included).<br><br>Availability is subject to stock at the time of order confirmation.<br><br>Warm regards,<br>INDFURN | "Visiting" is wrong for phone and field customers |
| Proforma invoice · `share-buttons.tsx:68` | Hello {first}, your INDFURN proforma invoice {no} for {₹} (GST included) is attached. Balance payable: {₹}. | Dear {first},<br><br>Please find attached your proforma invoice {no} for {₹} (GST included). Balance payable: {₹}.<br><br>Warm regards,<br>INDFURN | Formal |
| Follow-up · `today-followups.tsx:85` | Hello {name}, following up from INDFURN regarding your showroom discussion. | Dear {name},<br><br>Thank you for your interest in INDFURN. We would be pleased to assist with any questions about the pieces we discussed.<br><br>Warm regards,<br>INDFURN | Warm, not chasing |
| Lookbook · `lib/lookbook-shared.ts:47-53` | Hello {first}, sharing the INDFURN Product Lookbook PDF ({n} curated furniture designs) with finishes and specifications for your review. Note: {note} Please let us know which pieces you would like us to quote formally. Save my contact: {link} | Dear {first},<br><br>Please find attached your INDFURN lookbook, a selection of {n} pieces with colours and specifications.<br>Note: {note}<br><br>We would be pleased to prepare a formal quotation for the pieces you prefer.<br>Save my contact: {link}<br><br>Warm regards,<br>INDFURN | Formal, price-free |
| Lookbook share title · `lookbook-builder.tsx:246` | Sharing {n} curated INDFURN designs (specifications & finishes, price-free). | A selection of {n} INDFURN pieces with colours and specifications. | "Price-free" is an internal word |
| Partner enquiry, greeting · `lib/dealer/enquiry-text.ts:25` | Hello {first}, this is {sender} from {firm} ({id}). | Dear {first},<br>This is {sender} from {firm} ({id}). | Formal |
| Partner enquiry, close · `enquiry-text.ts:23` | Please confirm availability and the next steps. / Please review and place this with INDFURN. | Please confirm availability and advise on the next steps. / Please review and forward this enquiry to INDFURN. | An enquiry is not an order (agreement 1.5) |
| Enquiry lines · `enquiry-text.ts:21` | 1. {name} · {colour} · {code} · Qty {n} ({split}) · {link} | (unchanged, with "carton" for "box") | Works well |
| Invitation, new phone · `lib/dealer/messages.ts:16` | Here is your link to set up a new phone for *{firm}* on the INDFURN Partner Portal. | Please use the link below to register a new phone for *{firm}* on the INDFURN Partner Portal. | Formal |
| Invitation, close · `messages.ts:26,28` | {from} will share your 6-character verification code separately, by call or message. / This link works once and expires on {date}. | {from} will share your verification code separately. / This link is valid for one use, until {date}. | Concise |
| Approval · `messages.ts:51-54` | *Welcome to INDFURN Partner Portal* / Hello {name}, / The partner access for {firm} is approved. / Your team login for {firm} is approved. | *Welcome to the INDFURN Partner Portal* / Dear {name}, / We are pleased to confirm partner access for {firm}. / Your team login for {firm} has been approved. | Prestigious |
| Approval, steps · `messages.ts:59` | 1. Open the link on the same phone you registered with. If you registered inside the INDFURN app, open the app instead. | 1. Open the link, or the INDFURN app, on the phone you registered. | One sentence |
| Complaint call · `lib/complaints/shared.ts:183` | Hello {contact}, this is {staff} from INDFURN about your complaint, Ticket # {no}. | Dear {contact}, this is {staff} from INDFURN regarding your complaint, Ticket # {no}. | Formal |
| Quotation PDF · `lib/pdf/order-pdf.ts:255` | Rates are MRP and include GST. / Rates are before tax: GST {r}% is added to the taxable value. | Rates are MRP, inclusive of GST. / Rates exclude GST. GST {r}% is added to the taxable value. | Document language |
| Proforma PDF · `order-pdf.ts:269` | Bank details will be shared by your INDFURN sales contact. | Bank details will be provided by your INDFURN salesperson. | Canonical term |
| All PDFs, file properties · `order-pdf.ts:37`, `lookbook-pdf.ts:176`, `voucher-pdf.ts:59` | INDFURN Smart Catalogue | INDFURN | Visible in the PDF viewer |
| Brand panel · `lib/catalogue-shared.ts:86` | INDFURN Smart Collection | The INDFURN Collection | Prestigious |
| Lookbook PDF · `lookbook-pdf.ts:289,344,54` | Photo coming soon / AVAILABLE FINISHES / Colours and finishes are shown as accurately as photography and screens allow. Natural materials, production batches and lighting can make the delivered piece differ slightly… | Photograph to follow / AVAILABLE COLOURS / Colours are shown as accurately as photography allows. Natural materials and production may cause slight variation in shade, grain and texture. Please view a physical sample where an exact match is important. | Same meaning, shorter |
| Handover voucher · `voucher-pdf.ts:115,123,125` | Name of receiver / Shop seal / Return this copy to INDFURN, signed and sealed. | Received by / Company seal / Please return this copy to INDFURN, signed and sealed. | Formal |
| Tent card · `lib/qr/tent-cards.ts:259` | Scan to enquire on WhatsApp / Staff: scan to open the product | (unchanged) | Already correct |

---

## 6. Sensitive items: owner decisions

### 6.1 Installed app names (manifests)

| Where | Current | Approved | Impact |
|---|---|---|---|
| `app/manifest.webmanifest/route.ts` and `app/layout.tsx:41` | Indfurn Team | Indfurn Team (unchanged) | |
| `app/ops/manifest.webmanifest/route.ts`, `lib/ops/metadata.ts` | Indfurn Team | Indfurn Team (unchanged) | One Team app: the same name and icons on purpose |
| `app/owner/manifest.webmanifest/route.ts`, `owner/login/layout.tsx:14` | indfurn admin | Indfurn Admin | Still never named on `/login`. Installed phones may show the new name later, or only after reinstalling |
| `app/dealer/manifest.webmanifest/route.ts` | indfurn partner / short name indfurn | Indfurn Partner / Indfurn | First-letter capital |

**Decision (owner override): three apps only, `Indfurn` with a first-letter capital, no Operations app.** Manifest `id`, `start_url`, icons and colours must not change. The iOS titles, the `/account` install row ("Install Indfurn Team app") and any other screen naming the app change with the manifests.

### 6.2 Partner Agreement (`lib/dealer/legal-documents.ts`)

**Decision: NO. Do not edit this file and do not raise `DEALER_TERMS_VERSION`.** Any wording edit needs `DEALER_TERMS_VERSION` raised from 4 to 5, changes the acceptance hash, and sends every partner back to accept again before they can use the portal. The file also holds the consent screen points, so those are covered too.

For reference only, if a new version is ever raised for another reason:

| Current | Possible later wording |
|---|---|
| For your firm only. Never screenshot or forward them to outsiders. | For your firm only. Screenshots and forwarding are not permitted. |
| Price-free photos for your customers are fine. | Price-free photographs may be shared with your customers. |
| Works on this phone only. Firm owners answer for their team. | Valid on this phone only. The firm owner is responsible for the team. |

The agreement already fixes some interface words, which this proposal respects: Partner ID, team login, Wishlist, lookbook, verification code and the button "Accept & Continue".

### 6.3 Public staff ID card (`/id/<token>`)

Seen by outsiders and printed on every card's QR. No proposed text names the app, sign-in, owner, Operations or partner pages.

| Where | Current | Approved wording | Impact |
|---|---|---|---|
| `components/staff/revoked-credential.tsx:27` | This credential is inactive or revoked. Do not transact on behalf of {INDFURN}. | This card is no longer valid. The holder does not represent {INDFURN}. | The present wording is an instruction that reads ambiguously; this is a clear statement |
| `app/id/[token]/not-found.tsx:8` | This code does not match an INDFURN employee credential. | This code does not match an INDFURN employee card. | Plain |
| `components/staff/interactive-pass.tsx:311` | View back · Info / Flip to front | View details / View front | Staff preview changes too |
| `components/staff/credential.tsx:199,248,265` | Service & info / Emergency Call / Office Desk | Service details / Emergency call / Office desk | Sentence case |

**Decision: YES, all four rows, in Batch A.** These files must keep zero references to app names, `/login`, `/owner`, `/ops` or `/dealer`, in the HTML and in the scripts. The card's layout, QR and barcode do not change.

### 6.4 Printed expo QR message (`lib/qr/payload.ts:89`)

"Hello INDFURN, I'm interested in {product} ({code}), seen at {event}." is both the visitor's message **and** the text the staff scanner reads. Cards may already be printed. **Decision: NO, untouched.**

### 6.5 Specification label "Box dimensions" (`lib/specs.ts:71`)

"Carton dimensions" would match the glossary, but this label is also used to recognise custom details typed by hand. **Decision: NO, untouched.**

---

## 7. Deliberately unchanged

- **Stored values**: Ready stock, Made to order, Limited stock, Out of stock, assembly options, categories, departments, tags, colour names, `Indfurn` / `Vinmore`.
- **Excel**: every import and export heading (`sku_code`, `variant_sku`, `Assigned salesman`…) and sheet name.
- **Brand and unit terms**: INDFURN, VESLA, Wonderwud, General, Vinmore, Code, B2B / B2C, Cart, Quotations, brand taglines.
- **Text you edit yourself** in Settings: quotation disclaimer, PI terms, company details.
- **Filter names that code compares**: All, Active, Inactive, Retired, Driver, Warehouse Manager, Has photo, Has logo, dealer statuses. If one is changed, label and comparison move together.
- **Traces and watermarks**: "Ref ·" marks and watermark format. One effect to know: an Operations login with no department will read "Operations" instead of "Team" in its watermark.
- No delivery time or "expected dispatch" wording is added anywhere.

---

## 8. Execution plan

Three batches, **no SQL, no new dependency, no route change**. Each is separately checked and can be released alone.

**Before Batch A:** `onboarding-form.tsx`, `pickup-scanner.tsx`, `login-form.tsx` and `qr-scanner.tsx` hold your uncommitted scanner and paste-details work. That should be committed first so the copy change stays a clean, separate diff.

### [x] Batch A: showroom, navigation, catalogue, product, sign-in, public ID card
Sections 5.1, 5.2 (staff side), 5.3, 6.3, Rule 8 (after code step C1) and Rules 1 to 7, 10 to 16 on those files.
- **Code step A1, made-to-order note.** `ExtrasActions` in `components/product-extras.tsx` gets a required boolean `priced` and passes it to `MadeToOrder`, which picks one of the two texts in section 5.3. Staff page (`components/product-page.tsx:104`): `priced={payloadAccess(viewer) !== 'none'}`, which already covers Operations, Digital Marketing without MRP and Present without prices. Partner page (`components/dealer/product-view.tsx:68`): `priced={viewer.showPrices}`, which already covers Hide prices. Pass the boolean only, never a price. Confirm `payloadAccess` returns `'none'` in each of those staff cases.
- **Code step C1 (needed first).** Eight API files decide between "signed out" (401) and "not allowed" (403) by checking whether the message contains the word "session" (`lib/api-utils.ts` and the voucher, customers lookup / search, lookbook-pdf, gst verify, pending counts and search routes). A 401 is also what makes the app keep an unfinished form. Add `SIGNED_OUT_ERROR` and `authErrorStatus()` in a small client-safe `lib/auth/messages.ts`, use them in those eight files and in `lib/auth/session.ts`, then change the sentence.
- Use one shared constant for "No internet connection…": reuse `OFFLINE_ERROR` (`lib/net-action.ts`) in `lib/net.ts` and `lib/orders-client.ts`. `order-actions.tsx:45` compares that exact sentence today, so it must read the constant.
- `public/offline.html`: bump the offline cache name in `public/sw.js`, or installed phones keep the old page.

### [x] Batch B: customers, quotations, PDFs, WhatsApp, partner portal
Sections 5.4, 5.5, 5.6, 5.10 and the partner side of 5.2.
- `lib/carton.ts` changes together with `scripts/check-loose-pieces.ts:48-53`.
- Message builders keep their signatures and link checks: `lookbookMessage`, `buildEnquiryText`, `inviteMessage`, `approvalMessage`, `complaintGreeting`.

### [x] Batch C: complaints, Operations, admin, notifications, system states, app names
Sections 5.7, 5.8, 5.9, 6.1 and Rules 9 and 17, then Rules 1 to 16 on every file not yet covered.
- **Code step C2.** One mapper, `lib/db-messages.ts`, turns raw database messages into approved wording. Called from the existing helpers (`dbError` in both dealer action files, `friendlyDbError` / `rpcMessage` in `admin/products/actions.ts`) and wherever `error.message` is returned directly. Unmapped messages that already read well pass through; the original is always logged on the server.
- `lib/dealer/catalogue-access.ts` wording changes together with `scripts/check-catalogue-access.ts:279`.
- `lib/notifications/scope.ts` stays in step with `lib/notifications/complaints.ts`.

**Each batch also updates** the wording rules in `CLAUDE.md` and `DESIGN.md` (glossary added once, in `DESIGN.md`), the changed strings in `scripts/local-supabase/smoke.ts` (edited only, never run) and `docs/TASKS.md`.

---

## 9. Verification, for every batch

1. `npm run typecheck`, `npm run lint`, `npm run build`.
2. Pure checks: `check-loose-pieces`, `check-catalogue-access`, `check-qa-fixes`, `check-customer-paste`, `check-device-info`, `check-qr-decode` (each `npx tsx scripts/<name>.ts`). No database is started.
3. Text scan of `src/` for retired words in visible strings: "session", "SKU", "Supabase", "migration", "Dealer ID", "kiosk", "surcharge", "Tick", exclamation marks. Every remaining hit is explained.
4. Guardrail scan: `/id/*` has no app reference, `/login` has no `/owner/login`, price-free screens and messages have no ₹, MRP, DP or charge wording added, the made-to-order note shows its price-free version on a price-free screen, and `legal-documents.ts` and `DEALER_TERMS_VERSION` show no diff.
5. `git diff` review: no change to a route, column, RPC name, enum value, Excel heading or QR format.
6. In the browser with `npm run dev`, at 375, 768, 1024 and 1280px. Watch the tight spots: dock ("Tasks", "Quotations"), Home actions ("New quotation"), product page buttons, Close visit dialog, Pending tabs, customer rows, partner cart button.
7. Sign-out check for C1: with an open unsaved form, end the sign-in; the form must be kept and restored.
8. One of each PDF opened, and each WhatsApp message opened with and without a customer name. Nothing is sent.

Signed-in screens need logins for each role (owner, manager, sales, Digital Marketing, Operations, partner). Any role I cannot sign in to will be reported as not checked on screen.
