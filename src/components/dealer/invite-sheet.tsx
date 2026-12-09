'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { createDealerInvite } from '@/app/(internal)/admin/dealers/actions';
import { Sheet } from '@/components/sheet';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import type { IssuedInvite } from '@/lib/dealer/shared';

export type InvitePrefill = { firm: string; name: string; mobile: string; customerId: string };

function InviteForm({ prefill }: { prefill?: InvitePrefill }) {
  const [form, setForm] = useState({ firm: prefill?.firm ?? '', name: prefill?.name ?? '', mobile: prefill?.mobile ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<IssuedInvite | null>(null);
  const [busy, start] = useTransition();
  const field = (key: keyof typeof form) => ({
    name: key,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      setError(null);
    },
  });

  if (invite) return <IssuedInvitePanel invite={invite} />;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await createDealerInvite({ ...form, customerId: prefill?.customerId ?? null }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
          if (res.ok) setInvite(res.data);
          else setError(res.error);
        });
      }}
    >
      <Field label="Firm name">
        <Input required maxLength={120} autoComplete="off" {...field('firm')} />
      </Field>
      <Field label="Contact name">
        <Input required maxLength={100} autoComplete="off" {...field('name')} />
      </Field>
      <Field label="Mobile number" hint="The dealer types this number to register.">
        <Input type="tel" inputMode="tel" required maxLength={20} autoComplete="off" {...field('mobile')} />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Create invite
      </Button>
    </form>
  );
}

export function InviteSheet({ open, onClose, prefill }: { open: boolean; onClose: () => void; prefill?: InvitePrefill }) {
  return (
    <Sheet open={open} onClose={onClose} title="Invite dealer" note="A new invite for the same mobile number replaces the earlier one." focusField={!prefill}>
      <InviteForm prefill={prefill} />
    </Sheet>
  );
}
