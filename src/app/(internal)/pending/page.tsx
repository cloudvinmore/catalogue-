import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { CheckCheck, Clock3, Plus } from 'lucide-react';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { queueTickets } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { listDealerBranding, needsLogo, withLogoUrls } from '@/lib/dealer/branding';
import { dealerRequests, ownPendingDealers } from '@/lib/dealer/requests';
import { CountBadge } from '@/components/count-badge';
import { PillLinks } from '@/components/pill-links';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonListPanel } from '@/components/ui/skeleton';
import { MEDIA_ACCESS, canAccess, canApproveDealers, canSubmitStaffRequests, pendingTabs, type PendingTab, type RequestRole } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';
import { awaitsGraphics, awaitsPhotos, getPendingCounts } from '@/lib/pending';
import type { PendingCounts } from '@/lib/pending-shared';
import { listApprovals } from '@/lib/product-approvals';
import { listMissingDetails, listProductsForMedia, signImagePaths, type MediaListItem } from '@/lib/products';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import type { SessionProfile, UserRole } from '@/lib/types';
import { ROLE_LABEL } from '@/lib/types';
import { DealerLogos } from '../admin/staff-media/dealer-logos';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';
import { ApprovalQueue } from './approval-queue';
import { DealerQueue } from './dealer-queue';
import { OwnDealerQueue } from './own-dealer-queue';
import { MySubmissions, type OwnUpdate } from './my-submissions';
import { PendingInbox, type SentStaffRequest } from './pending-inbox';
import type { PendingStaffRequest } from './staff-requests';

export const metadata: Metadata = { title: 'Pending' };
export const dynamic = 'force-dynamic';

const TAB: Record<PendingTab, { label: string; heading: string; count: (c: PendingCounts) => number }> = {
  approvals: { label: 'Product Approvals', heading: 'Product Approvals', count: (c) => c.productApprovals },
  photos: { label: 'Needs Photos', heading: 'Waiting for Photos', count: (c) => c.productsNeedMedia + c.dealerLogos },
  pricing: { label: 'To Price', heading: 'Products Awaiting Pricing', count: (c) => c.productsNeedPricing },
  'staff-photo': { label: 'Staff Photos', heading: 'Staff Awaiting ID Photo', count: (c) => c.staffNeedPhoto },
  'staff-verify': { label: 'Staff Requests', heading: 'New Staff to Verify', count: (c) => c.staffToVerify },
  details: { label: 'Needs details', heading: 'Live products missing details', count: (c) => c.productsNeedDetails },
  waiting: { label: 'Waiting on Graphics', heading: 'Waiting on Graphics', count: (c) => c.waitingOnGraphics },
  mine: { label: 'My Submissions', heading: 'My Submissions', count: (c) => c.mySubmissions },
  dealers: { label: 'Dealers', heading: 'Dealer Requests', count: (c) => c.dealerApprovals + c.dealerStaff + c.dealerSeats },
  complaints: { label: 'Complaints', heading: 'Dealer Complaints', count: (c) => c.complaints },
};

/**
 * Everything waiting for this person, one queue per tab. The tabs follow the person's rights (pendingTabs, mirrored by the
 * database functions each queue reads through). Only the approvals queue (manage_products) selects a price.
 */
