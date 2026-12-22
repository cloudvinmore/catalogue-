import { redirect } from 'next/navigation';
import { MEDIA_ACCESS, canAccess, canApproveDealers } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';

/**
 * Shared gate for /admin. The owner holds every flag; a catalogue editor (manage_products) gets in for the product pages and
 * QR stickers only, Graphics (manage_media) for the product list, photo editor, Home banners, QR stickers and staff photos & IDs,
 * and a manager who handles customers for Dealers. Middleware already keeps editors to /admin/products/* and /admin/qr-studio, and
 * every owner page (staff, leads, settings, the /admin hub) and action checks requireRole / authorize(['super_admin']) itself, so this
 * layout is not the only gate for any page.
 *
 * No tab strip and no Pending banner here (2026-12-21): the owner moves between admin pages through the /admin hub (the dock's Admin
 * tab) and each page's "‹ Admin" back link; everyone else through the dock and the top-bar Workspace menu. Pending keeps its own dock tab, and
 * the Bell lists it.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireSession();
  if (!canAccess(profile, MEDIA_ACCESS) && !canApproveDealers(profile)) redirect('/?denied=manage_products');
  return <div className="flex flex-col gap-5">{children}</div>;
}
