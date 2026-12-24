import 'server-only';
import type { ProposedChanges } from '@/lib/product-changes';
import { getAdminProduct, heroImagePath, signThumbPaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import type { Brand, VariantRow } from '@/lib/types';

/*
 * What waits for a Manager or the owner (039). Read with the reviewer's own session: the product tables need dealer price
 * and product_update_requests shows every row only to manage_products, so RLS repeats the page's own check.
 */

export type ApprovalRow = {
  key: string;
  href: string;
  kind: 'product' | 'update';
  name: string;
  sku: string;
  brand: Brand;
  colours: number;
  heroPath: string | null;
  mrp: number;
  dp: number;
  gst: number;
  submitter: string;
  at: string;
  /** A new product's `updated_at` as listed, sent back as `p_seen` so one resubmitted since is never approved unseen. A change request has none. */
  seen: string | null;
};

type Variant = Pick<VariantRow, 'images' | 'is_hero' | 'is_active'>;
type Priced = { sku_code: string; name: string; brand: Brand; mrp_price: string; dp_price: string; gst_rate: string; product_variants: Variant[] };

/** Names by profile id; a person who has left reads as "Someone". */
export async function profileNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map();
  const supabase = await createClient();
  const { data } = await supabase.from('profiles').select('id, full_name').in('id', wanted);
  return new Map((data ?? []).map((p) => [p.id as string, p.full_name as string]));
}

export async function listApprovals(): Promise<{ rows: ApprovalRow[]; urls: Record<string, string> }> {
  const supabase = await createClient();
  const [products, requests] = await Promise.all([
    supabase
      .from('products')
      .select('id, sku_code, name, brand, mrp_price, dp_price, gst_rate, submitted_by, updated_at, product_variants(images, is_hero, is_active)')
      .eq('publish_status', 'PENDING_APPROVAL')
      .order('updated_at')
      .limit(100),
    supabase
      .from('product_update_requests')
      .select('id, proposed_changes, submitted_by, created_at, products(sku_code, name, brand, mrp_price, dp_price, gst_rate, product_variants(images, is_hero, is_active))')
      .eq('status', 'PENDING')
      .order('created_at')
      .limit(100),
  ]);
  if (products.error || requests.error) throw new Error('The approval requests could not be loaded.');

  const fresh = (products.data ?? []) as unknown as (Priced & { id: string; submitted_by: string | null; updated_at: string })[];
  const changes = (requests.data ?? []) as unknown as { id: string; proposed_changes: ProposedChanges; submitted_by: string | null; created_at: string; products: Priced }[];
  const names = await profileNames([...fresh, ...changes].map((r) => r.submitted_by));

  const row = (p: Priced, over: ProposedChanges, submitter: string | null) => {
    const colours = p.product_variants.filter((v) => v.is_active);
    return {
      name: over.name ?? p.name,
      sku: p.sku_code,
      brand: over.brand ?? p.brand,
      colours: colours.length,
      heroPath: heroImagePath(colours),
      mrp: over.mrp_price ?? Number(p.mrp_price),
      dp: over.dp_price ?? Number(p.dp_price),
      gst: over.gst_rate ?? Number(p.gst_rate),
      submitter: (submitter && names.get(submitter)) || 'Someone',
    };
  };
  const rows: ApprovalRow[] = [
    ...fresh.map((p) => ({ ...row(p, {}, p.submitted_by), key: p.id, kind: 'product' as const, href: `/pending/products/${p.id}`, at: p.updated_at, seen: p.updated_at })),
    ...changes.map((r) => ({ ...row(r.products, r.proposed_changes, r.submitted_by), key: r.id, kind: 'update' as const, href: `/pending/requests/${r.id}`, at: r.created_at, seen: null })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const urls = await signThumbPaths(rows.flatMap((r) => (r.heroPath ? [r.heroPath] : [])));
  return { rows, urls };
}

/** One change request with the live product it asks to change. Null when it does not exist (or is not the caller's to see). */
export async function getUpdateRequest(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('product_update_requests')
    .select('id, product_id, proposed_changes, note, status, review_note, submitted_by, created_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('The change request could not be loaded.');
  if (!data) return null;
  const [product, names] = await Promise.all([getAdminProduct(data.product_id as string), profileNames([data.submitted_by as string | null])]);
  if (!product) return null;
  return {
    id: data.id as string,
    proposed: data.proposed_changes as ProposedChanges,
    note: data.note as string | null,
    status: data.status as 'PENDING' | 'APPROVED' | 'REJECTED',
    reviewNote: data.review_note as string | null,
    submitter: (data.submitted_by && names.get(data.submitted_by as string)) || 'Someone',
    at: data.created_at as string,
    product,
  };
}
