import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { categoryHref } from '@/lib/catalogue-shared';
import { ModelSizeOr } from '@/components/model-size';
import { SpecsUpdatingCard, type SpecsAudience } from '@/components/specs-updating-card';
import { packLabel, type ProductExtras } from '@/lib/product-extras-shared';
import { cn } from '@/lib/utils';
import { isOutOfStock, shownSpecRows } from '@/lib/specs';

const panelTitle = 'mb-3 text-xl font-bold tracking-[-0.02em] text-ink';

/**
 * The Specifications and About blocks under the photos, shared by the staff / Present page (`product-page.tsx`) and the dealer page
 * (`dealer/product-view.tsx`). Specs never hold a price, so the same table is safe for every role.
 *
 * While the product has no details of its own (`hasDetailedSpecs`: no description, manufacturer text or spec other than availability)
 * the table lists only the real facts (pieces per set, category, stored availability) and `SpecsUpdatingCard` stands in for the
 * rest, with none of the made-up warranty / manufacturer lines. Saving any real detail brings the full table and the About blocks back.
 */
export function ProductSpecsSection({
  audience,
  piecesPerSet,
  specs,
  description,
  manufacturerInfo,
  categories,
  order,
  contact,
  unavailableColours = [],
  modelOf,
}: {
  audience: SpecsAudience;
  /** Call or WhatsApp buttons for the "Measurements coming soon" card. */
  contact?: React.ReactNode;
  piecesPerSet: number;
  /** Colours that cannot be had while others can: said in the Availability row, so it never contradicts the colour on screen. */
  unavailableColours?: readonly string[];
  specs: Record<string, unknown>;
  description: string | null;
  manufacturerInfo: string | null;
  /** Staff page only (links back into the catalogue); the dealer page passes none. */
  categories?: readonly string[];
  /** MOQ and carton quantity as numbers (057). A number replaces the older free-text row, so the same fact never shows twice. */
  order?: Pick<ProductExtras, 'moqQty' | 'packQty'>;
  /** The product's id when it has a 3D model: without typed dimensions, the model's own size stands in once it has been opened. */
  modelOf?: string;
}) {
  const shown = shownSpecRows(specs, description, manufacturerInfo);
  const { detailed } = shown;
  const numbers = [
    ...(order?.moqQty ? [{ key: 'moq', label: 'MOQ', value: String(order.moqQty) }] : []),
    ...(order?.packQty ? [{ key: 'packing', label: 'Packing', value: packLabel(order.packQty, piecesPerSet) }] : []),
  ];
  const rows = [...numbers, ...shown.rows.filter((r) => !numbers.some((n) => n.key === r.key))].map((r) =>
    r.key === 'availability' && unavailableColours.length ? { ...r, value: `${isOutOfStock(r.value) ? 'In stock' : r.value}, except ${unavailableColours.join(', ')} (unavailable)` } : r,
  );
  const unsized = !(typeof specs.dimensions === 'string' && specs.dimensions.trim());
  const facts = (categories?.length ? 1 : 0) + (piecesPerSet > 1 ? 1 : 0) + rows.length;

  return (
    <section className={cn('grid gap-8 border-t border-line pt-8 md:gap-12', (description || manufacturerInfo) && 'md:grid-cols-2')}>
      <details open className="group">
        <summary className="mb-1 flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-field [&::-webkit-details-marker]:hidden">
          <h2 id="specs-h" className="text-xl font-bold tracking-[-0.02em] text-ink">
            Specifications
          </h2>
          <ChevronDown className="size-5 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
        </summary>
        {facts ? (
          <table aria-labelledby="specs-h" className="w-full text-[15px]">
            <tbody className="divide-y divide-line border-t border-line">
              {piecesPerSet > 1 ? (
                <SpecRow label="Pieces per set">
                  <span className="tabular-nums">{piecesPerSet}</span>
                </SpecRow>
              ) : null}
              {rows.map((s) => (
                <SpecRow key={s.key} label={s.label}>
                  {s.value}
                </SpecRow>
              ))}
              {categories?.length ? (
                <SpecRow label="Category">
                  <span className="flex flex-wrap gap-x-4 gap-y-1">
                    {categories.map((c) => (
                      <Link key={c} href={categoryHref(c)} className="hit-44 relative underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                        {c}
                      </Link>
                    ))}
                  </span>
                </SpecRow>
              ) : null}
            </tbody>
          </table>
        ) : null}
        {modelOf && unsized ? (
          <ModelSizeOr productId={modelOf}>{detailed ? null : <SpecsUpdatingCard audience={audience} contact={contact} in3d className={facts ? 'mt-5' : undefined} />}</ModelSizeOr>
        ) : detailed ? null : (
          <SpecsUpdatingCard audience={audience} contact={contact} className={facts ? 'mt-5' : undefined} />
        )}
      </details>

      {description || manufacturerInfo ? (
        <div className="flex flex-col gap-6">
          {description ? (
            <div>
              <h2 className={panelTitle}>About this product</h2>
              <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{description}</p>
            </div>
          ) : null}
          {manufacturerInfo ? (
            <div>
              <h2 className={panelTitle}>About the manufacturer</h2>
              <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{manufacturerInfo}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Spec sheet row: tracked caption on the left, the value in the body face on the right, hairline between rows. */
function SpecRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr>
      <th scope="row" className="w-[44%] py-3 pr-4 text-left align-top text-sm font-medium text-muted">
        {label}
      </th>
      <td className="py-3 align-top break-words text-ink">{children}</td>
    </tr>
  );
}
