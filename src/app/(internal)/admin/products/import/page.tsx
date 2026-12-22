import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { ImportView } from './import-view';

export const metadata: Metadata = { title: 'Bulk import / update' };

/**
 * One sheet for two kinds of person (051). A Manager or the owner (`manage_products`) imports and updates the catalogue, prices
 * included. Digital Marketing and Graphics (media rights only) submit the same sheet for approval: it never reads a live price,
 * and nothing in it goes live before a Manager approves. The server decides which of the two this person is, never the browser.
 */
export default async function ImportPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const full = canAccess(profile, 'manage_products');
  return (
    <div className="flex flex-col gap-4">
      <div>
        <PageBackLink href="/admin/products" label="Products" />
        <h1 className="page-title">{full ? 'Bulk import / update' : 'Bulk submit for approval'}</h1>
        <p className="mt-1.5 text-pretty max-w-prose text-sm text-muted">
          {full
            ? 'Download the current catalogue, edit it in Excel and upload it again. A blank cell keeps what is stored, and photos are never touched. New codes wait for their photos before they go live.'
            : 'Download the current products, fill in details or proposed prices and upload the sheet. Nothing goes live until a Manager approves it, and live prices are never shown to you.'}
        </p>
      </div>
      <ImportView full={full} />
    </div>
  );
}
