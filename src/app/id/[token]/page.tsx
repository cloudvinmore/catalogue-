import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MessageCircle, Phone, UserPlus } from 'lucide-react';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import { dialDigits, getPublicStaffCard } from '@/lib/staff-card';
import { CardEntrance } from './card-entrance';
import { CardShell } from './card-shell';

/*
 * The public face of a staff ID card. Anyone with a phone camera lands here, so it reads as a verification card and
 * nothing else: no links into the app, no sign-in, no install prompt (the root layout drops those for /id/*).
 */

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Employee verification · INDFURN' } };

const action = 'glass press flex min-h-14 flex-col items-center justify-center gap-1 rounded-card border border-line/70 text-[13px] font-semibold text-ink shadow-contact transition-colors hover:border-gold/45';

export default async function PublicStaffCardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await getPublicStaffCard(token);
  if (!card) notFound();

  if (card.status === 'INACTIVE') {
    return (
      <CardShell>
        <div className="glass flex flex-col gap-3 rounded-gallery border border-gold/40 px-6 py-12 text-center shadow-float">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">Inactive credential</h1>
          <p className="text-sm text-pretty text-ink-2">Not an active employee</p>
        </div>
      </CardShell>
    );
  }

  const digits = card.phone ? dialDigits(card.phone) : null;
  const checked = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <CardShell mark={false}>
      <CardEntrance>
        <Credential
          person={card}
          portrait={<CredentialPortrait name={card.full_name} src={card.photoUrl} priority />}
          sweep
          footer={
            <>
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
              <span className="text-center text-balance">Verified employee · Active credential · Checked {checked}</span>
            </>
          }
        />
      </CardEntrance>

      {digits ? (
        <div className="grid grid-cols-3 gap-2">
          <a href={`tel:+${digits}`} className={action}>
            <Phone className="size-5" aria-hidden /> Call
          </a>
          <a href={`https://wa.me/${digits}`} rel="noreferrer" className={action}>
            <MessageCircle className="size-5" aria-hidden /> WhatsApp
          </a>
          <a href={`/id/${token}/vcard`} download className={action}>
            <UserPlus className="size-5" aria-hidden /> Save contact
          </a>
        </div>
      ) : null}
    </CardShell>
  );
}
