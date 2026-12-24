'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, ImageOff, Loader2, SearchX } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PINNED_ON_PHONE } from '@/components/ui/task-bar';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { BRANDS, type Brand } from '@/lib/types';
import { productLabelSticker } from '@/lib/qr/product-labels';
import { STICKER_LAYOUTS, buildStickerPdf, downloadBlob, type Sticker, type StickerLayout } from '@/lib/qr/stickers';
import { matchesWords, searchKey, searchWords } from '@/lib/search-normalize';
import { DEFAULT_EXPO_EVENT, expoWhatsappMessage } from '@/lib/qr/payload';
import { TENT_FORMATS, buildTentCardsPdf, type TentFormat } from '@/lib/qr/tent-cards';
import { productQrLink } from '@/lib/qr/product-labels';
import { whatsappLink } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { requiredMobile } from '@/lib/validation/customer';
import { cn } from '@/lib/utils';
import { getQrStudioThumbs, getTentCardFacts } from './actions';

export type StudioProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  pieces_per_set: number;
  thumbUrl: string | null;
  variants: { id: string; variant_sku: string; color_name: string; color_hex: string | null }[];
};

type Mode = 'variant' | 'product';
type Kind = 'stickers' | 'tent';
type Target = 'whatsapp' | 'staff';

const BRAND_OPTIONS = ['All', ...BRANDS.map(formatBrandLabel)];

