import { entityOf, namedEntity } from '@/lib/entities';
import { monogram } from '@/lib/qr/monogram';
import { formatStaffId, joinedYear } from '@/lib/staff-pass';
import { cn } from '@/lib/utils';
import { PassFrame, PassHeader, StaffBarcode } from './pass-parts';

/*
 * The staff pass, shared by the public verification page (/id/<token>, /I/<TOKEN>) and the preview on /account, so staff see
 * exactly what an outsider sees. A printed card in a clear PVC holder: a brass edge bar, the company mark and Staff ID, the
 * portrait on its mat (with "Since <year>" up the side), the name and designation, four credential facts, the barcode and the
 * Staff ID stamped large. The contact actions (public page only) are handed in as `actions` and sit under the holder.
 * Purely presentational: no links of its own, no app routes, no client code, so the public page can never name or open the app.
 * The fixed `scrim` / `on-scrim` pair is used only on the no-photo stage (DESIGN.md).
 */

export type CredentialPerson = {
  full_name: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  employee_code: string;
  /** Joining date `YYYY-MM-DD`; only the year is printed. */
  doj?: string | null;
};

/**
 * The portrait: fills its 4:5 frame edge to edge (the printed card's proportion, so an exact crop is never trimmed; an older
 * upload of another shape is centred high to keep the face). With no photo: the initials in brass on a dark stage with one warm
 * glow, so the pass still looks finished.
 */
export function CredentialPortrait({ name, src, priority = false }: { name: string; src: string | null; priority?: boolean }) {
  return src ? (
    <img src={src} alt={`Photo of ${name}`} width={600} height={750} fetchPriority={priority ? 'high' : undefined} className="absolute inset-0 block size-full object-cover object-[50%_20%]" />
  ) : (
    <span
      aria-hidden
      className="credential-stage absolute inset-0 flex items-start justify-center pt-[17%] font-display text-[32cqw] leading-none font-bold tracking-[-0.03em] text-gold"
    >
      {monogram(name)}
    </span>
  );
}

export function Credential({
  person,
  portrait,
  heading: Heading = 'h1',
  checked,
  sweep = false,
  hardware = 'lanyard',
  actions,
  footer,
  className,
}: {
  person: CredentialPerson;
  /** Usually `<CredentialPortrait>`; it fills the portrait frame. */
  portrait: React.ReactNode;
  heading?: 'h1' | 'h2';
  /** The day the card was looked at ("18 Dec 2026"), printed in the status cell. The /account preview leaves it out. */
  checked?: string;
  /** One light sweep across the holder on load (public page only; hidden under reduced motion). */
  sweep?: boolean;
  /** `lanyard` hangs the holder from a clasp (public page); `slot` is the compact top for the /account preview. */
  hardware?: 'lanyard' | 'slot';
  /** The contact buttons, under the holder. Only the public page passes them, and only when the person shows their number. */
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const entity = entityOf(person);
  const since = joinedYear(person.doj);
  const code = person.employee_code;
  const organisation = namedEntity(person.organisation)?.label ?? (person.organisation?.trim() || entity.label);

  const cell = 'flex min-w-0 flex-col gap-1 px-3 py-2.5';
  const label = 'micro text-muted';
  const value = 'text-[13px] leading-snug font-semibold break-words text-ink';

  return (
    <div className={cn('flex flex-col gap-5', className)}>
      <article aria-label={`${person.full_name}, employee ID`}>
        <PassFrame hardware={hardware} sweep={sweep}>
          <div className="pass-stock relative overflow-hidden rounded-[calc(var(--radius-panel)-10px)]">
            <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 bg-linear-to-b from-gold via-accent to-gold-ink" />

            <div className="flex flex-col gap-4 py-4 pr-4 pl-[calc(0.625rem+1rem)]">
              <PassHeader entity={entity} code={code} />

              <div className="relative flex justify-center">
                <div className="pass-mat w-[10.75rem] rounded-tag p-1.5">
                  <div className="@container relative aspect-[4/5] overflow-hidden rounded-[calc(var(--radius-tag)-2px)] bg-scrim outline outline-1 -outline-offset-1 outline-black/10">{portrait}</div>
                </div>
                {since ? (
                  <p className="micro absolute top-1/2 right-0 -translate-y-1/2 rotate-180 text-ink-2 [writing-mode:vertical-rl]">Since {since}</p>
                ) : null}
              </div>

              <div className="flex flex-col items-center gap-1 text-center">
                <Heading translate="no" className="font-display text-[22px] leading-[1.12] font-bold tracking-[0.01em] text-balance break-words text-ink uppercase">
                  {person.full_name}
                </Heading>
                {person.designation ? <p className="font-display text-[17px] leading-snug font-medium text-balance text-ink-2 italic">{person.designation}</p> : null}
              </div>

              <dl className="grid grid-cols-2 overflow-hidden rounded-tag border border-line-strong/80 bg-surface/55">
                <div className={cell}>
                  <dt className={label}>Department</dt>
                  <dd className={value}>{person.department?.trim() || '—'}</dd>
                </div>
                <div className={cn(cell, 'border-l border-line-strong/60')}>
                  <dt className={label}>Organisation</dt>
                  <dd className={value}>{organisation}</dd>
                </div>
                <div className={cn(cell, 'border-t border-line-strong/60')}>
                  <dt className={label}>Staff ID</dt>
                  <dd translate="no" className={cn(value, 'tabular-nums tracking-[0.02em]')}>
                    {code}
                  </dd>
                </div>
                <div className={cn(cell, 'border-t border-l border-line-strong/60')}>
                  <dt className={label}>Status</dt>
                  <dd className={value}>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
                      Active
                    </span>
                    {checked ? <span className="block text-[11px] leading-snug font-medium text-muted">Checked {checked}</span> : null}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3">
                <p className="text-center text-[9.5px] leading-snug font-semibold tracking-[0.12em] text-balance text-ink-2 uppercase">Official representative of {entity.masthead}</p>
                <div className="flex items-end justify-between gap-4 border-t border-dotted border-ink/40 pt-3">
                  <StaffBarcode code={code} className="h-10 min-w-0 flex-1 text-ink" />
                  <p translate="no" className="shrink-0 text-[22px] leading-none font-bold tracking-tight text-ink tabular-nums">
                    {formatStaffId(code)}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </PassFrame>
      </article>

      {actions}
      {footer ? <footer className="flex items-center justify-center gap-1.5 text-center text-[11px] text-balance text-muted">{footer}</footer> : null}
    </div>
  );
}
