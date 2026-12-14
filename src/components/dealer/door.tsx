import { DoorFrame } from '@/components/door-frame';
import { cn } from '@/lib/utils';

/** The door's one card, for screens that lay out what surrounds it themselves (`DealerDoor bare`). */
export function DoorCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('door-in rounded-gallery border border-line/70 bg-surface p-6 shadow-float sm:p-8', className)} style={{ '--d': '200ms' } as React.CSSProperties}>
      {children}
    </div>
  );
}

/**
 * The dealer door: the same mat and wordmark as the staff door, and nothing that names or links the staff app. Nothing sits
 * under the card but what that screen itself needs (`footer`).
 */
export function DealerDoor({
  children,
  footer,
  eyebrow = 'Partner portal',
  wide = false,
  bare = false,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** The caption under the wordmark. */
  eyebrow?: string;
  /** Room for the agreement on the activation screen. */
  wide?: boolean;
  /** The screen draws its own card. */
  bare?: boolean;
}) {
  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame />
      <div className={cn('relative mx-auto flex w-full flex-1 flex-col justify-center px-6 py-10', wide ? 'max-w-[37rem]' : 'max-w-[27rem]')}>
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <p className="door-in font-wordmark pl-[0.2em] text-[26px] leading-none md:text-[30px]" translate="no">
            INDFURN
          </p>
          <p className="door-in micro text-muted" style={{ '--d': '120ms' } as React.CSSProperties}>
            {eyebrow}
          </p>
        </div>
        {bare ? children : <DoorCard>{children}</DoorCard>}
        {footer}
      </div>
    </main>
  );
}
