import { Phone, TriangleAlert, X } from 'lucide-react';
import type { Entity } from '@/lib/entities';
import { formatStaffId } from '@/lib/staff-pass';
import { cn } from '@/lib/utils';
import { PassFrame, PassHeader, PassSilhouette, RevokedMark } from './pass-parts';

/*
 * What anyone sees after scanning the card of someone who no longer works here (migration 052 keeps this to the company and the
 * Staff ID: no name, photo, number or date ever reaches this page). Three parts on the crimson page: the alert, the pass hanging
 * dull and crossed out, and the bar that says who to ask. Presentational, link-free except the optional `tel:` of the company's
 * own desk, and never a path into the app.
 */

const onCrimson = 'text-on-scrim';
const plate = 'grid size-10 shrink-0 place-items-center rounded-full bg-on-scrim/15 ring-1 ring-on-scrim/30';

/** The alert on top: the one heading of the page. */
export function RevokedNotice({ entity }: { entity: Entity }) {
  return (
    <section className="relative z-20 flex items-start gap-3.5 rounded-panel border border-on-scrim/25 bg-danger px-4 py-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_2px_4px_color-mix(in_srgb,var(--scrim)_40%,transparent),0_18px_30px_-14px_color-mix(in_srgb,var(--scrim)_72%,transparent)]">
      <span aria-hidden className={plate}>
        <TriangleAlert className="size-5 text-on-scrim" strokeWidth={2.2} />
      </span>
      <div className="min-w-0">
        <h1 className="text-[17px] leading-tight font-bold tracking-[0.05em] text-on-scrim uppercase">Not an active employee</h1>
        <p className="mt-1.5 text-[14px] leading-snug text-pretty text-on-scrim">
          This credential is inactive or revoked. Do not transact on behalf of <span translate="no">{entity.masthead}</span>.
        </p>
      </div>
    </section>
  );
}

/** The withdrawn pass: same holder and card, greyed, with the portrait crossed out and stamped. */
export function RevokedCredential({ entity, code, hardware = 'lanyard' }: { entity: Entity; code: string | null; hardware?: 'lanyard' | 'slot' }) {
  const cell = 'flex min-w-0 flex-col gap-1 px-3 py-2.5';
  return (
    <article aria-label="Withdrawn employee pass">
      <PassFrame hardware={hardware} muted>
        <div className="pass-stock relative overflow-hidden rounded-[calc(var(--radius-panel)-10px)] [--gold-soft:var(--tint)]">
          <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 bg-line-strong" />
          {/* The whole card is dulled, under the stamp. */}
          <span aria-hidden className="pointer-events-none absolute inset-0 z-[1] bg-ink/10" />

          <div className="flex flex-col gap-4 py-4 pr-4 pl-[calc(0.625rem+1rem)]">
            <PassHeader entity={entity} code={code} label="Employee pass" muted />

            <div className="relative flex justify-center">
              <div className="pass-mat relative w-[9.25rem] rounded-tag p-1.5">
                <div className="relative aspect-[4/5] overflow-hidden rounded-[calc(var(--radius-tag)-2px)] bg-tint">
                  <PassSilhouette />
                </div>
                <RevokedMark />
              </div>
            </div>

            <p className="sr-only">Name, photo and details are withheld.</p>

            <dl className="grid grid-cols-2 overflow-hidden rounded-tag border border-line-strong/80 bg-surface/55">
              <div className={cell}>
                <dt className="micro text-muted">Organisation</dt>
                <dd className="text-[13px] leading-snug font-semibold text-ink">{entity.label}</dd>
              </div>
              <div className={cn(cell, 'border-l border-line-strong/60')}>
                <dt className="micro text-muted">Status</dt>
                <dd className="text-[13px] leading-snug font-bold text-danger">
                  <span className="inline-flex items-center gap-1.5">
                    <X aria-hidden className="size-3.5 shrink-0" strokeWidth={3} />
                    Revoked
                  </span>
                  <span className="block pl-5 text-[11px] leading-snug font-medium text-muted">
                    <span className="sr-only">, </span>Inactive
                  </span>
                </dd>
              </div>
            </dl>

            <div className="flex items-center justify-between gap-4 border-t border-dotted border-ink/40 pt-3">
              <span aria-hidden className="pass-void h-10 min-w-0 flex-1 rounded-tag border border-danger/35" />
              {code ? (
                <p translate="no" className="relative shrink-0 text-[22px] leading-none font-bold tracking-tight text-ink-2 tabular-nums">
                  {formatStaffId(code)}
                  <span aria-hidden className="absolute inset-x-[-5px] top-1/2 h-[3px] -rotate-6 rounded-full bg-danger" />
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </PassFrame>
    </article>
  );
}

/**
 * The bottom bar: who to ask. With the company's desk number set (`/admin/settings`) the whole bar is one tap to call it;
 * without, it still names the Staff ID to quote.
 */
export function DeskBar({ entity, code, phone, phoneText }: { entity: Entity; code: string | null; phone: string | null; phoneText: string | null }) {
  const inner = (
    <>
      <span aria-hidden className={plate}>
        <Phone className="size-5 text-on-scrim" strokeWidth={2} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cn('text-[15px] leading-tight font-semibold', onCrimson)}>
          Verify with <span translate="no">{entity.masthead}</span> Desk
        </span>
        <span translate="no" className={cn('flex items-baseline justify-between gap-3 text-[12px] leading-tight tabular-nums', onCrimson)}>
          <span>{code ? `ID: ${code} · INACTIVE` : 'INACTIVE'}</span>
          {phoneText ? <span className="font-semibold">{phoneText}</span> : null}
        </span>
      </span>
    </>
  );
  const shell =
    'flex min-h-16 items-center gap-3 rounded-panel border border-on-scrim/25 bg-scrim/35 px-3.5 py-2.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_12px_24px_-14px_color-mix(in_srgb,var(--scrim)_80%,transparent)] backdrop-blur-md';
  return phone ? (
    <a href={`tel:+${phone}`} className={cn(shell, 'press-sm hover:bg-scrim/45')}>
      {inner}
    </a>
  ) : (
    <div className={shell}>{inner}</div>
  );
}
