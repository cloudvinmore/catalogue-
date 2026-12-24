import { ChevronDown } from 'lucide-react';
import { DoorFrame } from '@/components/door-frame';
import { cn } from '@/lib/utils';

/** Every quiet link on a door. */
export const DOOR_LINK = 'inline-flex min-h-11 items-center text-center text-sm font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-current';

/** The door's one card. */
export function DoorCard({ children, className, soft = false }: { children: React.ReactNode; className?: string; /** The partner's doors: a lighter lift. */ soft?: boolean }) {
  return (
    <div className={cn('door-in w-full rounded-gallery border border-line/70 bg-surface p-6 sm:p-7', soft ? 'shadow-contact' : 'shadow-float', className)} style={{ '--d': '160ms' } as React.CSSProperties}>
      {children}
    </div>
  );
}

/**
 * One house, four doors (staff, Operations, owner, partner): the same mark, card width and distance from the top, so only the line
 * under INDFURN tells them apart. The distance is fixed, not centred: a taller card grows downwards and nothing moves between steps.
 */
export function SignInDoor({
  title,
  titleAs: Title = 'h1',
  note,
  tone,
  wide = false,
  notice,
  children,
  below,
}: {
  title: string;
  /** 'p' when the card itself holds the page's heading. */
  titleAs?: 'h1' | 'p';
  note?: string;
  /** The owner's door keeps its brass frame. */
  tone?: 'brass';
  /** Room for the partner agreement. */
  wide?: boolean;
  /** Why the person is here again, above the card. */
  notice?: React.ReactNode;
  children: React.ReactNode;
  /** Help and the way to another door, under the card. */
  below?: React.ReactNode;
}) {
  return (
    <main className="relative flex min-h-dvh flex-col bg-paper">
      <DoorFrame tone={tone} />
      <div className={cn('relative mx-auto flex w-full flex-1 flex-col px-5 pt-[max(2.5rem,9dvh)] pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-[max(4rem,15dvh)] md:pb-14', wide ? 'max-w-[37rem]' : 'max-w-[26rem]')}>
        <header className="mb-5 flex min-h-[100px] flex-col items-center gap-3 text-center md:mb-6 md:min-h-[106px]">
          <p className="font-wordmark pl-[0.2em] text-[32px] leading-none md:text-[38px]" translate="no">
            INDFURN
          </p>
          <Title className="font-display text-2xl leading-tight text-ink-2">{title}</Title>
          {note ? <p className="-mt-1.5 text-sm text-muted">{note}</p> : null}
        </header>
        {notice}
        {children}
        {below ? <div className="mt-4 flex flex-col items-center gap-1">{below}</div> : null}
      </div>
    </main>
  );
}

/** "Need help signing in?": closed until asked for, so the door shows one job. */
export function DoorHelp({ label = 'Need help signing in?', children }: { label?: string; children: React.ReactNode }) {
  return (
    <details className="group w-full">
      <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-field px-3 text-sm font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-4 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <ul className="mt-1 mb-2 flex flex-col gap-2 rounded-card border border-line bg-surface px-5 py-4 text-sm text-pretty text-ink-2">{children}</ul>
    </details>
  );
}
