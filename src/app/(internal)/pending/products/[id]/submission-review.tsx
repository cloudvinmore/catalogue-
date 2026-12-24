import { notFound } from 'next/navigation';
import { ModelPreview } from '@/components/model-preview';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatINR, round2 } from '@/lib/money';
import { profileNames } from '@/lib/product-approvals';
import { loadEditExtras } from '@/lib/product-extras';
import { fileNameOf } from '@/lib/product-extras-shared';
import { getAdminProduct, signImagePaths } from '@/lib/products';
import { relativeTime } from '@/lib/relative-time';
import { DecisionPanel } from '../../decision-panel';
import { ProductFacts } from './product-facts';

/** A submitted product as the Manager or owner judges it: the price first, then everything that will be published. */
export async function SubmissionReview({ id }: { id: string }) {
  const product = await getAdminProduct(id);
  if (!product) notFound();
  const [signedUrls, names, extras] = await Promise.all([signImagePaths(product.product_variants.flatMap((v) => v.images)), profileNames([product.submitted_by]), loadEditExtras(id, false)]);
  // The video, guide and 3D model go live with the product, so the approver opens them here.
  const files = [extras?.video, extras?.guide].flatMap((f) => (f?.url ? [{ path: f.path, url: f.url }] : []));
  const mrp = Number(product.mrp_price);
  const dp = Number(product.dp_price);
  const gst = Number(product.gst_rate);
  // What a dealer pays with GST against the GST-inclusive MRP.
  const spread = round2(mrp - dp * (1 + gst / 100));
  const deltas = product.product_variants.filter((v) => Number(v.price_delta));

  return (
    <>
      <p className="text-sm text-muted">
        Sent by {(product.submitted_by && names.get(product.submitted_by)) || 'someone'} {relativeTime(product.updated_at)}. It is not in the catalogue yet.
      </p>
      <Card className="border-primary/35 bg-gold-soft/50">
        <CardHeader>
          <CardTitle>Pricing</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
            {[
              ['MRP (GST incl.)', formatINR(mrp)],
              ['DP (+ GST)', formatINR(dp)],
              ['GST %', `${gst}%`],
              ['Margin after GST', `${formatINR(spread)} (${mrp ? Math.round((spread / mrp) * 100) : 0}%)`],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="text-lg font-semibold break-words text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          {spread < 0 ? <p className="text-sm text-danger">A dealer would pay more than MRP once GST is added. Check the DP.</p> : null}
          {deltas.length ? (
            <ul className="border-t border-line pt-2 text-sm">
              {deltas.map((v) => (
                <li key={v.id} className="flex justify-between gap-3 py-1 tabular-nums">
                  <span className="min-w-0 truncate">{v.color_name} price delta</span>
                  <span>{formatINR(Number(v.price_delta))}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>
      <ProductFacts
        product={{ name: product.name, categories: product.categories, description: product.description, specs: product.specs, tags: product.tags, variants: product.product_variants }}
        signedUrls={signedUrls}
        extra={[
          { label: 'Sub-brand', value: product.sub_brand ?? '' },
          { label: 'Pieces per set', value: product.pieces_per_set > 1 ? String(product.pieces_per_set) : '' },
          { label: 'About the manufacturer', value: product.manufacturer_info ?? '' },
        ]}
      />
      {files.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Video and assembly guide</CardTitle>
          </CardHeader>
          <CardContent>
            <ul>
              {files.map((f) => (
                <li key={f.path}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center text-sm font-semibold break-all underline underline-offset-4">
                    {fileNameOf(f.path)}
                  </a>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      {extras?.model?.glb?.url ? (
        <Card>
          <CardHeader>
            <CardTitle>3D model</CardTitle>
          </CardHeader>
          <CardContent className="flex max-w-md flex-col gap-2">
            <ModelPreview src={extras.model.glb.url} placement={extras.model.placement} name={product.name} waitForTap />
            <p className="text-sm text-muted">{extras.model.placement === 'wall' ? 'Hangs on a wall in the room view.' : 'Stands on the floor in the room view.'}</p>
          </CardContent>
        </Card>
      ) : null}
      <DecisionPanel kind="product" id={product.id} seen={product.updated_at} name={product.name} description={product.description ?? ''} mrp={mrp} dp={dp} gst={gst} />
    </>
  );
}