export default async function PendingPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [profile, { tab: asked }] = await Promise.all([requireSession(), searchParams]);
  const allowed = pendingTabs(profile);
  if (!allowed.length) redirect('/?denied=1');
  const counts = await getPendingCounts(profile);
  // Pricing a price-free draft is rare since 039: its tab shows only while something waits there.
  const tabs = allowed.filter((t) => t !== 'pricing' || counts.productsNeedPricing > 0 || asked === 'pricing');
  const tab = tabs.find((t) => t === asked) ?? tabs.find((t) => TAB[t].count(counts) > 0) ?? tabs[0];
  // Keep the Dealers queue on screen once its count drops to 0: the approval banner there carries the Partner ID to send.
  if (tab === 'dealers' && asked !== 'dealers') redirect('/pending?tab=dealers');

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-24 lg:pb-10">
      <h1 className="page-title">Pending</h1>
      {tabs.length > 1 ? (
        <PillLinks
          variant="segmented"
          label="Pending lists"
          layoutId="pending-tab"
          current={tab}
          items={tabs.map((t) => ({ key: t, label: TAB[t].label, href: `/pending?tab=${t}`, count: TAB[t].count(counts) }))}
        />
      ) : null}
      <section aria-labelledby="queue-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="queue-h" className="flex items-center gap-2 font-display text-xl font-bold tracking-[-0.02em] text-ink">
            {TAB[tab].heading}
            <CountBadge n={TAB[tab].count(counts)} className="font-sans" />
          </h2>
        </div>
        {/* The tabs paint first; the list under them follows. */}
        <Suspense key={tab} fallback={<SkeletonListPanel rows={4} thumb />}>
          <Queue tab={tab} profile={profile} />
        </Suspense>
      </section>
    </div>
  );
}

function Done({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <EmptyState icon={<CheckCheck />} title={title}>
      {children}
    </EmptyState>
  );
}

async function productList(filter: (p: MediaListItem) => boolean, pendingOnly = true) {
  const products = (await listProductsForMedia({ pendingOnly })).filter(filter);
  const urls = await signImagePaths(products.flatMap((p) => (p.hero_path ? [p.hero_path] : [])));
  return { products, urls };
}

