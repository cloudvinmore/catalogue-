'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2, Plus } from 'lucide-react';
import { NewKeyDialog, type IssuedKey } from '@/components/ai-access/new-key-dialog';
import { ScopeChoice } from '@/components/ai-access/scope-choice';
import { SetupSteps } from '@/components/ai-access/setup-steps';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { RelativeTime } from '@/components/relative-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { RadioPills } from '@/components/ui/radio-pills';
import { CHANNEL_LABEL, type Channel } from '@/lib/mcp/activity';
import { accessKeySchema, grantAccessSchema } from '@/lib/mcp/key-input';
import { OWNER_SCOPES, SCOPE_LABEL, type McpScope, type RequestScope } from '@/lib/mcp/scopes';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { createAccessKey, grantAccess, revokeAccessKey } from './actions';

export type AccessKey = {
  id: string;
  /** The person for a manager's key, the label for an owner's own. */
  name: string;
  role: string;
  manager: boolean;
  scope: McpScope;
  channel: Channel;
  prefix: string;
  /** Days made on the server in India's calendar. */
  created: string;
  lastUsedAt: string | null;
  revoked: string | null;
  /** Why an unrevoked key does not work, or null. */
  stopped: string | null;
};
export type Candidate = { id: string; name: string; role: string; scopes: RequestScope[] };

export function KeysTab({ keys, candidates }: { keys: AccessKey[]; candidates: Candidate[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState(false);
  const [issued, setIssued] = useState<IssuedKey | null>(null);
  const [given, setGiven] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AccessKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const active = keys.filter((k) => !k.revoked);
  const revoked = keys.filter((k) => k.revoked);

  const revoke = (key: AccessKey) => {
    setRevoking(null);
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => revokeAccessKey(key.id));
      if (!res.ok) setError(res.error);
      router.refresh();
    });
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            setGiven(null);
            setCreating(true);
          }}
          className="max-sm:flex-1"
        >
          <Plus aria-hidden /> Give access
        </Button>
        <Button variant="outline" onClick={() => setGuide(true)} className="max-sm:flex-1">
          Setup steps
        </Button>
      </div>
      {given ? <Alert tone="ok">{given} can now activate it under Settings, AI assistant access.</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      <section aria-labelledby="active-keys" className="flex flex-col gap-2">
        <h2 id="active-keys" className="micro px-1 text-muted">
          Active keys
        </h2>
        {active.length ? (
          <KeyList>
            {active.map((k) => (
              <KeyRow key={k.id} item={k}>
                <Button variant="outline" disabled={pending} onClick={() => setRevoking(k)} aria-label={`Revoke ${k.name}, ${k.prefix}`} className="px-4 text-danger sm:px-5">
                  Revoke
                </Button>
              </KeyRow>
            ))}
          </KeyList>
        ) : (
          <EmptyState icon={<KeyRound />} title="No active keys">
            Make a key for yourself, or give a manager access that they activate on their own screen.
          </EmptyState>
        )}
      </section>

      {revoked.length ? (
        <section aria-labelledby="revoked-keys" className="flex flex-col gap-2">
          <h2 id="revoked-keys" className="micro px-1 text-muted">
            Revoked keys
          </h2>
          <KeyList>
            {revoked.map((k) => (
              <KeyRow key={k.id} item={k} />
            ))}
          </KeyList>
        </section>
      ) : null}

      {creating ? (
        <GiveAccessDialog
          candidates={candidates}
          onClose={() => setCreating(false)}
          onCreated={(key) => {
            setCreating(false);
            setIssued(key);
            router.refresh();
          }}
          onGiven={(name) => {
            setCreating(false);
            setGiven(name);
            router.refresh();
          }}
        />
      ) : null}
      <NewKeyDialog issued={issued} onClose={() => setIssued(null)} />
      <FloatingDialog open={guide} onClose={() => setGuide(false)} title="Setup steps" size="lg" mobileFullScreen focusSelector={null}>
        <SetupSteps token={null} scope="owner_briefing" />
      </FloatingDialog>
      <ConfirmDialog open={revoking !== null} onClose={() => setRevoking(null)} onConfirm={() => revoking && revoke(revoking)} title="Revoke this key?" confirmLabel="Revoke key">
        {revoking?.manager ? (
          <p>
            <span className="font-semibold break-words text-ink">{revoking.name}</span> loses AI assistant access at once, on Claude and ChatGPT alike. To use it again they send a new request.
          </p>
        ) : (
          <p>
            <span className="font-semibold break-words text-ink">{revoking?.name}</span> stops working at once. Any assistant using it loses access.
          </p>
        )}
        <p>A revoked key cannot be switched on again.</p>
      </ConfirmDialog>
    </>
  );
}

