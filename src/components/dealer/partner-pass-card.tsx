import { monogram } from '@/lib/qr/monogram';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import type { Brand } from '@/lib/types';

export type PartnerPassCardProps = {
  firm: string;
  dealerCode: string;
  personName: string;
  isStaff: boolean;
  /** Team login photo (shown first for dealer_staff when set). */
  photoUrl: string | null;
  /** Firm logo (whole on white). */
  logoUrl: string | null;
  visibleBrands: readonly Brand[];
};

/**
 * Matching medium-size horizontal Partner Pass Card shown at the top of `/dealer/account`.
 * Pure read-only branding from the dealer's own context (never exposes pricing or internal staff data).
 */
export function PartnerPassCard({ firm, dealerCode, personName, isStaff, photoUrl, logoUrl, visibleBrands }: PartnerPassCardProps) {
  const brands = DEALER_BRANDS.filter((b) => visibleBrands.includes(b.value));
  const showPhoto = isStaff && Boolean(photoUrl);

  return (
    <section
      aria-label="Partner pass card"
      className="relative flex min-h-[142px] w-full max-w-md items-center gap-3.5 overflow-hidden rounded-gallery border border-line bg-surface bg-linear-to-br from-surface via-surface to-gold-soft/25 py-4 pr-4 pl-5 shadow-contact sm:gap-4 sm:py-5 sm:pr-5 sm:pl-6"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-linear-to-b from-gold via-accent to-gold-ink" />

      <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-surface shadow-sm ring-1 ring-line-strong/40 sm:size-[72px]">
        {showPhoto ? (
          <img src={photoUrl!} alt={`Photo of ${personName}`} draggable={false} className="size-full object-cover object-[50%_20%]" />
        ) : logoUrl ? (
          <img src={logoUrl} alt={`${firm} logo`} draggable={false} className="size-full object-contain p-1.5" />
        ) : (
          <span aria-hidden className="font-display text-xl font-semibold text-muted sm:text-2xl">
            {monogram(firm)}
          </span>
        )}
      </span>

      <div className="flex min-w-0 flex-1 flex-col">
        <p translate="no" className="micro inline-flex items-center gap-1.5 text-gold-ink">
          INDFURN PARTNER
          <span aria-hidden className="size-1 rounded-full bg-gold" />
        </p>
        <h2 translate="no" className="mt-1 line-clamp-2 font-display text-lg leading-[1.15] font-bold text-ink sm:text-[21px]">
          {firm}
        </h2>
        <p className="mt-0.5 truncate text-[13px] font-medium text-ink-2">{isStaff ? `${personName} · Team` : personName}</p>
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-medium text-muted">
          <span translate="no" className="font-mono font-semibold tracking-tight text-ink-2 tabular-nums">
            {dealerCode}
          </span>
          <span aria-hidden>·</span>
          <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-ok">
            <span aria-hidden className="size-1.5 rounded-full bg-ok" />
            Active
          </span>
        </p>
        {brands.length ? (
          <ul aria-label="Allowed brands" className="mt-2.5 flex flex-wrap gap-1.5">
            {brands.map((b) => (
              <li key={b.value} translate="no" className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] leading-tight font-semibold text-ink-2">
                {b.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
