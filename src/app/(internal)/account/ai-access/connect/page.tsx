import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from '@/components/app-link';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { canRequestAiAccess } from '@/lib/mcp/access';
import { currentAccess, readMyAccess } from '@/lib/mcp/my-access';
import { answerUrl, readAuthorizeRequest } from '@/lib/mcp/oauth';
import { requestOrigin } from '@/lib/mcp/origin';
import { AllowChatGpt } from './allow-chatgpt';

export const metadata: Metadata = { title: 'Connect ChatGPT', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Where ChatGPT sends a person to sign in (the OAuth authorization endpoint, 067). Someone signed out passes the usual door first.
 * Nothing is granted by opening this page: only by the Allow button, and only for a person whose access the owner approved.
 */
export default async function ConnectChatGptPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const profile = await requireSession();
  const owner = profile.role === 'super_admin';
  if (!owner && !canRequestAiAccess(profile)) redirect('/?denied=1');
  const origin = requestOrigin(await headers());
  const asked = readAuthorizeRequest(await searchParams, origin);
  if (!asked.ok && asked.back) redirect(asked.back);
  if (!asked.ok) {
    return (
      <Shell title="Start again from ChatGPT">
        <p className="text-sm text-pretty text-ink-2">This link is incomplete or did not come from ChatGPT. Open the INDFURN plugin in ChatGPT and connect again.</p>
      </Shell>
    );
  }

  const access = owner ? null : currentAccess((await readMyAccess()) ?? []);
  if (!owner && !access) {
    return (
      <Shell title="Your access is not approved yet">
        <p className="text-sm text-pretty text-ink-2">The owner approves AI assistant access. Once it is approved, connect ChatGPT again.</p>
        <Link href="/account/ai-access" className={buttonVariants({ className: 'self-start max-sm:self-stretch' })}>
          See my request
        </Link>
      </Shell>
    );
  }
  return (
    <Shell title="Let ChatGPT read INDFURN?">
      <AllowChatGpt
        name={profile.full_name}
        request={asked.request}
        granted={access?.scope ?? null}
        cancelUrl={answerUrl(asked.request.redirectUri, origin, asked.request.state, { error: 'access_denied' })}
      />
    </Shell>
  );
}

const Shell = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mx-auto flex w-full max-w-lg flex-col pb-28 lg:pb-10">
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <h1 className="page-title">{title}</h1>
      {children}
    </Card>
  </div>
);
