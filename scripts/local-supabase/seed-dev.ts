/**
 * Dev-only sample data, applied once to a brand-new local database:
 *   - staff logins (Owner / Sales / Warehouse / ID-card warehouse / Manager / Accounts) with fixed ids and known passwords
 *   - eight sample products across WESTLA, WONDERWOOD and GENERAL with colour variants + placeholder photos
 *   - one open damage claim so /admin/claims is not empty
 * Products are written through the app's own RPC `admin_upsert_products` as the seeded admin,
 * so the same validation, triggers and RLS as production run here too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_MANAGER_PERMISSIONS, DEV_USERS, LEGACY_DEV_PASSWORDS, STORAGE_DIR } from './config';
import type { Db } from './db';
import { seedSampleCustomers } from './seed-customers';
import { asPrincipal } from './tx';

type Variant = { sku: string; color: string; hex: string; delta?: number; hero?: boolean; photos: number };
type Product = {
  sku: string;
  name: string;
  brand: 'WESTLA' | 'WONDERWOOD' | 'GENERAL';
  sub?: string;
  categories: string[];
  tags?: string[];
  dp: number;
  mrp: number;
  pieces?: number;
  description: string;
  specs: Record<string, string>;
  variants: Variant[];
};

const PRODUCTS: Product[] = [
  {
    sku: 'WL-DC-101', name: 'Oslo curved-back dining chair', brand: 'WESTLA', categories: ['Dining Chair', 'Armless Chair'], tags: ['rubber wood', 'cushioned'],
    dp: 4850, mrp: 7990, description: 'Curved-back dining chair with a hand-rubbed finish and a cushioned seat.',
    specs: { dimensions: 'W 45 x D 52 x H 86 cm', material: 'Rubber wood', warranty: '1 year', seat_height: '46 cm' },
    variants: [
      { sku: 'WL-DC-101-WAL', color: 'Walnut', hex: '#5C3A21', hero: true, photos: 3 },
      { sku: 'WL-DC-101-BLK', color: 'Black', hex: '#1F1F1F', delta: 250, photos: 2 },
      { sku: 'WL-DC-101-BGE', color: 'Beige', hex: '#D8C3A5', photos: 2 },
    ],
  },
  {
    sku: 'WL-OC-220', name: 'Atlas high-back office chair', brand: 'WESTLA', categories: ['Office Chair'], tags: ['ergonomic', 'mesh'],
    dp: 9400, mrp: 14990, description: 'Ergonomic high-back chair with lumbar support and a tilt-lock mechanism.',
    specs: { dimensions: 'W 62 x D 64 x H 118 cm', material: 'Mesh + nylon base', warranty: '2 years' },
    variants: [
      { sku: 'WL-OC-220-GRY', color: 'Grey', hex: '#8A8F96', hero: true, photos: 2 },
      { sku: 'WL-OC-220-BLK', color: 'Black', hex: '#222222', photos: 2 },
    ],
  },
  {
    sku: 'WL-SF-310', name: 'Milan 3-seater sofa', brand: 'WESTLA', categories: ['Sofa', 'Living Room'], tags: ['fabric', 'teak legs'],
    dp: 28500, mrp: 46990, description: 'Three-seater sofa with high-resilience foam and solid teak legs.',
    specs: { dimensions: 'W 210 x D 90 x H 85 cm', material: 'Fabric, HR foam, teak', warranty: '3 years' },
    variants: [
      { sku: 'WL-SF-310-OLV', color: 'Olive', hex: '#6B7A3A', hero: true, photos: 2 },
      { sku: 'WL-SF-310-RST', color: 'Rust', hex: '#B4532A', delta: 1500, photos: 2 },
      { sku: 'WL-SF-310-NVY', color: 'Navy', hex: '#1E3A5F', delta: 1500, photos: 1 },
    ],
  },
  {
    sku: 'WW-TB-900', name: 'Nova 6-seater dining table', brand: 'WONDERWOOD', categories: ['Dining Table', 'Tables'], tags: ['solid wood'],
    dp: 36800, mrp: 59990, description: 'Six-seater dining table in solid wood with a PU finish.',
    specs: { dimensions: 'L 180 x W 90 x H 76 cm', material: 'Solid mango wood', warranty: '2 years' },
    variants: [
      { sku: 'WW-TB-900-TEK', color: 'Teak', hex: '#A0612B', hero: true, photos: 2 },
      { sku: 'WW-TB-900-WAL', color: 'Walnut', hex: '#4E3320', delta: 1000, photos: 2 },
    ],
  },
  {
    sku: 'WW-BD-450', name: 'Heritage queen bed with storage', brand: 'WONDERWOOD', categories: ['Bed', 'Bedroom'], tags: ['storage', 'solid wood'],
    dp: 41200, mrp: 68990, description: 'Queen bed with hydraulic box storage and a carved headboard.',
    specs: { dimensions: 'L 215 x W 165 x H 105 cm', material: 'Sheesham wood', warranty: '2 years' },
    variants: [
      { sku: 'WW-BD-450-HNY', color: 'Honey', hex: '#B07A3A', hero: true, photos: 2 },
      { sku: 'WW-BD-450-EBN', color: 'Ebony', hex: '#2B2118', photos: 2 },
    ],
  },
  {
    sku: 'WW-CT-120', name: 'Arc round coffee table', brand: 'WONDERWOOD', categories: ['Coffee Table', 'Tables', 'Living Room'], tags: ['round'],
    dp: 7900, mrp: 12990, description: 'Round coffee table with a tempered glass top and wooden base.',
    specs: { dimensions: 'Dia 80 x H 42 cm', material: 'Wood + tempered glass' },
    variants: [
      { sku: 'WW-CT-120-NAT', color: 'Natural', hex: '#C69C6D', hero: true, photos: 2 },
      { sku: 'WW-CT-120-BLK', color: 'Black', hex: '#1F1F1F', photos: 1 },
    ],
  },
  {
    sku: 'GN-MG-06', name: 'Mango stacking chair (carton of 6)', brand: 'GENERAL', sub: 'Mango', categories: ['Plastic Chair', 'Armless Chair'], tags: ['stackable'],
    dp: 3900, mrp: 6600, pieces: 6, description: 'Stackable plastic chairs, sold as a carton of six.',
    specs: { dimensions: 'W 46 x D 50 x H 80 cm', material: 'Virgin polypropylene', load_capacity: '120 kg' },
    variants: [
      { sku: 'GN-MG-06-RED', color: 'Red', hex: '#B42318', hero: true, photos: 1 },
      { sku: 'GN-MG-06-BLU', color: 'Blue', hex: '#1D4ED8', photos: 1 },
      { sku: 'GN-MG-06-WHT', color: 'White', hex: '#F2F2F2', photos: 1 },
    ],
  },
  {
    sku: 'GN-ST-02', name: 'Cube storage stool', brand: 'GENERAL', sub: 'Cube', categories: ['Stool'], tags: ['storage'],
    dp: 850, mrp: 1490, description: 'Foldable cube stool with hidden storage.',
    specs: { dimensions: '38 x 38 x 38 cm', material: 'Engineered wood + PU' },
    variants: [
      { sku: 'GN-ST-02-BLK', color: 'Black', hex: '#222222', hero: true, photos: 1 },
      { sku: 'GN-ST-02-GRY', color: 'Grey', hex: '#9CA3AF', photos: 1 },
    ],
  },
];

export const SAMPLE_SKUS = PRODUCTS.map((p) => p.sku);

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function placeholderSvg(title: string, sku: string, hex: string, angle: string): string {
  const n = parseInt(hex.slice(1), 16);
  const luma = ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
  const light = luma > 150 ? '#2b2b2b' : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6f3ee"/><stop offset="1" stop-color="#e4ddd2"/></linearGradient></defs>
  <rect width="800" height="800" fill="url(#bg)"/>
  <ellipse cx="400" cy="640" rx="230" ry="26" fill="#000" opacity="0.12"/>
  <rect x="215" y="250" width="370" height="330" rx="34" fill="${hex}"/>
  <rect x="245" y="580" width="34" height="70" rx="8" fill="${hex}" opacity="0.85"/>
  <rect x="521" y="580" width="34" height="70" rx="8" fill="${hex}" opacity="0.85"/>
  <text x="400" y="430" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle" fill="${light}">${esc(sku)}</text>
  <text x="400" y="470" font-family="Segoe UI, Arial, sans-serif" font-size="22" text-anchor="middle" fill="${light}" opacity="0.85">${esc(angle)}</text>
  <text x="400" y="735" font-family="Segoe UI, Arial, sans-serif" font-size="26" text-anchor="middle" fill="#4b4640">${esc(title)}</text>
  <text x="400" y="765" font-family="Segoe UI, Arial, sans-serif" font-size="16" text-anchor="middle" fill="#8a8277">Sample photo (local dev)</text>
</svg>`;
}

async function putObject(db: Db, bucket: string, name: string, data: Buffer, mimetype: string, ownerId: string | null) {
  const file = path.join(STORAGE_DIR, bucket, ...name.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  const meta = { size: data.length, mimetype, cacheControl: 'max-age=31536000', lastModified: new Date().toISOString(), contentLength: data.length, httpStatusCode: 200 };
  await db.query(
    `insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ($1, $2, $3::uuid, $3, $4::jsonb)
     on conflict (bucket_id, name) do update set metadata = excluded.metadata, updated_at = now()`,
    [bucket, name, ownerId, JSON.stringify(meta)],
  );
}

const svgObject = (db: Db, bucket: string, name: string, svg: string, ownerId: string | null) => putObject(db, bucket, name, Buffer.from(svg, 'utf8'), 'image/svg+xml', ownerId);

/** `sampleProducts: false` when the real catalogue in products/ will be imported instead. */
/** Idempotent: inserts any dev login that is missing (so existing local databases gain new test users). */
export async function ensureDevUsers(db: Db) {
  for (const u of DEV_USERS) {
    const email = `${u.code.toLowerCase()}@staff.indfurn.local`;
    await db.query(
      `insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data)
       values ($1::uuid, $2, extensions.crypt($3, extensions.gen_salt('bf', 8)), now(), $4::jsonb)
       on conflict (id) do nothing`,
      [u.id, email, u.password, JSON.stringify({ employee_code: u.code })],
    );
    // An older local database still on a previous seed password moves to the new one. A password someone chose locally is left alone.
    await db.query(
      `update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 8)), updated_at = now()
       where id = $1::uuid and exists (select 1 from unnest($3::text[]) old where extensions.crypt(old, encrypted_password) = encrypted_password)`,
      [u.id, u.password, [...LEGACY_DEV_PASSWORDS]],
    );
    // Empty permissions = role defaults (trigger app.guard_profile_write); the seeded manager deliberately lacks view_dp.
    const permissions = u.permissions ?? (u.role === 'manager' ? DEV_MANAGER_PERMISSIONS : {});
    await db.query(
      `insert into public.profiles (id, employee_code, full_name, designation, department, role, approval_status, is_active,
                                    organisation, doj, blood_group, phone, emergency_phone, permissions, manager_id)
       values ($1::uuid, $2, $3, $4, $5, $6::text::public.user_role, 'APPROVED', $14,
               coalesce($7, 'Indfurn'), $8::date, $9, $10, $11, $12::jsonb,
               (select m.id from public.profiles m where m.employee_code = $13))
       on conflict (id) do nothing`,
      [u.id, u.code, u.name, u.designation, u.department, u.role, u.organisation ?? null, u.doj ?? null, u.blood_group ?? null, u.phone ?? null, u.emergency_phone ?? null, JSON.stringify(permissions), u.managerCode ?? null, !u.inactive],
    );
    if (u.inactive) await db.query(`update auth.users set banned_until = now() + interval '100 years' where id = $1::uuid and banned_until is null`, [u.id]);
  }
  await ensureDemoAvatars(db);
}

