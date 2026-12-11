import { DoorFrame } from '@/components/door-frame';
import { InstallAppButton } from '@/components/install-app-button';
import { cn } from '@/lib/utils';

/** The dealer door: the same mat and wordmark as the staff door, and nothing that names or links the staff app. */
export function DealerDoor({ children, footer, wide = false }: { children: React.ReactNode; footer?: React.ReactNode; /** Room for the agreement on the activation screen. */ wide?: boolean }) {
  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className={cn('relative mx-auto flex w-full flex-1 flex-col justify-center py-14', wide ? 'max-w-[36rem] px-4 sm:px-6' : 'max-w-[25rem] px-6')}>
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
