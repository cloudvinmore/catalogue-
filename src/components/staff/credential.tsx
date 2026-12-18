import { BadgeCheck } from 'lucide-react';
import { entityOf, namedEntity } from '@/lib/entities';
import { monogram } from '@/lib/qr/monogram';
import { cn } from '@/lib/utils';

/*
 * The staff credential, shared by the public verification page (/id/<token>) and the preview on /account, so staff see
 * exactly what an outsider sees. Purely presentational: no links, no app routes, no client code (the public page must
 * never name or open the app). Light only: frosted `glass` on the page's soft backdrop, a brass hairline and an inner brass mat.
 * Text on the glass is `ink` / `ink-2` only (DESIGN.md), so it stays AA whatever sits behind it.
 */

export type CredentialPerson = {
  full_name: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  employee_code: string;
};

/** The 4:5 portrait (the printed card's proportion), or the initials on a tinted panel. */
export function CredentialPortrait({ name, src, priority = false }: { name: string; src: string | null; priority?: boolean }) {
  return src ? (
    <img
      src={src}
      alt={`Photo of ${name}`}
      width={168}
      height={210}
      fetchPriority={priority ? 'high' : undefined}
      className="block h-[13.125rem] w-42 rounded-card object-cover object-[50%_28%] outline-1 -outline-offset-1 outline-black/10"
    />
  ) : (
    <span aria-hidden className="flex h-[13.125rem] w-42 items-center justify-center rounded-card bg-tint font-display text-5xl font-bold text-ink-2">
      {monogram(name)}
    </span>
  );
}

export function Credential({
  person,
  portrait,
  heading: Heading = 'h1',
  verified = true,
  sweep = false,
  footer,
  className,
}: {
  person: CredentialPerson;
  /** Usually `<CredentialPortrait>`; /account wraps it in the photo button when the person may change it. */
  portrait: React.ReactNode;
  heading?: 'h1' | 'h2';
  verified?: boolean;
  /** One light sweep across the card on load (public page only; hidden under reduced motion). */
  sweep?: boolean;
  footer?: React.ReactNode;
  className?: string;
}) {
  const details = [
    { label: 'Department', value: person.department },
    { label: 'Organisation', value: namedEntity(person.organisation)?.label ?? person.organisation },
    { label: 'Staff ID', value: person.employee_code, mono: true },
  ].filter((d): d is { label: string; value: string; mono?: boolean } => Boolean(d.value));

  return (
    <article aria-label={`${person.full_name}, employee ID`} className={cn('glass relative isolate overflow-hidden rounded-gallery border border-gold/40 shadow-float', className)}>
      {/* The brass mat: a second hairline 6px inside the edge, concentric with the card's corners. */}
      <span aria-hidden className="pointer-events-none absolute inset-1.5 rounded-[calc(var(--radius-gallery)-6px)] border border-gold/20" />
      {sweep ? <span aria-hidden className="credential-sweep" /> : null}

      <header className="relative flex items-center justify-between gap-3 border-b border-gold/20 px-6 pt-5 pb-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p translate="no" className="font-wordmark text-[16px] leading-none text-ink min-[375px]:text-[18px]">
            {entityOf(person).masthead}
          </p>
          <p className="micro whitespace-nowrap text-ink-2">Employee ID</p>
        </div>
        {verified ? (
          <p className="flex shrink-0 items-center gap-1.5 rounded-full border border-ok/30 bg-surface/70 py-1.5 pr-3 pl-2 text-[13px] font-semibold text-ink">
            <BadgeCheck className="size-[18px] text-ok" strokeWidth={2} aria-hidden />
            Verified employee
          </p>
        ) : null}
      </header>

      <div className="relative flex flex-col items-center gap-5 px-6 pt-7 pb-6 text-center">
        <div className="rounded-panel bg-surface/60 p-1 ring-1 ring-gold/35">{portrait}</div>
        <div className="flex w-full min-w-0 flex-col gap-1.5">
          <Heading translate="no" className="font-display text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-balance break-words text-ink">
            {person.full_name}
          </Heading>
          {person.designation ? <p className="text-[15px] text-pretty text-ink-2">{person.designation}</p> : null}
        </div>
      </div>

      {details.length ? (
        <dl className="relative mx-6 divide-y divide-gold/20 border-t border-gold/20">
          {details.map((d) => (
            <div key={d.label} className="flex items-baseline justify-between gap-4 py-3">
              <dt className="micro shrink-0 text-ink-2">{d.label}</dt>
              <dd translate={d.mono ? 'no' : undefined} className={cn('min-w-0 text-right text-sm font-semibold break-words text-ink', d.mono && 'tabular-nums tracking-[0.02em]')}>
                {d.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {footer ? <footer className="relative mt-1 flex items-center justify-center gap-2 border-t border-gold/20 px-6 py-3.5 text-xs text-ink-2">{footer}</footer> : <div className="h-4" />}
    </article>
  );
}
