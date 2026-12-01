# PRODUCT REQUIREMENTS DOCUMENT (PRD): INDFURN SMART CATALOGUE

**Version:** 2.0 (Finalized Post-Team Review)  
**Company:** INDFURN (B2B Wholesale Furniture Distributor & Showroom, Kerala, India)  
**Hard Deadline (Phase 1 MVP):** Before **December 10, 2026** (Dealers Meet & Mini Expo)  
**Target Architecture:** Single Unified Next.js (App Router, TypeScript) + Supabase (PostgreSQL, Auth, Storage) Web App / PWA  

---

## 1. EXECUTIVE SUMMARY & STRATEGIC CONTEXT

### 1.1 Purpose
**INDFURN Smart Catalogue** is a mobile-first, standalone digital catalogue, showroom sales presentation, customer profiling, and order-confirmation web application. It replaces manual PDF catalogues, paper note-taking, and slow price/stock lookups during showroom visits and high-traffic expos.

### 1.2 Why This System Is Standalone (Decoupled by Design)
1. **Legacy ERP Migration Ahead:** INDFURN plans to replace its existing accounting/billing software soon. Therefore, this app MUST NOT directly couple to the legacy billing software or live inventory database.
2. **Risk Isolation ("Never Put All Eggs in One Basket"):** Management explicitly prioritizes security and blast-radius isolation (citing real-world corporate GitHub/password-manager breaches where a single compromised employee credential exposed source code and operations). Keeping the catalogue decoupled ensures zero risk to core accounting/inventory data.
3. **Assisted Sales Model (Not Self-Service Retail):** Unlike IKEA or a supermarket, INDFURN operates an assisted sales workflow where showroom presenters, field sales executives, and office staff guide every buyer.

### 1.3 Phased Delivery Boundary (Strict)
- **Phase 1 (Before December 10, 2026 — In-House & Expo MVP):** Exclusively for internal staff (`super_admin`, `sales_staff`, `warehouse_staff`). Must be 100% tested, fast, and bug-free internally before external exposure.
- **Phase 2 (Post-December 10, 2026 — External B2B Dealer Portal):** Onboard external furniture shop owners (`dealer_owner`) and their shop staff (`dealer_staff`) via a separate login portal on the same codebase/database. **Database schema and RBAC MUST be Phase 2–ready from Day 1**, while external dealer UI rolls out after Dec 10.
- **Phase 3 (Future Operational Backlog):** Security gate outgoing vehicle photo logging, AI visual photo search (`pgvector`), and Supplier/Vendor registration with GST Health verification.

---

## 2. CORE BUSINESS RULES & DOMAIN LOGIC

### 2.1 Dual Own-Brands + General Agency Pool (3 Brand Pools)
INDFURN handles ~300 core furniture products (each with multiple color variants). To prevent price wars and territorial disputes when two competing dealers operate in the same town (e.g., two furniture shops in Malappuram where one dealer buys 50 items and demands exclusivity), products are structured into **3 pools**:
1. **`WESTLA`** — INDFURN Own Brand 1 (~150 products; distinct styling/finish/branding/tags).
2. **`WONDERWOOD`** — INDFURN Own Brand 2 (~150 products; distinct styling/finish/branding/tags).
3. **`GENERAL`** — Third-party distributed/agency brands (e.g., *Mango* chairs) that are NOT exclusive to any single dealer.

> **Display names (Update 1, owner review 2026-12):** the stored values stay `WESTLA`, `WONDERWOOD`, `GENERAL`, but every screen, sticker and export says **VESLA** (*Vividly Modern*), **Wonderwud** (*Furniture with natural character*) and **General**. Wherever this document says Westla or Wonderwood it means those two brands. Excel import accepts either spelling.

**Non-Negotiable Brand Presentation Rule:**
- **`GENERAL` MUST be automatically included BY DEFAULT in every brand view:**
  - `Westla` view = `Westla` + `General`
  - `Wonderwood` view = `Wonderwood` + `General`
  - `Both` view = `Westla` + `Wonderwood` + `General`
- Provide an optional filter pill to view `General` only if staff wants to browse agency products directly.

### 2.2 Pricing Model & Negotiation Philosophy
- **Two Stored Base Prices per Product:**
  - **`mrp_price` (Maximum Retail Price):** Customer-facing list price (typically ~50% markup above DP, i.e., DP ≈ 50% off MRP).
  - **`dp_price` (Dealer Price):** Confidential wholesale price for B2B dealers.
- **Visibility Rules by Customer Segment:**
  - **B2B Dealers (Registered & Unregistered):** Staff sees **MRP** (reference) + **DP** side-by-side.
  - **Walk-in Retail (B2C):** Staff sees **MRP ONLY** (`dp_price` hidden from presentation view).
  - **Architects / Interior Designers / Institutional:** Staff sees **MRP ONLY** by default, with manual negotiation discount (typically 20%–35%, case-by-case up to DP—never auto-revealing DP on screen).
