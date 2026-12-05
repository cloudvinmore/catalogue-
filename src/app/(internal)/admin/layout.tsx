import { MEDIA_ACCESS, canAccess, canManageStaffPhotos, pendingTabs } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { AdminNav } from './admin-nav';

/**
 * Shared shell for /admin. The owner holds every flag; a catalogue editor (manage_products) gets in for the product pages and
 * QR stickers only, Graphics (manage_media) for the product list, photo editor, Home banners and
 * staff photos & IDs. Middleware already keeps editors to /admin/products/* and /admin/qr-studio, and every owner page
 * (staff, leads, claims, settings) and action checks requireRole / authorize(['super_admin']) itself, so this layout is not
 * the only gate for any page.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const profile = await requirePermission(MEDIA_ACCESS);
  return (
    <div className="flex flex-col gap-5">
      <AdminNav owner={profile.role === 'super_admin'} qr={canAccess(profile, 'manage_products')} staffPhotos={canManageStaffPhotos(profile)} pending={pendingTabs(profile).length > 0} />
      {children}
    </div>
  );
}