/** Dev logins that get a demo portrait, in the order of the files in demo-avatars/. Local only: the roster import never sets a photo. */
const DEMO_AVATAR_CODES = ['EMP-002', 'VN1004', 'IN1026', 'IN1027', 'EMP-005', 'EMP-007'];

/** Idempotent: only a person with no photo gets one, served from the local staff-avatars bucket (no external image host). */
async function ensureDemoAvatars(db: Db) {
  for (const [i, code] of DEMO_AVATAR_CODES.entries()) {
    const user = DEV_USERS.find((u) => u.code === code);
    const file = fileURLToPath(new URL(`./demo-avatars/portrait-${i + 1}.webp`, import.meta.url));
    if (!user || !fs.existsSync(file)) continue;
    const empty = await db.query(`select 1 from public.profiles where id = $1::uuid and avatar_path is null`, [user.id]);
    if (!empty.rows.length) continue;
    const name = `${user.id}/demo.webp`;
    await putObject(db, 'staff-avatars', name, fs.readFileSync(file), 'image/webp', null);
    await db.query(`update public.profiles set avatar_path = $2 where id = $1::uuid`, [user.id, name]);
  }
}

/** `sampleProducts: false` when the real catalogue in products/ will be imported instead. */
export async function seedDev(db: Db, log: (m: string) => void = () => {}, opts: { sampleProducts?: boolean } = {}) {
  await ensureDevUsers(db);
  const admin = DEV_USERS[0];

  if (opts.sampleProducts === false) {
    log(`  seeded ${DEV_USERS.length} staff logins (products come from the real catalogue import)`);
    return;
  }
  // ---- photos (placeholder SVGs served as the product images) ----
  const angles = ['Front view', 'Side view', 'Detail'];
  const payload: Record<string, unknown>[] = [];
  for (const p of PRODUCTS) {
    const variants = [];
    for (const v of p.variants) {
      const images: string[] = [];
      for (let i = 0; i < v.photos; i++) {
        const name = `products/${p.sku}/${v.sku}/seed-${i + 1}.webp`;
        await svgObject(db, 'product-images', name, placeholderSvg(p.name, v.sku, v.hex, angles[i % angles.length]), null);
        images.push(name);
      }
      variants.push({ variant_sku: v.sku, color_name: v.color, color_hex: v.hex, price_delta: v.delta ?? 0, images, is_hero: v.hero ?? false, is_active: true });
    }
    payload.push({
      sku_code: p.sku, name: p.name, brand: p.brand, sub_brand: p.sub ?? null, categories: p.categories, description: p.description,
      specs: p.specs, manufacturer_info: 'INDFURN, Kerala', dp_price: p.dp, mrp_price: p.mrp, gst_rate: 18, pieces_per_set: p.pieces ?? 1,
      tags: p.tags ?? [], is_active: true, variants,
    });
  }

  // ---- products through the real RPC, as the seeded super admin ----
  const adminWho = principalOf(admin);
  await asPrincipal(db, adminWho, {}, async (tx) => {
    await tx.query(`select public.admin_upsert_products($1::jsonb, true)`, [JSON.stringify(payload)]);
  });

  await seedSampleCustomers(db);
  await seedSampleClaim(db);
  await ensureLaunchSamples(db);
  log(`  seeded ${DEV_USERS.length} staff logins, ${PRODUCTS.length} products, 1 delivered PI + claim`);
}