const KeyList = ({ children }: { children: React.ReactNode }) => (
  <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">{children}</ul>
);

function KeyRow({ item: k, children }: { item: AccessKey; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-4 py-4 sm:items-center sm:gap-4 sm:px-5">
      <div className="min-w-0 flex-1">
        <h3 className={cn('text-[15px] leading-snug font-semibold break-words', k.revoked ? 'text-ink-2' : 'text-ink')}>{k.name}</h3>
        <p className="text-[13px] text-pretty text-muted">{k.role}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge>{SCOPE_LABEL[k.scope]}</Badge>
          {k.channel === 'chatgpt' ? <Badge>{CHANNEL_LABEL.chatgpt}</Badge> : null}
          <span className="font-mono text-[13px] text-ink-2" translate="no">
            {k.prefix}…
          </span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-pretty text-muted">
          {k.lastUsedAt ? (
            <>
              Last used <RelativeTime iso={k.lastUsedAt} />
            </>
          ) : (
            'Never used'
          )}
          <span aria-hidden> · </span>
          {k.revoked ? `Revoked ${k.revoked}` : `Created ${k.created}`}
        </p>
        {k.stopped ? <p className="mt-1 text-[13px] font-medium text-pretty text-gold-ink">{k.stopped}</p> : null}
      </div>
      {children}
    </li>
  );
}

/** Mounted only while open, so every opening starts clean. */
function GiveAccessDialog({ candidates, onClose, onCreated, onGiven }: { candidates: Candidate[]; onClose: () => void; onCreated: (key: IssuedKey) => void; onGiven: (name: string) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [who, setWho] = useState('me');
  const [personId, setPersonId] = useState('');
  const [ownScope, setOwnScope] = useState<(typeof OWNER_SCOPES)[number]>('catalogue_stock');
  const [theirScope, setTheirScope] = useState<RequestScope>('catalogue_stock');
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const person = candidates.find((c) => c.id === personId);

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    if (who === 'me') {
      const parsed = accessKeySchema.safeParse({ label: form.get('label'), scope: ownScope });
      setFieldError(parsed.error?.issues[0]?.message);
      if (!parsed.success) return;
      start(async () => {
        const res = await runSafeAction(() => createAccessKey(parsed.data));
        if (!res.ok) return setError(res.error);
        onCreated({ token: res.data.token, scope: parsed.data.scope });
      });
      return;
    }
    const parsed = grantAccessSchema.safeParse({ profileId: personId, scope: theirScope, note: form.get('note') ?? '' });
    setFieldError(parsed.error?.issues[0]?.message);
    if (!parsed.success || !person) return;
    start(async () => {
      const res = await runSafeAction(() => grantAccess(parsed.data));
      if (!res.ok) return setError(res.error);
      onGiven(person.name);
    });
  };

  return (
    <FloatingDialog
      open
      onClose={onClose}
      title="Give access"
      size="lg"
      busy={pending}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending || (who === 'manager' && !candidates.length)}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {who === 'me' ? 'Create key' : 'Give access'}
          </Button>
        </DialogActions>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        <RadioPills
          name="who"
          legend="Who is it for"
          value={who}
          options={[
            { value: 'me', label: 'Myself' },
            { value: 'manager', label: 'A manager' },
          ]}
          onChange={(v) => {
            setWho(v);
            setFieldError(undefined);
            setError(null);
          }}
        />
        {who === 'me' ? (
          <>
            <Field key="label" label="Name" error={fieldError} hint="Which assistant or job it is for, for example Claude on my phone">
              <Input name="label" maxLength={80} autoComplete="off" />
            </Field>
            <ScopeChoice scopes={OWNER_SCOPES} value={ownScope} onChange={setOwnScope} />
          </>
        ) : candidates.length ? (
          <>
            <Field key="person" label="Manager" error={fieldError} hint={person?.role}>
              <Select
                value={personId}
                onChange={(e) => {
                  setPersonId(e.target.value);
                  setTheirScope('catalogue_stock');
                  setFieldError(undefined);
                }}
              >
                <option value="">Choose a manager</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            {person ? <ScopeChoice scopes={person.scopes} value={theirScope} onChange={setTheirScope} /> : null}
            <Field label="Purpose (optional)">
              <Textarea name="note" maxLength={300} rows={2} />
            </Field>
            <p className="text-[13px] text-pretty text-muted">They see their own key once, on their own screen. You never have to send it.</p>
          </>
        ) : (
          <p className="text-sm text-pretty text-ink-2">Nobody can be given access yet. It is for active managers and the Operations login that runs the warehouse desk.</p>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </FloatingDialog>
  );
}
