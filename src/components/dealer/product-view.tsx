import Link from 'next/link';
import { ArrowLeft, MessageCircle, Phone } from 'lucide-react';
import { DealerWatermark } from '@/components/dealer/watermark';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { ProductShowcase } from '@/components/product-showcase';
import { buttonVariants } from '@/components/ui/button';
import type { DealerProduct } from '@/lib/dealer/catalogue';
import type { DealerViewer } from '@/lib/dealer/viewer';
import { whatsappLink } from '@/lib/money';
import { specRows } from '@/lib/specs';

/** Shared body of /dealer/products/[id] and /dealer/p/[sku]. `product` is already projected for this login. */
export function DealerProductView({ viewer, product, initialSku }: { viewer: DealerViewer; product: DealerProduct; initialSku: string | null }) {
  const { me, org, salesperson } = viewer.context;
  const phone = salesperson?.phone ?? null;
  const specs = specRows(product.specs);

  return (
    <div className="flex flex-col gap-8">
      <DealerWatermark viewer={viewer} />
      <div className="flex items-center justify-between gap-3">
        <Link href="/dealer/catalogue" className="-ml-1 inline-flex h-11 items-center gap-1.5 rounded-full pr-3 pl-1 text-xs font-medium text-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Catalogue
        </Link>
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </div>

      <ProductShowcase
        product={{
          id: product.id,
          sku_code: product.sku_code,
          name: product.name,
          brand: product.brand,
          sub_brand: product.sub_brand,
          pieces_per_set: product.pieces_per_set,
          variants: product.variants,
        }}
        initialSku={initialSku}
        mode="sales"
        overlay={viewer.showPrices ? <DealerWatermark viewer={viewer} place="lightbox" /> : null}
        actions={
          phone ? (
            <>
              <a
                href={whatsappLink(phone, `Hello, this is ${me.full_name} from ${org.firm} (${me.code}). I am asking about ${product.name} (${product.sku_code}).`)}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ size: 'lg' })}
              >
                <MessageCircle aria-hidden /> Ask on WhatsApp
              </a>
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
                <Phone aria-hidden /> Call salesperson
              </a>
            </>
          ) : null
        }
      />

      <section className="grid gap-8 border-t border-line pt-8 md:grid-cols-2 md:gap-12">
        <div>
          <h2 id="specs-h" className={panelTitle}>
            Specifications
          </h2>
          <table aria-labelledby="specs-h" className="w-full text-sm">
            <tbody className="divide-y divide-line border-t border-line">
              {[
                { key: 'code', label: 'Product code', value: product.sku_code },
                ...(product.pieces_per_set > 1 ? [{ key: 'set', label: 'Pieces per set', value: String(product.pieces_per_set) }] : []),
                ...specs,
              ].map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="w-[44%] py-3 pr-4 text-left align-top text-xs font-medium text-muted">
                    {row.label}
                  </th>
                  <td className="py-3 align-top break-words text-ink">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {product.description || product.manufacturer_info ? (
          <div className="flex flex-col gap-6">
            {product.description ? (
              <div>
                <h2 className={panelTitle}>About this product</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{product.description}</p>
              </div>
            ) : null}
            {product.manufacturer_info ? (
              <div>
                <h2 className={panelTitle}>About the manufacturer</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{product.manufacturer_info}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

const panelTitle = 'mb-3 font-display text-xl font-bold tracking-[-0.02em] text-ink';
