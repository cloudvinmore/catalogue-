import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, BookOpen, MessageCircle, Phone } from 'lucide-react';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { CustomerFollowupsPanel } from '@/components/followup-scheduler';
import { buttonVariants } from '@/components/ui/button';
import { canWorkOrders } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { canOpen, navPlacement } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail } from '@/lib/customers';
import { listCustomerFollowups } from '@/lib/followups';
import { isGstMockMode } from '@/lib/gst/adapter';
import { peekGstProfile } from '@/lib/gst/adapter';
import { CHANNEL_LABEL, SESSION_BRAND_LABEL, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { HandoverSheet } from '@/components/handover-sheet';
import { listSalesExecutives } from '@/lib/customers';
import { CompleteProfileForm } from './complete-profile-form';
import { safeNextPath } from '@/lib/utils';
import { CustomerGst, StartVisitButton } from './detail-actions';

export const metadata: Metadata = { title: 'Customer' };

const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const CLAIM_LABEL: Record<string, string> = { MANUFACTURING_DEFECT: 'Manufacturing defect', TRANSIT_DAMAGE: 'Transit damage', MISSING_PART: 'Missing part', CUSTOMER_RETURN: 'Customer return' };

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ next?: string }> }) {
  const profile = await requirePermission('manage_customers');
  const showOrders = canWorkOrders(profile);
  // The attending card links Orders only where the nav does not already have it (bottom bar: never; sidebar only: until 1024px).
  const ordersPlacement = showOrders ? navPlacement(profile, '/orders') : 'bar';
  const canLookbook = canOpen(profile, '/catalogue/lookbook');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const next = safeNextPath(sp.next, '') || undefined;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [detail, activeCustomer, followups] = await Promise.all([getCustomerDetail(id), getActiveCustomer(), listCustomerFollowups(id)]);
  if (!detail) notFound();
  const { customer: c, visits, claims, drafts, cardFront, cardBack } = detail;
  // Service-role read of the cache, only after requirePermission above (RLS makes gst_cache admin-only for sessions).
  const gst = c.gstin ? await peekGstProfile(c.gstin) : null;
  const executives = c.profile_complete === false ? await listSalesExecutives() : [];
  const wa = c.whatsapp_number ?? c.mobile_number;
  const isAttendingThis = activeCustomer?.customerId === c.id;
  const attendingOther = Boolean(activeCustomer && activeCustomer.customerId !== c.id);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-24 lg:pb-10">
      <Link href="/customers" className="-my-1 inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-[13px] font-semibold text-muted transition-colors hover:text-ink">
        <ArrowLeft className="size-4" /> Customers
      </Link>

      <div className="flex flex-col gap-3">
        <div>
          <h1 className="page-title break-words">{c.business_name || c.full_name}</h1>
          {c.business_name ? <p className="mt-1 text-[15px] text-muted">{c.full_name}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentBadge segment={c.segment as Segment} />
          {c.gstin ? <HealthBadge status={c.gst_health_status} /> : null}
          <span className="inline-flex items-center rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium text-ink tabular-nums">
            {c.visit_count} {c.visit_count === 1 ? 'visit' : 'visits'}
            {c.visit_count >= 3 ? ', regular' : ''}
          </span>
        </div>
      </div>

      {c.profile_complete === false ? (
        <CompleteProfileForm
          userId={profile.id}
          customerId={c.id}
          segment={c.segment as Segment}
          initialBusiness={c.business_name ?? ''}
          executives={executives}
          mockMode={isGstMockMode()}
        />
      ) : null}
      {c.notes ? <p className="rounded-card border border-line bg-surface px-4 py-3 text-sm whitespace-pre-line text-ink-2">{c.notes}</p> : null}

      {isAttendingThis ? (
        <section aria-label="Active visit" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-primary/35 bg-surface p-4 sm:p-5">
          <div>
            <p className="micro text-primary">Currently attending</p>
            <p className="mt-1 text-sm font-medium text-ink">Active customer visit in progress.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/catalogue" className={buttonVariants()}>
              Open catalogue
            </Link>
            {canLookbook ? (
              <Link href={`/catalogue/lookbook?customerId=${c.id}`} className={buttonVariants({ variant: 'outline' })}>
                <BookOpen className="size-4" aria-hidden /> Share Shortlist Lookbook (PDF)
              </Link>
            ) : null}
            {ordersPlacement !== 'bar' ? (
              <Link href="/orders" className={buttonVariants({ variant: 'outline' })}>
                Their orders
              </Link>
            ) : null}
            <HandoverSheet customerName={c.business_name || c.full_name} className={buttonVariants({ variant: 'outline' })} />
            <EndCustomerVisitButton customerName={c.business_name || c.full_name} />
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-3">
          {attendingOther && activeCustomer ? (
            <p role="status" className="rounded-card border border-accent/35 bg-accent/[0.08] px-4 py-3 text-sm text-ink">
              Currently attending <span className="font-semibold">{activeCustomer.business_name || activeCustomer.full_name}</span>. Starting a visit here will switch your active session.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2.5">
            <StartVisitButton customerId={c.id} defaultBrand={c.default_brand_view} segment={c.segment as Segment} next={next} />
            {canLookbook ? (
              <Link href={`/catalogue/lookbook?customerId=${c.id}`} className={buttonVariants({ variant: 'outline' })}>
                <BookOpen className="size-4" aria-hidden /> Share Shortlist Lookbook (PDF)
              </Link>
            ) : null}
          </div>
        </div>
      )}

      <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
        <h2 className="mb-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Contact</h2>
        <dl className="divide-y divide-line border-t border-line text-sm">
          <div className="grid gap-1.5 py-3 sm:grid-cols-[11rem_1fr] sm:items-center sm:gap-4">
            <dt className="micro text-muted">Mobile</dt>
            <dd className="flex flex-wrap items-center gap-2.5">
              <a href={`tel:+91${c.mobile_number}`} className="inline-flex items-center gap-1.5 font-medium text-ink tabular-nums underline-offset-4 hover:text-primary hover:underline">
                <Phone className="size-3.5" aria-hidden /> {c.mobile_number}
              </a>
              <a
                href={`https://wa.me/91${wa}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 py-1 text-xs font-semibold text-ink tabular-nums transition-colors hover:border-primary hover:bg-tint/50"
              >
                <MessageCircle className="size-3.5" aria-hidden /> WhatsApp {wa === c.mobile_number ? '' : wa}
              </a>
            </dd>
          </div>
          {c.gstin ? (
            <div className="grid gap-1.5 py-3 sm:grid-cols-[11rem_1fr] sm:items-baseline sm:gap-4">
              <dt className="micro text-muted">GSTIN</dt>
              <dd className="font-medium tracking-[0.04em] text-ink tabular-nums break-all">{c.gstin}</dd>
            </div>
          ) : null}
          <div className="grid gap-1.5 py-3 sm:grid-cols-[11rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="micro text-muted">Sales executive</dt>
            <dd className="text-ink-2">{c.salesman?.full_name ?? 'None assigned'}</dd>
          </div>
          <div className="grid gap-1.5 py-3 sm:grid-cols-[11rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="micro text-muted">Billing address</dt>
            <dd className="leading-relaxed whitespace-pre-line text-ink-2 break-words">{c.billing_address || 'Not added'}</dd>
          </div>
          <div className="grid gap-1.5 py-3 sm:grid-cols-[11rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="micro text-muted">Shipping address</dt>
            <dd className="leading-relaxed whitespace-pre-line text-ink-2 break-words">{c.shipping_address || 'Not added'}</dd>
          </div>
          <div className="grid gap-1.5 pt-3 sm:grid-cols-[11rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="micro text-muted">Usually shown</dt>
            <dd className="text-ink-2">{SESSION_BRAND_LABEL[c.default_brand_view as SessionBrand] ?? c.default_brand_view}</dd>
          </div>
        </dl>
      </section>

      {gst ? (
        <CustomerGst customerId={c.id} profile={gst.profile} fetchedAt={gst.fetchedAt} expired={gst.expired} />
      ) : c.gstin ? (
        <section className="rounded-card border border-line bg-tint/40 p-5 text-sm sm:p-6">
          <p className="font-semibold text-ink">GST health has not been checked yet.</p>
          <p className="mt-1 text-muted">Start a visit from the form, or open this customer from the GST check to run it.</p>
        </section>
      ) : null}

      <CustomerFollowupsPanel
        customerId={c.id}
        visitId={isAttendingThis ? activeCustomer?.visitId : null}
        items={followups}
        viewerId={profile.id}
      />

      {cardFront || cardBack ? (
        <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
          <h2 className="mb-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Visiting card</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              { label: 'Front', url: cardFront },
              { label: 'Back', url: cardBack },
            ].map((s) =>
              s.url ? (
                <figure key={s.label} className="flex flex-col gap-2">
                  <a href={s.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-panel border border-line bg-tint/30 transition-colors hover:border-line-strong">
                    <img src={s.url} alt={`${s.label} of the visiting card`} loading="lazy" className="aspect-[3/2] w-full object-cover" />
                  </a>
                  <figcaption className="micro text-muted">{s.label}</figcaption>
                </figure>
              ) : null,
            )}
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-card border border-line bg-surface">
        <h2 className="border-b border-line px-5 py-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em] sm:px-6">Visits</h2>
        <ol className="divide-y divide-line">
          {visits.map((v) => (
            <li key={v.id} className="px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold text-ink tabular-nums">{fmt(v.visited_at)}</p>
                <p className="text-xs text-muted">
                  {CHANNEL_LABEL[v.channel]}.{' '}
                  {v.brand_presented ? `Showed ${SESSION_BRAND_LABEL[v.brand_presented as SessionBrand] ?? v.brand_presented}` : 'Brand not recorded'}
                  {v.handled_by_name ? `, by ${v.handled_by_name}` : ''}
                </p>
              </div>
              {v.interested_categories.length || v.products.length ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {v.interested_categories.map((cat) => (
                    <span key={cat} className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-2">
                      {cat}
                    </span>
                  ))}
                  {v.products.map((p) => (
                    <Link key={p.id} href={`/products/${p.id}`} className="rounded-full bg-tint px-2.5 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-soft">
                      {p.name}
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-sm text-muted">No products viewed.</p>
              )}
            </li>
          ))}
        </ol>
      </section>

      {drafts.length ? (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em] sm:px-6">Drafts and PIs</h2>
          <ul className="divide-y divide-line text-sm">
            {drafts.map((d) => (
              <li key={d.id}>
                {showOrders ? (
                  <Link href={`/orders/${d.id}`} className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-tint/40 sm:px-6">
                    <span className="font-semibold text-ink tabular-nums">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="rounded-full border border-line bg-tint/70 px-2.5 py-0.5 text-xs font-medium text-ink-2 capitalize">{d.status.replaceAll('_', ' ').toLowerCase()}</span>
                      {d.delivered_at ? (
                        <span className="rounded-full border border-ok/30 bg-ok/[0.08] px-2.5 py-0.5 text-xs font-medium text-ok">Delivered</span>
                      ) : null}
                    </span>
                  </Link>
                ) : (
                  <div className="flex items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                    <span className="font-semibold text-ink tabular-nums">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="rounded-full border border-line bg-tint/70 px-2.5 py-0.5 text-xs font-medium text-ink-2 capitalize">{d.status.replaceAll('_', ' ').toLowerCase()}</span>
                      {d.delivered_at ? (
                        <span className="rounded-full border border-ok/30 bg-ok/[0.08] px-2.5 py-0.5 text-xs font-medium text-ok">Delivered</span>
                      ) : null}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {claims.length ? (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <h2 className="border-b border-line px-5 py-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em] sm:px-6">Claims linked to this customer</h2>
          <ul className="divide-y divide-line text-sm">
            {claims.map((cl) => (
              <li key={cl.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{CLAIM_LABEL[cl.claim_type] ?? cl.claim_type}</span>
                  <span className="ml-2 text-muted tabular-nums tracking-[0.04em]">{cl.sku_scanned ?? ''}</span>
                  <span className="ml-2 text-xs text-muted tabular-nums">Qty {cl.quantity}</span>
                  {cl.order_id && cl.order_doc_number ? (
                    showOrders ? (
                      <Link href={`/orders/${cl.order_id}`} className="ml-2 text-xs font-semibold text-primary underline underline-offset-4 tabular-nums">
                        {cl.order_doc_number}
                      </Link>
                    ) : (
                      <span className="ml-2 text-xs font-medium text-muted tabular-nums">{cl.order_doc_number}</span>
                    )
                  ) : null}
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