// Each PendingInbox is keyed by tab: a search typed on one tab does not follow to the next.
async function Queue({ tab, profile }: { tab: PendingTab; profile: SessionProfile }) {
  if (tab === 'approvals') {
    const { rows, urls } = await listApprovals();
    return rows.length ? <ApprovalQueue rows={rows} urls={urls} /> : <Done title="No product is waiting for approval">Products and price changes sent for approval appear here.</Done>;
  }

  if (tab === 'photos') {
    const [{ products, urls }, firms] = await Promise.all([productList(awaitsPhotos), listDealerBranding()]);
    const logos = await withLogoUrls((firms ?? []).filter(needsLogo));
    if (!products.length && !logos.length) return <Done title="Nothing is waiting for photos" />;
    return (
      <div className="flex flex-col gap-5">
        {logos.length ? (
          <section aria-labelledby="logos-h" className="flex flex-col gap-2">
            <h3 id="logos-h" className="micro text-muted">
              Dealer logos ({logos.length})
            </h3>
            <DealerLogos firms={logos} queue />
          </section>
        ) : null}
        {products.length ? (
          <section aria-label="Products awaiting photos" className="flex flex-col gap-2">
            {logos.length ? <h3 className="micro text-muted">Products ({products.length})</h3> : null}
            <PendingInbox key={tab} kind="products" products={products} urls={urls} />
          </section>
        ) : null}
      </div>
    );
  }

  if (tab === 'dealers') {
    // A salesperson (043) sees only their own waiting registrations, from a list that carries nothing commercial.
    if (!canApproveDealers(profile)) {
      const own = await ownPendingDealers();
      if (!own) throw new Error('Your dealer registrations could not be loaded.');
      return <OwnDealerQueue dealers={own} />;
    }
    const requests = await dealerRequests();
    // Without this a failed read would say there is nothing to approve.
    if (!requests) throw new Error('The dealer requests could not be loaded.');
    return <DealerQueue requests={requests} isOwner={profile.role === 'super_admin'} />;
  }

  if (tab === 'complaints') {
    const rows = await listComplaintQueue('all');
    // Without this a failed read would say there is no complaint.
    if (!rows) throw new Error('The complaints could not be loaded.');
    const tickets = await queueTickets(rows.filter((r) => r.status !== 'CLOSED'), profile.full_name);
    return <ComplaintList tickets={tickets} emptyTitle="No open complaints" emptyText="Complaints your dealers register show up here." />;
  }

  if (tab === 'details') {
    const missing = await listMissingDetails();
    const { products, urls } = await productList((p) => missing.has(p.id), false);
    return products.length ? (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted">
          {canAccess(profile, 'manage_products')
            ? 'Already in the catalogue. Open one to add its colour photos, MOQ, packing or availability.'
            : 'Already in the catalogue. Open one to add colour photos, or to send MOQ, packing and availability for Manager approval.'}
        </p>
        <PendingInbox key={tab} kind="products" products={products.map((p) => ({ ...p, missing: missing.get(p.id) }))} urls={urls} />
      </div>
    ) : (
      <Done title="Every live product has its details" />
    );
  }

  if (tab === 'waiting') {
    const canMediaProducts = profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS);
    const supabase = await createClient();
    const [{ products, urls }, teamRes] = await Promise.all([
      canMediaProducts ? productList(awaitsGraphics) : Promise.resolve({ products: [] as MediaListItem[], urls: {} as Record<string, string> }),
      profile.role === 'manager'
        ? supabase
            .from('profiles')
            .select('id, employee_code, full_name, designation, role')
            .eq('manager_id', profile.id)
            .eq('is_active', true)
            .is('avatar_path', null)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);
    const teamMissing = (teamRes.data ?? []) as { id: string; employee_code: string | null; full_name: string; designation: string | null; role: UserRole }[];
    if (!products.length && !teamMissing.length) {
      return <Done title="Nothing is waiting on Graphics">Products and team ID photo requests waiting on Graphics appear here.</Done>;
    }
    return (
      <div className="flex flex-col gap-5">
        {teamMissing.length ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="micro text-muted">Team ID photo requests ({teamMissing.length})</h3>
              <Link href="/team" className="text-xs font-semibold text-primary underline-offset-4 hover:underline">
                Manage in Team →
              </Link>
            </div>
            <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {teamMissing.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{m.full_name}</p>
                    <p className="truncate text-xs text-muted">
                      <span translate="no" className="tabular-nums text-ink-2">
                        {m.employee_code}
                      </span>{' '}
                      · {m.designation ?? ROLE_LABEL[m.role]}
                    </p>
                  </div>
                  <Badge className="border-accent/35 bg-accent/[0.08] text-accent-strong">
                    <Clock3 className="size-3.5" aria-hidden /> Photo Pending · Sent to Graphics
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {products.length ? (
          <div className="flex flex-col gap-2">
            {teamMissing.length ? <h3 className="micro text-muted">Products awaiting Graphics ({products.length})</h3> : null}
            <p className="text-sm text-muted">Hidden from the catalogue until a photo is added and confirmed.</p>
            <PendingInbox key={tab} kind="products" products={products} urls={urls} />
          </div>
        ) : null}
      </div>
    );
  }

  if (tab === 'pricing') {
    const { products, urls } = await productList((p) => p.publish_status === 'PENDING_PRICING');
    return products.length ? <PendingInbox key={tab} kind="products" products={products} urls={urls} /> : <Done title="No product is waiting for a price" />;
  }

  if (tab === 'staff-photo') {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('list_staff_for_media');
    if (error) throw new Error('The staff list could not be loaded.');
    const staff = ((data ?? []) as Omit<MediaStaff, 'avatarUrl'>[]).filter((p) => p.is_active && !p.avatar_path).map((p) => ({ ...p, avatarUrl: null }));
    return staff.length ? <PendingInbox key={tab} kind="staff-photo" staff={staff} /> : <Done title="Everyone has an ID photo" />;
  }

  if (tab === 'staff-verify') {
    const asManager = profile.role === 'manager';
    const requests = await staffRequests(asManager ? profile.id : null);
    return requests.length ? (
      <PendingInbox key={tab} kind="staff-verify" requests={requests} holder={asManager ? profile.permissions : undefined} />
    ) : (
      <Done title="No new staff to verify">Requests from Graphics for your team appear here.</Done>
    );
  }

  return <Mine profile={profile} />;
}

/** Requests waiting for approval. RLS already limits a manager to their own; the filter says the same thing. */
async function staffRequests(managerId: string | null): Promise<PendingStaffRequest[]> {
  const supabase = await createClient();
  let query = supabase
    .from('staff_requests')
    .select('id, employee_code, full_name, designation, organisation, department, target_role, target_manager_id, phone, show_phone_on_card, avatar_path')
    .eq('status', 'PENDING')
    .order('created_at');
  if (managerId) query = query.eq('target_manager_id', managerId);
  const { data, error } = await query;
  if (error) throw new Error('The requests could not be loaded.');
  const rows = data ?? [];
  if (!rows.length) return [];

  // An old request can name no manager: only the owner sees it.
  const leaderIds = [...new Set(rows.flatMap((r) => (r.target_manager_id ? [r.target_manager_id as string] : [])))];
  const [{ data: leaders }, urls] = await Promise.all([
    supabase.from('profiles').select('id, full_name, department').in('id', leaderIds),
    signMediaPaths(STAFF_AVATAR_BUCKET, rows.flatMap((r) => (r.avatar_path ? [r.avatar_path as string] : []))),
  ]);
  const byId = new Map((leaders ?? []).map((l) => [l.id as string, l]));

  return rows.map((r) => ({
    id: r.id as string,
    employee_code: r.employee_code as string,
    full_name: r.full_name as string,
    designation: r.designation as string | null,
    organisation: r.organisation as string | null,
    department: (byId.get(r.target_manager_id as string)?.department as string | null) ?? (r.department as string | null),
    target_role: r.target_role as RequestRole,
    managerName: r.target_manager_id ? ((byId.get(r.target_manager_id as string)?.full_name as string | undefined) ?? 'Manager') : 'Owner',
    phone: r.phone as string | null,
    show_phone_on_card: r.show_phone_on_card as boolean,
    avatarUrl: r.avatar_path ? (urls[r.avatar_path as string] ?? null) : null,
  }));
}

/** What this person sent: products, price or detail requests and new-staff requests, with where each one stands. */
async function Mine({ profile }: { profile: SessionProfile }) {
  const supabase = await createClient();
  const canProducts = profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS);
  const canStaff = canSubmitStaffRequests(profile);
  const [all, updatesRes, { data: requests }] = await Promise.all([
    canProducts ? listProductsForMedia({ pendingOnly: false }) : Promise.resolve([] as MediaListItem[]),
    supabase
      .from('product_update_requests')
      .select('id, product_id, status, review_note, created_at')
      .eq('submitted_by', profile.id)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('staff_requests')
      .select('id, employee_code, full_name, department, target_role, status, review_note')
      .eq('submitted_by', profile.id)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);
  const products = all.filter((p) => p.submitted_by === profile.id);
  const updates = (updatesRes.data ?? []) as OwnUpdate[];
  const urls = await signImagePaths(products.flatMap((p) => (p.hero_path ? [p.hero_path] : [])));
  const nothing = !products.length && !updates.length && !requests?.length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2">
        {canProducts ? (
          <Link href="/admin/products/new" className={buttonVariants({ variant: 'outline' })}>
            <Plus aria-hidden /> Submit new product
          </Link>
        ) : null}
        {canStaff ? (
          <Link href="/admin/staff-media" className={buttonVariants({ variant: 'outline' })}>
            <Plus aria-hidden /> New staff request
          </Link>
        ) : null}
      </div>
      {nothing ? <Done title="Nothing sent yet">What you send for approval is listed here with where it stands.</Done> : null}
      <MySubmissions products={products} urls={urls} updates={updates} names={new Map(all.map((p) => [p.id, p]))} />
      {requests?.length ? <PendingInbox key="mine" kind="mine" requests={requests as SentStaffRequest[]} /> : null}
    </div>
  );
}
