'use client';

import { useRef, useState } from 'react';
import Link from '@/components/app-link';
import { Download, FileUp, Loader2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { BrandBadge } from '@/components/ui/badge';
import { formatINR } from '@/lib/money';
import { IMPORT_COLUMNS, IMPORT_EXAMPLE_ROWS, planImport, type ImportPlan } from '@/lib/validation/import';
import { importProducts } from '../actions';

const CHUNK = 50;

const HELP: [string, string][] = [
  ['sku_code', 'Required. Product SKU, letters/numbers/dash. Same SKU on several rows = one product with several colours.'],
  ['name', 'Required. Product name.'],
  ['brand', 'Required. VESLA, Wonderwud or General (the older WESTLA and WONDERWOOD spellings also work).'],
  ['sub_brand', 'Optional, e.g. Mango.'],
  ['categories', 'Required. Separate with | e.g. Dining Chair | Armless Chair.'],
  ['tags', 'Optional search words separated with |.'],
  ['dp_price / mrp_price', 'Required. Numbers only, no ₹ needed. MRP must not be below DP.'],
  ['gst_rate', 'Optional, default 18. One of 0, 5, 12, 18, 28.'],
  ['pieces_per_set', 'Optional, default 1. e.g. 6 for a carton of 6 chairs.'],
  ['availability', 'Optional: Ready stock, Made to order, Limited stock or Out of stock.'],
  ['moq, packing', 'Optional, e.g. "6 Nos" and "Set of 6 · 2 Boxes".'],
  ['frame_material, leg_base, dimensions, finish, weight, warranty, manufacturer', 'Optional specifications (an older material column still works as frame material). Blank warranty and manufacturer show the standard wording. No prices: price-free staff see these.'],
  ['is_active', 'Optional yes/no, default yes.'],
  ['variant_sku', 'Optional. Colour SKU; left blank it becomes SKU-COLOUR.'],
  ['color_name', 'Required. e.g. Walnut.'],
  ['color_hex', 'Optional swatch colour like #5C3A21.'],
  ['price_delta', 'Optional extra price for this colour, default 0.'],
  ['is_hero', 'Optional yes/no. The main colour shown on the product card (one per product).'],
];

function normalizeHeader(h: string) {
  return h.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function ImportView() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ products: number; variants: number; failed: string[] } | null>(null);

  async function downloadTemplate() {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(IMPORT_EXAMPLE_ROWS, { header: [...IMPORT_COLUMNS] });
    sheet['!cols'] = IMPORT_COLUMNS.map((c) => ({ wch: Math.max(12, c.length + 2) }));
    XLSX.utils.book_append_sheet(wb, sheet, 'Products');
    const help = XLSX.utils.aoa_to_sheet([['Column', 'How to fill'], ...HELP]);
    help['!cols'] = [{ wch: 36 }, { wch: 100 }];
    XLSX.utils.book_append_sheet(wb, help, 'How to fill');
    XLSX.writeFile(wb, 'indfurn-product-import-template.xlsx');
  }

  async function readFile(file: File) {
    setReadError(null);
    setPlan(null);
    setResult(null);
    setFileName(file.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheetName = wb.SheetNames.includes('Products') ? 'Products' : wb.SheetNames[0];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '', raw: true });
      const rows = raw
        .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [normalizeHeader(k), v])))
        .filter((r) => Object.values(r).some((v) => String(v ?? '').trim() !== ''));
      if (rows.length === 0) return setReadError('The sheet has no data rows. Fill the template from row 2.');
      if (rows.length > 3000) return setReadError('Import at most 3000 rows at a time.');
      const missing = ['sku_code', 'name', 'brand', 'color_name'].filter((c) => !(c in rows[0]));
      if (missing.length) return setReadError(`Missing columns: ${missing.join(', ')}. Start from the template.`);
      setPlan(planImport(rows));
    } catch (e) {
      setReadError(`Could not read this file: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  }

  async function runImport() {
    if (!plan) return;
    const batches: (typeof plan.products)[] = [];
    for (let i = 0; i < plan.products.length; i += CHUNK) batches.push(plan.products.slice(i, i + CHUNK));
    let products = 0;
    let variants = 0;
    const failed: string[] = [];
    setProgress({ done: 0, total: plan.products.length });
    for (const batch of batches) {
      const res = await importProducts(batch);
      if (res.ok) {
        products += res.data.products;
        variants += res.data.variants;
      } else failed.push(`${batch[0].sku_code}–${batch[batch.length - 1].sku_code}: ${res.error}`);
      setProgress((p) => (p ? { ...p, done: p.done + batch.length } : p));
    }
    setProgress(null);
    setResult({ products, variants, failed });
  }

  const colourCount = plan?.products.reduce((n, p) => n + p.variants.length, 0) ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={downloadTemplate}>
          <Download /> Download template
        </Button>
        <Button onClick={() => inputRef.current?.click()} disabled={!!progress}>
          <FileUp /> Choose Excel or CSV file
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void readFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {readError ? <Alert tone="error">{readError}</Alert> : null}

      {plan ? (
        <Card>
          <CardHeader>
            <CardTitle>{fileName}</CardTitle>
            <p className="text-sm text-muted">
              {plan.rowCount} rows → {plan.products.length} products ready with {colourCount} colours
              {plan.issues.length ? `, ${plan.issues.length} problems to fix` : ''}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {plan.issues.length ? (
              <div>
                <p className="mb-2 text-sm font-semibold text-danger">Rows that will be skipped</p>
                <IssueTable issues={plan.issues} />
              </div>
            ) : null}
            {plan.warnings.length ? (
              <div>
                <p className="mb-2 text-sm font-semibold">Check these</p>
                <IssueTable issues={plan.warnings} />
              </div>
            ) : null}

            {plan.products.length ? (
              <div className="max-h-96 overflow-auto rounded-field border border-line">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-paper text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">SKU</th>
                      <th className="px-3 py-2 font-medium">Product</th>
                      <th className="px-3 py-2 font-medium">Categories</th>
                      <th className="px-3 py-2 text-right font-medium">DP</th>
                      <th className="px-3 py-2 text-right font-medium">MRP</th>
                      <th className="px-3 py-2 font-medium">Colours</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {plan.products.map((p) => (
                      <tr key={p.sku_code}>
                        <td className="px-3 py-2 font-medium whitespace-nowrap">{p.sku_code}</td>
                        <td className="px-3 py-2">
                          <span className="mr-2">{p.name}</span>
                          <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                        </td>
                        <td className="px-3 py-2 text-muted">{p.categories.join(', ')}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{formatINR(p.dp_price, { whole: true })}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{formatINR(p.mrp_price, { whole: true })}</td>
                        <td className="px-3 py-2">
                          <span className="flex flex-wrap gap-1">
                            {p.variants.map((v) => (
                              <span key={v.variant_sku} title={`${v.color_name} · ${v.variant_sku}`} className="size-3.5 rounded-full border border-line" style={{ background: v.color_hex || 'var(--tint)' }} />
                            ))}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {result ? (
              <Alert tone={result.failed.length ? 'error' : 'ok'}>
                Imported {result.products} products and {result.variants} colours.
                {result.failed.map((f) => (
                  <span key={f} className="mt-1 block">
                    Not imported: {f}
                  </span>
                ))}{' '}
                <Link href="/admin/products" className="underline">
                  View products
                </Link>
              </Alert>
            ) : (
              <div className="flex items-center gap-3">
                <Button onClick={runImport} disabled={!plan.products.length || !!progress}>
                  {progress ? <Loader2 className="animate-spin" /> : null}
                  Import {plan.products.length} products
                </Button>
                {progress ? (
                  <span className="text-sm text-muted">
                    {progress.done} of {progress.total}…
                  </span>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-sm text-muted">
          Need the column list? Download the template; the second sheet explains each column.{' '}
          <Link href="/admin/products/new" className={buttonVariants({ variant: 'link', size: 'sm' })}>
            Or add a single product
          </Link>
        </p>
      )}
    </div>
  );
}

function IssueTable({ issues }: { issues: { row: number; field: string; message: string }[] }) {
  return (
    <div className="max-h-56 overflow-auto rounded-field border border-line">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-paper text-xs text-muted">
          <tr>
            <th className="px-3 py-1.5 font-medium">Row</th>
            <th className="px-3 py-1.5 font-medium">Column</th>
            <th className="px-3 py-1.5 font-medium">Problem</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {issues.slice(0, 300).map((i, idx) => (
            <tr key={idx}>
              <td className="px-3 py-1.5">{i.row || '—'}</td>
              <td className="px-3 py-1.5">{i.field}</td>
              <td className="px-3 py-1.5">{i.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
