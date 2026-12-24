import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { MessageCircle, Phone } from 'lucide-react';
import { EndCustomerVisitButton } from '@/components/attending-actions';
import { PageBackLink } from '@/components/page-back-link';
import { HealthBadge, MissingBadge, SegmentBadge } from '@/components/customer-badges';
import { CustomerFollowupsPanel } from '@/components/followup-scheduler';
import { buttonVariants } from '@/components/ui/button';
import { canInviteDealers, canReleaseVisit, canWorkOrders, mustPickDealerSalesperson, ownSalesScope } from '@/lib/auth/permissions';
import { dealerRequests } from '@/lib/dealer/requests';
import { getCustomerDealerState } from '@/lib/dealer/customer-link';
import { suggestedDealerBrands } from '@/lib/dealer/shared';
import { requirePermission } from '@/lib/auth/session';
import { canOpen } from '@/lib/nav';
import { getActiveCustomer } from '@/lib/customer-session';
import { getCustomerDetail } from '@/lib/customers';
import { getVisitLocks } from '@/lib/visit-lock';
import { EndActiveVisitButton, VisitLockNotice } from '@/components/visit-lock';
import { listCustomerFollowups } from '@/lib/followups';
import { isGstLookupOff, isGstMockMode, peekGstProfile } from '@/lib/gst/adapter';
import { DotList } from '@/components/dot-list';
import { formatHumanDay, istDay } from '@/lib/ist-date';
import { formatINR } from '@/lib/money';
import { countBlockedLines } from '@/lib/orders';
import type { OrderStatus } from '@/lib/orders-shared';
import { CHANNEL_LABEL, SESSION_BRAND_LABEL, formatMobile, isB2B, isGstMissing, takesGstin, whatsappHref, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { HandoverSheet } from '@/components/handover-sheet';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { listSalesExecutives } from '@/lib/customers';
import { CompleteProfileForm } from './complete-profile-form';
import { CustomerMenu } from './customer-menu';
import { EditCustomer } from './edit-customer';
import { DealerPortalCard } from './invite-dealer';
import { cn, safeNextPath } from '@/lib/utils';
import { CustomerGst, StartVisitButton } from './detail-actions';

export const metadata: Metadata = { title: 'Customer' };

const inviteExpiry = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default async function CustomerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ next?: string; edit?: string }> }) {
  const profile = await requirePermission('manage_customers');
  const showOrders = canWorkOrders(profile);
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
  const openDrafts = drafts.filter((d) => d.status === 'DRAFT');
  const blocked = showOrders && openDrafts.length ? await countBlockedLines(openDrafts) : new Map<string, number>();
  const wa = c.whatsapp_number ?? c.mobile_number;
  // A salesperson sees their own visits only (048), so the count is theirs, and another person's note on the profile stays theirs.
  const scope = ownSalesScope(profile);
  const visitCount = scope ? visits.length : c.visit_count;
  const notes = !scope || c.created_by === scope || c.assigned_salesman_id === scope ? c.notes : null;
  const isAttendingThis = activeCustomer?.customerId === c.id;
  const lock = isAttendingThis ? null : (locks.get(c.id) ?? null);
  const attendingOther = Boolean(activeCustomer && activeCustomer.customerId !== c.id);

  const name = c.business_name || c.full_name;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex flex-col gap-4">
        <div>
          <PageBackLink href="/customers" label="Customers" />
          <div className="flex items-start justify-between gap-3">
            <h1 className="page-title min-w-0 break-words">{name}</h1>
            {canLookbook ? <CustomerMenu customerId={c.id} name={name} /> : null}
          </div>
          <p className="mt-1 flex flex-wrap gap-x-3 text-[15px] text-ink-2 tabular-nums">
            {c.business_name ? <span>{c.full_name}</span> : null}
            <span className="whitespace-nowrap">{formatMobile(c.mobile_number)}</span>
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <SegmentBadge segment={c.segment as Segment} />
            <MissingBadge
              gstMissing={isGstMissing(c.segment as Segment, c.gstin)}
              complete={c.profile_complete !== false}
              href={c.profile_complete === false ? '#complete-profile' : '#contact'}
            />
            {c.gstin ? <HealthBadge status={c.gst_health_status} /> : null}
            <span className="text-[13px] text-muted tabular-nums">
              {visitCount} {visitCount === 1 ? 'visit' : 'visits'}
              {scope ? ' with you' : ''}
            </span>
          </div>
        </div>

        {isAttendingThis ? (
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
            <span className="size-2 rounded-full bg-ok" aria-hidden /> You are with this customer now
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {isAttendingThis ? (
            <Link href="/catalogue" className={cn(buttonVariants(), 'flex-1 sm:flex-none')}>
              Open catalogue
            </Link>
          ) : lock ? null : (
            <StartVisitButton
              customerId={c.id}
              name={name}
              defaultBrand={c.default_brand_view}
              next={next}
              attendingName={attendingOther && activeCustomer ? activeCustomer.business_name || activeCustomer.full_name : undefined}
              className="flex-1 sm:min-w-40 sm:flex-none"
            />
          )}
          <a href={`tel:+91${c.mobile_number}`} aria-label={`Call ${name}`} className={cn(buttonVariants({ variant: 'outline' }), 'min-w-11 shrink-0 px-3 sm:px-5')}>
            <Phone aria-hidden /> <span className="max-sm:sr-only">Call</span>
          </a>
          <a href={whatsappHref(wa)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${name}`} className={cn(buttonVariants({ variant: 'outline' }), 'min-w-11 shrink-0 px-3 sm:px-5')}>
            <MessageCircle aria-hidden /> <span className="max-sm:sr-only">WhatsApp</span>
          </a>
          {isAttendingThis ? (
            <div className="flex gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
              <HandoverSheet customerName={name} className={buttonVariants({ variant: 'outline' })} />
              <EndCustomerVisitButton customerName={name} />
            </div>
          ) : null}
        </div>

        {lock ? (
          <VisitLockNotice lock={lock}>
            {canReleaseVisit(profile) ? <EndActiveVisitButton lock={lock} customerId={c.id} customerName={name} /> : null}
          </VisitLockNotice>
        ) : null}
      </div>

      {c.profile_complete === false ? (
        <div id="complete-profile" className="scroll-mt-24">
        <CompleteProfileForm
          userId={profile.id}
          customerId={c.id}
          segment={c.segment as Segment}
          initialBusiness={c.business_name ?? ''}
          executives={executives}
          mockMode={isGstMockMode() && !isGstLookupOff()}
          gstOff={isGstLookupOff()}
        />
        </div>
      ) : null}
      {notes ? <p className="rounded-card border border-line bg-surface px-4 py-3 text-sm whitespace-pre-line text-ink-2">{notes}</p> : null}

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
      <CustomerFollowupsPanel
        customerId={c.id}
        visitId={isAttendingThis ? activeCustomer?.visitId : null}
        items={followups}
        viewerId={profile.id}
      />

      {drafts.length ? (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3.5 text-lg leading-tight font-semibold sm:px-6">Quotations</h2>
          <ul className="divide-y divide-line">
            {drafts.map((d) => {
              const stuck = blocked.get(d.id) ?? 0;
              const row = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-ink tabular-nums">{d.doc_number ?? 'Draft quotation'}</span>
                    <span className="mt-0.5 block text-[13px] text-muted tabular-nums">
                      <DotList parts={[`${d.items.length} ${d.items.length === 1 ? 'product' : 'products'}`, formatHumanDay(istDay(new Date(d.updated_at)))]} />
                    </span>
                    {stuck ? <span className="mt-1 block text-[13px] font-medium text-danger">Needs attention: {stuck} {stuck === 1 ? 'product' : 'products'} unavailable</span> : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    {showOrders ? <span className="text-[15px] font-semibold text-ink tabular-nums">{formatINR(d.grand_total)}</span> : null}
                    <OrderStatusBadge status={d.status as OrderStatus} />
                  </span>
                </>
              );
              const box = 'flex items-start justify-between gap-3 px-4 py-3.5 sm:px-6';
              return (
                <li key={d.id}>
                  {showOrders ? (
                    <Link href={`/orders/${d.id}`} className={cn(box, 'transition-colors hover:bg-tint/40 focus-visible:-outline-offset-2')}>
                      {row}
                    </Link>
                  ) : (
                    <div className={box}>{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-card border border-line bg-surface">
        <h2 className="border-b border-line px-4 py-3.5 text-lg leading-tight font-semibold sm:px-6">Visits</h2>
        {visits.length ? null : <p className="px-4 py-4 text-sm text-muted sm:px-6">No visits yet.</p>}
        <ol className="divide-y divide-line">
          {visits.map((v) => (
            <li key={v.id} className="px-4 py-4 sm:px-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold text-ink tabular-nums">{formatHumanDay(istDay(new Date(v.visited_at)))}</p>
                <p className="text-[13px] text-muted">
                  {CHANNEL_LABEL[v.channel]}.{' '}
                  {v.brand_presented ? `Showed ${SESSION_BRAND_LABEL[v.brand_presented as SessionBrand] ?? v.brand_presented}` : 'Brand not recorded'}
                  {v.handled_by_name ? `, by ${v.handled_by_name}` : ''}
                </p>
              </div>
              {v.notes ? <p className="mt-1.5 text-sm whitespace-pre-line break-words text-ink-2">{v.notes}</p> : null}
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

        </div>

        {/* Reference details: after the work on a phone, beside it from a tablet up. */}
        <div className="flex min-w-0 flex-col gap-5">
      {dealer ? (
        <DealerPortalCard
          salespeople={dealerSalespeople}
          defaultSalespersonId={c.assigned_salesman_id}
          prefill={{ customerId: c.id, firm: c.business_name?.trim() ?? '', name: c.full_name, mobile: c.mobile_number, brands: suggestedDealerBrands(c.default_brand_view) }}
          state={dealer.kind === 'invited' ? { kind: 'invited', expires: inviteExpiry.format(new Date(dealer.expiresAt)) } : dealer}
        />
      ) : null}

      <section id="contact" className="scroll-mt-24 rounded-card border border-line bg-surface p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg leading-tight font-semibold">Contact</h2>
          <EditCustomer
            customerId={c.id}
            takesGstin={takesGstin(c.segment as Segment)}
            typeStays={c.segment === 'B2B_UNREGISTERED'}
            executives={assignable}
            openOnLoad={sp.edit === '1'}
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
          <div className="grid gap-0.5 py-3">
            <dt className="text-[13px] text-muted">Mobile</dt>
            <dd className="font-medium text-ink tabular-nums">
              {formatMobile(c.mobile_number)}
              {wa === c.mobile_number ? null : <span className="block font-normal text-ink-2">WhatsApp {formatMobile(wa)}</span>}
            </dd>
          </div>
          {c.gstin ? (
            <div className="grid gap-0.5 py-3">
              <dt className="text-[13px] text-muted">GSTIN</dt>
              <dd className="font-medium tracking-[0.04em] text-ink tabular-nums break-all">{c.gstin}</dd>
            </div>
          ) : null}
          <div className="grid gap-0.5 py-3">
            <dt className="text-[13px] text-muted">Assigned salesperson</dt>
            <dd className="text-ink-2">{c.salesman?.full_name ?? 'No one yet'}</dd>
          </div>
          <div className="grid gap-0.5 py-3">
            <dt className="text-[13px] text-muted">Billing address</dt>
            <dd className="leading-relaxed whitespace-pre-line text-ink-2 break-words">{c.billing_address || 'Not added'}</dd>
          </div>
          <div className="grid gap-0.5 py-3">
            <dt className="text-[13px] text-muted">Shipping address</dt>
            <dd className="leading-relaxed whitespace-pre-line text-ink-2 break-words">{c.shipping_address || 'Not added'}</dd>
          </div>
          <div className="grid gap-0.5 pt-3">
            <dt className="text-[13px] text-muted">Usually shown</dt>
            <dd className="text-ink-2">{SESSION_BRAND_LABEL[c.default_brand_view as SessionBrand] ?? c.default_brand_view}</dd>
          </div>
        </dl>
      </section>

      {gst ? (
        <CustomerGst customerId={c.id} profile={gst.profile} fetchedAt={gst.fetchedAt} expired={gst.expired} />
      ) : c.gstin ? (
        <section className="rounded-card border border-line bg-tint/40 p-5 text-sm sm:p-6">
          <p className="font-semibold text-ink">GST health has not been checked yet.</p>
          <p className="mt-1 text-muted">{isGstLookupOff() ? 'GST verification is unavailable.' : 'Attend them, or run the GST check to rate them.'}</p>
        </section>
      ) : null}

      {cardFront || cardBack ? (
        <section className="rounded-card border border-line bg-surface p-4 sm:p-6">
          <h2 className="mb-4 text-lg leading-tight font-semibold">Visiting card</h2>
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Front', url: cardFront },
              { label: 'Back', url: cardBack },
            ].map((s) =>
              s.url ? (
                <figure key={s.label} className="flex flex-col gap-2">
                  <a href={s.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-panel border border-line bg-tint/30 transition-colors hover:border-line-strong">
                    <img src={s.url} alt={`${s.label} of the visiting card`} loading="lazy" className="aspect-[3/2] w-full object-cover" />
                  </a>
                  <figcaption className="text-[13px] text-muted">{s.label}</figcaption>
                </figure>
              ) : null,
            )}
          </div>
        </section>
      ) : null}
        </div>
      </div>
    </div>
  );
}