- **Why NO Fixed Discount Slabs:** Maintaining fixed automatic discount tiers across 300 products is operationally impractical because discounts depend on item demand (hot-cake items vs. slow-moving stock) and customer relationship.
- **Required Negotiation UX:** Provide a **manual per-item discount control** supporting **both Percentage (`%`) and Flat Amount (`₹`)** (with clean rounding option) during live presentation and inside the Cart/Draft.

### 2.3 Zero-Lost-Leads Data Policy & Organic Growth
- **Save EVERY Visitor:** Even walk-in Retail customers MUST be saved to the database. Every contact is a valuable remarketing asset for future product launches and dry-market follow-ups.
- **No Bulk Legacy Dealer Import:** Do NOT migrate 300–400 historical dealers upfront. Build the customer database organically as visitors/dealers interact.
- **Smart Returning-Customer Deduplication:**
  - When onboarding a visitor, automatically search existing records in strict priority order:
    1. **GSTIN first** (critical because different partners or employees from the same dealership may visit on different days).
    2. **Mobile Number second** (for Retail, Architects, and Unregistered dealers).
  - If a match exists, surface a **"Returning Customer" card** displaying **Visit Count** (privileged/regular indicator), last visit date, past interested categories/products, and previous drafts/PIs—then log a new `customer_visits` entry without duplicating the customer profile.

### 2.4 GST Health Check (Bad-Debt Protection)
- **Business Context:** INDFURN previously suffered a ₹10 Lakh credit bad debt from a sofa party whose financial distress could have been spotted via GST filing behavior.
- **Rule:** Whenever a `B2B_REGISTERED` dealer's 15-character GSTIN is entered, fetch their live GST profile and **12-month Return Filing History (GSTR-1 & GSTR-3B)** via a paid GSP API (Sandbox / MasterGST / ClearTax) + ROC/company details where available.
- **Non-Blocking Guidance:** GST Health informs credit/payment terms and staff treatment—it NEVER blocks logging the visitor or showing the catalogue.

### 2.5 Quotation vs. Proforma Invoice (PI) Policy
- **Quotation (`QT`):**
  - Preliminary enquiry document. **Does NOT require stock verification.**
  - Mandatory disclaimer on PDF: *"Subject to stock availability at the time of order confirmation."*
  - **Business Policy:** Used primarily for **Retail (B2C), Architects, and Institutional/Corporate** enquiries (e.g., corporate office chair quotes). Management discourages sending B2B Quotations unless an order is confirmed (because unconfirmed dealers use price sheets to bargain with competitors). Keep the button available for authorized staff discretion, displaying a subtle policy reminder badge when the active customer is B2B.
- **Proforma Invoice (`PI`):**
  - Represents a serious **order commitment** (sales closure tool generated live while the customer is seated—typically 10–15 items max).
  - **Mandatory Gate:** Staff MUST manually verify physical stock (via their office/warehouse terminal) and click **"Confirm Stock Verified"** before locking the PI.
  - **Immutability:** Once locked and shared, a PI MUST NEVER be silently edited inside this app (final dispatch/billing adjustments happen in the billing system; if a revised PI is needed, create a new revision).

### 2.6 Advance Payment Incentive & Expirable Payment Link
- **Why Payment Link (Not UPI QR Only):** Standard UPI has ₹1 Lakh daily/transaction limits, and B2B buyers often cannot scan large payments from an employee's phone. Using a Razorpay/Cashfree **Expirable Payment Link** solves this: clicking the link offers **UPI QR, UPI ID, and Net Banking** (no beneficiary-addition wait time).
- **Advance Payment Incentive Rule:** To encourage instant order confirmation and cash flow, INDFURN offers a configurable prompt-payment discount (default **10%**, editable in Admin Settings) calculated **strictly on the Advance Amount Paid**:
  - *Example (Order Total = ₹1,00,000, Incentive Rate = 10%):*
    - Full advance `₹1,00,000` → Discount `₹10,000` → Net Payable `₹90,000` (Balance `₹0`).
    - Partial advance `₹50,000` → Discount `₹5,000` → Total Deducted `₹55,000` → Balance Payable `₹45,000`.
    - Token advance `₹10,000` → Discount `₹1,000` → Total Deducted `₹11,000` → Balance Payable `₹89,000`.
- **Offline Advance Support:** If a showroom visitor pays advance via **Cash** or direct **NEFT/RTGS**, staff can check **"Record Offline Advance"**, enter amount/mode/reference, and apply the exact same advance discount math.

### 2.7 Strict Non-Public QR Policy
- **100% Display Tagging + Box Tagging:** Every showroom/expo display item gets a QR sticker. Warehouse boxes/multi-piece sets get a QR sticker on the primary identifiable box/part (practicality rule: unopened multi-unit cartons like 6-piece Mango packs are tagged on the outer carton).
- **Authenticated-Only Resolution:** Scanning a QR code with a random external phone camera MUST NOT reveal prices or internal details (redirect to `/login`). QR codes resolve ONLY inside the authenticated app according to the logged-in user's role.

