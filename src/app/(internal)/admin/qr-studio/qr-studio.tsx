'use client';

import { useMemo, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { BrandBadge } from '@/components/ui/badge';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { BRANDS, type Brand } from '@/lib/types';
import { STICKER_LAYOUTS, buildStickerPdf, downloadBlob, type Sticker, type StickerLayout } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';

export type StudioProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  pieces_per_set: number;
  variants: { id: string; variant_sku: string; color_name: string; color_hex: string | null }[];
};

type Mode = 'variant' | 'product';

export function QrStudio({ products, appUrl }: { products: StudioProduct[]; appUrl: string }) {
  const [brand, setBrand] = useState<Brand | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>('variant');
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [copies, setCopies] = useState(1);
  const [setLabel, setSetLabel] = useState(true);
  const [extraLine, setExtraLine] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) =>
        (brand === 'ALL' || p.brand === brand) &&
        (!q || p.name.toLowerCase().includes(q) || p.sku_code.toLowerCase().includes(q) || p.variants.some((v) => v.variant_sku.toLowerCase().includes(q))),
    );
  }, [products, brand, search]);

  const keysFor = (p: StudioProduct) => [`p:${p.id}`, ...p.variants.map((v) => `v:${v.id}`)];

  function toggle(keys: string[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });
  }

  const stickers = useMemo<Sticker[]>(() => {
    const out: Sticker[] = [];
    const n = Math.min(Math.max(1, copies || 1), 100);
    for (const p of products) {
      const pChecked = selected.has(`p:${p.id}`);
      const chosen = p.variants.filter((v) => selected.has(`v:${v.id}`));
      const base = [
        `${formatBrandLabel(p.brand)}${p.sub_brand ? ` · ${p.sub_brand}` : ''}`,
        p.name,
      ];
      const tail = [setLabel && p.pieces_per_set > 1 ? `Set of ${p.pieces_per_set} pcs` : '', extraLine.trim()];
      const make = (sku: string, colour?: string): Sticker => ({
        qr: `${appUrl}/p/${encodeURIComponent(sku)}`,
        title: sku,
        lines: [...base, colour ? `Colour: ${colour}` : '', ...tail],
      });
      if (mode === 'product' || p.variants.length === 0) {
        if (pChecked || chosen.length) for (let i = 0; i < n; i++) out.push(make(p.sku_code));
      } else {
        for (const v of chosen) for (let i = 0; i < n; i++) out.push(make(v.variant_sku, v.color_name));
      }
    }
    return out;
  }, [products, selected, mode, copies, setLabel, extraLine, appUrl]);

  async function generate() {
    setError(null);
    if (!stickers.length) return setError('Select at least one product or colour.');
    if (stickers.length > 4000) return setError('That is more than 4000 stickers. Print in smaller batches.');
    setBusy(true);
    try {
      const blob = await buildStickerPdf(stickers, layout);
      downloadBlob(blob, `indfurn-stickers-${layout.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the PDF.');
    } finally {
      setBusy(false);
    }
  }

  const L = STICKER_LAYOUTS[layout];
  const pages = L.kind === 'sheet' ? Math.ceil(stickers.length / (L.cols * L.rows)) : stickers.length;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card className="min-w-0">
        <CardHeader className="gap-3">
          <div className="flex flex-wrap gap-2">
            {(['ALL', ...BRANDS] as const).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBrand(b)}
                className={cn('rounded-full border border-line px-3 py-1 text-sm', brand === b && 'border-primary bg-primary text-on-primary')}
              >
                {b === 'ALL' ? 'All brands' : formatBrandLabel(b)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter by name or SKU" className="max-w-xs" aria-label="Filter products" />
            <Button variant="outline" size="sm" className="h-10" onClick={() => toggle(shown.flatMap(keysFor), true)}>
              Select all shown
            </Button>
            <Button variant="ghost" size="sm" className="h-10" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        </CardHeader>
        <CardContent className="max-h-[65vh] overflow-auto p-0">
          {shown.length === 0 ? (
            <p className="p-4 text-sm text-muted">No products match. Add products first, or change the filter.</p>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((p) => {
                const keys = keysFor(p);
                const all = keys.every((k) => selected.has(k));
                return (
                  <li key={p.id} className="p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Checkbox
                        checked={all}
                        onChange={(e) => toggle(keys, e.target.checked)}
                        label={
                          <span>
                            <span className="font-semibold">{p.sku_code}</span> <span className="text-muted">{p.name}</span>
                          </span>
                        }
                      />
                      <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                    </div>
                    {mode === 'variant' && p.variants.length ? (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-6">
                        {p.variants.map((v) => (
                          <Checkbox
                            key={v.id}
                            checked={selected.has(`v:${v.id}`)}
                            onChange={(e) => toggle([`v:${v.id}`], e.target.checked)}
                            label={
                              <span className="inline-flex items-center gap-1.5">
                                <span className="size-3 rounded-full border border-line" style={{ background: v.color_hex ?? 'var(--tint)' }} />
                                {v.color_name}
                                <span className="text-xs text-muted">{v.variant_sku}</span>
                              </span>
                            }
                          />
                        ))}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="h-fit lg:sticky lg:top-20">
        <CardHeader>
          <CardTitle>Print settings</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="One sticker per">
            <Select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
              <option value="variant">Colour (colour SKU)</option>
              <option value="product">Product (product SKU)</option>
            </Select>
          </Field>
          <Field label="Label format">
            <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)}>
              {Object.entries(STICKER_LAYOUTS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Copies of each" hint="For display item, boxes, spare">
            <Input type="number" min={1} max={100} value={copies} onChange={(e) => setCopies(Number(e.target.value))} />
          </Field>
          <Checkbox label="Add set label (e.g. Set of 6 pcs)" checked={setLabel} onChange={(e) => setSetLabel(e.target.checked)} />
          <Field label="Extra line" hint="Optional, e.g. Box 1 of 2 or Outer carton">
            <Input value={extraLine} maxLength={40} onChange={(e) => setExtraLine(e.target.value)} />
          </Field>
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Button size="lg" onClick={generate} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Printer />}
            Download PDF
          </Button>
          <p className="text-sm text-muted">
            {stickers.length} {stickers.length === 1 ? 'sticker' : 'stickers'} · {pages} {pages === 1 ? 'page' : 'pages'}. Print at 100% scale (no fit to page).
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
