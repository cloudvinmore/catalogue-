'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { FilterTrigger } from '@/components/list-tools';
import { RadioPills } from '@/components/ui/radio-pills';
import { Button } from '@/components/ui/button';
import { DateRangeField } from '@/components/ui/date-range-field';
import { Input } from '@/components/ui/form';
import { CUSTOMER_TYPES, CUSTOMER_TYPE_LABEL } from '@/lib/customer-shared';

export type CustomerFilterValues = { type: string; gst: string; details: string; added: string; town: string; from: string; to: string };

/** The Filters button of the customer list and its dialog. `keep` is what applying must not drop. */
export function CustomerFilterButton({ values, keep }: { values: CustomerFilterValues; keep: Record<string, string> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(values.type);
  const formId = useId();
  const on = [values.type, values.gst, values.details, values.added, values.town, values.from || values.to].filter(Boolean).length;

  function go(entries: Iterable<[string, FormDataEntryValue]>) {
    const query = new URLSearchParams(keep);
    for (const [k, v] of entries) if (typeof v === 'string' && v.trim()) query.set(k, v.trim());
    setOpen(false);
    const qs = query.toString();
    router.replace(qs ? `/customers?${qs}` : '/customers', { scroll: false });
  }

  return (
    <>
      <FilterTrigger on={on} onClick={() => setOpen(true)} />
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Filter customers"
        mobileFullScreen
        focusSelector={null}
        footer={
          <DialogActions>
            {on ? (
              <Button type="button" variant="ghost" onClick={() => go([])}>
                Clear filters
              </Button>
            ) : null}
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
          <RadioPills name="type" legend="Customer type" value={values.type} onChange={setType} options={[{ value: '', label: 'All' }, ...CUSTOMER_TYPES.map((t) => ({ value: t, label: CUSTOMER_TYPE_LABEL[t] }))]} />
          {/* A retail buyer has no GST number to add. */}
          {type === 'retail' ? null : (
            <RadioPills
              name="gst"
              legend="GST number"
              value={values.gst}
              options={[
                { value: '', label: 'Any' },
                { value: 'added', label: 'Added' },
                { value: 'missing', label: 'Missing' },
              ]}
            />
          )}
          <RadioPills
            name="details"
            legend="Contact details"
            value={values.details}
            options={[
              { value: '', label: 'Any' },
              { value: 'complete', label: 'Complete' },
              { value: 'missing', label: 'To complete' },
            ]}
          />
          <RadioPills
            name="added"
            legend="Added"
            value={values.added}
            options={[
              { value: '', label: 'Any time' },
              { value: 'today', label: 'Today' },
              { value: 'week', label: 'This week' },
              { value: 'month', label: 'This month' },
            ]}
          />
          <DateRangeField legend="Visited between" defaultValue={{ from: values.from, to: values.to }} />
          <label className="flex flex-col gap-2 text-sm font-semibold text-ink">
            Town or district
            <Input name="town" defaultValue={values.town} maxLength={40} autoComplete="off" placeholder="For example, Kottayam" className="h-12 text-base font-normal" />
          </label>
        </form>
      </FloatingDialog>
    </>
  );
}
