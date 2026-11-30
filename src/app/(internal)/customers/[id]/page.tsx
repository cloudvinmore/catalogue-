import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, MessageCircle, Phone } from 'lucide-react';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { canWorkOrders } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getCustomerDetail } from '@/lib/customers';
import { peekGstProfile } from '@/lib/gst/adapter';
import { SESSION_BRAND_LABEL, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { CustomerGst, StartVisitButton } from './detail-actions';

export const metadata: Metadata = { title: 'Customer' };

const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const CLAIM_LABEL: Record<string, string> = { MANUFACTURING_DEFECT: 'Manufacturing defect', TRANSIT_DAMAGE: 'Transit damage', MISSING_PART: 'Missing part', CUSTOMER_RETURN: 'Customer return' };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requirePermission('manage_customers');
  const showOrders = canWorkOrders(profile);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const detail = await getCustomerDetail(id);
  if (!detail) notFound();
  const { customer: c, visits, claims, drafts, cardFront, cardBack } = detail;
  // Service-role read of the cache, only after requirePermission above (RLS makes gst_cache admin-only for sessions).
  const gst = c.gstin ? await peekGstProfile(c.gstin) : null;
  const wa = c.whatsapp_number ?? c.mobile_number;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href="/customers" className="inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Customers
      </Link>

      <div className="flex flex-col gap-3">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold md:text-3xl">{c.business_name || c.full_name}</h1>
          {c.business_name ? <p className="text-muted">{c.full_name}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentBadge segment={c.segment as Segment} />
          {c.gstin ? <HealthBadge status={c.gst_health_status} /> : null}
          <span className="rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs font-medium">
            {c.visit_count} {c.visit_count === 1 ? 'visit' : 'visits'}
            {c.visit_count >= 3 ? ', regular' : ''}
          </span>
        </div>
      </div>

      <StartVisitButton customerId={c.id} defaultBrand={c.default_brand_view} />

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="mb-3 font-semibold">Contact</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">Mobile</dt>
          <dd className="flex flex-wrap items-center gap-3">
            <a href={`tel:+91${c.mobile_number}`} className="inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline">
              <Phone className="size-3.5" /> {c.mobile_number}
            </a>
            <a href={`https://wa.me/91${wa}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold hover:border-ink">
              <MessageCircle className="size-3.5" /> WhatsApp {wa === c.mobile_number ? '' : wa}
            </a>
          </dd>
          {c.gstin ? (
            <>
              <dt className="text-muted">GSTIN</dt>
              <dd className="font-mono tabular-nums">{c.gstin}</dd>
            </>
          ) : null}
          <dt className="text-muted">Sales executive</dt>
          <dd>{c.salesman?.full_name ?? 'None assigned'}</dd>
          <dt className="text-muted">Billing address</dt>
          <dd className="whitespace-pre-line">{c.billing_address || 'Not added'}</dd>
          <dt className="text-muted">Shipping address</dt>
          <dd className="whitespace-pre-line">{c.shipping_address || 'Not added'}</dd>
          <dt className="text-muted">Usually shown</dt>
          <dd>{SESSION_BRAND_LABEL[c.default_brand_view as SessionBrand] ?? c.default_brand_view}</dd>
        </dl>
      </section>

      {gst ? (
        <CustomerGst customerId={c.id} profile={gst.profile} fetchedAt={gst.fetchedAt} expired={gst.expired} />
      ) : c.gstin ? (
        <section className="rounded-2xl border border-dashed border-line-strong bg-surface p-5 text-sm">
          <p className="font-semibold">GST health has not been checked yet.</p>
          <p className="text-muted">Start a visit from the form, or open this customer from the GST check to run it.</p>
        </section>
      ) : null}

      {cardFront || cardBack ? (
        <section className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="mb-3 font-semibold">Visiting card</h2>
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Front', url: cardFront },
              { label: 'Back', url: cardBack },
            ].map((s) =>
              s.url ? (
                <figure key={s.label} className="flex flex-col gap-1.5">
                  <a href={s.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line bg-paper">
                    <img src={s.url} alt={`${s.label} of the visiting card`} loading="lazy" className="aspect-[3/2] w-full object-cover" />
                  </a>
                  <figcaption className="text-xs text-muted">{s.label}</figcaption>
                </figure>
              ) : null,
            )}
          </div>
        </section>
      ) : null}

      <section className="rounded-2xl border border-line bg-surface">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Visits</h2>
        <ol className="divide-y divide-line">
          {visits.map((v) => (
            <li key={v.id} className="px-5 py-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{fmt(v.visited_at)}</p>
                <p className="text-xs text-muted">
                  {v.brand_presented ? `Showed ${SESSION_BRAND_LABEL[v.brand_presented as SessionBrand] ?? v.brand_presented}` : 'Brand not recorded'}
                  {v.handled_by_name ? `, by ${v.handled_by_name}` : ''}
                </p>
              </div>
              {v.interested_categories.length || v.products.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {v.interested_categories.map((cat) => (
                    <span key={cat} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium">{cat}</span>
                  ))}
                  {v.products.map((p) => (
                    <Link key={p.id} href={`/products/${p.id}`} className="rounded-full bg-paper px-2.5 py-0.5 text-xs hover:underline">
                      {p.name}
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-sm text-muted">No products viewed.</p>
              )}
            </li>
          ))}
        </ol>
      </section>

      {drafts.length ? (
        <section className="rounded-2xl border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-3 font-semibold">Drafts and PIs</h2>
          <ul className="divide-y divide-line text-sm">
            {drafts.map((d) => (
              <li key={d.id}>
                {showOrders ? (
                  <Link href={`/orders/${d.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-paper">
                    <span className="font-medium">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <span className="text-muted">{d.status.replaceAll('_', ' ').toLowerCase()}</span>
                  </Link>
                ) : (
                  <div className="flex items-center justify-between gap-3 px-5 py-3">
                    <span className="font-medium">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <span className="text-muted">{d.status.replaceAll('_', ' ').toLowerCase()}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {claims.length ? (
        <section className="rounded-2xl border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-3 font-semibold">Claims linked to this customer</h2>
          <ul className="divide-y divide-line text-sm">
            {claims.map((cl) => (
              <li key={cl.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <span>
                  <span className="font-medium">{CLAIM_LABEL[cl.claim_type] ?? cl.claim_type}</span>
                  <span className="ml-2 text-muted">{cl.sku_scanned ?? ''}</span>
                </span>
                <ClaimStatusBadge status={cl.status as never} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
