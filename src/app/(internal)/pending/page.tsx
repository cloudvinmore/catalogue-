import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Boxes, Camera, CheckCheck, Clock3, IdCard, ImagePlus, IndianRupee, ListChecks, MessageSquareWarning, Package, PackageCheck, Plus, Send, Store, UserCheck, type LucideIcon } from 'lucide-react';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { complaintTodo, queueTickets } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { listDealerBranding, needsLogo, withLogoUrls } from '@/lib/dealer/branding';
import { dealerRequests, ownPendingDealers } from '@/lib/dealer/requests';
import { CountBadge } from '@/components/count-badge';
import { CountPills } from '@/components/list-tools';
import { countNeeds, type Need } from '@/lib/missing-needs';
import { PageBackLink } from '@/components/page-back-link';
import { SettingsRow } from '@/components/ui/settings-list';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonListPanel } from '@/components/ui/skeleton';
import { MEDIA_ACCESS, canAccess, canApproveDealers, canSubmitStaffRequests, isDigitalMarketing, isGraphics, pendingTabs, type PendingTab, type RequestRole } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';
import { awaitsGraphics, awaitsPhotos, getPendingCounts } from '@/lib/pending';
import type { PendingCounts } from '@/lib/pending-shared';
import { listApprovals } from '@/lib/product-approvals';
import { listMissingDetails, listProductsForMedia, signThumbPaths, type MediaListItem } from '@/lib/products';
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

type Group = 'decide' | 'tidy' | 'follow';
type Meta = { label: string; note: string; group: Group; icon: LucideIcon; count: (c: PendingCounts) => number };

/** In the order they are listed. Red counts: someone waits for this person's answer. Grey: catalogue housekeeping, never urgent. */
const TAB: Record<PendingTab, Meta> = {
  dealers: { label: 'Dealer requests', note: 'New dealers, team logins and extra seats', group: 'decide', icon: Store, count: (c) => c.dealerApprovals + c.dealerStaff + c.dealerSeats },
  approvals: { label: 'Product approvals', note: 'New products and changes to live ones', group: 'decide', icon: PackageCheck, count: (c) => c.productApprovals },
  'staff-verify': { label: 'Staff requests', note: 'New people waiting for a login', group: 'decide', icon: UserCheck, count: (c) => c.staffToVerify },
  complaints: { label: 'Complaints', note: 'Tickets waiting for your answer', group: 'decide', icon: MessageSquareWarning, count: (c) => c.complaints },
  pricing: { label: 'Prices to set', note: 'New products without a price', group: 'decide', icon: IndianRupee, count: (c) => c.productsNeedPricing },
  mine: { label: 'Sent for approval', note: 'What you sent, and where it stands', group: 'follow', icon: Send, count: (c) => c.mySubmissions },
  waiting: { label: 'With the photo team', note: 'Photos you are waiting for', group: 'follow', icon: Clock3, count: (c) => c.waitingOnGraphics },
  'staff-photo': { label: 'Staff photos needed', note: 'People without a photo on their ID card', group: 'tidy', icon: IdCard, count: (c) => c.staffNeedPhoto },
  photos: { label: 'Product photos and dealer logos', note: 'New products without a photo, and dealers without a logo', group: 'tidy', icon: ImagePlus, count: (c) => c.productsNeedMedia + c.dealerLogos },
  details: { label: 'Products to complete', note: 'Live products missing a photo, minimum order or packing', group: 'tidy', icon: ListChecks, count: (c) => c.productsNeedDetails },
};
const NEED_ICON: Record<Need['key'], React.ReactNode> = { photo: <Camera />, moq: <Boxes />, packing: <Package />, availability: <ListChecks /> };
const ORDER = Object.keys(TAB) as PendingTab[];
const GROUP_TITLE: Record<Group, string> = { decide: 'Needs your decision', follow: 'Waiting for others', tidy: 'Catalogue tidy-up' };

/** Logos and new products share a list; its name follows what is in it. */
const labelOf = (t: PendingTab, c: PendingCounts) => (t !== 'photos' || !c.productsNeedMedia === !c.dealerLogos ? TAB[t].label : c.dealerLogos ? 'Dealer logos' : 'Product photos');
/** Never claims products are waiting when only logos are. */
const noteOf = (t: PendingTab, c: PendingCounts) => (t !== 'photos' || !c.productsNeedMedia === !c.dealerLogos ? TAB[t].note : c.dealerLogos ? 'Dealers without a logo' : 'New products without a photo');

