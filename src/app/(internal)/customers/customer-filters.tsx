'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { RadioPills } from '@/components/ui/radio-pills';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

export type CustomerFilterValues = { segment: string; gst: string; profile: string; town: string; from: string; to: string };

/** The Filters button of the customer list, with how many are on, and its dialog. `keep` is what applying must not drop. */
export function CustomerFilterButton({ values, keep, types }: { values: CustomerFilterValues; keep: Record<string, string>; types: { value: string; label: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const formId = useId();
  const on = [values.segment, values.gst, values.profile, values.town, values.from || values.to].filter(Boolean).length;

  function go(entries: Iterable<[string, FormDataEntryValue]>) {
    const query = new URLSearchParams(keep);
    for (const [k, v] of entries) if (typeof v === 'string' && v.trim()) query.set(k, v.trim());
    setOpen(false);
    const qs = query.toString();
    router.push(qs ? `/customers?${qs}` : '/customers');
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          'press-sm inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors',
          on ? 'border-primary bg-surface text-ink' : 'border-line-strong bg-surface text-ink hover:bg-tint',
        )}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        Filters{on ? <span className="tabular-nums">({on})</span> : null}
      </button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Filter customers"
        mobileFullScreen
        focusSelector={null}
        footer={
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => go([])} disabled={!on}>
              Clear filters
            </Button>
            <Button type="submit" form={formId}>
              Show customers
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
          <RadioPills name="segment" legend="Customer type" value={values.segment} options={[{ value: '', label: 'All types' }, ...types]} />
          <RadioPills
            name="gst"
            legend="GST registration"
            value={values.gst}
            options={[
              { value: '', label: 'Any' },
              { value: 'registered', label: 'Registered' },
              { value: 'unregistered', label: 'Unregistered' },
            ]}
          />
          <RadioPills
            name="profile"
            legend="Profile status"
            value={values.profile}
            options={[
              { value: '', label: 'Any' },
              { value: 'complete', label: 'Complete' },
              { value: 'incomplete', label: 'Incomplete' },
            ]}
          />
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink">
            Town or district
            <Input name="town" defaultValue={values.town} maxLength={40} autoComplete="off" placeholder="For example, Kottayam" className="h-12 text-base font-normal" />
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-semibold text-ink">Date range</legend>
            <div className="grid grid-cols-2 gap-3">
              {(['from', 'to'] as const).map((side) => (
                <label key={side} className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-ink-2">
                  {side === 'from' ? 'From' : 'To'}
                  <Input type="date" name={side} defaultValue={values[side]} className="h-12 min-w-0 px-3 text-base font-normal tabular-nums" />
                </label>
              ))}
            </div>
            <p className="text-[13px] text-muted">Customers who visited between these dates.</p>
          </fieldset>
        </form>
      </FloatingDialog>
    </>
  );
}
