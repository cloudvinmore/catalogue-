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
import { DEV_MANAGER_PERMISSIONS, DEV_USERS, STORAGE_DIR } from './config';
import type { Db } from './db';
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

  await seedSampleClaim(db);
  log(`  seeded ${DEV_USERS.length} staff logins, ${PRODUCTS.length} products, 1 claim`);
}

function principalOf(u: (typeof DEV_USERS)[number]) {
  return { role: 'authenticated' as const, sub: u.id, claims: { sub: u.id, role: 'authenticated', email: `${u.code.toLowerCase()}@staff.indfurn.local` } };
}

/** One open claim from the warehouse login (reuses a catalogue photo) so /admin/claims is not empty. No-op if claims exist. */
export async function seedSampleClaim(db: Db): Promise<boolean> {
  const existing = await db.query<{ n: number }>(`select count(*)::int as n from public.damage_claims`);
  if (existing.rows[0].n > 0) return false;
  const warehouse = DEV_USERS[2];
  const pick = await db.query<{ variant_sku: string; img: string; mimetype: string | null }>(
    `select v.variant_sku, v.images[1] as img, o.metadata->>'mimetype' as mimetype
       from public.product_variants v join storage.objects o on o.bucket_id = 'product-images' and o.name = v.images[1]
      where cardinality(v.images) > 0 order by v.variant_sku limit 1`,
  );
  const row = pick.rows[0];
  if (!row) return false;
  const claimPhoto = `claims/${warehouse.id}/seed-1.webp`;
  const bytes = fs.readFileSync(path.join(STORAGE_DIR, 'product-images', ...row.img.split('/')));
  await putObject(db, 'claim-photos', claimPhoto, bytes, row.mimetype ?? 'image/webp', warehouse.id);
  await asPrincipal(db, principalOf(warehouse), {}, async (tx) => {
    await tx.query(
      `insert into public.damage_claims (product_id, variant_id, sku_scanned, claim_type, photos, notes, status)
       select p.id, v.id, v.variant_sku, 'TRANSIT_DAMAGE', array[$1], 'Scratch found while unloading the truck (sample claim).', 'OPEN'
         from public.product_variants_public v join public.products_public p on p.id = v.product_id
        where v.variant_sku = $2`,
      [claimPhoto, row.variant_sku],
    );
  });
  return true;
}
