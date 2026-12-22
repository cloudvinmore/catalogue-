/**
 * One-off test data (not committed): staff-data/test-products-import.xlsx for /admin/products/import.
 * Products, colours and SKUs come from the real products/ folder via the same scanner as `npm run import:products`,
 * so photos imported later land on the same rows. Prices are random (seeded) per category. No database.
 *   npx tsx scripts/build-test-products-xlsx.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { scanCatalogue } from './local-supabase/real-products';
import { IMPORT_COLUMNS, planImport } from '../src/lib/validation/import';

const OUT = path.resolve('staff-data', 'test-products-import.xlsx');

// Deterministic random (mulberry32) so a re-run gives the same prices.
let seed = 20261204;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const round100 = (n: number) => Math.round(n / 100) * 100;

type Band = { dp: [number, number]; specs: { frame_material: string; leg_base: string; dimensions: string; finish: string; weight: string; warranty: string } };
const BANDS: Record<string, Band> = {
  'Cafeteria Chair': { dp: [3500, 6500], specs: { frame_material: 'Polypropylene shell', leg_base: 'Powder-coated metal legs', dimensions: 'W 48 x D 52 x H 80 cm', finish: 'Matt textured shell', weight: '4.5 kg', warranty: '1 year' } },
  'Counter Chair': { dp: [4200, 9800], specs: { frame_material: 'Steel frame', leg_base: 'Four legs with footrest', dimensions: 'W 45 x D 48 x H 95 cm (seat 65 cm)', finish: 'Powder coat, fabric seat', weight: '6 kg', warranty: '1 year' } },
  'Upholstered Chair': { dp: [5200, 14500], specs: { frame_material: 'Solid rubber wood', leg_base: 'Tapered wooden legs', dimensions: 'W 52 x D 56 x H 84 cm', finish: 'Velvet or leatherette upholstery', weight: '7.5 kg', warranty: '1 year' } },
  'Office Chair': { dp: [6500, 22000], specs: { frame_material: 'Nylon frame, mesh back', leg_base: '5-star base with castors', dimensions: 'W 62 x D 60 x H 105-115 cm', finish: 'Mesh back, foam seat', weight: '13 kg', warranty: '3 years on mechanism' } },
  'Lounge Chair': { dp: [9500, 28000], specs: { frame_material: 'Solid wood and steel', leg_base: 'Splayed wooden legs', dimensions: 'W 72 x D 78 x H 82 cm', finish: 'Boucle or fabric upholstery', weight: '14 kg', warranty: '1 year' } },
  'Centre Table': { dp: [5500, 16000], specs: { frame_material: 'MDF top, metal base', leg_base: 'Metal base', dimensions: 'Dia 80 x H 42 cm', finish: 'Wood-grain laminate', weight: '12 kg', warranty: '1 year' } },
  Table: { dp: [7500, 24000], specs: { frame_material: 'Engineered wood top', leg_base: 'Powder-coated steel legs', dimensions: 'W 90 x D 90 x H 75 cm', finish: 'Laminated top', weight: '18 kg', warranty: '1 year' } },
  'Outdoor Set': { dp: [18000, 42000], specs: { frame_material: 'Aluminium frame, PE rattan weave', leg_base: 'Aluminium legs with glides', dimensions: '1 table + 2 chairs', finish: 'UV-resistant weave, outdoor cushions', weight: '28 kg (set)', warranty: '1 year' } },
  'Swing Chair': { dp: [14000, 32000], specs: { frame_material: 'Powder-coated steel stand', leg_base: 'Floor stand', dimensions: 'W 105 x D 105 x H 195 cm', finish: 'PE rattan basket with cushion', weight: '32 kg', warranty: '1 year' } },
  'Plastic Chair': { dp: [3500, 4800], specs: { frame_material: 'Virgin polypropylene', leg_base: 'Moulded legs', dimensions: 'W 54 x D 52 x H 82 cm', finish: 'Glossy', weight: '3 kg', warranty: '1 year' } },
  'Kids Chair': { dp: [3500, 4500], specs: { frame_material: 'Polypropylene', leg_base: 'Moulded legs', dimensions: 'W 38 x D 36 x H 55 cm', finish: 'Glossy, rounded edges', weight: '1.2 kg', warranty: '6 months' } },
  Stool: { dp: [3500, 5200], specs: { frame_material: 'Polypropylene', leg_base: 'Four legs', dimensions: 'Dia 32 x H 45 cm', finish: 'Matt', weight: '1.5 kg', warranty: '6 months' } },
  Storage: { dp: [3500, 7800], specs: { frame_material: 'Polypropylene body', leg_base: 'Castor wheels', dimensions: 'W 46 x D 38 x H 98 cm', finish: 'Matt', weight: '6 kg', warranty: '1 year' } },
  Other: { dp: [3500, 12000], specs: { frame_material: '', leg_base: '', dimensions: '', finish: '', weight: '', warranty: '1 year' } },
};

async function main() {
  const report = await scanCatalogue(path.resolve('products'));
  const rows: Record<(typeof IMPORT_COLUMNS)[number], string | number>[] = [];
  const missingBand = new Set<string>();

  for (const p of report.products) {
    const band = BANDS[p.category] ?? BANDS.Other;
    if (!BANDS[p.category]) missingBand.add(p.category);
    const dp = round100(between(band.dp[0], band.dp[1]));
    let mrp = round100(dp * between(1.25, 1.45));
    if (mrp <= dp) mrp = dp + 100;
    const tags = p.tags.filter((t) => t !== 'price-tbc');
    p.variants.forEach((v, i) => {
      rows.push({
        sku_code: p.sku,
        box_dimensions: '',
        seat_height: '',
        assembly: '',
        care: '',
        name: p.name,
        brand: p.brand,
        sub_brand: '',
        categories: p.category,
        tags: tags.join(' | '),
        dp_price: dp,
        mrp_price: mrp,
        gst_rate: 18,
        pieces_per_set: 1,
        availability: 'Ready stock',
        moq: '',
        packing: '',
        manufacturer: '',
        ...band.specs,
        description: i === 0 ? `${p.name} from the ${p.brand === 'WESTLA' ? 'VESLA' : p.brand === 'WONDERWOOD' ? 'Wonderwud' : 'General'} range.` : '',
        manufacturer_info: 'INDFURN',
        is_active: 'yes',
        variant_sku: v.sku,
        color_name: v.colour,
        color_hex: v.hex ?? '',
        price_delta: 0,
        is_hero: i === 0 ? 'yes' : 'no',
      });
    });
  }

  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(rows, { header: [...IMPORT_COLUMNS] });
  sheet['!cols'] = IMPORT_COLUMNS.map((c) => ({ wch: Math.max(12, c.length + 2) }));
  XLSX.utils.book_append_sheet(wb, sheet, 'Products');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  XLSX.writeFile(wb, OUT);

  // ---- Validate the FILE exactly like import-view.tsx does, then through planImport (the app's schemas) ----
  const back = XLSX.read(fs.readFileSync(OUT), { type: 'buffer' });
  const sheetName = back.SheetNames.includes('Products') ? 'Products' : back.SheetNames[0];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(back.Sheets[sheetName], { defval: '', raw: true });
  const norm = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const parsedRows = raw
    .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [norm(k), v])))
    .filter((r) => Object.values(r).some((v) => String(v ?? '').trim() !== ''));
  const missing = ['sku_code', 'name', 'brand', 'color_name'].filter((c) => !(c in parsedRows[0]));
  const plan = planImport(parsedRows);
  const variants = plan.products.reduce((n, p) => n + p.variants.length, 0);
  const badPrice = plan.products.filter((p) => !(p.mrp_price > p.dp_price && p.dp_price > 0));
  const brands = plan.products.reduce<Record<string, number>>((m, p) => ((m[p.brand] = (m[p.brand] ?? 0) + 1), m), {});
  const dps = plan.products.map((p) => p.dp_price);

  console.log(`Wrote ${OUT}`);
  console.log(`Rows ${plan.rowCount} | products ${plan.products.length} | variants ${variants} | by brand ${JSON.stringify(brands)}`);
  console.log(`DP range ₹${Math.min(...dps)}–₹${Math.max(...dps)} | rows over 3000: ${plan.rowCount > 3000} | batches of 50: ${Math.ceil(plan.products.length / 50)}`);
  if (missingBand.size) console.log(`Categories priced with the Other band: ${[...missingBand].join(', ')}`);
  console.log(`Missing columns: ${missing.length} | issues: ${plan.issues.length} | warnings: ${plan.warnings.length} | bad prices: ${badPrice.length}`);
  for (const i of plan.issues.slice(0, 20)) console.log(`  row ${i.row} ${i.field}: ${i.message}`);
  for (const w of plan.warnings.slice(0, 20)) console.log(`  warn row ${w.row} ${w.field}: ${w.message}`);
  const pass = missing.length === 0 && plan.issues.length === 0 && plan.warnings.length === 0 && badPrice.length === 0 && plan.products.length === report.products.length;
  console.log(pass ? 'VALIDATION: PASS (100% of rows)' : 'VALIDATION: FAIL');
  if (!pass) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
