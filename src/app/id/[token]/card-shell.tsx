/**
 * The page around a card: the lit alabaster backdrop (CSS only) behind a phone-width column, so on a 375px phone the pass is the
 * whole screen and on a larger one it stays a pass held in the middle. `tone="revoked"` swaps the whole page to deep crimson for a
 * withdrawn card. `mark` puts the wordmark above it (notices); the live pass carries its own. Never links anywhere: this page
 * must not name or open the app.
 */
export function CardShell({ children, mark = true, tone = 'live' }: { children: React.ReactNode; mark?: boolean; tone?: 'live' | 'revoked' }) {
  return (
    <main className="relative isolate mx-auto flex min-h-dvh w-full max-w-[23.5rem] flex-col justify-center gap-5 px-4 py-6 sm:py-10">
      <div aria-hidden className={tone === 'revoked' ? 'credential-backdrop-revoked pointer-events-none fixed inset-0 -z-10' : 'credential-backdrop pointer-events-none fixed inset-0 -z-10'} />
      {mark ? (
        <p translate="no" className="font-wordmark pl-[0.2em] text-center text-[26px] leading-none text-ink">
          INDFURN
        </p>
      ) : null}
      {children}
    </main>
  );
}
