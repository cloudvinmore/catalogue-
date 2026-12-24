import { canCode128, code128Widths } from '@/lib/qr/code128';
import type { Entity } from '@/lib/entities';
import { cn } from '@/lib/utils';

/*
 * The pieces of the staff pass (the credential on /id/<token>, /I/<TOKEN> and the /account preview): the real company logo,
 * the Code 128 barcode, the photorealistic lanyard clasp, the clear PVC holder, the greyed silhouette and the REVOKED stamp.
 * No font file, no client code, no link, so the public card can never name or open the app. Presentational only; `Credential`,
 * `InteractivePass` and `RevokedCredential` put them together.
 */

/** A Code 128 barcode of the Staff ID: one SVG path, deterministic, in the surrounding text colour. Draws nothing for text it cannot hold. */
export function StaffBarcode({ code, className }: { code: string; className?: string }) {
  if (!canCode128(code)) return null;
  const widths = code128Widths(code);
  let x = 0;
  let d = '';
  widths.forEach((w, i) => {
    if (i % 2 === 0) d += `M${x} 0h${w}v1h-${w}z`;
    x += w;
  });
  return (
    <svg role="img" aria-label={`Barcode of Staff ID ${code}`} viewBox={`0 0 ${x} 1`} preserveAspectRatio="none" shapeRendering="crispEdges" className={cn('block', className)}>
      <path d={d} fill="currentColor" />
    </svg>
  );
}

/**
 * The photorealistic lanyard: a warm-tan woven strap with a brushed steel swivel and lobster clasp that clips straight into
 * the clear PVC holder's oval punch slot below.
 */
export function PassLanyard({ muted = false, className }: { muted?: boolean; className?: string }) {
  return (
    <div aria-hidden className={cn('pointer-events-none relative z-20 mx-auto -mt-4 -mb-[2.15rem] w-[5rem]', className)}>
      <img
        src="/id-card/lanyard-clip.webp"
        alt=""
        width={315}
        height={719}
        draggable={false}
        fetchPriority="high"
        className={cn('pass-lanyard-shadow block h-auto w-full select-none', muted && 'opacity-85 saturate-[0.55] brightness-[0.94]')}
      />
    </div>
  );
}

/**
 * The clear PVC badge sleeve itself (without lanyard hardware above), used inside both `PassFrame` and the 3D-flipping
 * front/back faces of `InteractivePass`.
 */
export function PassSleeve({
  children,
  hardware = 'lanyard',
  compact = false,
  muted = false,
  sweep = false,
  className,
  innerClassName,
}: {
  children: React.ReactNode;
  hardware?: 'lanyard' | 'slot';
  /** Tighter slot top for the `/account` phone modal so the barcode and flip button fit above the fold. */
  compact?: boolean;
  muted?: boolean;
  sweep?: boolean;
  className?: string;
  innerClassName?: string;
}) {
  if (hardware === 'slot') {
    return (
      <div className={cn('pass-sleeve shadow-pass relative isolate flex flex-col overflow-hidden rounded-panel', className)}>
        <div aria-hidden className={cn('relative shrink-0', compact ? 'h-9' : 'h-11')}>
          <span className={cn('pass-eyelet absolute left-[14%] rounded-full', compact ? 'top-[10px] size-4' : 'top-[13px] size-[18px]')} />
          <span className={cn('pass-eyelet absolute right-[14%] rounded-full', compact ? 'top-[10px] size-4' : 'top-[13px] size-[18px]')} />
          <span className={cn('pass-hole absolute left-1/2 -translate-x-1/2 rounded-full', compact ? 'top-[12px] h-3 w-14' : 'top-[15px] h-3.5 w-16')} />
          <span className="absolute inset-x-0 bottom-[3px] h-px bg-ink/12 shadow-[0_1px_0_rgb(255_255_255/0.85)]" />
          <span className="absolute inset-x-0 bottom-0 h-px bg-ink/8" />
        </div>
        <div className={cn('flex flex-1 flex-col px-2.5', compact ? 'pb-2.5' : 'pb-3', innerClassName)}>{children}</div>
        <span aria-hidden className="pass-glare" />
        {sweep ? <span aria-hidden className="credential-sweep" /> : null}
      </div>
    );
  }

  return (
    <div className={cn('relative isolate flex flex-col', className)}>
      <img
        src="/id-card/pvc-sleeve-top.webp"
        alt=""
        width={720}
        height={170}
        aria-hidden
        draggable={false}
        fetchPriority="high"
        className={cn('pass-pvc-shadow pointer-events-none relative z-[1] block h-auto w-full shrink-0 select-none', muted && 'opacity-90')}
      />
      <div className={cn('pass-sleeve shadow-pass relative -mt-px flex flex-1 flex-col overflow-hidden rounded-b-panel border-t-0 px-2.5 pt-2.5 pb-3', innerClassName)}>
        {children}
        <span aria-hidden className="pass-glare" />
        {sweep ? <span aria-hidden className="credential-sweep" /> : null}
      </div>
    </div>
  );
}

