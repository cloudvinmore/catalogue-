import type { Metadata } from 'next';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { signPrivatePaths } from '@/lib/products';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import { StaffMediaView, type MediaStaff } from './staff-media-view';

export const metadata: Metadata = { title: 'Staff photos & IDs' };

export default async function StaffMediaPage() {
  // Media people and the owner. list_staff_for_media checks the same thing again and never returns the owner.
  await requirePermission(MEDIA_ACCESS);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_staff_for_media');
  if (error) throw new Error('The staff list could not be loaded.');

  const rows = (data ?? []) as Omit<MediaStaff, 'avatarUrl'>[];
  const urls = await signPrivatePaths(STAFF_AVATAR_BUCKET, rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : [])), 60 * 60);
  const staff = rows.map((r) => ({ ...r, avatarUrl: r.avatar_path ? (urls[r.avatar_path] ?? null) : null }));

  return <StaffMediaView staff={staff} />;
}
