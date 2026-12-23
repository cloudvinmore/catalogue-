'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { RadioPills } from '@/components/ui/radio-pills';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

/** The Filters button of the quotation list and its dialog: status (cancelled documents live here) and when it was last updated. */
export function OrderFilterButton({ values, keep, statuses, className }: { values: { group: string; from: string; to: string }; keep: Record<string, string>; statuses: { value: string; label: string }[]; className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const formId = useId();
  const on = (values.from || values.to ? 1 : 0) + (values.group === 'cancelled' || values.group === 'expiring' ? 1 : 0);

  function go(entries: Iterable<[string, FormDataEntryValue]>) {
    const query = new URLSearchParams(keep);
    for (const [k, v] of entries) if (typeof v === 'string' && v.trim()) query.set(k, v.trim());
    setOpen(false);
    const qs = query.toString();
    router.push(qs ? `/orders?${qs}` : '/orders');
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn('press-sm inline-flex h-11 items-center justify-center gap-1.5 rounded-full border bg-surface px-4 text-sm font-medium whitespace-nowrap text-ink transition-colors hover:bg-tint', on ? 'border-primary' : 'border-line-strong', className)}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        Filters{on ? <span className="tabular-nums">({on})</span> : null}
      </button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Filter quotations"
        focusSelector={null}
        footer={
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => go([])} disabled={!on && !values.group}>
              Clear filters
            </Button>
            <Button type="submit" form={formId}>
              Show quotations
            </Button>
          </DialogActions>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            go(new FormData(e.currentTarget));
          }}
          className="flex flex-col gap-6"
        >
          <RadioPills name="status" legend="Status" value={values.group} options={[{ value: '', label: 'All' }, ...statuses]} />
          <fieldset>
            <legend className="mb-2.5 text-sm font-semibold text-ink">Date range</legend>
            <div className="grid grid-cols-2 gap-3">
              {(['from', 'to'] as const).map((side) => (
                <label key={side} className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-ink-2">
                  {side === 'from' ? 'From' : 'To'}
                  <Input type="date" name={side} defaultValue={values[side]} className="h-12 min-w-0 px-3 text-base font-normal tabular-nums" />
                </label>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-muted">By the date each document was last updated.</p>
          </fieldset>
        </form>
      </FloatingDialog>
    </>
  );
}
