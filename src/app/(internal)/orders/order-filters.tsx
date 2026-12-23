'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { FilterTrigger } from '@/components/list-tools';
import { Button } from '@/components/ui/button';
import { DateRangeField } from '@/components/ui/date-range-field';

/** The Filters button of the quotation list and its dialog: when a document was last updated (its kind is chosen in the row of pills). */
export function OrderFilterButton({ values, keep }: { values: { from: string; to: string }; /** What applying must not drop. */ keep: Record<string, string> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const formId = useId();
  const on = values.from || values.to ? 1 : 0;

  function go(entries: Iterable<[string, FormDataEntryValue]>) {
    const query = new URLSearchParams(keep);
    for (const [k, v] of entries) if (typeof v === 'string' && v.trim()) query.set(k, v.trim());
    setOpen(false);
    const qs = query.toString();
    router.replace(qs ? `/orders?${qs}` : '/orders', { scroll: false });
  }

  return (
    <>
      <FilterTrigger on={on} onClick={() => setOpen(true)} />
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Filter quotations"
        focusSelector={null}
        footer={
          <DialogActions>
            {on ? (
              <Button type="button" variant="ghost" onClick={() => go([])}>
                Clear filters
              </Button>
            ) : null}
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
        >
          <DateRangeField legend="Last updated" defaultValue={values} />
        </form>
      </FloatingDialog>
    </>
  );
}