---

## 3. SYSTEM ARCHITECTURE & TECH STACK

### 3.1 Single App, Single Database, Dual Login Portals
- **Unified Codebase & Database:** All 4 user contexts (Showroom, Field Sales, Warehouse/Drivers, and Phase 2 External Dealers) share ONE Next.js app and ONE Supabase Postgres database so every product/price update propagates instantaneously everywhere.
- **Two Separate Login Portals:**
  1. **`/login` (Internal Staff Portal):** Serves `super_admin`, `sales_staff`, and `warehouse_staff`. Supports **Employee ID Card QR Scan + Mandatory Password** OR manual Employee ID + Password. UI automatically adapts based on user role.
  2. **`/dealer/login` & `/dealer/signup` (Phase 2 External Dealer Portal):** Separate clean branded login/signup for external dealers (Username + Password, Admin Approval, NO OTP).

### 3.2 Tech Stack & Libraries
| Layer | Choice | Notes |
| :--- | :--- | :--- |
| **Framework** | Next.js 15+ (App Router, TypeScript) | Frontend UI + Secure API Routes / Server Actions |
| **UI & Styling** | Tailwind CSS + shadcn/ui + Lucide Icons | Amazon-inspired mobile-first responsive UI |
| **Backend & DB** | Supabase (PostgreSQL + Auth + Storage) | Strict RLS on every table; Storage for WebP images |
| **Validation** | Zod + React Hook Form | Shared client & server validation schemas |
| **QR Scan & Print** | `html5-qrcode` + `qrcode` | Continuous mobile camera scan + sticker generation |
| **PDF Engine** | `@react-pdf/renderer` or `jspdf` + `jspdf-autotable` | Quotation PDF, Locked PI PDF, A4 & Thermal QR sheets |
| **Images** | `browser-image-compression` + HTML5 Canvas | Client-side WebP (~100–150KB) + optional Brand/SKU watermark |
| **Excel/CSV** | `xlsx` (SheetJS) or `papaparse` | Bulk ~300 product import + Expo Lead export |
| **PWA / Offline** | `@serwist/next` (or `next-pwa`) | Offline caching ONLY for internal staff (NEVER for external dealers) |
| **Integrations** | GSP API Adapter + Razorpay/Cashfree Adapter | Both MUST ship with `MOCK_MODE=true` fallbacks for zero-blocker dev/testing |
| **Hosting** | Vercel (primary for Dec 10) + AWS Ubuntu VPS (Docker) | Include production multi-stage `Dockerfile` (`output: 'standalone'`) |

---

## 4. ROLE-BASED ACCESS CONTROL (RBAC) MATRIX

| Capability | `super_admin` | `sales_staff` | `warehouse_staff` (Godown & Drivers) | `dealer_owner` *(Phase 2)* | `dealer_staff` *(Phase 2)* |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Login Portal** | `/login` | `/login` | `/login` | `/dealer/login` | `/dealer/login` |
| **Product / Variant CRUD & Bulk Excel** | Full | Read Only | Read Only | Read Only (Assigned) | Read Only (Assigned) |
| **View MRP** | Yes | Yes | **NO (Hidden)** | Yes | Yes (Marked-up) |
| **View DP (Dealer Price)** | Yes | B2B Only | **NO (Hidden)** | Yes | **NO (Stripped at API)** |
| **Customer Onboarding & GST Check** | Yes | Yes | **NO** | **NO** | **NO** |
| **Global Search & QR Scanner** | Yes | Yes | **Yes (Core UI)** | Yes (Assigned SKUs) | Yes (Assigned SKUs) |
| **Cart, Negotiation, Quotation & PI** | Yes | Yes | **NO** | **NO (Enquiry Only)** | **NO (Enquiry Only)** |
| **Expirable Payment Link & Advance** | Yes | Yes | **NO** | **NO** | **NO** |
| **Damage / Return Claim Photo Logger** | Full + Resolve | Yes | **Yes (Core UI)** | **NO** | **NO** |
| **Employee & Dealer Approvals** | Yes | **NO** | **NO** | Own Staff Only | **NO** |
| **Offline PWA Caching** | Yes | Yes | Yes | **NO (Online-Only)** | **NO (Online-Only)** |

---

## 5. PHASE 1: DETAILED MODULE SPECIFICATIONS (BEFORE DEC 10)