function principalOf(u: (typeof DEV_USERS)[number]) {
  return { role: 'authenticated' as const, sub: u.id, claims: { sub: u.id, role: 'authenticated', email: `${u.code.toLowerCase()}@staff.indfurn.local` } };
}

/**
 * Ensures at least one locked, delivered PI order exists so claims workflows & local QA have realistic delivered items.
 * Walks the real workflow RPCs (`request_stock_check` -> `confirm_stock_verified` -> `lock_pi` -> `mark_order_delivered`).
 */
export async function ensureDeliveredOrderSample(db: Db): Promise<boolean> {
  const existing = await db.query<{ n: number }>(`select count(*)::int as n from public.orders_quotes where delivered_at is not null`);
  if (existing.rows[0].n > 0) return false;

  await seedSampleCustomers(db);
  const custRes = await db.query<{ id: string }>(
    `select id from public.customers order by (id = '10000000-0000-4000-8000-000000000001'::uuid) desc, created_at limit 1`,
  );
  const customerId = custRes.rows[0]?.id;
  if (!customerId) return false;

  const picked = await db.query<{
    product_id: string;
    name: string;
    dp_price: string;
    gst_rate: string;
    variant_id: string;
    variant_sku: string;
    color_name: string | null;
    price_delta: string;
    img: string | null;
  }>(
    `select p.id as product_id, p.name, p.dp_price::text, p.gst_rate::text,
            v.id as variant_id, v.variant_sku, v.color_name, v.price_delta::text, v.images[1] as img
       from public.product_variants v
       join public.products p on p.id = v.product_id
      where p.is_active and v.is_active
      order by (cardinality(v.images) > 0) desc, v.variant_sku
      limit 2`,
  );
  if (!picked.rows.length) return false;

  const sales = DEV_USERS[1];
  await asPrincipal(db, principalOf(sales), {}, async (tx) => {
    const qty = 2;
    let subtotal = 0;
    let gstTotal = 0;
    const lineData = picked.rows.map((r) => {
      const base = Math.round((Number(r.dp_price) + Number(r.price_delta)) * 100) / 100;
      const lineTotal = Math.round(base * qty * 100) / 100;
      const gstRate = Number(r.gst_rate ?? 18);
      subtotal = Math.round((subtotal + lineTotal) * 100) / 100;
      gstTotal = Math.round((gstTotal + (lineTotal * gstRate) / 100) * 100) / 100;
      return { ...r, base, qty, gstRate, lineTotal };
    });
    const grandTotal = Math.round((subtotal + gstTotal) * 100) / 100;

    const ordRes = await tx.query<{ id: string }>(
      `insert into public.orders_quotes
         (customer_id, created_by, pricing_tier, gst_type, subtotal, item_discount_total, gst_amount, grand_total, balance_payable, notes)
       values ($1::uuid, $2::uuid, 'DP', 'INTRA_STATE', $3, 0, $4, $5, $5, 'Sample delivered PI order (local dev).')
       returning id`,
      [customerId, sales.id, subtotal, gstTotal, grandTotal],
    );
    const orderId = ordRes.rows[0].id;

    const stockItems: { id: string; verified_qty: number; line_total: number }[] = [];
    for (const l of lineData) {
      const itemRes = await tx.query<{ id: string }>(
        `insert into public.order_items
           (order_id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty, base_unit_price, discount_value, net_unit_price, gst_rate, line_total)
         values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, 0, $9, $10, $11)
         returning id`,
        [orderId, l.product_id, l.variant_id, l.variant_sku, l.name, l.color_name, l.img, l.qty, l.base, l.gstRate, l.lineTotal],
      );
      stockItems.push({ id: itemRes.rows[0].id, verified_qty: l.qty, line_total: l.lineTotal });
    }

    await tx.query(`select public.request_stock_check($1::uuid)`, [orderId]);
    await tx.query(
      `select public.confirm_stock_verified($1::uuid, $2::jsonb, $3::jsonb, $4::text)`,
      [orderId, JSON.stringify(stockItems), JSON.stringify({ subtotal, item_discount_total: 0, gst_amount: gstTotal, grand_total: grandTotal }), 'Stock verified in local dev seed.'],
    );
    await tx.query(`select public.lock_pi($1::uuid)`, [orderId]);
    await tx.query(`select public.mark_order_delivered($1::uuid)`, [orderId]);
  });

  return true;
}

