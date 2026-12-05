import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { listCategories } from '@/lib/products';
import { DraftForm } from './draft-form';

export const metadata: Metadata = { title: 'New product draft' };

export default async function ProductDraftPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  // Whoever prices products adds them with the full form instead.
  if (canAccess(profile, 'manage_products')) redirect('/admin/products/new');
  const categories = await listCategories();
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <h1 className="page-title">New product draft</h1>
      <DraftForm categorySuggestions={categories} />
    </div>
  );
}