### MODULE 1: Internal Staff Auth & Employee ID Card QR Login
- **Employee Registry (~40 Staff):** Admin creates staff with `employee_code` (e.g., `EMP-014`), `full_name`, `phone`, `designation`, `department`, `role`, `is_active`, and initial password.
- **ID Card QR + Password Flow (`/login`):**
  1. Staff taps **"Scan Employee ID Card"** (or types `employee_code` manually).
  2. Scanning the ID Card QR (which stores ONLY `employee_code`) calls `/api/auth/employee-lookup` to verify active status and display a personalized greeting (e.g., *"Welcome, Saddam — Sales Executive"*).
  3. **Mandatory Password Entry:** Staff MUST manually type their personal password to authenticate via Supabase Auth. *(Never allow QR-only login—prevents impersonation via a photographed ID card.)*
- **Admin Employee QR Studio:** Generate/download printable QR codes for employee ID cards (can also encode a clean non-sensitive ID payload mapped server-side).

### MODULE 2: Admin Product Manager, Bulk Upload & QR Sticker Studio *(BUILD & DEPLOY FIRST — DAYS 1–3)*
*Deployed first so office staff can upload ~300 products while remaining modules are built.*
1. **Product & Color Variant CRUD (`/admin/products`):**
   - Fields: `sku_code` (unique uppercase), `name`, `brand` (`WESTLA` | `WONDERWOOD` | `GENERAL`), `sub_brand` (e.g., `Mango`), `categories` (**multi-category array**, e.g., `["Dining Chair", "Armless Chair"]`—one item must appear across all tagged categories), `description`, `specs` (JSONB: dimensions, material, weight, warranty), `manufacturer_info`, `pieces_per_set`, `dp_price`, `mrp_price`, `gst_rate` (default `18`), `is_active`.
   - **Variants (`product_variants`):** Multiple colors per product (`variant_sku`, `color_name`, `color_hex`, optional `price_delta`, multi-angle `images[]`, `is_hero` boolean to designate the primary fast-moving color shown as the card thumbnail).
2. **Client-Side WebP Compression & Optional Watermark:**
   - Compress every uploaded image in the browser to **WebP** (max 1200px width, ~100–150KB) before uploading to Supabase Storage.
   - Optional checkbox to stamp a subtle corner watermark (`Brand + SKU Code`) via HTML5 Canvas.
3. **Bulk Excel / CSV Import *(Value-Add)*:**
   - Downloadable `.xlsx` template -> upload -> Zod row-by-row validation preview -> batch upsert into `products` and `product_variants`.
4. **Printable Product & Box QR Sticker Studio (`/admin/qr-studio`):**
   - Multi-select products/variants/brands -> export print-ready PDF in two formats:
     - **A4 Sticker Grid** (24 or 40 labels/page).
     - **Thermal Roll Label** (50x25mm or 50x50mm).
   - Sticker content: Scannable QR (`https://<domain>/p/<SKU>`), Brand, SKU Code, Product Name, Color Name, and optional Box/Set label.

### MODULE 3: Customer Onboarding, Smart Auto-Lookup & GST Health Check
1. **Guided Conversational Onboarding Flow (`/customers/new`):**
   - Follow this exact natural order (fast, minimal friction, **NO Email ID field**):
     1. **Auto-Lookup Bar / Live Check:** As GSTIN or Mobile Number is typed, auto-query `/api/customers/lookup`. If found, show **"Returning Visitor"** card (Visit Count, last visit date, past interested items/categories) with a 1-tap **"Start New Visit Session"** button.
     2. **Personal Name** (`full_name` — required).
     3. **Mobile Number** (`mobile_number` — 10 digits, required).
     4. **WhatsApp Number:** Checkbox `"Same as Mobile"` (checked by default; unchecking reveals `whatsapp_number`).
     5. **Business / Firm Name** (`business_name` — optional/skippable for Retail).
     6. **Customer Segment:** `B2B_REGISTERED` | `B2B_UNREGISTERED` | `RETAIL` | `ARCHITECT_DESIGNER`.
     7. **GSTIN & GST Health Check** *(shown for `B2B_REGISTERED` or optionally for `ARCHITECT_DESIGNER`)*:
        - Enter 15-char GSTIN -> tap **"Fetch & Check GST Health"** -> calls `/api/gst/verify`.
        - **30-Day Server-Side Cache (`gst_cache`):** Return cached JSON in <100ms if `< 30 days` old; otherwise call configured GSP API (**Sandbox / MasterGST / ClearTax** adapter with `GST_MOCK_MODE=true`).
        - Displays Legal Name, Trade Name, Registered Billing Address, Active/Cancelled Status, and **12-Month Return Filing Timeline** (GSTR-1/3B) with traffic-light badge: 🟢 `HEALTHY`, 🟡 `CAUTION`, 🔴 `HIGH_RISK`.
        - Auto-fills `business_name` and `billing_address`.
     8. **Shipping Address:** Checkbox `"Same as Billing Address"` (checked by default; unchecking reveals `shipping_address`).
     9. **Assigned Sales Executive** *(for B2B)*: Toggle `"Existing Salesman?"` -> dropdown of active INDFURN sales executives (e.g., 4–5 executives) or `None`.
     10. **Visiting Card Capture:** Front & Back camera/file inputs (compressed to WebP ~100KB). **Manual typing only—no OCR.**
     11. **Session Brand Selection:** Staff selects **`Westla` (+ General)** | **`Wonderwood` (+ General)** | **`Both` (+ General)** -> launches Catalogue immediately with this customer set as the **Active Session Customer**.