/** One open claim from the warehouse login linked to a delivered order (reuses a catalogue photo) so /admin/claims is not empty. */
export async function seedSampleClaim(db: Db): Promise<boolean> {
  const existing = await db.query<{ n: number }>(`select count(*)::int as n from public.damage_claims`);
  if (existing.rows[0].n > 0) return false;

  await ensureDeliveredOrderSample(db);

  const warehouse = DEV_USERS[2];
  const pick = await db.query<{
    order_id: string;
    order_item_id: string;
    customer_id: string;
    product_id: string | null;
    variant_id: string | null;
    sku_snapshot: string;
    img: string | null;
    mimetype: string | null;
  }>(
    `select oi.order_id, oi.id as order_item_id, o.customer_id, oi.product_id, oi.variant_id,
            oi.sku_snapshot, oi.image_snapshot as img, obj.metadata->>'mimetype' as mimetype
       from public.order_items oi
       join public.orders_quotes o on o.id = oi.order_id
       left join storage.objects obj on obj.bucket_id = 'product-images' and obj.name = oi.image_snapshot
      where o.delivered_at is not null
        and app.is_locked_status(o.status)
        and coalesce(oi.verified_qty, oi.requested_qty) > 0
      order by o.delivered_at desc, (oi.image_snapshot is not null) desc, oi.created_at
      limit 1`,
  );
  const row = pick.rows[0];
  if (!row) return false;

  const claimPhoto = `claims/${warehouse.id}/seed-1.webp`;
  let bytes: Buffer;
  const imgFile = row.img ? path.join(STORAGE_DIR, 'product-images', ...row.img.split('/')) : null;
  if (imgFile && fs.existsSync(imgFile)) {
    bytes = fs.readFileSync(imgFile);
  } else {
    bytes = Buffer.from(placeholderSvg(row.sku_snapshot, row.sku_snapshot, '#8b7355', 'Claim evidence'), 'utf8');
  }
  await putObject(db, 'claim-photos', claimPhoto, bytes, row.mimetype ?? 'image/webp', warehouse.id);

  await asPrincipal(db, principalOf(warehouse), {}, async (tx) => {
    await tx.query(
      `insert into public.damage_claims
         (order_id, order_item_id, customer_id, product_id, variant_id, sku_scanned, quantity, claim_type, photos, notes, status)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, 1, 'TRANSIT_DAMAGE', array[$7], 'Scratch found while unloading the truck (sample claim).', 'OPEN')`,
      [row.order_id, row.order_item_id, row.customer_id, row.product_id, row.variant_id, row.sku_snapshot, claimPhoto],
    );
  });
  return true;
}

