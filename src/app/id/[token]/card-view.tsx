import { MessageCircle, Phone, UserPlus } from 'lucide-react';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import { DeskBar, RevokedCredential, RevokedNotice } from '@/components/staff/revoked-credential';
import { entityOf } from '@/lib/entities';
import { dialDigits, formatDialNumber, type PublicStaffCard } from '@/lib/staff-card';
import { CardEntrance } from './card-entrance';
import { CardShell } from './card-shell';

/*
 * What a phone camera sees after scanning a staff card, shared by /id/<token> and /I/<TOKEN>. One pass, nothing else on the page:
 * no link into the app, no sign-in, no install prompt. The contact actions exist only while the person shows their number
 * (`phone` comes back from get_public_staff_card only when show_phone_on_card is on); with no number there is no Call,
 * WhatsApp or Save contact, and nothing in the page says why. A card that is no longer active shows a crimson, crossed-out pass
 * with the company and the Staff ID only, plus the company desk's number when the owner has set one.
 */

const secondary =
  'press-sm flex min-h-12 items-center justify-center gap-2 rounded-full border border-line-strong/70 bg-surface px-2 text-center text-[13px] leading-tight font-semibold text-ink shadow-contact hover:bg-tint/60';

export function PublicCardView({ card, token }: { card: PublicStaffCard; token: string }) {
  if (card.status === 'INACTIVE') {
    const entity = entityOf(card);
    const desk = card.deskPhone ? dialDigits(card.deskPhone) : null;
    return (
      <CardShell mark={false} tone="revoked">
        <CardEntrance>
          <div className="flex flex-col gap-4">
            <RevokedNotice entity={entity} />
            <RevokedCredential entity={entity} code={card.employee_code} />
            <DeskBar entity={entity} code={card.employee_code} phone={desk} phoneText={desk ? formatDialNumber(desk) : null} />
          </div>
        </CardEntrance>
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
          checked={checked}
          sweep
          actions={
            digits ? (
              <div className="flex flex-col gap-3">
                <a
                  href={`tel:+${digits}`}
                  className="press-sm flex min-h-[52px] items-center justify-center gap-2.5 rounded-full bg-primary px-5 text-[15px] font-semibold text-on-primary shadow-float hover:bg-primary-hover"
                >
                  <Phone className="size-5 shrink-0" aria-hidden />
                  <span>
                    Call now <span className="font-normal tabular-nums text-on-primary/85">· {formatDialNumber(digits)}</span>
                  </span>
                </a>
                <div className="grid grid-cols-2 gap-3">
                  <a href={`https://wa.me/${digits}`} rel="noreferrer" className={secondary}>
                    <MessageCircle className="size-[18px] shrink-0" aria-hidden /> WhatsApp
                  </a>
                  <a href={`/id/${token}/vcard`} download className={secondary}>
                    <UserPlus className="size-[18px] shrink-0" aria-hidden /> Save contact
                  </a>
                </div>
              </div>
            ) : null
          }
        />
      </CardEntrance>
    </CardShell>
  );
}
