import { DeskBar, RevokedCredential, RevokedNotice } from '@/components/staff/revoked-credential';
import { entityOf } from '@/lib/entities';
import { dialDigits, formatDialNumber, type PublicStaffCard } from '@/lib/staff-card';
import { CardEntrance } from './card-entrance';
import { CardShell } from './card-shell';
import { TrackedActiveCard } from './tracked-card';

/*
 * What a phone camera sees after scanning a staff card, shared by /id/<token> and /I/<TOKEN>. One pass, nothing else on the page:
 * no link into the app, no sign-in, no install prompt. The contact actions exist only while the person shows their number
 * (`phone` comes back from get_public_staff_card only when show_phone_on_card is on); emergency info comes back ONLY when
 * show_emergency_on_card is on. A card that is no longer active shows a crimson, crossed-out pass with the company and the
 * Staff ID only, plus the company desk's number when the owner has set one.
 */

export function PublicCardView({ card, token }: { card: PublicStaffCard; token: string }) {
  if (card.status === 'INACTIVE') {
    const entity = entityOf(card);
    const desk = card.deskPhone ? dialDigits(card.deskPhone) : null;
    return (
      <CardShell mark={false} tone="revoked">
        <div className="flex flex-col gap-4">
          <CardEntrance mode="settle">
            <RevokedNotice entity={entity} />
          </CardEntrance>
          <CardEntrance mode="pendulum">
            <RevokedCredential entity={entity} code={card.employee_code} />
          </CardEntrance>
          <CardEntrance mode="settle">
            <DeskBar entity={entity} code={card.employee_code} phone={desk} phoneText={desk ? formatDialNumber(desk) : null} />
          </CardEntrance>
        </div>
      </CardShell>
    );
  }

  const checked = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <CardShell mark={false}>
      <TrackedActiveCard card={card} token={token} checked={checked} />
    </CardShell>
  );
}
