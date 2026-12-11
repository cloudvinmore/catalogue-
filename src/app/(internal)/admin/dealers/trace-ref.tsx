'use client';

import { useState, useTransition } from 'react';
import { Loader2, SearchCheck } from 'lucide-react';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import type { TracedAccount } from '@/lib/dealer/shared';
import { traceDealerRefCode } from './actions';

/** Reads the "Ref · XXXXXX" off a photo of a dealer's screen back to the login it was shown to. */
export function TraceRefCode() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <SearchCheck aria-hidden /> Trace ref code
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Trace ref code" note="The 6-character code beside a price in a photo or on a lookbook.">
        <TraceForm />
      </Sheet>
    </>
  );
}

function TraceForm() {
  const [code, setCode] = useState('');
  const [found, setFound] = useState<TracedAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          setFound(null);
          start(async () => {
            const res = await traceDealerRefCode(code).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
            if (res.ok) setFound(res.data);
            else setError(res.error);
          });
        }}
      >
        <Field label="Ref code">
          <Input name="ref" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="uppercase" />
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Find dealer
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-3">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {found && found.length === 0 ? <Alert tone="error">No matching dealer code found.</Alert> : null}
        {found?.map((a) => (
          <dl key={a.code} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-card border border-line p-4 text-sm">
            {(
              [
                ['Dealer ID', a.code],
                ['Name', a.name],
                ['Firm', a.firm],
                ['Mobile', a.mobile],
                ['Role', a.role],
                ['Status', a.status],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="font-semibold break-words">
                  {label === 'Mobile' && value ? (
                    <a href={`tel:+91${value}`} className="underline underline-offset-4 tabular-nums">
                      {value}
                    </a>
                  ) : (
                    (value ?? 'None')
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
    </div>
  );
}
