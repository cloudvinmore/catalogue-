/**
 * Dev-only sample customers for Milestone 4 (idempotent; fixed ids, skipped when they already exist):
 *   Rajesh Menon      B2B registered, healthy GSTIN, 4 visits, a draft quotation, assigned to EMP-002, default brand Westla
 *   Anil Joseph       B2B registered, HIGH RISK GSTIN (suspended), 1 visit
 *   Priya Nair        walk-in retail, no GSTIN, 1 visit
 *   Arjun Varma       architect / designer with a CAUTION GSTIN, 2 visits
 * GST profiles are the same deterministic mocks the app uses with GST_MOCK_MODE=true, written to gst_cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { mockGstProfile } from '../../src/lib/gst/mock';
import { DEV_USERS, STORAGE_DIR } from './config';
import type { Db } from './db';

const SALES = DEV_USERS[1];
const ADMIN = DEV_USERS[0];

type Visit = { daysAgo: number; tag: string; brand: 'WESTLA' | 'WONDERWOOD' | 'BOTH'; pick: 'WESTLA' | 'WONDERWOOD' | 'ANY'; n: number; notes?: string };
type Sample = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string | null;
  business: string | null;
  segment: 'B2B_REGISTERED' | 'RETAIL' | 'ARCHITECT_DESIGNER';
  gstin: string | null;
  billing: string | null;
  salesman: boolean;
  brand: 'WESTLA' | 'WONDERWOOD' | 'BOTH';
  card: boolean;
  visits: Visit[];
};

export const SAMPLE_CUSTOMERS: Sample[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    name: 'Rajesh Menon',
    mobile: '9847012345',
    whatsapp: '9847012345',
    business: 'Menon Furniture Mart',
    segment: 'B2B_REGISTERED',
    gstin: '32AABCH1234A1Z5',
    billing: 'Menon Furniture Mart, 24/7 MG Road, Kochi, Ernakulam, Kerala 682016',
    salesman: true,
    brand: 'WESTLA',
    card: true,
    visits: [
      { daysAgo: 160, tag: 'JUL_2026_SHOWROOM', brand: 'WESTLA', pick: 'WESTLA', n: 2, notes: 'Enquired about dining chairs for a new showroom.' },
      { daysAgo: 95, tag: 'JUL_2026_SHOWROOM', brand: 'BOTH', pick: 'ANY', n: 2 },
      { daysAgo: 30, tag: 'DEC_2026_EXPO', brand: 'WESTLA', pick: 'WESTLA', n: 3 },
      { daysAgo: 2, tag: 'DEC_2026_EXPO', brand: 'WESTLA', pick: 'WESTLA', n: 2, notes: 'Wants a quotation for 40 chairs and two sofas.' },
    ],
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    name: 'Anil Joseph',
    mobile: '9946023456',
    whatsapp: null,
    business: 'Joseph Sofa House',
    segment: 'B2B_REGISTERED',
    gstin: '32RISKY1234A1Z5',
    billing: 'Joseph Sofa House, Bypass Road, Thrissur, Kerala 680001',
    salesman: false,
    brand: 'BOTH',
    card: true,
    visits: [{ daysAgo: 1, tag: 'DEC_2026_EXPO', brand: 'BOTH', pick: 'ANY', n: 2 }],
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    name: 'Priya Nair',
    mobile: '9745034567',
    whatsapp: '9745034567',
    business: null,
    segment: 'RETAIL',
    gstin: null,
    billing: null,
    salesman: false,
    brand: 'WONDERWOOD',
    card: false,
    visits: [{ daysAgo: 0, tag: 'DEC_2026_EXPO', brand: 'WONDERWOOD', pick: 'WONDERWOOD', n: 2, notes: 'Looking for a dining table and bed for a new flat.' }],
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    name: 'Arjun Varma',
    mobile: '9895045678',
    whatsapp: '9895045678',
    business: 'Varma Design Studio',
    segment: 'ARCHITECT_DESIGNER',
    gstin: '32CAUTN5678B1Z3',
    billing: 'Varma Design Studio, 5th Floor, Trinity Tower, Kozhikode, Kerala 673001',
    salesman: true,
    brand: 'BOTH',
    card: true,
    visits: [
      { daysAgo: 20, tag: 'DEC_2026_EXPO', brand: 'BOTH', pick: 'ANY', n: 2 },
      { daysAgo: 3, tag: 'DEC_2026_EXPO', brand: 'BOTH', pick: 'ANY', n: 3 },
    ],
  },
];

function cardSvg(name: string, business: string | null, side: 'Front' | 'Back'): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="520" viewBox="0 0 900 520">
  <rect width="900" height="520" fill="#fbfaf7"/><rect x="18" y="18" width="864" height="484" rx="18" fill="none" stroke="#d8d3ca" stroke-width="2"/>
  <text x="60" y="200" font-family="Segoe UI, Arial, sans-serif" font-size="46" font-weight="700" fill="#18181b">${esc(side === 'Front' ? (business ?? name) : name)}</text>
  <text x="60" y="250" font-family="Segoe UI, Arial, sans-serif" font-size="28" fill="#4b4640">${esc(side === 'Front' ? name : 'Sample visiting card, back')}</text>
  <text x="60" y="460" font-family="Segoe UI, Arial, sans-serif" font-size="20" fill="#8a8277">Sample visiting card (local dev)</text>
</svg>`;
}

async function putCard(db: Db, uid: string, objectName: string, svg: string) {
  const data = Buffer.from(svg, 'utf8');
  const file = path.join(STORAGE_DIR, 'visiting-cards', ...objectName.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  const meta = { size: data.length, mimetype: 'image/svg+xml', cacheControl: 'max-age=31536000', lastModified: new Date().toISOString(), contentLength: data.length, httpStatusCode: 200 };
  await db.query(
    `insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('visiting-cards', $1, $2::uuid, $2, $3::jsonb)
     on conflict (bucket_id, name) do update set metadata = excluded.metadata, updated_at = now()`,
    [objectName, uid, JSON.stringify(meta)],
  );
}

/** Returns true when anything was inserted. */
export async function seedSampleCustomers(db: Db): Promise<boolean> {
  const ids = SAMPLE_CUSTOMERS.map((c) => c.id);
  const have = await db.query<{ n: number }>(`select count(*)::int as n from public.customers where id = any($1::uuid[])`, [ids]);
  if (have.rows[0].n === ids.length) return false;

  const products = await db.query<{ id: string; brand: string; categories: string[] }>(
    `select id, brand::text as brand, categories from public.products where is_active order by sku_code limit 400`,
  );
  const poolFor = (pick: Visit['pick']) => products.rows.filter((p) => (pick === 'ANY' ? p.brand !== 'GENERAL' : p.brand === pick));

  let inserted = false;
  for (const c of SAMPLE_CUSTOMERS) {
    const exists = await db.query(`select 1 from public.customers where id = $1::uuid`, [c.id]);
    if (exists.rows.length) continue;
    inserted = true;

    let health: string = 'NOT_CHECKED';
    if (c.gstin) {
      const profile = mockGstProfile(c.gstin);
      health = profile.health;
      await db.query(
        `insert into public.gst_cache (gstin, legal_name, trade_name, status, address, filing_history, health_rating, raw_response, fetched_at, expires_at)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7::public.gst_health, '{"source":"mock"}'::jsonb, now(), now() + interval '30 days')
         on conflict (gstin) do update set legal_name = excluded.legal_name, trade_name = excluded.trade_name, status = excluded.status,
           address = excluded.address, filing_history = excluded.filing_history, health_rating = excluded.health_rating,
           fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
        [c.gstin, profile.legalName, profile.tradeName, profile.status, profile.address, JSON.stringify(profile.filings), profile.health],
      );
    }

    const front = c.card ? `cards/${ADMIN.id}/${c.id.slice(-12)}-front.webp` : null;
    const back = c.card ? `cards/${ADMIN.id}/${c.id.slice(-12)}-back.webp` : null;
    if (front && back) {
      await putCard(db, ADMIN.id, front, cardSvg(c.name, c.business, 'Front'));
      await putCard(db, ADMIN.id, back, cardSvg(c.name, c.business, 'Back'));
    }

    const last = Math.min(...c.visits.map((v) => v.daysAgo));
    await db.query(
      `insert into public.customers (id, full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status, billing_address,
                                     shipping_address, assigned_salesman_id, default_brand_view, card_front_url, card_back_url, visit_count, last_visited_at, created_by, created_at)
       values ($1::uuid, $2, $3, $4, $5, $6::public.customer_segment, $7, $8::public.gst_health, $9, $9, $10::uuid, $11::public.brand_view, $12, $13, $14,
               now() - ($15 || ' days')::interval, $16::uuid, now() - ($17 || ' days')::interval)`,
      [
        c.id, c.name, c.mobile, c.whatsapp, c.business, c.segment, c.gstin, health, c.billing, c.salesman ? SALES.id : null, c.brand, front, back,
        c.visits.length, String(last), SALES.id, String(Math.max(...c.visits.map((v) => v.daysAgo))),
      ],
    );

    for (const v of c.visits) {
      const pool = poolFor(v.pick);
      const chosen = pool.slice(0, Math.max(0, Math.min(v.n, pool.length)));
      const cats = [...new Set(chosen.flatMap((p) => p.categories))];
      await db.query(
        `insert into public.customer_visits (customer_id, handled_by, event_tag, brand_presented, interested_categories, interested_product_ids, visit_notes, visited_at, ended_at)
         values ($1::uuid, $2::uuid, $3, $4::public.brand_view, $5::text[], $6::uuid[], $7, now() - ($8 || ' days')::interval, now() - ($8 || ' days')::interval)`,
        [c.id, SALES.id, v.tag, v.brand, cats, chosen.map((p) => p.id), v.notes ?? null, String(v.daysAgo)],
      );
    }
  }

  // one open draft quotation for the returning healthy dealer (shows "1 draft" on the returning-visitor card)
  const rajesh = SAMPLE_CUSTOMERS[0].id;
  const hasDraft = await db.query(`select 1 from public.orders_quotes where customer_id = $1::uuid limit 1`, [rajesh]);
  if (!hasDraft.rows.length) {
    await db.query(
      `insert into public.orders_quotes (customer_id, created_by, pricing_tier, notes) values ($1::uuid, $2::uuid, 'DP', 'Sample draft (local dev).')`,
      [rajesh, SALES.id],
    );
  }
  return inserted;
}
