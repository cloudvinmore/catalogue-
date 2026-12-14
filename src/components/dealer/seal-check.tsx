/** The onboarding seal: a brass ring and tick that draw themselves once (`.seal` in globals.css). Decorative. */
export function SealCheck() {
  return (
    <svg viewBox="0 0 72 72" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="seal mx-auto size-[72px] shrink-0 text-gold">
      <circle cx="36" cy="36" r="33" stroke="currentColor" strokeWidth="1" opacity="0.3" />
      <circle cx="36" cy="36" r="33" stroke="currentColor" strokeWidth="2" pathLength="1" className="seal-ring" transform="rotate(-90 36 36)" />
      <path d="M23 37.5 32 46 50 28" stroke="var(--gold-ink)" strokeWidth="2.5" pathLength="1" className="seal-tick" />
    </svg>
  );
}
