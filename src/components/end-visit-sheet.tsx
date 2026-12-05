'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { endCustomerSessionWithFollowup } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { addDaysIst, todayIstDate } from '@/lib/followups-shared';
import { cn } from '@/lib/utils';

type Preset = '1' | '3' | '7' | 'custom';

/**
 * Confirmation sheet shown when ending a customer visit: schedule a 1-tap follow-up right as the customer leaves,
 * or end without a reminder in one tap.
 */
export function EndVisitSheet({
  open,
  onClose,
  customerName,
}: {
  open: boolean;
  onClose: () => void;
  customerName?: string | null;
}) {
  const router = useRouter();
  const [preset, setPreset] = useState<Preset>('1');
  const [customDate, setCustomDate] = useState(() => addDaysIst(1));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dueDate = preset === 'custom' ? customDate : addDaysIst(Number(preset));

  function endWithFollowup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await endCustomerSessionWithFollowup({ dueDate, note });
      if (!res.ok) return setError(res.error);
      setNote('');
      onClose();
      showFlash('Follow-up scheduled & visit ended');
      router.refresh();
    });
  }

  function endOnly() {
    setError(null);
    start(async () => {
      const res = await endCustomerSessionWithFollowup();
      if (!res.ok) return setError(res.error);
      setNote('');
      onClose();
      router.refresh();
    });
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      focusField={false}
      title="End customer visit"
      note={customerName ? `Optionally schedule a follow-up for ${customerName} before closing.` : 'Optionally schedule a follow-up reminder before closing this visit.'}
    >
      <form onSubmit={endWithFollowup} className="flex flex-col gap-3.5">
        <div>
          <p className="micro mb-2 text-muted">Schedule Follow-up</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Follow-up date">
            {(
              [
                { key: '1', label: 'Tomorrow' },
                { key: '3', label: 'In 3 days' },
                { key: '7', label: 'In 7 days' },
                { key: 'custom', label: 'Custom date' },
              ] as const
            ).map((o) => (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={preset === o.key}
                onClick={() => {
                  setPreset(o.key);
                  setError(null);
                }}
                className={cn(
                  'press-sm inline-flex h-10 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors',
                  preset === o.key
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-line bg-paper text-ink-2 hover:border-line-strong hover:text-ink',
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {preset === 'custom' ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="end-visit-followup-date" className="micro text-muted">
              Due date
            </label>
            <Input
              id="end-visit-followup-date"
              type="date"
              value={customDate}
              min={todayIstDate()}
              onChange={(e) => setCustomDate(e.target.value)}
              required
            />
          </div>
        ) : null}

        <Input
          type="text"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note (e.g. Call with fabric quote)"
          aria-label="Follow-up note"
        />

        {error ? <Alert tone="error">{error}</Alert> : null}

        <div className="flex flex-col gap-2 pt-1">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />}
            Schedule Follow-up &amp; End visit
          </Button>
          <Button type="button" variant="outline" onClick={endOnly} disabled={pending} className="hover:border-danger hover:text-danger">
            End without follow-up
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
