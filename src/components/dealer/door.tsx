import { DoorFrame } from '@/components/door-frame';
import { InstallAppButton } from '@/components/install-app-button';
import { DEALER_TERMS } from '@/lib/dealer/shared';

/** The dealer door: the same mat and wordmark as the staff door, and nothing that names or links the staff app. */
export function DealerDoor({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className="relative mx-auto flex w-full max-w-[25rem] flex-1 flex-col justify-center px-6 py-14">
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <h1 className="door-in font-wordmark pl-[0.2em] text-[34px] leading-none md:text-[40px]">INDFURN</h1>
          <p className="door-in micro text-muted" style={{ '--d': '120ms' } as React.CSSProperties}>
            Dealer catalogue
          </p>
        </div>
        <div className="door-in rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-7" style={{ '--d': '200ms' } as React.CSSProperties}>
          {children}
        </div>
        {footer}
      </div>
      <div className="relative flex flex-col items-center gap-4 px-6 pb-8">
        <InstallAppButton />
        <p className="text-center text-xs text-muted">For registered INDFURN dealers only.</p>
      </div>
    </main>
  );
}

export function TermsList() {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-pretty text-ink-2">
      {DEALER_TERMS.map((term) => (
        <li key={term}>{term}</li>
      ))}
    </ul>
  );
}
