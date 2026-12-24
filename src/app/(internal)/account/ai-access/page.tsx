import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { AWAITING_UPDATE } from '@/lib/db-messages';
import { formatMoment } from '@/lib/ist-date';
import { requestableScopes } from '@/lib/mcp/access';
import { readMyAccess } from '@/lib/mcp/my-access';
import { MyAccessView } from './my-access-view';

export const metadata: Metadata = { title: 'AI assistant access', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** A manager's own AI assistant access (067): ask, open the key once, connect. Nobody else's keys, requests or activity are read here. */
export default async function MyAiAccessPage() {
  const profile = await requireSession();
  if (profile.role === 'super_admin') redirect('/admin/ai-access');
  const scopes = requestableScopes(profile);
  if (!scopes.length) redirect('/?denied=1');
  const requests = await readMyAccess();

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 pb-28 lg:pb-10">
      <div>
        <PageBackLink href="/account" label="Settings" />
        <h1 className="page-title">AI assistant access</h1>
        <p className="mt-1.5 max-w-prose text-sm text-pretty text-muted">Use Claude or ChatGPT to check supplier PDFs against the INDFURN catalogue. It can only read, and never shows prices or customers.</p>
      </div>
      {requests ? (
        <MyAccessView scopes={scopes} requests={requests.map((r) => ({ ...r, sent: formatMoment(r.createdAt), keys: r.keys.map((k) => ({ ...k, created: formatMoment(k.createdAt) })) }))} />
      ) : (
        <Alert tone="error">{AWAITING_UPDATE}</Alert>
      )}
    </div>
  );
}