/**
 * Everything waiting for this person. The first screen lists the queues in two groups, so a dealer waiting for an answer is never
 * behind catalogue housekeeping; each queue has its own address (`?tab=`). The queues follow the person's rights (pendingTabs,
 * mirrored by the database functions each one reads through). Only the approvals queue (manage_products) selects a price.
 */
export default async function PendingPage({ searchParams }: { searchParams: Promise<{ tab?: string; need?: string }> }) {
  const [profile, { tab: asked, need }] = await Promise.all([requireSession(), searchParams]);
  const allowed = pendingTabs(profile);
  if (!allowed.length) redirect('/?denied=1');
  if (!asked && allowed.length > 1) {
    return (
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-5 pb-24 lg:pb-10">
        <h1 className="page-title">Pending</h1>
        {/* No boundary of its own: `loading.tsx` already shows this title, and React holds a second reveal back for 300 ms. */}
        <OverviewSection profile={profile} allowed={allowed} />
      </div>
    );
  }
  const counts = await getPendingCounts(profile);
  // Pricing a price-free draft is rare since 039: it shows only while something waits there.
  const tabs = ORDER.filter((t) => allowed.includes(t) && (t !== 'pricing' || counts.productsNeedPricing > 0 || asked === 'pricing'));
  const tab = tabs.find((t) => t === asked) ?? (tabs.length === 1 ? tabs[0] : null);

  if (!tab) {
    return (
      <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-5 pb-24 lg:pb-10">
        <h1 className="page-title">Pending</h1>
        <Overview tabs={tabs} counts={counts} graphics={isGraphics(profile)} needs={await needCounts(tabs)} />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-24 lg:pb-10">
      <div>
        {tabs.length > 1 ? <PageBackLink href="/pending" label="Pending" /> : null}
        <h1 className="page-title">
          {labelOf(tab, counts)}
          {TAB[tab].count(counts) ? <span className="ml-2.5 font-sans text-lg font-normal text-muted tabular-nums">{TAB[tab].count(counts)}</span> : null}
        </h1>
      </div>
      {/* The heading paints first; the list under it follows. */}
      <Suspense key={`${tab}-${need ?? ''}`} fallback={<SkeletonListPanel rows={4} thumb />}>
        <Queue tab={tab} profile={profile} need={need} />
      </Suspense>
    </div>
  );
}

async function OverviewSection({ profile, allowed }: { profile: SessionProfile; allowed: PendingTab[] }) {
  const [counts, needs] = await Promise.all([getPendingCounts(profile), needCounts(allowed)]);
  const tabs = ORDER.filter((t) => allowed.includes(t) && (t !== 'pricing' || counts.productsNeedPricing > 0));
  return <Overview tabs={tabs} counts={counts} graphics={isGraphics(profile)} needs={needs} />;
}

/** The "Products to complete" list split by what is missing; none for people without that queue. */
const needCounts = async (tabs: PendingTab[]) => (tabs.includes('details') ? countNeeds(await listMissingDetails()) : []);

function Overview({ tabs, counts, graphics, needs }: { tabs: PendingTab[]; counts: PendingCounts; graphics: boolean; needs: ReturnType<typeof countNeeds> }) {
  // For the media team the photos and details are the job itself, not tidying up.
  const title = (g: Group) => (g === 'tidy' && graphics ? 'To do' : GROUP_TITLE[g]);
  const groups = (graphics ? (['tidy', 'decide', 'follow'] as const) : (['decide', 'tidy', 'follow'] as const)).map((g) => ({ g, items: tabs.filter((t) => TAB[t].group === g) })).filter(({ items }) => items.length);
  return (
      <div className="grid items-start gap-6 md:grid-cols-2">
        {groups.map(({ g, items }) => {
          const red = g === 'decide' || (g === 'tidy' && graphics);
          // What waits is listed; an empty queue is still one tap away, but takes no row.
          const live = items.filter((t) => TAB[t].count(counts) > 0 || (t === 'details' && needs.some((x) => x.count)));
          const quiet = items.filter((t) => !live.includes(t));
          return (
            <section key={g} aria-labelledby={`pending-${g}`} className="flex min-w-0 flex-col gap-2.5">
              <h2 id={`pending-${g}`} className="flex items-baseline justify-between gap-3 px-1 text-lg font-semibold text-ink">
                {title(g)}
              </h2>
              {live.length ? (
                <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
                  {live.map((t) => {
                    const Icon = TAB[t].icon;
                    const n = TAB[t].count(counts);
                    const split = t === 'details' ? needs.filter((x) => x.count) : [];
                    if (split.length) {
                      return split.map((x) => (
                        <SettingsRow key={x.key} href={`/pending?tab=details&need=${x.key}`} icon={NEED_ICON[x.key]} label={x.label} value={x.note} badge={<span className="text-[15px] font-medium text-ink-2 tabular-nums">{x.count}</span>} className="min-h-16" />
                      ));
                    }
                    return (
                      <SettingsRow
                        key={t}
                        href={`/pending?tab=${t}`}
                        icon={<Icon />}
                        label={labelOf(t, counts)}
                        value={noteOf(t, counts)}
                        badge={red && !(graphics && t === 'details') ? <CountBadge n={n} /> : <span className="text-[15px] font-medium text-ink-2 tabular-nums">{n}</span>}
                        className="min-h-16"
                      />
                    );
                  })}
                </div>
              ) : null}
              {quiet.length ? (
                <div className="flex flex-col gap-1.5">
                  <p className="px-1 text-sm text-muted">{live.length ? 'Nothing else waiting in' : 'Nothing waiting in'}</p>
                  <ul className="flex flex-wrap gap-2">
                    {quiet.map((t) => {
                      const Icon = TAB[t].icon;
                      return (
                        <li key={t}>
                          <Link href={`/pending?tab=${t}`} className="press-sm inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-[13px] font-medium text-ink-2 hover:border-line-strong hover:text-ink">
                            <Icon className="size-4 text-muted" aria-hidden />
                            {labelOf(t, counts)}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </section>
          );
        })}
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
  const urls = await signThumbPaths(products.flatMap((p) => (p.hero_path ? [p.hero_path] : [])));
  return { products, urls };
}

// Each PendingInbox is keyed by tab: a search typed on one tab does not follow to the next.
async function Queue({ tab, profile, need }: { tab: PendingTab; profile: SessionProfile; need?: string }) {
  if (tab === 'approvals') {
    const { rows, urls } = await listApprovals();
    return rows.length ? <ApprovalQueue rows={rows} urls={urls} /> : <Done title="No products awaiting approval">Products and price changes sent for approval appear here.</Done>;
  }

  if (tab === 'photos') {
    const [{ products, urls }, firms] = await Promise.all([productList(awaitsPhotos), listDealerBranding()]);
    const logos = await withLogoUrls((firms ?? []).filter(needsLogo));
    if (!products.length && !logos.length) return <Done title="No photo or logo is missing" />;
    return (
      <div className="flex flex-col gap-5">
        {logos.length ? (
          <section aria-labelledby="logos-h" className="flex flex-col gap-2">
            {products.length ? (
              <h2 id="logos-h" className="text-[15px] font-semibold">
                Dealer logos ({logos.length})
              </h2>
            ) : (
              <h2 id="logos-h" className="sr-only">
                Dealer logos
              </h2>
            )}
            <DealerLogos firms={logos} queue />
          </section>
        ) : null}
        {products.length ? (
          <section aria-label="Products awaiting photos" className="flex flex-col gap-2">
            {logos.length ? <h2 className="text-[15px] font-semibold">Products ({products.length})</h2> : null}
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
    // Only what waits for this person: a decision, or a new ticket that is theirs or nobody's. The rest is on /complaints.
    const approver = canApproveDealers(profile);
    const tickets = await queueTickets(rows.filter((r) => complaintTodo(r, approver)), profile.full_name, approver);
    return (
      <div className="flex flex-col gap-4">
        <ComplaintList tickets={tickets} emptyTitle="No complaint needs your answer" emptyText="Tickets other people are working on are under Complaints." />
        <Link href="/complaints" className={buttonVariants({ variant: 'outline', className: 'self-start' })}>
          All complaints
        </Link>
      </div>
    );
  }

  if (tab === 'details') {
    const missing = await listMissingDetails();
    const split = countNeeds(missing);
    const only = split.find((x) => x.key === need);
    const { products, urls } = await productList((p) => (only ? (missing.get(p.id)?.includes(only.gap) ?? false) : missing.has(p.id)), false);
    return missing.size ? (
      <div className="flex flex-col gap-2">
        <CountPills
          label="What is missing"
          items={[
            { key: 'all', label: 'All', count: missing.size, href: '/pending?tab=details', on: !only },
            ...split.map((x) => ({ key: x.key, label: x.label, count: x.count, href: `/pending?tab=details&need=${x.key}`, on: only?.key === x.key })),
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-sm text-muted">These are already in the catalogue.</p>
          <Link href="/admin/products/import" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">
            Fill many at once in Excel
          </Link>
        </div>
        {products.length ? (
          <PendingInbox key={`${tab}-${only?.key ?? ''}`} kind="products" products={products.map((p) => ({ ...p, missing: missing.get(p.id) }))} urls={urls} />
        ) : (
          <Done title={`Nothing is missing ${only?.label.toLowerCase() ?? 'details'}`} />
        )}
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
      return <Done title="No photo is awaited">Products and ID cards waiting for a photo appear here.</Done>;
    }
    return (
      <div className="flex flex-col gap-5">
        {teamMissing.length ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold">Your team’s ID photos ({teamMissing.length})</h2>
              <Link href="/team" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">
                Add one yourself in Team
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
                      </span>
                      {`, ${m.designation ?? ROLE_LABEL[m.role]}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {products.length ? (
          <div className="flex flex-col gap-2">
            {teamMissing.length ? <h2 className="text-[15px] font-semibold">Products ({products.length})</h2> : null}
            <p className="text-sm text-muted">Hidden from the catalogue until a photo is added and confirmed.</p>
            <PendingInbox key={tab} kind="products" products={products} urls={urls} />
          </div>
        ) : null}
      </div>
    );
  }

  if (tab === 'pricing') {
    const { products, urls } = await productList((p) => p.publish_status === 'PENDING_PRICING');
    return products.length ? <PendingInbox key={tab} kind="products" products={products} urls={urls} /> : <Done title="No price to set" />;
  }

  if (tab === 'staff-photo') {
    const supabase = await createClient();
    const maskPhones = isDigitalMarketing(profile) || isGraphics(profile);
    const { data, error } = await supabase.rpc('list_staff_for_media');
    if (error) throw new Error('The staff list could not be loaded.');
    const staff = ((data ?? []) as Omit<MediaStaff, 'avatarUrl'>[]).filter((p) => p.is_active && !p.avatar_path)
      // Marketing needs a face for the card, not the number: it never leaves the server (the save keeps the stored one).
      .map((p) => ({ ...p, avatarUrl: null, ...(maskPhones && p.phone ? { phone: null, phoneEnds: p.phone.slice(-4) } : maskPhones ? { phoneEnds: '' } : {}) }));
    let teamIds: string[] | undefined;
    if (profile.role === 'manager') {
      const { data: team } = await supabase.from('profiles').select('id').eq('manager_id', profile.id).is('avatar_path', null);
      teamIds = (team ?? []).map((t) => t.id as string);
    }
    return staff.length ? <PendingInbox key={tab} kind="staff-photo" staff={staff} teamIds={teamIds} /> : <Done title="All ID photos complete" />;
  }

  if (tab === 'staff-verify') {
    const asManager = profile.role === 'manager';
    const requests = await staffRequests(asManager ? profile.id : null);
    return requests.length ? (
      <PendingInbox key={tab} kind="staff-verify" requests={requests} holder={asManager ? profile.permissions : undefined} />
    ) : (
      <Done title="No new staff to verify">Requests to add someone to your team appear here.</Done>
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
  const urls = await signThumbPaths(products.flatMap((p) => (p.hero_path ? [p.hero_path] : [])));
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
      {nothing ? <Done title="No submissions yet">What you send for approval is listed here with where it stands.</Done> : null}
      <MySubmissions products={products} urls={urls} updates={updates} names={new Map(all.map((p) => [p.id, p]))} />
      {requests?.length ? <PendingInbox key="mine" kind="mine" requests={requests as SentStaffRequest[]} /> : null}
    </div>
  );
}
