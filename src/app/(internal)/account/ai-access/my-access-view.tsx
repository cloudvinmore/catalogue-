'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2 } from 'lucide-react';
import { NewKeyDialog, type IssuedKey } from '@/components/ai-access/new-key-dialog';
import { ScopeChoice } from '@/components/ai-access/scope-choice';
import { SetupSteps } from '@/components/ai-access/setup-steps';
import { FloatingDialog } from '@/components/floating-dialog';
import { RelativeTime } from '@/components/relative-time';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/form';
import { CHANNEL_LABEL } from '@/lib/mcp/activity';
import { accessRequestSchema } from '@/lib/mcp/key-input';
import type { MyKey, MyRequest } from '@/lib/mcp/my-access';
import { SCOPE_LABEL, SCOPE_NOTE, type RequestScope } from '@/lib/mcp/scopes';
import type { SetupGuide } from '@/lib/mcp/snippets';
import { runSafeAction } from '@/lib/net-action';
import { activateAccess, requestAccess } from './actions';

type Request = Omit<MyRequest, 'keys'> & { sent: string; keys: (MyKey & { created: string })[] };

const PURPOSE: Record<RequestScope, string> = { catalogue_stock: 'Supplier PDF & container matching', manager_briefing: 'Market & sales review' };

export function MyAccessView({ scopes, requests }: { scopes: RequestScope[]; requests: Request[] }) {
  const router = useRouter();
  const [issued, setIssued] = useState<IssuedKey | null>(null);
  const [guide, setGuide] = useState<SetupGuide['id'] | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const latest = requests[0];
  const open = requests.find((r) => r.status === 'pending' || r.status === 'approved');
  const withKeys = requests.filter((r) => r.keys.length > 0);
  const scope: RequestScope = open?.status === 'approved' ? open.scope : (withKeys[0]?.scope ?? 'catalogue_stock');

  const activate = (id: string) => {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => activateAccess(id));
      if (!res.ok) setError(res.error);
      else setIssued(res.data);
      router.refresh();
    });
  };

  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}

      {open?.status === 'approved' ? (
        <Card className="flex flex-col gap-4 p-5">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.01em] text-ink">Your access is approved</h2>
            <p className="mt-1 text-sm text-pretty text-ink-2">
              {SCOPE_LABEL[open.scope]}. {SCOPE_NOTE[open.scope]}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => activate(open.id)} disabled={pending} className="max-sm:w-full">
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />} Activate & view my key
            </Button>
            <Button variant="outline" onClick={() => setGuide('chatgpt')} disabled={pending} className="max-sm:w-full">
              Connect ChatGPT
            </Button>
          </div>
          <p className="text-[13px] text-pretty text-muted">The key is for Claude and is shown once, so have Claude open first. ChatGPT needs no key.</p>
        </Card>
      ) : null}

      {open?.status === 'pending' ? (
        <Card className="flex flex-col gap-2 p-5" role="status">
          <h2 className="text-lg font-semibold tracking-[-0.01em] text-ink">Waiting for the owner</h2>
          <p className="text-sm text-pretty text-ink-2">
            You asked for {SCOPE_LABEL[open.scope]}. Come back to this page once it is approved.
          </p>
          {open.note ? <p className="text-sm break-words text-pretty text-muted">{open.note}</p> : null}
          <p className="text-[13px] text-muted">Sent {open.sent}</p>
        </Card>
      ) : null}

      {withKeys.length ? (
        <section aria-labelledby="my-keys" className="flex flex-col gap-2">
          <h2 id="my-keys" className="micro px-1 text-muted">
            Connected
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
            {withKeys.flatMap((r) =>
              r.keys.map((k) => (
                <li key={k.id} className="px-4 py-4 sm:px-5">
                  <h3 className="text-[15px] leading-snug font-semibold text-ink">{CHANNEL_LABEL[k.channel]}</h3>
                  <p className="text-[13px] text-pretty text-muted">{SCOPE_LABEL[r.scope]}</p>
                  <p className="mt-1.5 font-mono text-[13px] text-ink-2" translate="no">
                    {k.prefix}…
                  </p>
                  <p className="mt-1 text-[13px] text-muted">
                    {k.lastUsedAt ? (
                      <>
                        Last used <RelativeTime iso={k.lastUsedAt} />
                      </>
                    ) : (
                      'Never used'
                    )}
                    <span aria-hidden> · </span>Created {k.created}
                  </p>
                </li>
              )),
            )}
          </ul>
          <div className="mt-1 flex flex-wrap gap-2">
            <Button onClick={() => setGuide('claude')} variant="outline" className="max-sm:flex-1">
              Setup steps
            </Button>
            {open || asking ? null : (
              <Button onClick={() => setAsking(true)} variant="ghost" className="max-sm:flex-1">
                Ask for a new key
              </Button>
            )}
          </div>
          {open ? null : <p className="px-1 text-[13px] text-pretty text-muted">A lost key cannot be shown again. Ask for a new one, and tell the owner to revoke the old one.</p>}
        </section>
      ) : null}

      {!open && !withKeys.length && latest ? (
        <Alert>
          {latest.status === 'declined' ? 'Your last request was declined.' : 'Your access has ended.'}
          {latest.decisionNote ? ` ${latest.decisionNote}` : ''} You can send a new request.
        </Alert>
      ) : null}
      {!open && (asking || !withKeys.length) ? <RequestForm scopes={scopes} onSent={() => setAsking(false)} /> : null}

      <NewKeyDialog issued={issued} onClose={() => setIssued(null)} />
      <FloatingDialog open={guide !== null} onClose={() => setGuide(null)} title="Setup steps" size="lg" mobileFullScreen focusSelector={null}>
        {guide ? <SetupSteps token={null} scope={scope} first={guide} /> : null}
      </FloatingDialog>
    </>
  );
}

function RequestForm({ scopes, onSent }: { scopes: RequestScope[]; onSent: () => void }) {
  const router = useRouter();
  const [scope, setScope] = useState<RequestScope>(scopes[0]);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = accessRequestSchema.safeParse({ scope, note });
    setNoteError(parsed.error?.issues[0]?.message);
    setError(null);
    if (!parsed.success) return;
    start(async () => {
      const res = await runSafeAction(() => requestAccess(parsed.data));
      if (!res.ok) return setError(res.error);
      onSent();
      router.refresh();
    });
  };

  return (
    <Card className="p-5">
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <h2 className="text-lg font-semibold tracking-[-0.01em] text-ink">Ask the owner for access</h2>
        {scopes.length > 1 ? (
          <ScopeChoice scopes={scopes} value={scope} onChange={setScope} />
        ) : (
          <p className="text-sm text-pretty text-ink-2">
            <span className="font-semibold text-ink">{SCOPE_LABEL[scope]}.</span> {SCOPE_NOTE[scope]}
          </p>
        )}
        <Field label="What will you use it for" error={noteError} hint={`For example ${PURPOSE[scope]}`}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={3} />
        </Field>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" disabled={pending} className="self-start max-sm:self-stretch">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Send request
        </Button>
      </form>
    </Card>
  );
}
