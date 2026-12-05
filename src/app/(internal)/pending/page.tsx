import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CheckCheck, Plus } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { PillLinks } from '@/components/pill-links';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { pendingTabs, type PendingTab, type TeamRole } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';
import { awaitsPhotos, getPendingCounts } from '@/lib/pending';
import type { PendingCounts } from '@/lib/pending-shared';
import { listProductsForMedia, signImagePaths, type MediaListItem } from '@/lib/products';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import type { SessionProfile } from '@/lib/types';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';
import { PendingInbox, type SentStaffRequest } from './pending-inbox';
import type { PendingStaffRequest } from './staff-requests';

export const metadata: Metadata = { title: 'Pending' };
export const dynamic = 'force-dynamic';

const TAB: Record<PendingTab, { label: string; heading: string; count: (c: PendingCounts) => number }> = {
  photos: { label: 'Needs Photos', heading: 'Products Awaiting Photos', count: (c) => c.productsNeedMedia },
  pricing: { label: 'To Price', heading: 'Products Awaiting Pricing', count: (c) => c.productsNeedPricing },
  'staff-photo': { label: 'Staff Photos', heading: 'Staff Awaiting ID Photo', count: (c) => c.staffNeedPhoto },
  'staff-verify': { label: 'Staff Requests', heading: 'New Staff to Verify', count: (c) => c.staffToVerify },
  waiting: { label: 'Waiting on Graphics', heading: 'Waiting on Graphics', count: (c) => c.waitingOnGraphics },
  mine: { label: 'My Submissions', heading: 'My Submissions', count: (c) => c.mySubmissions },
};

/**
 * Everything waiting for this person, one queue per tab. The tabs follow the person's rights (pendingTabs, mirrored by the
 * database functions each queue reads through). No queue here selects a price.
 */
export default async function PendingPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [profile, { tab: asked }] = await Promise.all([requireSession(), searchParams]);
  const tabs = pendingTabs(profile);
  if (!tabs.length) redirect('/?denied=1');
  const counts = await getPendingCounts(profile);
  const tab = tabs.find((t) => t === asked) ?? tabs.find((t) => TAB[t].count(counts) > 0) ?? tabs[0];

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
        <h2 id="queue-h" className="flex items-center gap-2 font-display text-xl font-bold tracking-[-0.02em] text-ink">
          {TAB[tab].heading}
          <CountBadge n={TAB[tab].count(counts)} className="font-sans" />
        </h2>
        <Queue tab={tab} profile={profile} />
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
  if (tab === 'photos') {
    const { products, urls } = await productList(awaitsPhotos);
    return products.length ? <PendingInbox key={tab} kind="products" products={products} urls={urls} /> : <Done title="No product is waiting for photos" />;
  }

  if (tab === 'waiting') {
    const { products, urls } = await productList(awaitsPhotos);
    return products.length ? (
      <>
        <p className="text-sm text-muted">Hidden from the catalogue until a photo is added and confirmed.</p>
        <PendingInbox key={tab} kind="products" products={products} urls={urls} />
      </>
    ) : (
      <Done title="Nothing is waiting on Graphics">Products sent for photos are listed here until they go live.</Done>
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

  return <MySubmissions userId={profile.id} />;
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

  const [{ data: leaders }, urls] = await Promise.all([
    supabase.from('profiles').select('id, full_name, department').in('id', [...new Set(rows.map((r) => r.target_manager_id as string))]),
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
    target_role: r.target_role as TeamRole,
    managerName: (byId.get(r.target_manager_id as string)?.full_name as string | undefined) ?? 'Manager',
    phone: r.phone as string | null,
    show_phone_on_card: r.show_phone_on_card as boolean,
    avatarUrl: r.avatar_path ? (urls[r.avatar_path as string] ?? null) : null,
  }));
}

/** What this person sent: product drafts and new-staff requests, with where each one stands. */
async function MySubmissions({ userId }: { userId: string }) {
  const supabase = await createClient();
  const [{ products, urls }, { data: requests }] = await Promise.all([
    productList((p) => p.submitted_by === userId, false),
    supabase
      .from('staff_requests')
      .select('id, employee_code, full_name, department, target_role, status, review_note')
      .eq('submitted_by', userId)
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/products/draft" className={buttonVariants({ variant: 'outline' })}>
          <Plus aria-hidden /> New product draft
        </Link>
        <Link href="/admin/staff-media" className={buttonVariants({ variant: 'outline' })}>
          <Plus aria-hidden /> New staff request
        </Link>
      </div>
      {!products.length && !requests?.length ? (
        <Done title="Nothing sent yet">Product drafts and new staff you send for approval are listed here.</Done>
      ) : (
        <PendingInbox key="mine" kind="mine" products={products} urls={urls} requests={(requests ?? []) as SentStaffRequest[]} />
      )}
    </div>
  );
}
