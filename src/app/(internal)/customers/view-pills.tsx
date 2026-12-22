'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays } from 'lucide-react';
import Link from '@/components/app-link';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

const CHIP = 'press-sm hit-44 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-medium whitespace-nowrap tabular-nums';
const ON = 'border-primary bg-primary text-on-primary';
const OFF = 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink';
const FIELD = 'h-11 w-full min-w-0 rounded-field border border-field bg-surface px-3 text-sm text-ink tabular-nums focus-visible:border-primary focus-visible:outline-none';

/**
 * The one row of list filters on Customers: the quick views, then Dates, which opens From / To in a small dialog and carries the
 * chosen range while one is on. `keep` is what a new range must not drop (the search flag, the customer type, `next`).
 */
export function ViewPills({
  pills,
  current,
  range,
  days,
  keep,
  todayHref,
}: {
  pills: { id: string; label: string; href: string }[];
  current: string;
  /** The range on screen in words, or null when the view is one of the pills. */
  range: string | null;
  /** What From and To start with. */
  days: { from: string; to: string };
  keep: Record<string, string>;
  todayHref: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const formId = useId();
  useScrollFade(rail);

  // The chosen pill is brought into the rail's view (Dates sits past the edge of a phone).
  useEffect(() => {
    const el = rail.current;
    const on = el?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el || !on) return;
    const past = on.getBoundingClientRect().right - el.getBoundingClientRect().right;
    if (past > 0) el.scrollLeft += past + 16;
  }, [current, range]);

  function apply(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const query = new URLSearchParams(keep);
    for (const [k, v] of new FormData(e.currentTarget)) if (typeof v === 'string' && v) query.set(k, v);
    setOpen(false);
    const qs = query.toString();
    router.push(qs ? `/customers?${qs}` : '/customers');
  }

  return (
    <>
      <div ref={rail} role="group" aria-label="Customer list" className="scroll-fade-x -mx-4 flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar md:mx-0 md:px-0">
        {pills.map((p) => (
          <Link key={p.id} href={p.href} aria-current={current === p.id ? 'true' : undefined} className={cn(CHIP, current === p.id ? ON : OFF)}>
            {p.label}
          </Link>
        ))}
        <button type="button" aria-haspopup="dialog" aria-current={range ? 'true' : undefined} onClick={() => setOpen(true)} className={cn(CHIP, range ? ON : OFF)}>
          <CalendarDays className="size-4" aria-hidden />
          {range ?? 'Dates'}
        </button>
      </div>

      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Visit dates"
        size="sm"
        focusSelector={null}
        footer={
          <DialogActions>
            {range ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  router.push(todayHref);
                }}
              >
                Reset to today
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            )}
            <Button type="submit" form={formId}>
              Show customers
            </Button>
          </DialogActions>
        }
      >
        <form id={formId} key={`${days.from}:${days.to}`} onSubmit={apply} className="grid grid-cols-2 gap-3">
          {(['from', 'to'] as const).map((side) => (
            <label key={side} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">
              {side === 'from' ? 'From' : 'To'}
              <input type="date" name={side} defaultValue={days[side]} className={FIELD} />
            </label>
          ))}
        </form>
      </FloatingDialog>
    </>
  );
}
