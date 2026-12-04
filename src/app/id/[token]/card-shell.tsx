/** The page around a card. `mark` puts the wordmark above it (notices); the live credential carries its own. */
export function CardShell({ children, mark = true }: { children: React.ReactNode; mark?: boolean }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-5 px-4 py-10 sm:px-5">
      {mark ? (
        <p translate="no" className="wordmark pl-[0.32em] text-center text-[28px] leading-none text-ink">
          INDFURN
        </p>
      ) : null}
      {children}
    </main>
  );
}
