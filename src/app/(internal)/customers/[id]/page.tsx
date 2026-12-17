import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { BookOpen, MessageCircle, Phone } from 'lucide-react';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { PageBackLink } from '@/components/page-back-link';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { CustomerFollowupsPanel } from '@/components/followup-scheduler';
import { buttonVariants } from '@/components/ui/button';
import { canInviteDealers, canReleaseVisit, canWorkOrders, mustPickDealerSalesperson, ownSalesScope } from '@/lib/auth/permissions';
import { dealerRequests } from '@/lib/dealer/requests';
import { getCustomerDealerState } from '@/lib/dealer/customer-link';
import { suggestedDealerBrands } from '@/lib/dealer/shared';
import { requirePermission } from '@/lib/auth/session';
import { canOpen, navPlacement } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail } from '@/lib/customers';
import { getVisitLocks } from '@/lib/visit-lock';
import { EndActiveVisitButton, VisitLockNotice } from '@/components/visit-lock';
import { listCustomerFollowups } from '@/lib/followups';
import { isGstLookupOff, isGstMockMode, peekGstProfile } from '@/lib/gst/adapter';
import type { OrderStatus } from '@/lib/orders-shared';
import { CHANNEL_LABEL, SESSION_BRAND_LABEL, isB2B, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { HandoverSheet } from '@/components/handover-sheet';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { listSalesExecutives } from '@/lib/customers';
import { CompleteProfileForm } from './complete-profile-form';
import { EditCustomer } from './edit-customer';
import { DealerPortalCard } from './invite-dealer';
import { safeNextPath } from '@/lib/utils';
import { CustomerGst, StartVisitButton } from './detail-actions';

export const metadata: Metadata = { title: 'Customer' };

const inviteExpiry = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ next?: string }> }) {
  const profile = await requirePermission('manage_customers');
  const showOrders = canWorkOrders(profile);
  // The attending card links Orders only where the nav does not already have it (bottom bar: never; sidebar only: until 1024px).
  const ordersPlacement = showOrders ? navPlacement(profile, '/orders') : 'bar';
  const canLookbook = canOpen(profile, '/catalogue/lookbook');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const next = safeNextPath(sp.next, '') || undefined;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [detail, activeCustomer, followups, locks] = await Promise.all([getCustomerDetail(id), getActiveCustomer(), listCustomerFollowups(id), getVisitLocks([id])]);
  if (!detail) notFound();
  const { customer: c, visits, drafts, cardFront, cardBack } = detail;
  // Both service-role reads (the GST cache, the dealer link) come only after requirePermission above and the RLS read of this customer.
  const dealerInvitable = isB2B(c.segment as Segment) && canInviteDealers(profile);
  const [gst, executives, dealer] = await Promise.all([
    c.gstin ? peekGstProfile(c.gstin) : null,
    listSalesExecutives(),
    dealerInvitable ? getCustomerDealerState(profile, c.id) : null,
  ]);
  const dealerSalespeople = dealer && dealer.kind !== 'linked' && mustPickDealerSalesperson(profile) ? ((await dealerRequests())?.salespeople ?? []) : undefined;
  // Whoever is assigned now stays selectable in "Edit details", so saving never drops them by accident.
  const assignable =
    c.assigned_salesman_id && !executives.some((x) => x.id === c.assigned_salesman_id)
      ? [...executives, { id: c.assigned_salesman_id as string, full_name: `${c.salesman?.full_name ?? 'Current salesperson'} (current)` }]
      : executives;
  const wa = c.whatsapp_number ?? c.mobile_number;
  // A salesperson sees their own visits only (048), so the count is theirs, and another person's note on the profile stays theirs.
  const scope = ownSalesScope(profile);
  const visitCount = scope ? visits.length : c.visit_count;
  const notes = !scope || c.created_by === scope || c.assigned_salesman_id === scope ? c.notes : null;
  const isAttendingThis = activeCustomer?.customerId === c.id;
  const lock = isAttendingThis ? null : (locks.get(c.id) ?? null);
  const attendingOther = Boolean(activeCustomer && activeCustomer.customerId !== c.id);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-col gap-3">
        <div>
          <PageBackLink href="/customers" label="Customers" />
          <h1 className="page-title break-words">{c.business_name || c.full_name}</h1>
          {c.business_name ? <p className="mt-1 text-[15px] text-muted">{c.full_name}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentBadge segment={c.segment as Segment} />
          {c.gstin ? <HealthBadge status={c.gst_health_status} /> : null}
          <span className="inline-flex items-center rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium text-ink tabular-nums">
            {visitCount} {visitCount === 1 ? 'visit' : 'visits'}
            {scope ? ' with you' : visitCount >= 3 ? ', regular' : ''}
          </span>
        </div>
      </div>

      {dealer ? (
        <DealerPortalCard
          salespeople={dealerSalespeople}
          defaultSalespersonId={c.assigned_salesman_id}
          prefill={{ customerId: c.id, firm: c.business_name?.trim() ?? '', name: c.full_name, mobile: c.mobile_number, brands: suggestedDealerBrands(c.default_brand_view) }}
          state={dealer.kind === 'invited' ? { kind: 'invited', expires: inviteExpiry.format(new Date(dealer.expiresAt)) } : dealer}
        />
      ) : null}

      {c.profile_complete === false ? (
        <CompleteProfileForm
          userId={profile.id}
          customerId={c.id}
          segment={c.segment as Segment}
          initialBusiness={c.business_name ?? ''}
          executives={executives}
          mockMode={isGstMockMode() && !isGstLookupOff()}
          gstOff={isGstLookupOff()}
        />
      ) : null}
      {notes ? <p className="rounded-card border border-line bg-surface px-4 py-3 text-sm whitespace-pre-line text-ink-2">{notes}</p> : null}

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
          {attendingOther && activeCustomer && !lock ? (
            <p role="status" className="rounded-card border border-accent/35 bg-accent/[0.08] px-4 py-3 text-sm text-ink">
              Currently attending <span className="font-semibold">{activeCustomer.business_name || activeCustomer.full_name}</span>. Starting a visit here will switch your active session.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2.5">
            {lock ? (
              <VisitLockNotice lock={lock} className="w-full">
                {canReleaseVisit(profile) ? <EndActiveVisitButton lock={lock} customerId={c.id} customerName={c.business_name || c.full_name} /> : null}
              </VisitLockNotice>
            ) : (
              <StartVisitButton customerId={c.id} defaultBrand={c.default_brand_view} next={next} />
            )}
            {canLookbook ? (
              <Link href={`/catalogue/lookbook?customerId=${c.id}`} className={buttonVariants({ variant: 'outline' })}>
                <BookOpen className="size-4" aria-hidden /> Share Shortlist Lookbook (PDF)
              </Link>
            ) : null}
          </div>
        </div>
      )}

      <section className="rounded-card border border-line bg-surface p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-[22px] leading-tight font-medium tracking-[-0.01em]">Contact</h2>
          <EditCustomer
            customerId={c.id}
            takesGstin={c.segment === 'B2B_REGISTERED' || c.segment === 'ARCHITECT_DESIGNER'}
            executives={assignable}
            initial={{
              full_name: c.full_name,
              mobile_number: c.mobile_number,
              whatsapp_number: c.whatsapp_number ?? '',
              business_name: c.business_name ?? '',
              gstin: c.gstin ?? '',
              billing_address: c.billing_address ?? '',
              shipping_address: c.shipping_address ?? '',
              assigned_salesman_id: c.assigned_salesman_id ?? '',
            }}
          />
        </div>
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
            <dt className="micro text-muted">Assigned salesperson</dt>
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
          <p className="mt-1 text-muted">{isGstLookupOff() ? 'The GST check is not connected yet.' : 'Start a session from this page, or run the GST check to rate them.'}</p>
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
          <h2 className="border-b border-line px-5 py-4 font-display text-[22px] leading-tight font-medium tracking-[-0.01em] sm:px-6">Drafts and quotations</h2>
          <ul className="divide-y divide-line text-sm">
            {drafts.map((d) => (
              <li key={d.id}>
                {showOrders ? (
                  <Link href={`/orders/${d.id}`} className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-tint/40 sm:px-6">
                    <span className="font-semibold text-ink tabular-nums">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <OrderStatusBadge status={d.status as OrderStatus} />
                  </Link>
                ) : (
                  <div className="flex items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                    <span className="font-semibold text-ink tabular-nums">{d.doc_number ?? `${d.doc_type.toLowerCase()} draft`}</span>
                    <OrderStatusBadge status={d.status as OrderStatus} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    </div>
  );
}
