'use client';

import { MessageCircle } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { buttonVariants } from '@/components/ui/button';
import { inviteMessage, type InviteKind } from '@/lib/dealer/messages';
import { invitePath, type IssuedInvite } from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';

const until = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/**
 * A freshly made invite: the link goes to the dealer on WhatsApp, the verification code is told to them separately and is
 * shown only here, only now.
 */
export function IssuedInvitePanel({ invite, kind = 'OWNER', from }: { invite: IssuedInvite; kind?: InviteKind; /** Who tells the code. */ from?: string }) {
  const link = `${getQrBaseUrl()}${invitePath(invite.code)}`;
  const message = inviteMessage({ kind, firm: invite.firm, link, expiresAt: invite.expiresAt, from });

  return (
    <div className="flex flex-col gap-3">
      <section aria-label="Verification code" className="flex flex-col items-center gap-3 rounded-card border border-line bg-tint/60 p-4 text-center">
        <p className="text-sm text-pretty text-muted">Verification code. Tell it on a call or in person, never with the link.</p>
        <p className="font-mono text-3xl font-semibold tracking-[0.2em] break-all select-all" translate="no">
          {invite.token}
        </p>
        <CopyButton text={invite.token} label="Copy code" />
      </section>

      <section aria-label="Invitation link" className="flex flex-col items-center gap-3 rounded-card border border-line p-4 text-center">
        <p className="text-[13px] [overflow-wrap:anywhere] text-ink-2 select-all">{link}</p>
        <CopyButton text={link} label="Copy link" />
      </section>

      <a href={whatsappLink(invite.mobile, message)} target="_blank" rel="noreferrer" className={buttonVariants({ size: 'lg' })}>
        <MessageCircle aria-hidden /> Send on WhatsApp
      </a>
      <p className="text-center text-xs text-muted">Works once, until {until.format(new Date(invite.expiresAt))}. The code is not shown again.</p>
    </div>
  );
}
