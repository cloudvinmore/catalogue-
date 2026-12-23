'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { FilterTrigger } from '@/components/list-tools';
import { Button } from '@/components/ui/button';
import { DateRangeField } from '@/components/ui/date-range-field';
import { Field, Select } from '@/components/ui/form';
import { SEGMENTS, SEGMENT_LABEL } from '@/lib/customer-shared';
import { HEALTH_LABEL } from '@/lib/gst/types';

type Values = { from?: string; to?: string; tag?: string; segment?: string; health?: string; salesman?: string };

/** The Filters button of the expo leads and its dialog, so the visitors themselves open the page. */
export function LeadFilterButton({ values, tags, salesmen }: { values: Values; tags: string[]; salesmen: { id: string; full_name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const formId = useId();
  const on = [values.from || values.to, values.tag, values.segment, values.health, values.salesman].filter(Boolean).length;

  function go(entries: Iterable<[string, FormDataEntryValue]>) {
    const query = new URLSearchParams();
    for (const [k, v] of entries) if (typeof v === 'string' && v.trim()) query.set(k, v.trim());
    setOpen(false);
    const qs = query.toString();
    router.replace(qs ? `/admin/leads?${qs}` : '/admin/leads', { scroll: false });
  }

  return (
    <>
      <FilterTrigger on={on} onClick={() => setOpen(true)} />
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Filter visitors"
        focusSelector={null}
        footer={
          <DialogActions>
            {on ? (
              <Button type="button" variant="ghost" onClick={() => go([])}>
                Clear filters
              </Button>
            ) : null}
            <Button type="submit" form={formId}>
              Show visitors
            </Button>
          </DialogActions>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            go(new FormData(e.currentTarget));
          }}
        >
          <DateRangeField legend="Visited between" defaultValue={{ from: values.from ?? '', to: values.to ?? '' }} />
          <Field label="Event">
            <Select name="tag" defaultValue={values.tag ?? ''}>
              <option value="">All events</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Customer type">
            <Select name="segment" defaultValue={values.segment ?? ''}>
              <option value="">All types</option>
              {SEGMENTS.map((s) => (
                <option key={s} value={s}>
                  {SEGMENT_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="GST status">
            <Select name="health" defaultValue={values.health ?? ''}>
              <option value="">Any</option>
              {(['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'] as const).map((h) => (
                <option key={h} value={h}>
                  {HEALTH_LABEL[h]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Assigned salesperson">
            <Select name="salesman" defaultValue={values.salesman ?? ''}>
              <option value="">Anyone</option>
              {salesmen.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </FloatingDialog>
    </>
  );
}
