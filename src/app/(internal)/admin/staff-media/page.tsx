import type { Metadata } from 'next';
import { requireStaffPhotos } from '@/lib/auth/session';
import { signMediaPaths } from '@/lib/storage-urls';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import type { ManagerOption } from './new-request-sheet';
import { StaffMediaView, type MediaStaff } from './staff-media-view';

export const metadata: Metadata = { title: 'Staff photos & IDs' };

export default async function StaffMediaPage() {
  // Graphics & Digital Marketing and the owner. list_staff_for_media checks the same thing again and never returns the owner.
  await requireStaffPhotos();
  const supabase = await createClient();
  const [{ data, error }, { data: managers }] = await Promise.all([supabase.rpc('list_staff_for_media'), supabase.rpc('list_active_managers')]);
  if (error) throw new Error('The staff list could not be loaded.');

  const rows = (data ?? []) as Omit<MediaStaff, 'avatarUrl'>[];
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : [])));
  const staff = rows.map((r) => ({ ...r, avatarUrl: r.avatar_path ? (urls[r.avatar_path] ?? null) : null }));

  return <StaffMediaView staff={staff} managers={(managers ?? []) as ManagerOption[]} />;
}
