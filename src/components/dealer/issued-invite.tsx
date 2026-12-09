'use client';

import { useState } from 'react';
import { Check, Copy, MessageCircle } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { invitePath, type IssuedInvite } from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';

const until = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * A freshly made invite: the link goes to the dealer on WhatsApp, the token is told to them separately and is shown only
 * here, only now.
 */
export function IssuedInvitePanel({ invite, from = 'Your salesperson' }: { invite: IssuedInvite; /** Who tells the token. */ from?: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${getQrBaseUrl()}${invitePath(invite.code)}`;
  const message = `INDFURN dealer registration for ${invite.firm}.\nOpen this on your own phone: ${link}\nInvite code: ${invite.code}\n${from} will give you the registration token.`;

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