export function QrStudio({ products, companyPhone = '' }: { products: StudioProduct[]; companyPhone?: string }) {
  const [brand, setBrand] = useState('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>('variant');
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [copies, setCopies] = useState(1);
  const [setLabel, setSetLabel] = useState(true);
  const [extraLine, setExtraLine] = useState('');
  const [kind, setKind] = useState<Kind>('stickers');
  const [tentFormat, setTentFormat] = useState<TentFormat>('A5_TENT');
  const [target, setTarget] = useState<Target>('whatsapp');
  const [phone, setPhone] = useState(companyPhone);
  const [event, setEvent] = useState(DEFAULT_EXPO_EVENT);
  const [busy, setBusy] = useState(false);
  const [lazyThumbs, setLazyThumbs] = useState<Record<string, string | null>>({});
  const requestedThumbs = useRef<Set<string>>(new Set());
  // A phone shows one step at a time; from 768px both stand side by side.
  const [step, setStep] = useState<'choose' | 'print'>('choose');
  const [error, setError] = useState<string | null>(null);

  const keyed = useMemo(
    () =>
      products.map((p) => ({
        p,
        key: searchKey([p.name, p.sku_code, formatBrandLabel(p.brand), ...p.categories, ...p.variants.flatMap((v) => [v.variant_sku, v.color_name])]),
      })),
    [products],
  );
  // Typing stays ahead of the list.
  const deferredSearch = useDeferredValue(search);
  const { shown, brandCounts } = useMemo(() => {
    const words = searchWords(deferredSearch);
    const found = keyed.filter((row) => matchesWords(row.key, words)).map((row) => row.p);
    const inBrand = (p: StudioProduct, b: string) => b === 'All' || formatBrandLabel(p.brand) === b;
    return {
      shown: found.filter((p) => inBrand(p, brand)),
      brandCounts: Object.fromEntries(BRAND_OPTIONS.map((b) => [b, found.filter((p) => inBrand(p, b)).length])),
    };
  }, [keyed, brand, deferredSearch]);

  // The page arrives with the first covers only. The rest of the rows shown follow, up to 100 at a time: each answer (null = no
  // photo) starts the next lot. A failed lot is let go, so the next search or filter asks for it again.
  useEffect(() => {
    const missing = shown
      .filter((p) => !p.thumbUrl && !(p.id in lazyThumbs) && !requestedThumbs.current.has(p.id))
      .slice(0, 100)
      .map((p) => p.id);
    if (!missing.length) return;
    missing.forEach((id) => requestedThumbs.current.add(id));
    void runSafeAction(() => getQrStudioThumbs({ productIds: missing })).then((res) => {
      if (!res.ok) {
        missing.forEach((id) => requestedThumbs.current.delete(id));
        return;
      }
      setLazyThumbs((prev) => ({ ...prev, ...Object.fromEntries(missing.map((id) => [id, res.data[id] ?? null])) }));
    });
  }, [shown, lazyThumbs]);

  const filtered = !!search.trim() || brand !== 'All';
  function resetFilters() {
    setSearch('');
    setBrand('All');
  }

  const keysFor = (p: StudioProduct) => (kind === 'tent' ? [`p:${p.id}`] : [`p:${p.id}`, ...p.variants.map((v) => `v:${v.id}`)]);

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
      // Same price-free label as orders (src/lib/qr/product-labels.ts).
      const make = (sku: string, colour?: string): Sticker =>
        productLabelSticker({ sku, name: p.name, brand: p.brand, subBrand: p.sub_brand, color: colour, piecesPerSet: p.pieces_per_set }, { setLabel, extraLine });
      if (mode === 'product' || p.variants.length === 0) {
        if (pChecked || chosen.length) for (let i = 0; i < n; i++) out.push(make(p.sku_code));
      } else {
        for (const v of chosen) for (let i = 0; i < n; i++) out.push(make(v.variant_sku, v.color_name));
      }
    }
    return out;
  }, [products, selected, mode, copies, setLabel, extraLine]);

  const tent = kind === 'tent';
  const tentProducts = useMemo(() => products.filter((p) => selected.has(`p:${p.id}`) || p.variants.some((v) => selected.has(`v:${v.id}`))), [products, selected]);
  const mobile = requiredMobile.safeParse(phone);
  const phoneOk = mobile.success;
  const tentCopies = Math.min(Math.max(1, copies || 1), 20);
  // The exact text a visitor's WhatsApp opens with, for the first selected product (or the first in the list as a sample).
  const sample = tentProducts[0] ?? products[0];
  const eventText = event.trim() || DEFAULT_EXPO_EVENT;
  const message = sample ? expoWhatsappMessage(sample.name, sample.sku_code, eventText) : '';
  const waNumber = phoneOk ? `+91 ${mobile.data.slice(0, 5)} ${mobile.data.slice(5)}` : '';

  async function generateTent() {
    setError(null);
    if (!tentProducts.length) return setError('Select at least one product.');
    if (target === 'whatsapp' && !phoneOk) return setError('Enter the WhatsApp number as a 10-digit Indian mobile starting with 6–9.');
    if (tentProducts.length * tentCopies > 400) return setError('That is more than 400 cards. Print in smaller batches.');
    setBusy(true);
    try {
      const res = await getTentCardFacts({ productIds: tentProducts.map((p) => p.id) });
      if (!res.ok) return setError(res.error);
      const byId = new Map(res.data.map((f) => [f.productId, f]));
      const cards = tentProducts.flatMap((p) => {
        const f = byId.get(p.id);
        if (!f) return [];
        const qr = target === 'whatsapp' && phoneOk ? whatsappLink(mobile.data, expoWhatsappMessage(f.name, f.sku, eventText)) : productQrLink(f.sku);
        return Array.from({ length: tentCopies }, () => ({ ...f, qr }));
      });
      if (!cards.length) return setError('None of the selected products are live any more.');
      const blob = await buildTentCardsPdf(cards, tentFormat, target);
      downloadBlob(blob, `indfurn-${tentFormat === 'A5_TENT' ? 'tent-cards-a5' : 'cards-a6'}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create the PDF.');
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    setError(null);
    if (!stickers.length) return setError('Select at least one product or colour.');
    if (stickers.length > 4000) return setError('That is more than 4000 stickers. Print in smaller batches.');
    setBusy(true);
    try {
      const blob = await buildStickerPdf(stickers, layout);
      downloadBlob(blob, `indfurn-stickers-${layout.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create the PDF.');
    } finally {
      setBusy(false);
    }
  }

  const L = STICKER_LAYOUTS[layout];
  const pages = L.kind === 'sheet' ? Math.ceil(stickers.length / (L.cols * L.rows)) : stickers.length;

  const n = tent ? tentProducts.length * tentCopies : stickers.length;
  const what = tent ? (n === 1 ? 'table card' : 'table cards') : n === 1 ? 'sticker' : 'stickers';
  const go = (next: 'choose' | 'print') => {
    setStep(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card className={cn('min-w-0', step === 'print' && 'max-md:hidden')}>
        <CardHeader className="gap-3">
          <SearchField name="sticker-search" label="Search products by name, code, colour or category" placeholder="Name, code or category" value={search} onChange={setSearch} />
          <Pills label="Brand" value={brand} options={BRAND_OPTIONS} counts={brandCounts} onChange={setBrand} />
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-x-3 text-sm">
              <p role="status" className="text-muted tabular-nums">
                Showing {shown.length} of {products.length} {products.length === 1 ? 'product' : 'products'}
              </p>
              {filtered ? (
                <button type="button" onClick={resetFilters} className="hit-44 font-semibold text-primary underline underline-offset-4 hover:text-primary-hover">
                  Reset filters
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="h-11" disabled={!shown.length} onClick={() => toggle(shown.flatMap(keysFor), true)}>
                Select all shown
              </Button>
              <Button variant="ghost" size="sm" className="h-11" disabled={!selected.size} onClick={() => setSelected(new Set())}>
                Clear selection
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {products.length === 0 ? (
            <p className="p-4 text-sm text-muted">No live products yet. Add products first.</p>
          ) : shown.length === 0 ? (
            <EmptyState compact icon={<SearchX />} title="No products match" actions={<Button onClick={resetFilters}>Clear search &amp; filters</Button>} />
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((p) => {
                const keys = keysFor(p);
                const some = !tent && [`p:${p.id}`, ...p.variants.map((v) => `v:${v.id}`)].some((k) => selected.has(k));
                const all = tent ? tentProducts.includes(p) : keys.every((k) => selected.has(k));
                return (
                  <li key={p.id} className="p-3 [contain-intrinsic-size:auto_72px] [content-visibility:auto]">
                    <Checkbox
                      className="flex min-h-12 gap-3"
                      checked={all}
                      onChange={(e) => toggle(tent ? [...keys, ...p.variants.map((v) => `v:${v.id}`)] : keys, e.target.checked)}
                      label={
                        <span className="flex min-w-0 items-center gap-3">
                          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
                            {(p.thumbUrl ?? lazyThumbs[p.id]) ? <img src={p.thumbUrl ?? lazyThumbs[p.id] ?? undefined} alt="" width={48} height={48} loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" /> : <ImageOff className="size-4" aria-hidden />}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[15px] leading-snug font-medium break-words">{p.name}</span>
                            <span className="block text-[13px] text-muted">
                              <span translate="no">{p.sku_code}</span>, {formatBrandLabel(p.brand)}
                            </span>
                          </span>
                        </span>
                      }
                    />
                    {some && mode === 'variant' && p.variants.length ? (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-8">
                        {p.variants.map((v) => (
                          <Checkbox
                            key={v.id}
                            className="min-h-11"
                            checked={selected.has(`v:${v.id}`)}
                            onChange={(e) => toggle([`v:${v.id}`], e.target.checked)}
                            label={
                              <span className="inline-flex items-center gap-1.5">
                                <span className="size-3.5 rounded-tag border border-line-strong" style={{ background: swatchBackground(v.color_hex, v.color_name) }} />
                                {v.color_name}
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

      <Card className={cn('h-fit md:sticky md:top-20', step === 'choose' && 'max-md:hidden')}>
        <CardHeader>
          <CardTitle>Print settings</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="Print">
            <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="stickers">Stickers</option>
              <option value="tent">Table cards</option>
            </Select>
          </Field>
          {tent ? (
            <>
              <Field label="Card size">
                <Select value={tentFormat} onChange={(e) => setTentFormat(e.target.value as TentFormat)}>
                  {Object.entries(TENT_FORMATS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="QR opens">
                <Select value={target} onChange={(e) => setTarget(e.target.value as Target)}>
                  <option value="whatsapp">Visitor WhatsApp enquiry</option>
                  <option value="staff">Staff product page</option>
                </Select>
              </Field>
              {target === 'whatsapp' ? (
                <>
                  <Field
                    label="WhatsApp number"
                    hint="Every card sends visitors here. Check it twice before printing."
                    error={phone.trim() && !phoneOk ? 'Enter a 10-digit Indian mobile starting with 6–9' : undefined}
                  >
                    <Input type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </Field>
                  <Field label="Event">
                    <Input value={event} maxLength={60} onChange={(e) => setEvent(e.target.value)} />
                  </Field>
                  <div className="rounded-field border border-line bg-tint/50 p-3 text-sm">
                    <p className="micro text-muted">Message the visitor sends</p>
                    <p className="mt-1.5 text-pretty text-ink">{message || 'Select a product to see the message.'}</p>
                    <p className="mt-1.5 text-muted tabular-nums">{phoneOk ? `To ${waNumber}` : 'Add a valid number to finish the link.'}</p>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted">Visitors who scan this with a phone camera land on the sign-in page. Use it for staff-only cards.</p>
              )}
              <Field label="Copies">
                <Input type="number" min={1} max={20} value={copies || ''} inputMode="numeric" onChange={(e) => setCopies(Number(e.target.value))} onBlur={() => setCopies(tentCopies)} />
              </Field>
            </>
          ) : (
            <>
            <Field label="One sticker for">
              <Select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="variant">Each colour</option>
                <option value="product">Each product</option>
              </Select>
            </Field>
            <Field label="Label size">
              <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)}>
                {Object.entries(STICKER_LAYOUTS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Copies" hint="Extra copies for displays, boxes or spares">
              <Input type="number" inputMode="numeric" min={1} max={100} value={copies || ''} onChange={(e) => setCopies(Number(e.target.value))} onBlur={() => setCopies((c) => Math.min(Math.max(1, c || 1), 100))} />
            </Field>
            <Checkbox label="Add set label (e.g. Set of 6 pcs)" checked={setLabel} onChange={(e) => setSetLabel(e.target.checked)} />
            <Field label="Extra line (optional)" hint="Such as Box 1 of 2">
              <Input value={extraLine} maxLength={40} onChange={(e) => setExtraLine(e.target.value)} />
            </Field>
            </>
          )}
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-sm text-pretty text-muted tabular-nums">
            {n ? `${n} ${what}${tent ? ', one on each page' : ` on ${pages} ${pages === 1 ? 'page' : 'pages'}`}. ` : ''}Print at 100% scale, not “fit to page”.
          </p>
          <Button size="lg" className="max-md:hidden" onClick={tent ? generateTent : generate} disabled={busy || !n}>
            {busy ? <Loader2 className="animate-spin" /> : <Download aria-hidden />}
            {n ? 'Download PDF' : 'Choose products first'}
          </Button>
        </CardContent>
      </Card>

      <div data-task-bar="phone" className={cn('flex items-center gap-3 md:hidden', PINNED_ON_PHONE)}>
        {step === 'choose' ? (
          <p role="status" className="min-w-0 flex-1 text-[15px] font-medium tabular-nums">
            {n ? `${n} ${what}` : 'None chosen'}
          </p>
        ) : (
          <Button variant="outline" onClick={() => go('choose')}>
            <ArrowLeft aria-hidden /> Products
          </Button>
        )}
        {step === 'choose' ? (
          <Button disabled={!n} onClick={() => go('print')}>
            Continue
          </Button>
        ) : (
          <Button className="flex-1" onClick={tent ? generateTent : generate} disabled={busy || !n}>
            {busy ? <Loader2 className="animate-spin" /> : <Download aria-hidden />}
            Download PDF
          </Button>
        )}
      </div>
    </div>
  );
}
