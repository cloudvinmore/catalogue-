import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { canManagePromotions } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { canOpen } from '@/lib/nav';
import { heroImagePath, listAdminProducts, signThumbPaths } from '@/lib/products';
import { getPromoInDraftCounts, getPromoSettings } from '@/lib/promo';
import { promoVariantStock } from '@/lib/promo-shared';
import { searchKey } from '@/lib/search-normalize';
import type { PromoAdminItem } from './add-promo-dialog';
import { PromotionsManagerView } from './promotions-manager-view';

export const metadata: Metadata = { title: 'Promotions & stock' };
export const dynamic = 'force-dynamic';

/**
 * Dedicated Manager & Owner Promotions Stock Workspace (`/admin/promotions`).
 * Strictly gated to Owner (`super_admin`) and Managers (`manager` with `manage_products`).
 * Blocked in middleware, page guard, server actions, and Postgres RLS/RPCs for sales, marketing, ops, and dealers.
 */
export default async function AdminPromotionsPage() {
  const profile = await requirePermission('manage_products');
  if (!canManagePromotions(profile)) redirect('/?denied=1');

  const [allProducts, settings, inDraftMap] = await Promise.all([
    listAdminProducts(),
    getPromoSettings(),
    getPromoInDraftCounts(),
  ]);

  const publishedActive = allProducts.filter((p) => p.publish_status === 'PUBLISHED' && p.is_active);
  const heroPaths = publishedActive.map((p) => heroImagePath(p.product_variants)).filter((p): p is string => Boolean(p));
  const thumbUrls = await signThumbPaths(heroPaths);

  const toAdminItem = (p: (typeof publishedActive)[number]): PromoAdminItem => {
    const activeVariants = p.product_variants
      .filter((v) => v.is_active)
      .sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku));
    const heroPath = heroImagePath(p.product_variants);
    return {
      id: p.id,
      sku_code: p.sku_code,
      name: p.name,
      brand: p.brand,
      categories: p.categories,
      hero: heroPath ? (thumbUrls[heroPath] ?? null) : null,
      displayFloor: p.promo_display_floor !== false,
      variants: activeVariants.map((v) => ({
        id: v.id,
        variant_sku: v.variant_sku,
        color_name: v.color_name,
        color_hex: v.color_hex,
        promo_stock: promoVariantStock(v.promo_stock),
        inDraftQty: inDraftMap.get(v.id) ?? 0,
      })),
      searchKey: `${searchKey([
        p.name,
        p.sku_code,
        ...p.categories,
        ...activeVariants.flatMap((v) => [v.variant_sku, v.color_name]),
      ])} ${formatBrandLabel(p.brand).toLowerCase()}`,
    };
  };

  const byName = (a: PromoAdminItem, b: PromoAdminItem) =>
    a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || a.sku_code.localeCompare(b.sku_code);

  const promoItems = publishedActive.filter((p) => p.is_promo === true).map(toAdminItem).sort(byName);
  const candidates = publishedActive.filter((p) => p.is_promo !== true).map(toAdminItem).sort(byName);

  return (
    <PromotionsManagerView
      initialItems={promoItems}
      initialCandidates={candidates}
      initialSettings={settings}
      isOwner={profile.role === 'super_admin'}
      canOpenOrders={canOpen(profile, '/orders')}
    />
  );
}