/** Fixed ids of the migration 011 samples (smoke reads them). */
export const LAUNCH_SEED = {
  /** (a) by EMP-002, delivered 3 days ago. (b) by IN1027 (VN1004's team), 5 days. (c) by EMP-001, 30 days, retail at MRP. */
  orderSales: '20000000-0000-4000-8000-00000000000a',
  orderTeam: '20000000-0000-4000-8000-00000000000b',
  orderOld: '20000000-0000-4000-8000-00000000000c',
  incompleteCustomer: '10000000-0000-4000-8000-000000000005',
} as const;

/**
 * Delivered PIs with different creators and delivery dates (claim search scoping) and one incomplete customer. Idempotent.
 * Each order walks the real workflow as its creator; only the delivery stamp is written directly, to backdate it.
 */
export async function ensureLaunchSamples(db: Db): Promise<void> {
  await seedSampleCustomers(db);
  const user = (code: string) => DEV_USERS.find((u) => u.code === code)!;

  await db.query(
    `insert into public.customers (id, full_name, mobile_number, segment, visit_count, last_visited_at, created_by, profile_complete)
     values ($1::uuid, 'Suresh Kumar', '9656056789', 'RETAIL', 1, now() - interval '4 days', $2::uuid, false)
     on conflict (id) do nothing`,
    [LAUNCH_SEED.incompleteCustomer, user('EMP-002').id],
  );

  const picked = await db.query<{ product_id: string; name: string; dp: string; mrp: string; gst_rate: string; variant_id: string; sku: string; color: string | null; img: string | null }>(
    `select p.id as product_id, p.name,
            round(p.dp_price + v.price_delta, 2)::text as dp, round(p.mrp_price + v.price_delta, 2)::text as mrp, p.gst_rate::text,
            v.id as variant_id, v.variant_sku as sku, v.color_name as color, v.images[1] as img
       from public.product_variants v
       join public.products p on p.id = v.product_id
      where p.is_active and v.is_active
      order by (cardinality(v.images) > 0) desc, v.variant_sku
      limit 1`,
  );
  const line = picked.rows[0];
  if (!line) return;

  const samples = [
    { id: LAUNCH_SEED.orderSales, code: 'EMP-002', customer: '10000000-0000-4000-8000-000000000001', tier: 'DP', daysAgo: 3 },
    { id: LAUNCH_SEED.orderTeam, code: 'IN1027', customer: '10000000-0000-4000-8000-000000000002', tier: 'DP', daysAgo: 5 },
    { id: LAUNCH_SEED.orderOld, code: 'EMP-001', customer: '10000000-0000-4000-8000-000000000003', tier: 'MRP', daysAgo: 30 },
  ];
  for (const o of samples) {
    const have = await db.query(`select 1 from public.orders_quotes where id = $1::uuid`, [o.id]);
    if (have.rows.length) continue;
    const who = user(o.code);
    const base = Number(o.tier === 'DP' ? line.dp : line.mrp);
    const gst = Math.round(base * Number(line.gst_rate)) / 100;
    const total = Math.round((base + gst) * 100) / 100;

    await asPrincipal(db, principalOf(who), {}, async (tx) => {
      await tx.query(
        `insert into public.orders_quotes
           (id, customer_id, created_by, pricing_tier, gst_type, subtotal, item_discount_total, gst_amount, grand_total, balance_payable, notes)
         values ($1::uuid, $2::uuid, $3::uuid, $4::text::public.pricing_tier, 'INTRA_STATE', $5, 0, $6, $7, $7, 'Sample delivered PI order (local dev).')`,
        [o.id, o.customer, who.id, o.tier, base, gst, total],
      );
      const item = await tx.query<{ id: string }>(
        `insert into public.order_items
           (order_id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty, base_unit_price, discount_value, net_unit_price, gst_rate, line_total)
         values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 1, $8, 0, $8, $9, $8)
         returning id`,
        [o.id, line.product_id, line.variant_id, line.sku, line.name, line.color, line.img, base, Number(line.gst_rate)],
      );
      await tx.query(`select public.request_stock_check($1::uuid)`, [o.id]);
      await tx.query(`select public.confirm_stock_verified($1::uuid, $2::jsonb, $3::jsonb, $4::text)`, [
        o.id,
        JSON.stringify([{ id: item.rows[0].id, verified_qty: 1, line_total: base }]),
        JSON.stringify({ subtotal: base, item_discount_total: 0, gst_amount: gst, grand_total: total }),
        'Stock verified in local dev seed.',
      ]);
      await tx.query(`select public.lock_pi($1::uuid)`, [o.id]);
    });
    await db.query(`update public.orders_quotes set delivered_at = now() - make_interval(days => $2::int), delivered_by = $3::uuid where id = $1::uuid`, [o.id, o.daysAgo, who.id]);
  }
}
