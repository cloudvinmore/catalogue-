'use client';

import { useState, useTransition } from 'react';
import { Check, Copy, Loader2, MessageCircle } from 'lucide-react';
import { createDealerInvite } from '@/app/(internal)/admin/dealers/actions';
import { Sheet } from '@/components/sheet';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { invitePath, type IssuedInvite } from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';

const until = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export type InvitePrefill = { firm: string; name: string; mobile: string; customerId: string };

/**
 * A freshly made invite: the link goes to the dealer on WhatsApp, the token is told to them separately and is shown only
 * here, only now.
 */
export function IssuedInvitePanel({ invite }: { invite: IssuedInvite }) {
  const [copied, setCopied] = useState(false);
  const link = `${getQrBaseUrl()}${invitePath(invite.code)}`;
  const message = `INDFURN dealer registration for ${invite.firm}.\nOpen this on your own phone: ${link}\nInvite code: ${invite.code}\nYour salesperson will give you the registration token.`;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-card border border-line bg-tint/60 p-4 text-center">
        <p className="text-sm text-muted">Registration token. Tell it on a call or in person.</p>
        <p className="mt-1 text-3xl font-semibold tracking-[0.2em] tabular-nums select-all" translate="no">
          {invite.token}
        </p>
        <p className="mt-2 text-xs text-muted">Works once, until {until.format(new Date(invite.expiresAt))}. It is not shown again.</p>
      </div>
      <p className="text-xs break-all text-muted select-all">{link}</p>
      <div className="flex flex-wrap gap-2">
        <a href={whatsappLink(invite.mobile, message)} target="_blank" rel="noreferrer" className={buttonVariants()}>
          <MessageCircle aria-hidden /> Send link on WhatsApp
        </a>
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} <span aria-live="polite">{copied ? 'Link copied' : 'Copy link'}</span>
        </Button>
      </div>
    </div>
  );
}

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
