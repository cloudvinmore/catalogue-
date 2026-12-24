'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2, Plus } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/copy-button';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { RelativeTime } from '@/components/relative-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/form';
import { RadioPills } from '@/components/ui/radio-pills';
import { accessKeySchema } from '@/lib/mcp/key-input';
import { MCP_SCOPES, SCOPE_LABEL, SCOPE_NOTE, type McpScope } from '@/lib/mcp/scopes';
import { setupGuides } from '@/lib/mcp/snippets';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { createAccessKey, revokeAccessKey } from './actions';

export type AccessKey = {
  id: string;
  label: string;
  scope: McpScope;
  prefix: string;
  /** "24 Dec 2026 by Name", made on the server in India's calendar. */
  created: string;
  lastUsedAt: string | null;
  revoked: string | null;
  stopped: boolean;
};

export function AiAccessView({ keys }: { keys: AccessKey[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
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
        <Button onClick={() => setCreating(true)} className="max-sm:flex-1">
          <Plus aria-hidden /> Create access key
        </Button>
        <Button variant="outline" onClick={() => setGuide(true)} className="max-sm:flex-1">
          Setup steps
        </Button>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}

      <section aria-labelledby="active-keys" className="flex flex-col gap-2">
        <h2 id="active-keys" className="micro px-1 text-muted">
          Active keys
        </h2>
        {active.length ? (
          <KeyList>
            {active.map((k) => (
              <KeyRow key={k.id} item={k}>
                <Button variant="outline" disabled={pending} onClick={() => setRevoking(k)} aria-label={`Revoke ${k.label}`} className="text-danger max-sm:self-start">
                  Revoke
                </Button>
              </KeyRow>
            ))}
          </KeyList>
        ) : (
          <EmptyState icon={<KeyRound />} title="No active keys">
            Create one key for each person or assistant, so that one can be stopped without the others.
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

      <CreateKeyDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(token) => {
          setCreating(false);
          setIssued(token);
          router.refresh();
        }}
      />
      <NewKeyDialog token={issued} onClose={() => setIssued(null)} />
      <FloatingDialog open={guide} onClose={() => setGuide(false)} title="Setup steps" size="lg" mobileFullScreen focusSelector={null}>
        <SetupSteps token={null} />
      </FloatingDialog>
      <ConfirmDialog open={revoking !== null} onClose={() => setRevoking(null)} onConfirm={() => revoking && revoke(revoking)} title="Revoke this key?" confirmLabel="Revoke key">
        <p>
          <span className="font-semibold break-words text-ink">{revoking?.label}</span> stops working at once. Any assistant using it loses access.
        </p>
        <p>This cannot be undone. You can create a new key at any time.</p>
      </ConfirmDialog>
    </>
  );
}

const KeyList = ({ children }: { children: React.ReactNode }) => (
  <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">{children}</ul>
);

function KeyRow({ item: k, children }: { item: AccessKey; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-4 px-4 py-4 max-sm:flex-col max-sm:items-stretch sm:px-5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <h3 className={cn('min-w-0 text-[15px] leading-snug font-semibold break-words', k.revoked ? 'text-ink-2' : 'text-ink')}>{k.label}</h3>
          <Badge>{SCOPE_LABEL[k.scope]}</Badge>
        </div>
        <p className="mt-1.5 font-mono text-[13px] text-ink-2" translate="no">
          {k.prefix}…
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-pretty text-muted">
          Created {k.created}
          <span aria-hidden> · </span>
          {k.lastUsedAt ? (
            <>
              Last used <RelativeTime iso={k.lastUsedAt} />
            </>
          ) : (
            'Never used'
          )}
          {k.revoked ? (
            <>
              <span aria-hidden> · </span>Revoked {k.revoked}
            </>
          ) : null}
        </p>
        {!k.revoked && k.stopped ? <p className="mt-1 text-[13px] font-medium text-gold-ink">Not working: the owner account that created it is no longer active.</p> : null}
      </div>
      {children}
    </li>
  );
}

function CreateKeyDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (token: string) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [scope, setScope] = useState<McpScope>('catalogue_stock');
  const [labelError, setLabelError] = useState<string>();
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setScope('catalogue_stock');
    setLabelError(undefined);
    setError(null);
    onClose();
  };
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = accessKeySchema.safeParse({ label: new FormData(e.currentTarget).get('label'), scope });
    setLabelError(parsed.success ? undefined : parsed.error.issues[0]?.message);
    setError(null);
    if (!parsed.success) return;
    start(async () => {
      const res = await runSafeAction(() => createAccessKey(parsed.data));
      if (!res.ok) return setError(res.error);
      setScope('catalogue_stock');
      onCreated(res.data.token);
    });
  };

  return (
    <FloatingDialog
      open={open}
      onClose={close}
      title="Create access key"
      size="lg"
      busy={pending}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Create key
          </Button>
        </DialogActions>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
        <Field label="Name" error={labelError} hint="Who or what will use it, for example Purchasing — Supplier PDF Check">
          <Input name="label" maxLength={80} autoComplete="off" />
        </Field>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-[13px] font-semibold text-ink-2">What it can read</legend>
          {MCP_SCOPES.map((s) => (
            <label
              key={s}
              className={cn(
                'press-sm flex min-h-14 cursor-pointer items-start gap-3 rounded-field border px-3.5 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                scope === s ? 'border-primary bg-primary/5 ring-1 ring-primary/25' : 'border-line bg-surface hover:border-line-strong hover:bg-tint/45',
              )}
            >
              <input type="radio" name="scope" value={s} checked={scope === s} onChange={() => setScope(s)} aria-describedby={`${formId}-${s}`} className="mt-0.5 size-4 shrink-0 accent-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{SCOPE_LABEL[s]}</span>
                <span id={`${formId}-${s}`} className="mt-0.5 block text-[13px] leading-snug text-pretty text-muted">
                  {SCOPE_NOTE[s]}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </FloatingDialog>
  );
}

/** The one time the whole key is on screen. The first attempt to leave by × or Escape only says so. */
function NewKeyDialog({ token, onClose }: { token: string | null; onClose: () => void }) {
  const [warned, setWarned] = useState(false);
  const done = () => {
    setWarned(false);
    onClose();
  };
  return (
    <FloatingDialog
      open={token !== null}
      onClose={() => (warned ? done() : setWarned(true))}
      closeOnBackdrop={false}
      title="Your new access key"
      note="Copy it now. It is shown only once."
      size="lg"
      mobileFullScreen
      focusSelector={null}
      footer={
        <DialogActions>
          <Button onClick={done}>I have saved the key</Button>
        </DialogActions>
      }
    >
      {token ? (
        <>
          {warned ? <Alert tone="error">Have you copied the key? It cannot be shown again. Close once more to leave.</Alert> : null}
          <div className="flex flex-col gap-3 rounded-panel border border-line bg-tint/50 p-4">
            <p className="font-mono text-[13px] leading-relaxed break-all text-ink select-all" translate="no">
              {token}
            </p>
            <CopyButton text={token} label="Copy token" variant="default" className="self-start max-sm:self-stretch" />
            <p className="text-[13px] text-pretty text-muted">Treat it like a password. Anyone who has it can read what it allows.</p>
          </div>
          <h3 className="mt-1 text-[15px] font-semibold text-ink">Setup steps</h3>
          <SetupSteps token={token} />
        </>
      ) : null}
    </FloatingDialog>
  );
}

/** Only ever drawn inside an open dialog, in the browser. The address is the one the owner is on, never a stored setting: a key must not be sent to an old address. */
function SetupSteps({ token }: { token: string | null }) {
  const guides = setupGuides(window.location.origin, token);
  const [id, setId] = useState<string>(guides[0].id);
  const guide = guides.find((g) => g.id === id) ?? guides[0];
  return (
    <div className="flex flex-col gap-4">
      {token ? null : <p className="text-sm text-pretty text-ink-2">You need an access key. Where these settings say YOUR_ACCESS_KEY, put the key you saved when it was created.</p>}
      <RadioPills name="assistant" legend="Assistant" value={id} options={guides.map((g) => ({ value: g.id, label: g.label }))} onChange={setId} />
      <ol className={cn('flex flex-col gap-1.5 text-sm text-pretty text-ink-2', guide.steps.length > 1 && 'list-decimal pl-5')}>
        {guide.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {guide.copy.map((c) => (
        <div key={`${guide.id}-${c.label}`} className="flex min-w-0 flex-col gap-2.5">
          {c.block ? (
            <pre tabIndex={0} aria-label={guide.label} className="max-h-64 overflow-auto rounded-field border border-line bg-tint/50 p-3.5 font-mono text-[12px] leading-relaxed text-ink" translate="no">
              {c.text}
            </pre>
          ) : c.text === token ? null : (
            <p className="rounded-field border border-line bg-tint/50 px-3.5 py-3 font-mono text-[13px] break-all text-ink select-all" translate="no">
              {c.text}
            </p>
          )}
          <CopyButton key={c.text} text={c.text} label={c.label} className="self-start max-sm:self-stretch" />
        </div>
      ))}
    </div>
  );
}
