import 'server-only';
import { signPrivatePaths } from '@/lib/products';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import type { EmployeeRow } from '@/lib/types';

/** Adds the signed portrait address to each person, with the viewer's own session (storage RLS applies). */
export async function withAvatarUrls(people: EmployeeRow[]): Promise<EmployeeRow[]> {
  const urls = await signPrivatePaths(STAFF_AVATAR_BUCKET, people.flatMap((p) => (p.avatar_path ? [p.avatar_path] : [])), 60 * 60);
  return people.map((p) => ({ ...p, avatarUrl: p.avatar_path ? (urls[p.avatar_path] ?? null) : null }));
}