/**
 * The clear holder. `hardware="lanyard"` hangs it from the photorealistic clasp and PVC header strip above; `"slot"` is the
 * compact top for the /account preview (the punched slot and eyelets only). `children` is the printed card.
 */
export function PassFrame({
  children,
  hardware = 'lanyard',
  muted = false,
  sweep = false,
}: {
  children: React.ReactNode;
  hardware?: 'lanyard' | 'slot';
  muted?: boolean;
  sweep?: boolean;
}) {
  if (hardware === 'slot') {
    return (
      <div className="relative">
        <PassSleeve hardware="slot" muted={muted} sweep={sweep}>
          {children}
        </PassSleeve>
      </div>
    );
  }

  return (
    <div className="relative">
      <PassLanyard muted={muted} />
      <PassSleeve hardware="lanyard" muted={muted} sweep={sweep}>
        {children}
      </PassSleeve>
    </div>
  );
}

/** The card's masthead: the real company logo (and Cinzel wordmark for INDFURN), then the dotted rule with "Official pass" and the Staff ID. */
export function PassHeader({ entity, code, label = 'Official pass', muted = false, compact = false }: { entity: Entity; code: string | null; label?: string; muted?: boolean; compact?: boolean }) {
  const vinmore = entity.idPrefix === 'VN';
  return (
    <header className={cn('flex flex-col', compact ? 'gap-1.5' : 'gap-2')}>
      <div className={cn('flex items-center gap-2.5', compact ? 'min-h-9' : 'min-h-11')}>
        {vinmore ? (
          <img
            src="/id-card/logo-vinmore.png"
            alt={entity.label}
            width={828}
            height={366}
            draggable={false}
            className={cn('pointer-events-none w-auto shrink-0 object-contain mix-blend-multiply select-none', compact ? 'h-9' : 'h-11', muted && 'opacity-60 grayscale')}
          />
        ) : (
          <>
            <img
              src="/id-card/logo-indfurn.png"
              alt=""
              width={279}
              height={275}
              draggable={false}
              className={cn('pointer-events-none shrink-0 object-contain mix-blend-multiply select-none', compact ? 'size-9' : 'size-11', muted && 'opacity-60 grayscale')}
            />
            <p translate="no" className={cn('font-wordmark inline-flex items-center gap-1.5 pl-px leading-none text-ink', compact ? 'text-[17px]' : 'text-[19px]')}>
              {entity.masthead}
              <span aria-hidden className="size-1.5 bg-gold" />
            </p>
          </>
        )}
      </div>
      <div className={cn('flex items-baseline justify-between gap-3 border-t border-dotted border-ink/40', compact ? 'pt-1.5' : 'pt-2')}>
        <p className="micro text-ink-2">{label}</p>
        {code ? (
          <p translate="no" className="text-[12px] leading-none font-semibold tracking-[0.02em] text-ink tabular-nums">
            ID: {code}
          </p>
        ) : null}
      </div>
    </header>
  );
}

/** A neutral head-and-shoulders on a stone ground, for a pass with no person on it (the withdrawn pass shows no photo, ever). */
export function PassSilhouette() {
  return (
    <svg viewBox="0 0 100 125" aria-hidden className="absolute inset-0 block size-full bg-tint">
      <rect width="100" height="125" className="fill-tint" />
      <circle cx="50" cy="50" r="19" className="fill-line-strong" />
      <path d="M12 125C12 94 28 82 50 82S88 94 88 125Z" className="fill-line-strong" />
    </svg>
  );
}

/**
 * Over the withdrawn pass's portrait frame: a crossed-out mark and a rubber stamp, tilted. Inked with --danger, slightly uneven
 * (an SVG turbulence filter), decorative only: the status line beside it says it in words. Animates with a crisp stamp slam
 * when motion is allowed; renders statically at -17deg under prefers-reduced-motion.
 */
export function RevokedMark() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[1] grid place-items-center">
      <svg width="0" height="0" className="absolute">
        <filter id="pass-ink" x="-6%" y="-6%" width="112%" height="112%">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.8" xChannelSelector="R" yChannelSelector="G" result="rough" />
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  5 0 0 0 -1.35" result="speck" />
          <feComposite in="rough" in2="speck" operator="in" />
        </filter>
      </svg>
      <svg viewBox="0 0 100 100" className="absolute inset-[6%] size-[88%] text-danger" style={{ filter: 'url(#pass-ink)' }}>
        <path d="M16 16L84 84M84 16L16 84" stroke="currentColor" strokeWidth="9" strokeLinecap="round" opacity="0.88" />
      </svg>
      <span className="revoked-stamp relative border-[3px] border-danger bg-surface/55 p-[3px] text-danger mix-blend-multiply" style={{ filter: 'url(#pass-ink)' }}>
        <span className="block border-[1.5px] border-danger px-3 py-1 text-[24px] leading-none font-bold tracking-[0.14em]">REVOKED</span>
      </span>
    </div>
  );
}