2. **Expo Lead & Visit History Export (`/admin/leads`):**
   - Filterable table of all visitors & visits (date range, Expo tag, segment, GST health, salesman) + **One-Click `.xlsx` Export** including visiting card image links, visit counts, interested products, and Quotation/PI statuses.

### MODULE 4: Amazon-Style Mobile Catalogue, Global Bar, Authenticated QR & Warehouse Mode
1. **Persistent Global Top Bar (Pinned on EVERY Internal Screen):**
   - **Global Search Input:** Instant search by Product Name, SKU, or Category. Tapping Search opens clean, tappable **Category Keyword Chips** (e.g., `Office Chair`, `Dining Chair`, `Armless Chair`, `Lounge Chair`, `Tables`) — avoids cluttered category menus on phones.
   - **Pinned QR Scanner Button:** Launch camera scanner from any screen in 1 tap (no pressing Back repeatedly).
   - **Active Customer Context Pill** *(Sales/Admin)*: Displays active customer name, segment (`B2B` / `RETAIL` / `ARCHITECT`), active brand pool, and Cart item count.
2. **Catalogue Grid (`/catalogue`):**
   - Brand pills: **`Westla`**, **`Wonderwood`**, **`Both`** (auto-includes **`General`**), plus optional `General Only` chip.
   - Product cards: Hero Image (WebP, Lazy Loaded), Brand Badge, Product Name, SKU, Color dots, and segment-appropriate price (MRP + DP for B2B; MRP only for Retail/Architect).
