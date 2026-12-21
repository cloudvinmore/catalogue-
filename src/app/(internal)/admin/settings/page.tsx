import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/auth/session';

/**
 * Settings moved into the owner's account hub (2026-12-21): `/account#company`. This stays as the old address (bookmarks, links
 * in older messages) and keeps the owner-only check, so anyone else is refused exactly as before.
 */
export default async function SettingsPage() {
  await requireRole(['super_admin']);
  redirect('/account#company');
}
