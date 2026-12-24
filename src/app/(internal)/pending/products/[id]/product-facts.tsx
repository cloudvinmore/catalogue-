import { ImageOff } from 'lucide-react';
import { swatchBackground } from '@/lib/color-presets';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { specRows } from '@/lib/specs';

export type Facts = {
  name: string;
  categories: string[];
  description: string | null;
  specs: Record<string, unknown> | null;
  tags?: string[];
  variants: { id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[] }[];
};

/** What the person deciding needs to look at: photos per colour, categories, description and specifications. No price. */
export function ProductFacts({ product, signedUrls, extra = [] }: { product: Facts; signedUrls: Record<string, string>; extra?: { label: string; value: string }[] }) {
  const specs = [...specRows(product.specs), ...extra.filter((r) => r.value).map((r) => ({ key: r.label, ...r }))];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Colours and photos</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {product.variants.map((v) => (
            <div key={v.id} className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <span className="size-3.5 shrink-0 rounded-full border border-line" style={{ background: swatchBackground(v.color_hex, v.color_name) }} />
                {v.color_name}
                <span className="truncate font-normal text-muted" translate="no">
                  {v.variant_sku}
                </span>
              </p>
              {v.images.length ? (
                <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {v.images.map((path, i) => (
                    <li key={path}>
                      <a href={signedUrls[path]} target="_blank" rel="noreferrer" className="press block aspect-square overflow-hidden rounded-field border border-line bg-paper">
                        <img src={signedUrls[path]} alt={`${product.name}, ${v.color_name}, photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 inline-flex items-center gap-2 text-sm text-muted">
                  <ImageOff className="size-4" aria-hidden /> No photo yet
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <p className="text-ink-2">{product.categories.join(', ')}</p>
          {product.description ? <p className="max-w-prose break-words whitespace-pre-line">{product.description}</p> : <p className="text-muted">No description yet.</p>}
          {product.tags?.length ? <p className="break-words text-muted">Tags: {product.tags.join(', ')}</p> : null}
          {specs.length ? (
            <dl className="divide-y divide-line border-t border-line">
              {specs.map((s) => (
                <div key={s.key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
                  <dt className="break-words text-muted">{s.label}</dt>
                  <dd className="break-words">{s.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
