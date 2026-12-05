/**
 * The page around a card: the soft alabaster-and-brass backdrop (CSS only) behind a narrow column. `mark` puts the wordmark above
 * it (notices); the live credential carries its own. Never links anywhere: this page must not name or open the app.
 */
export function CardShell({ children, mark = true }: { children: React.ReactNode; mark?: boolean }) {
  return (
    <main className="relative isolate mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-5 px-4 py-10 sm:px-5">
      <div aria-hidden className="credential-backdrop pointer-events-none fixed inset-0 -z-10" />
      {mark ? (
        <p translate="no" className="font-wordmark pl-[0.2em] text-center text-[26px] leading-none text-ink">
          INDFURN
        </p>
      ) : null}
      {children}
    </main>
  );
}
