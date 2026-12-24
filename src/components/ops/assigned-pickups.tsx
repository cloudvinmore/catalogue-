import { MapPin, MessageCircle, Phone, Truck } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { mapsHref } from '@/lib/ops/maps';
import { listMyAssignedPickups } from '@/lib/ops/my-pickups';
import { TicketNo } from '@/components/complaints/ticket-no';
import { whatsappHref } from '@/lib/customer-shared';

/** The pickups dispatch gave this person, above the QR scanner. `quiet`: with none it draws nothing (Home). */
export async function AssignedPickups({ quiet = false, heading = true }: { quiet?: boolean; /** False where the page's own title says it. */ heading?: boolean }) {
  const pickups = await listMyAssignedPickups();
  if (!pickups) return <p className="text-sm text-muted">Unable to load your assigned pickups. You can still scan.</p>;
  if (!pickups.length) return quiet ? null : <p className="text-sm text-muted">No pickups are assigned to you now.</p>;

  return (
    <section aria-labelledby="my-pickups" className="flex flex-col gap-3">
      <h2 id="my-pickups" className={heading ? 'flex items-baseline justify-between gap-3 text-sm font-semibold text-ink' : 'sr-only'}>
        Your pickups
        <span className="text-xs font-medium text-muted tabular-nums">{pickups.length}</span>
      </h2>
      <ul className="flex flex-col gap-3">
        {pickups.map((p) => {
          const place = [p.address, p.city].map((s) => s?.trim()).filter(Boolean).join(', ');
          const map = mapsHref(p.firm_name, p.address, p.city);
          const phone = p.dealer_phone?.replace(/[^\d+]/g, '');
          return (
            <li key={p.task_id} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted tabular-nums" translate="no">
                  <TicketNo no={p.token_no} />
                </p>
                <p className="mt-1 text-[22px] leading-tight font-semibold break-words text-ink">{p.firm_name}</p>
                {place ? (
                  <p className="mt-1.5 flex items-start gap-1.5 text-sm text-pretty text-ink-2">
                    <MapPin className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 break-words">{place}</span>
                  </p>
                ) : null}
                {p.contact_name ? (
                  <p className="mt-1.5 text-sm break-words text-ink-2">
                    Ask for <span className="font-semibold text-ink">{p.contact_name}</span>
                  </p>
                ) : null}
              </div>
              {p.decision === 'REPLACEMENT' ? (
                <p className="rounded-field border border-gold/40 bg-gold-soft/50 p-3 text-sm text-pretty text-ink">
                  <span className="font-semibold">This is a replacement.</span> Ask dispatch if the new item goes with you.
                </p>
              ) : null}
              <dl className="grid gap-2 rounded-field bg-tint p-3 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-muted">Item</dt>
                  <dd className="min-w-0 text-right font-medium break-words text-ink">{p.item_label ?? 'Ask the dealer'}</dd>
                </div>
                {p.vehicle_no ? (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="flex shrink-0 items-center gap-1.5 text-muted">
                      <Truck className="size-4" aria-hidden /> Vehicle
                    </dt>
                    <dd className="min-w-0 text-right font-semibold break-words text-ink tabular-nums" translate="no">
                      {p.vehicle_no}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {map ? (
                <a href={map} target="_blank" rel="noreferrer" aria-label={`Open ${p.firm_name} in Maps`} className={buttonVariants({ variant: 'outline', className: 'min-h-11 w-full' })}>
                  <MapPin aria-hidden /> Open in Maps
                </a>
              ) : null}
              {phone ? (
                <div className="grid grid-cols-2 gap-2">
                  <a href={`tel:${phone}`} aria-label={`Call ${p.firm_name}`} className={buttonVariants({ variant: 'outline', className: 'min-h-11 w-full' })}>
                    <Phone aria-hidden /> Call
                  </a>
                  {/* A plain chat with no message: nothing about the ticket is put in a link. */}
                  <a href={whatsappHref(phone)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${p.firm_name}`} className={buttonVariants({ variant: 'outline', className: 'min-h-11 w-full' })}>
                    <MessageCircle aria-hidden /> WhatsApp
                  </a>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
