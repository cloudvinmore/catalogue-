'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox, Field, Input } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { emptySpecs, productDraftSchema } from '@/lib/validation/product';
import { createProductDraft, discardUploads } from '../actions';
import { DetailsFields, type Details } from '../details-fields';
import { VariantImages } from '../variant-images';

type Colour = { key: string; variant_sku: string; color_name: string; color_hex: string; images: string[] };

const colour = (): Colour => ({ key: crypto.randomUUID(), variant_sku: '', color_name: '', color_hex: '#8B5A2B', images: [] });

/**
 * Graphics' new product: photos and details first. Nothing here asks for or shows a price; a manager adds MRP, DP and GST on
 * the Pending page before it can go live.
 */
export function DraftForm({ categorySuggestions }: { categorySuggestions: string[] }) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [sku, setSku] = useState('');
  const [details, setDetails] = useState<Details>(() => ({ name: '', brand: 'WESTLA', categories: [], description: '', specs: emptySpecs() }));
  const [colours, setColours] = useState<Colour[]>(() => [{ ...colour(), key: 'first' }]);
  const [hero, setHero] = useState('first');
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef<string[]>([]);
  const normalizedSku = sku.trim().toUpperCase();

  const set = (key: string, patch: Partial<Colour>) => setColours((all) => all.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  function suggestSku(c: Colour) {
    if (c.variant_sku || !normalizedSku || !c.color_name) return;
    set(c.key, { variant_sku: `${normalizedSku}-${c.color_name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8)}` });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = productDraftSchema.safeParse({
      sku_code: sku,
      ...details,
      variants: colours.map(({ key, ...c }) => ({ ...c, is_hero: key === hero })),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const row = issue.path[0] === 'variants' && typeof issue.path[1] === 'number' ? `Colour ${issue.path[1] + 1}: ` : '';
      return setError(`${row}${issue.path[0] === 'sku_code' ? 'SKU code: ' : ''}${issue.message}`);
    }
    startSave(async () => {
      try {
        const res = await createProductDraft(parsed.data);
        if (!res.ok) return setError(res.error);
        uploaded.current = [];
        showFlash('Sent for pricing');
        refreshPendingCounts();
        router.push('/pending?tab=mine');
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  async function cancel() {
    if (uploaded.current.length) await discardUploads(uploaded.current);
    router.push('/admin/products');
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <DetailsFields value={details} categorySuggestions={categorySuggestions} onChange={(patch) => setDetails((d) => ({ ...d, ...patch }))}>
        <Field label="SKU code" htmlFor="sku_code" hint="Printed on stickers, e.g. WL-DC-101">
          <Input id="sku_code" value={sku} onChange={(e) => setSku(e.target.value)} className="uppercase" autoCapitalize="characters" autoComplete="off" />
        </Field>
      </DetailsFields>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Colours and photos</CardTitle>
          <Checkbox label="Stamp brand and SKU on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {colours.map((c, i) => (
            <fieldset key={c.key} className="min-w-0 rounded-card border border-line p-3">
              <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
                <span className="size-3.5 rounded-full border border-line" style={{ background: c.color_hex || 'var(--tint)' }} />
                Colour {i + 1}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Colour name" htmlFor={`colour-name-${c.key}`}>
                  <Input id={`colour-name-${c.key}`} value={c.color_name} placeholder="Walnut" maxLength={60} onChange={(e) => set(c.key, { color_name: e.target.value })} onBlur={() => suggestSku(c)} />
                </Field>
                <Field label="Colour SKU" htmlFor={`colour-sku-${c.key}`}>
                  <Input id={`colour-sku-${c.key}`} value={c.variant_sku} className="uppercase" placeholder={normalizedSku ? `${normalizedSku}-WAL` : ''} maxLength={50} onChange={(e) => set(c.key, { variant_sku: e.target.value })} />
                </Field>
                <Field label="Swatch" htmlFor={`colour-hex-${c.key}`}>
                  <input id={`colour-hex-${c.key}`} type="color" value={c.color_hex} onChange={(e) => set(c.key, { color_hex: e.target.value.toUpperCase() })} className="h-11 w-16 cursor-pointer rounded-field border border-line bg-surface p-1" />
                </Field>
              </div>
              <div className="mt-3">
                <VariantImages
                  paths={c.images}
                  onChange={(images) => set(c.key, { images })}
                  signedUrls={{}}
                  skuCode={normalizedSku}
                  variantSku={c.variant_sku.trim().toUpperCase()}
                  watermarkText={watermark ? `${formatBrandLabel(details.brand)} · ${normalizedSku}` : null}
                  onUploaded={(p) => uploaded.current.push(p)}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4">
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input type="radio" name="hero" checked={hero === c.key} onChange={() => setHero(c.key)} className="size-4 accent-[var(--accent-strong)]" />
                  Main colour (card photo)
                </label>
                {colours.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto text-danger"
                    onClick={() => {
                      const rest = colours.filter((x) => x.key !== c.key);
                      setColours(rest);
                      if (hero === c.key) setHero(rest[0].key);
                    }}
                  >
                    <Trash2 /> Remove colour
                  </Button>
                ) : null}
              </div>
            </fieldset>
          ))}
          <div>
            <Button variant="outline" onClick={() => setColours((all) => [...all, colour()])} disabled={colours.length >= 30}>
              <Plus /> Add colour
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="lg" disabled={saving}>
          {saving ? 'Sending…' : 'Send for pricing'}
        </Button>
        <Button variant="ghost" onClick={cancel} disabled={saving}>
          Cancel
        </Button>
        <p className="w-full text-sm text-muted">A manager adds the prices and publishes it. Until then it is not in the catalogue.</p>
      </div>
    </form>
  );
}