3. **Amazon-Style Product Detail Page (`/products/[id]` & `/p/[sku]`):**
   - **Hero Image** + swipeable **Multi-Angle Gallery**.
   - **Interactive Color Swatches:** Tapping any color instantly swaps displayed photos and active `variant_sku`.
   - **Negotiation & Cart Strip *(Sales/Admin Only)*:**
     - Shows base price (`DP` + reference `MRP` for B2B; `MRP` only for Retail/Architect).
     - **Quantity selector** (`- 1 +`).
     - **Manual Discount input:** Toggle `%` or `₹` -> live preview of **Net Unit Price** and **Line Total**.
     - **"Save to Draft / Add to Cart"** button (saves negotiated price into active customer's draft and logs product interest against the current `customer_visits` record).
   - Scrollable **Features, Dimensions/Specs, Pieces-per-Set & Manufacturer Details**.
4. **In-App QR Scanner (`/scan`) & Strict `/p/[sku]` Guard:**
   - Continuous camera scanning via `html5-qrcode`; parses `https://<domain>/p/<SKU>` or raw `<SKU>`.
   - **Strict Auth Guard:** Unauthenticated visits to `/p/[sku]` redirect straight to `/login` (ZERO public product/price exposure).
5. **Distraction-Free Warehouse / Driver UI (`warehouse_staff` role):**
   - Landing screen has ONLY **Search Bar** (with category chips) and a large **Scan Product / Box QR** button.
   - Product view shows ONLY: High-contrast photos, Brand, SKU, Color Swatches, Pieces-per-Set, Specs (**NO prices, NO cart, NO customer pages**), plus **"Log Damage / Return Claim"** button.
6. **Damage / Return Claim Logger (`/claims/new` & `/admin/claims`):**
   - Pre-filled with scanned SKU/Variant.
   - Captures: Claim Type (`MANUFACTURING_DEFECT`, `TRANSIT_DAMAGE`, `MISSING_PART`, `CUSTOMER_RETURN`), optional Customer link, 1–4 compressed damage photos, notes, timestamp, and `logged_by`.
   - Admin review workflow: `OPEN` → `UNDER_REVIEW` → `RESOLVED` / `REJECTED`.
7. **Offline Expo Mode (Internal Staff PWA):**
   - Service worker caches app shell, product metadata JSON, and viewed/prefetched WebP thumbnails so presentations run smoothly during Expo hall network drops. Show subtle Online/Offline badge.

### MODULE 5: Cart / Draft → Quotation OR Locked PI → Expirable Payment Link & Advance Discount
1. **Active Cart / Draft (`/orders/[id]`):**
   - Lists all saved/negotiated items for the active customer with per-item editable Quantity and Manual Discount (`%` or `₹`).
   - Displays Subtotal, Item Discounts, GST Split (`CGST 9% + SGST 9%` for intra-state Kerala, or `IGST 18%` for inter-state), and Grand Total.
   - **Two Action Paths:**
     - **Path A — Generate Quotation (`QT-YYYY-XXXX`):**
       - **No stock check required.**
       - If active customer is `B2B`, display a non-blocking confirmation note: *"Policy Reminder: Avoid sharing B2B quotations unless confirmed."*
       - Generates branded **Quotation PDF** (Product thumbnails, names, quantities, rates, totals, *"Subject to stock availability"* disclaimer) + One-Click **WhatsApp Share** & PDF Download.
     - **Path B — Generate Proforma Invoice (`PI-YYYY-XXXX`):**
       - Click **"Proceed to PI (Verify Stock)"** -> Status moves to `PENDING_STOCK_CHECK`.
       - Staff manually verifies physical stock on their office terminal, edits verified quantities if short, adds stock notes, and clicks **"Confirm Stock Verified"** (`STOCK_VERIFIED`, recording `verified_by` and `verified_at`).
       - Click **"Lock & Generate PI"** -> assigns sequential PI number, snapshots all line items/prices/GST, **locks the PI permanently** (`PI_LOCKED`), generates branded **PI PDF** (Company header, GSTIN, Bank Details, Billing & Shipping Address, Advance Discount summary), and enables One-Click **WhatsApp Share**.
2. **Advance Payment & Incentive Module (On `PI_LOCKED` Screen):**
   - **Advance Discount Calculator:** Staff enters **Advance Amount** (partial or full) and sees real-time calculation:
     - `advance_discount_amount = advance_amount * (advance_discount_rate / 100)` (default rate `10%`, configurable in `/admin/settings`).
     - `balance_payable = grand_total - advance_amount - advance_discount_amount`.
   - **Collection Option 1 — Expirable Payment Link (`/api/payments/create-link`):**
     - Staff picks Expiry Duration (default 15–60 mins) -> generates Razorpay/Cashfree **Expirable Payment Link** (supports **UPI QR + UPI ID + Net Banking**; includes `PAYMENT_MOCK_MODE=true` simulator for testing).
     - Displays shareable **WhatsApp Payment Link** button + on-screen scannable QR + live countdown timer.
     - **Signed Webhook (`/api/webhooks/razorpay`):** Constant-time HMAC-SHA256 verification, idempotent transaction logging (UTR + payment method), auto-updates PI to `ADVANCE_PAID` or `FULLY_PAID` and updates `advance_paid`, `advance_discount_amount`, and `balance_payable`.
   - **Collection Option 2 — Offline Cash / Bank Transfer Advance:**
     - Staff selects **"Record Cash / Bank Advance"**, enters amount, mode (`CASH` | `BANK_TRANSFER`), and reference note -> updates PI status and applies the configured advance discount cleanly.

---

## 6. PHASE 2: EXTERNAL B2B DEALER PORTAL (POST-DEC 10 — SCHEMA READY NOW)

*Do NOT activate for external users before Dec 10; build clean schema & RLS support now so UI plugs in immediately post-Expo:*
1. **Separate Dealer Portal (`/dealer/login` & `/dealer/signup`):**
   - Shared privately by INDFURN salesmen as an installable PWA (or optional wrapped WebView APK later)—never listed publicly on Play Store.
   - **No OTP Required:** Dealer registers with `shop_name`, `owner_name`, `phone`, `gstin`, `username`, and `password`.
   - Status defaults to `PENDING` -> displays *"Account Creation Pending Approval"* screen.
2. **Admin Approval & Per-Dealer Catalogue Controls:**
   - Admin approves dealer, assigns **Brand Pool** (`WESTLA` or `WONDERWOOD`, auto-including `GENERAL`), optionally toggles individual SKU visibility (`dealer_catalogue_rules`), and assigns their **INDFURN Sales Executive**.
3. **Dealer Owner vs. Dealer Staff & Markup Engine:**
   - `dealer_owner` sees **DP**, configures global/category/SKU **Markup** (`%` or `₹`), and creates `dealer_staff` sub-accounts.
   - `dealer_staff` ONLY receives calculated `marked_up_price` (`dp_price` strictly stripped server-side).
4. **Online-Only & Anti-Download Protection:**
   - Strictly online (NO offline PWA cache for external dealers so Admin can revoke/block access instantly).
   - Disable image/PDF direct downloads; serve watermarked images.
   - Optional `can_share` permission for trusted dealers: sharing requires logging `recipient_name` + `recipient_phone` into `share_logs` before triggering WhatsApp.
5. **Shop-Floor QR Scan & Stock Enquiry (Strictly NO Self-Ordering):**
   - Dealers scan QR codes on display furniture in their own showrooms to check specs/colors.
   - Two action buttons ONLY: **"Send Stock Enquiry"** (opens WhatsApp to their assigned INDFURN salesman with pre-filled SKU/product/color) and **"Call Salesman"**.
   - **No self-ordering:** Prevents dealers from abandoning shop stocking and protects INDFURN's fixed weekly route-wise delivery schedules (e.g., Monday Nilambur, Tuesday Perinthalmanna).

---

## 7. PHASE 3: FUTURE OPERATIONAL BACKLOG
- **Security Gate Dispatch Photo Logger:** Gate security logs outgoing delivery vehicle photos + timestamps.
- **AI Visual Product Search:** `pgvector` image embeddings on ~300 products for camera-based similarity search.
- **Vendor Registration:** Supplier onboarding using the existing GST Health Check + Approval workflow.

---

## 8. DATABASE SCHEMA BLUEPRINT (14 SUPABASE TABLES)

Implement via idempotent SQL migrations (`001_initial_schema.sql`, `002_rls_policies.sql`):

1. **`profiles`**: `id` (UUID PK → `auth.users`), `employee_code` (unique nullable), `username` (unique nullable), `full_name`, `phone`, `designation`, `department`, `role` (`super_admin`, `sales_staff`, `warehouse_staff`, `dealer_owner`, `dealer_staff`), `dealer_org_id` (nullable FK), `approval_status` (`APPROVED`, `PENDING`, `REJECTED`), `assigned_salesman_id` (nullable FK), `can_share` (bool default false), `is_active` (bool default true), timestamps.
2. **`dealer_orgs`** *(Phase 2)*: `id`, `shop_name`, `gstin`, `assigned_brand` (`WESTLA`, `WONDERWOOD`, `BOTH`), `default_markup_type` (`PERCENT`, `FIXED`), `default_markup_value`, `created_at`.
3. **`products`**: `id`, `sku_code` (unique not null), `name`, `brand` (`WESTLA`, `WONDERWOOD`, `GENERAL`), `sub_brand` (nullable), `categories` (text[] with GIN index), `description`, `specs` (JSONB), `manufacturer_info`, `dp_price` (numeric(10,2)), `mrp_price` (numeric(10,2)), `gst_rate` (default 18.00), `pieces_per_set` (int default 1), `tags` (text[]), `is_active`, timestamps.
4. **`product_variants`**: `id`, `product_id` (FK cascade), `variant_sku` (unique), `color_name`, `color_hex`, `price_delta` (default 0), `images` (text[]), `is_hero` (bool default false), `is_active`.
5. **`dealer_catalogue_rules`** *(Phase 2)*: `id`, `dealer_org_id`, `product_id`, `is_visible`, `custom_markup_override`.
6. **`customers`**: `id`, `full_name`, `mobile_number` (indexed), `whatsapp_number`, `business_name`, `segment` (`B2B_REGISTERED`, `B2B_UNREGISTERED`, `RETAIL`, `ARCHITECT_DESIGNER`), `gstin` (unique nullable, indexed), `gst_health_status` (`HEALTHY`, `CAUTION`, `HIGH_RISK`, `NOT_CHECKED`), `billing_address`, `shipping_address`, `assigned_salesman_id`, `default_brand_view` (`WESTLA`, `WONDERWOOD`, `BOTH`), `card_front_url`, `card_back_url`, `visit_count` (int default 1), `last_visited_at`, `notes`, `created_by`, `created_at`.
7. **`customer_visits`**: `id`, `customer_id` (FK cascade), `handled_by`, `event_tag` (default `'DEC_2026_EXPO'`), `brand_presented`, `interested_categories` (text[]), `interested_product_ids` (UUID[]), `visit_notes`, `visited_at`.
8. **`gst_cache`**: `gstin` (PK), `legal_name`, `trade_name`, `status`, `address`, `filing_history` (JSONB), `health_rating` (`HEALTHY`, `CAUTION`, `HIGH_RISK`), `raw_response` (JSONB), `fetched_at`, `expires_at` (`fetched_at + 30 days`).
9. **`orders_quotes`**: `id`, `doc_type` (`DRAFT`, `QUOTATION`, `PI`), `doc_number` (unique nullable), `customer_id` (FK), `visit_id` (nullable FK), `created_by`, `status` (`DRAFT`, `QUOTATION_SENT`, `PENDING_STOCK_CHECK`, `STOCK_VERIFIED`, `PI_LOCKED`, `ADVANCE_PAID`, `FULLY_PAID`, `CANCELLED`), `pricing_tier` (`DP`, `MRP`), `subtotal`, `item_discount_total`, `advance_paid`, `advance_discount_rate`, `advance_discount_amount`, `advance_payment_mode` (`PAYMENT_LINK`, `CASH`, `BANK_TRANSFER`), `gst_type` (`INTRA_STATE`, `INTER_STATE`), `gst_amount`, `grand_total`, `balance_payable`, `verified_by`, `verified_at`, `locked_at`, `notes`, timestamps.
10. **`order_items`**: `id`, `order_id` (FK cascade), `product_id`, `variant_id`, `sku_snapshot`, `name_snapshot`, `color_snapshot`, `image_snapshot`, `requested_qty`, `verified_qty`, `base_unit_price`, `discount_type` (`PERCENT`, `FIXED`), `discount_value`, `net_unit_price`, `gst_rate`, `line_total`.
11. **`payment_links`**: `id`, `order_id` (FK), `gateway` (`RAZORPAY`, `CASHFREE`, `MOCK`), `gateway_link_id` (unique), `short_url`, `qr_image_url`, `amount`, `advance_discount_rate`, `status` (`ACTIVE`, `PAID`, `EXPIRED`, `CANCELLED`), `expires_at`, `utr_number`, `payment_method`, `paid_at`, `raw_webhook` (JSONB), `created_at`.
12. **`damage_claims`**: `id`, `product_id`, `variant_id`, `sku_scanned`, `customer_id`, `claim_type` (`MANUFACTURING_DEFECT`, `TRANSIT_DAMAGE`, `MISSING_PART`, `CUSTOMER_RETURN`), `photos` (text[]), `notes`, `status` (`OPEN`, `UNDER_REVIEW`, `RESOLVED`, `REJECTED`), `logged_by`, `created_at`.
13. **`share_logs`** *(Phase 2)*: `id`, `dealer_user_id`, `product_id`, `recipient_name`, `recipient_phone`, `shared_at`.
14. **`app_settings`**: `key` (PK), `value` (JSONB), `updated_at` (stores `default_advance_discount_rate: 10`, `company_bank_details`, `quotation_disclaimer`, `pi_terms`).

---

## 9. SECURITY & DEPLOYMENT REQUIREMENTS

1. **Row-Level Security (RLS):** Enabled on all 14 tables. Enforce server-side column projection/views so `warehouse_staff` NEVER receives any price fields and `dealer_staff` NEVER receives `dp_price` in network payloads.
2. **Auth Hardening:** Employee ID QR NEVER authenticates without password. Enforce session validation + role checks on every Next.js API route and Server Action.
3. **Secret Hygiene:** `SUPABASE_SERVICE_ROLE_KEY`, `GST_API_KEY`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` stay strictly server-side in `.env.local` (never `NEXT_PUBLIC_`). `.gitignore` excludes `.env*`.
4. **PI Immutability:** PostgreSQL trigger + API guard blocking mutations to `order_items` or totals once `status IN ('PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID')`.
5. **Webhook & API Safety:** Zod validation on all routes, rate limiting on `/api/gst/verify` and `/api/payments/create-link`, constant-time HMAC-SHA256 verification and idempotency checks on payment webhooks.
6. **AWS VPS + Vercel Portability:** Provide multi-stage `Dockerfile` (`output: 'standalone'`), `docker-compose.yml`, and Ubuntu VPS hardening steps (UFW ports 22/80/443, SSH key-only login, HTTPS via Caddy/Nginx).

---

## 10. 12-DAY MILESTONE BUILD PLAN

- **Milestone 1 (Days 1–2): Core Setup, Database & Auth** — Next.js + Tailwind + shadcn/ui + Supabase SSR + SQL Migrations (`001` & `002`) + Storage buckets + Internal `/login` (Employee ID QR Scan + Password) + RBAC middleware.
- **Milestone 2 (Days 2–4): Admin Product Panel, Bulk Upload & QR Studio** *(Deploy live immediately so staff starts entering ~300 products)* — 3-brand CRUD, Hero Image + multi-angle variants, multi-category tags, WebP compression + watermark, Bulk Excel import, A4/Thermal Product & Employee QR PDF studio.
- **Milestone 3 (Days 5–6): Amazon-Style Catalogue, Global Search/QR & Warehouse Mode** — Brand switcher (`Westla`/`Wonderwood`/`Both` + auto `General`), Category keyword chips, Color swatch gallery, Persistent top Search + QR bar, Auth-guarded `/p/[sku]`, Minimal Warehouse UI, Damage/Return Claim photo logger.
- **Milestone 4 (Days 7–8): Customer Onboarding, Returning Lookup & GST Health Check** — Exact guided flow, GSTIN → Mobile auto-lookup with visit count/history, Visiting Card Front/Back capture, `/api/gst/verify` + 30-day cache + mock mode, Expo Lead Excel export.
- **Milestone 5 (Days 9–10): Cart/Draft → Quotation OR Locked PI → Expirable Payment Link** — Per-item `%`/`₹` manual discount, Quotation PDF vs. Stock-Verified Locked PI PDF, WhatsApp share, 10% Advance Incentive math, Offline Cash Advance logging, Expirable Payment Link (UPI + Net Banking) + Webhook + mock mode.
- **Milestone 6 (Days 11–12): Internal PWA Offline Caching, QA & Production Deploy** — Service worker caching for internal staff only, mobile/tablet Expo stress testing, Vercel deploy + AWS VPS Docker package.
