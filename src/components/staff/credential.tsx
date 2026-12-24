import { HeartPulse, Phone } from 'lucide-react';
import { entityOf, namedEntity } from '@/lib/entities';
import { monogram } from '@/lib/qr/monogram';
import { calculateTenure, dialDigits, formatDialNumber, formatJoiningDate, formatStaffId, joinedYear } from '@/lib/staff-pass';
import { cn } from '@/lib/utils';
import { InteractivePass } from './interactive-pass';
import { PassHeader, StaffBarcode } from './pass-parts';

/*
 * The staff pass, shared by the public verification page (/id/<token>, /I/<TOKEN>) and the preview on /account, so staff see
 * exactly what an outsider sees. A printed card in a clear PVC holder: a brass edge bar, the company mark and Staff ID, the
 * portrait on its mat (with "Since <year>" up the side), the name and designation, four credential facts, the barcode and the
 * Staff ID stamped large. The back face shows joining date + live tenure, role & department, institutional notice (with
 * optional office desk call), and emergency & medical details ONLY when opted in (`show_emergency_on_card`).
 * Purely presentational with zero app links or app routes, so the public page can never name or open the app.
 */

export type CredentialPerson = {
  full_name: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  employee_code: string;
  /** Joining date `YYYY-MM-DD`. */
  doj?: string | null;
  /** Returned ONLY on active cards when `show_emergency_on_card = true`. */
  blood_group?: string | null;
  /** Returned ONLY on active cards when `show_emergency_on_card = true`. */
  emergency_phone?: string | null;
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
      className="credential-stage absolute inset-0 flex items-start justify-center pt-[17%] text-[32cqw] leading-none font-bold tracking-[-0.03em] text-gold"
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
  pendulum = false,
  hardware = 'lanyard',
  compact = false,
  deskPhone,
  onFlip,
  onEmergencyCall,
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
  /** Damped pendulum sway from top center on load (public page only). */
  pendulum?: boolean;
  /** `lanyard` hangs the holder from a clasp (public page); `slot` is the compact top for the /account preview. */
  hardware?: 'lanyard' | 'slot';
  /** Scaled proportion for the `/account` phone modal so the barcode and flip control fit cleanly above the fold. */
  compact?: boolean;
  /** Optional company office desk phone for the back institutional footer. */
  deskPhone?: string | null;
  /** Public card analytics hook (fired when flipped). */
  onFlip?: (toBack: boolean) => void;
  /** Public card analytics hook (fired on emergency dial tap). */
  onEmergencyCall?: () => void;
  /** The contact buttons, under the holder. Only the public page passes them, and only when the person shows their number. */
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const entity = entityOf(person);
  const vinmore = entity.idPrefix === 'VN';
  const since = joinedYear(person.doj);
  const joinedFull = formatJoiningDate(person.doj);
  const tenure = calculateTenure(person.doj);
  const code = person.employee_code;
  const organisation = namedEntity(person.organisation)?.label ?? (person.organisation?.trim() || entity.label);

  const bloodGroup = person.blood_group?.trim() || null;
  const emergencyDigits = person.emergency_phone?.trim() ? dialDigits(person.emergency_phone) : null;
  const hasEmergency = Boolean(bloodGroup || emergencyDigits);
  const deskDigits = deskPhone?.trim() ? dialDigits(deskPhone) : null;

  // Tighter uppercase tracking (0.08em at 10px) keeps 12-letter "ORGANISATION" well clear of the cell divider at 320px.
  const cell = cn('flex min-w-0 flex-col gap-0.5 overflow-hidden', compact ? 'px-2.5 py-2' : 'gap-1 px-3 py-2.5');
  const label = 'text-[10px] leading-none font-semibold tracking-[0.08em] text-muted uppercase';
  const value = 'text-[13px] leading-snug font-semibold break-words text-ink';
  const roleDept = [person.designation?.trim(), person.department?.trim()].filter(Boolean).join(' · ') || '—';

  const frontStock = (
    <div className="pass-stock relative overflow-hidden rounded-[calc(var(--radius-panel)-10px)]">
      <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 bg-linear-to-b from-gold via-accent to-gold-ink" />

      <div className={cn('flex flex-col pr-4 pl-[calc(0.625rem+1rem)]', compact ? 'gap-2.5 py-3' : 'gap-4 py-4')}>
        <PassHeader entity={entity} code={code} compact={compact} />

        <div className="relative flex justify-center">
          <div className={cn('pass-mat rounded-tag', compact ? 'w-[7.5rem] p-1' : 'w-[10.75rem] p-1.5')}>
            <div className="@container relative aspect-[4/5] overflow-hidden rounded-[calc(var(--radius-tag)-2px)] bg-scrim outline outline-1 -outline-offset-1 outline-black/10">{portrait}</div>
          </div>
          {since ? (
            <p className="micro absolute top-1/2 right-0 -translate-y-1/2 rotate-180 text-ink-2 [writing-mode:vertical-rl]">Since {since}</p>
          ) : null}
        </div>

        <div className="flex flex-col items-center gap-0.5 text-center">
          <Heading translate="no" className={cn('leading-[1.12] font-bold tracking-[0.01em] text-balance break-words text-ink uppercase', compact ? 'text-[18px]' : 'text-[22px]')}>
            {person.full_name}
          </Heading>
          {person.designation ? <p className={cn('leading-snug font-medium text-balance text-ink-2', compact ? 'text-sm' : 'text-base')}>{person.designation}</p> : null}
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

        <div className={cn('flex flex-col', compact ? 'gap-2' : 'gap-3')}>
          <p className="text-center text-[9.5px] leading-snug font-semibold tracking-[0.12em] text-balance text-ink-2 uppercase">Official representative of {entity.masthead}</p>
          <div className={cn('flex items-end justify-between gap-3 border-t border-dotted border-ink/40', compact ? 'pt-2' : 'gap-4 pt-3')}>
            <StaffBarcode code={code} className={cn('min-w-0 flex-1 text-ink', compact ? 'h-8' : 'h-10')} />
            <p translate="no" className={cn('shrink-0 leading-none font-bold tracking-tight text-ink tabular-nums', compact ? 'text-[18px]' : 'text-[22px]')}>
              {formatStaffId(code)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  const backStock = (
    <div className="pass-stock relative flex flex-1 flex-col overflow-hidden rounded-[calc(var(--radius-panel)-10px)]">
      <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 bg-linear-to-b from-gold via-accent to-gold-ink" />

      {/* Subtle embossed company watermark behind the card back. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center pl-2.5">
        {vinmore ? (
          <img
            src="/id-card/logo-vinmore.png"
            alt=""
            width={828}
            height={366}
            draggable={false}
            className="w-44 max-w-[68%] opacity-[0.07] grayscale mix-blend-multiply select-none"
          />
        ) : (
          <img
            src="/id-card/logo-indfurn.png"
            alt=""
            width={279}
            height={275}
            draggable={false}
            className="size-36 opacity-[0.07] grayscale mix-blend-multiply select-none"
          />
        )}
      </div>

      <div className={cn('relative z-[1] flex flex-1 flex-col justify-between pr-4 pl-[calc(0.625rem+1rem)]', compact ? 'gap-2.5 py-3' : 'gap-4 py-4')}>
        <div className={cn('flex flex-col', compact ? 'gap-2.5' : 'gap-3.5')}>
          <div className={cn('flex items-baseline justify-between gap-3 border-b border-dotted border-ink/40', compact ? 'pb-1.5' : 'pb-2')}>
            <p className="micro text-ink-2">Service details</p>
            <p translate="no" className="text-[12px] leading-none font-semibold tracking-[0.02em] text-ink tabular-nums">
              ID: {code}
            </p>
          </div>

          <div className="flex flex-col gap-0.5">
            <p translate="no" className={cn('leading-tight font-bold tracking-[0.01em] text-balance break-words text-ink uppercase', compact ? 'text-[17px]' : 'text-[19px]')}>
              {person.full_name}
            </p>
            <p className="text-xs font-medium text-ink-2">{organisation}</p>
          </div>

          <dl className="divide-y divide-line-strong/60 overflow-hidden rounded-tag border border-line-strong/80 bg-surface/65">
            <div className={cell}>
              <dt className={label}>Date of joining</dt>
              <dd className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[13px] leading-snug font-semibold text-ink tabular-nums">
                <span>{joinedFull ?? '—'}</span>
                {tenure ? (
                  <span className="rounded-full border border-line bg-tint px-2 py-0.5 text-[11px] leading-none font-semibold text-ink-2">{tenure}</span>
                ) : null}
              </dd>
            </div>
            <div className={cell}>
              <dt className={label}>Official role &amp; department</dt>
              <dd className={cn(value, 'mt-0.5')}>{roleDept}</dd>
            </div>
          </dl>

          {hasEmergency ? (
            <section aria-label="Emergency and medical information" className="flex flex-col gap-2.5 rounded-card border border-danger/30 bg-danger/[0.06] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] leading-none font-bold tracking-[0.11em] text-danger uppercase">
                  <HeartPulse className="size-3.5 shrink-0" aria-hidden />
                  Emergency &amp; medical
                </span>
                {bloodGroup ? (
                  <span translate="no" className="inline-flex shrink-0 items-center rounded-full border border-danger/30 bg-surface px-2.5 py-0.5 text-xs font-bold text-danger tabular-nums">
                    {bloodGroup}
                  </span>
                ) : null}
              </div>
              {emergencyDigits ? (
                <a
                  href={`tel:+${emergencyDigits}`}
                  onClick={onEmergencyCall}
                  className="press-sm flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-danger px-3 text-[12px] font-semibold text-on-scrim shadow-contact transition-colors hover:bg-danger/90"
                >
                  <Phone className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate tabular-nums">Emergency call · {formatDialNumber(emergencyDigits)}</span>
                </a>
              ) : null}
            </section>
          ) : null}
        </div>

        <div className="mt-auto flex flex-col gap-2.5 border-t border-dotted border-ink/40 pt-3 text-center">
          <p className="text-[11px] leading-relaxed text-pretty text-ink-2">
            This official pass is the property of <span translate="no">{entity.label}</span>. Status is checked live at scan time.
          </p>
          {deskDigits ? (
            <a
              href={`tel:+${deskDigits}`}
              className="press-sm mx-auto inline-flex max-w-full min-h-11 items-center justify-center gap-1.5 rounded-full border border-line-strong/75 bg-surface/85 px-3.5 text-xs font-semibold text-ink shadow-contact hover:bg-tint/60"
            >
              <Phone className="size-3.5 shrink-0 text-muted" aria-hidden />
              <span className="truncate tabular-nums">Office desk · {formatDialNumber(deskDigits)}</span>
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className={cn('flex flex-col', compact ? 'gap-3' : 'gap-5', className)}>
      <InteractivePass hardware={hardware} compact={compact} sweep={sweep} pendulum={pendulum} front={frontStock} back={backStock} personName={person.full_name} onFlip={onFlip} />
      {actions}
      {footer ? <footer className="flex items-center justify-center gap-1.5 text-center text-[11px] text-balance text-muted">{footer}</footer> : null}
    </div>
  );
}
