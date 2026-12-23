import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { ImportView } from './import-view';

export const metadata: Metadata = { title: 'Update many products' };

/**
 * One sheet for two kinds of person (051). A Manager or the owner (`manage_products`) imports and updates the catalogue, prices
 * included. Digital Marketing and Graphics (media rights only) submit the same sheet for approval: it never reads a live price,
 * and nothing in it goes live before a Manager approves. The server decides which of the two this person is, never the browser.
 */
export default async function ImportPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const full = canAccess(profile, 'manage_products');
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/admin/products" label="Products" />
        <h1 className="page-title">{full ? 'Update many products' : 'Suggest many changes'}</h1>
      </div>
      <ImportView full={full} />
    </div>
  );
}
