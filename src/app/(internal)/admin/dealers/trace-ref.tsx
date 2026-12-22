'use client';

import { useState, useTransition } from 'react';
import { ImageOff, Loader2, SearchCheck } from 'lucide-react';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import type { TracedAccount } from '@/lib/dealer/shared';
import { traceRefCode } from './actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

/**
 * Reads the "Ref · XXXXXX-YYYY" off a photo of a screen back to the login it was shown to and the product. The owner's search covers
 * dealer logins and every staff login (switched off or retired included); anyone else who opens it traces dealers only.
 */
export function TraceRefCode({ owner = false, open: controlled, onClose }: { owner?: boolean; /** Opened from elsewhere (the Security tools menu): no button of its own. */ open?: boolean; onClose?: () => void }) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const close = () => (onClose ? onClose() : setOwn(false));
  return (
    <>
      {controlled === undefined ? (
        <Button variant="outline" onClick={() => setOwn(true)}>
          <SearchCheck aria-hidden /> Trace reference code
        </Button>
      ) : null}
      <Sheet
        open={open}
        onClose={close}
        title="Trace reference code"
        note={
          owner
            ? 'The code after “Ref” in a photo of a staff or dealer screen (Ref · XXXXXX-YYYY, or just XXXXXX). The first 6 characters name the login, the last 4 the product.'
            : 'The code after “Ref” in a photo of a dealer’s screen. The first 6 characters name the dealer login, the last 4 the product. Older photos carry only the 6.'
        }
      >
        <TraceForm owner={owner} />
      </Sheet>
    </>
  );
}

/** A 10-digit Indian mobile gets +91; a staff number saved with a country code or spaces is dialled as written. */
function telHref(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length === 10 ? `tel:+91${digits}` : `tel:${value.trim().startsWith('+') ? '+' : ''}${digits}`;
}

function TraceForm({ owner }: { owner: boolean }) {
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
            const res = await traceRefCode(code).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
            if (res.ok) setFound(res.data);
            else setError(res.error);
          });
        }}
      >
        <Field label="Reference code">
          <Input name="ref" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={24} placeholder="8K4M2P-7QXA" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="uppercase" />
        </Field>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {owner ? 'Find login' : 'Find dealer'}
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-3">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {found && found.length === 0 ? <Alert tone="error">{owner ? 'No matching login found.' : 'No matching login found.'}</Alert> : null}
        {found?.map((a) => (
          <div key={`${a.kind}:${a.code}`} className="flex flex-col gap-4 rounded-card border border-line p-4 text-sm">
            <p className="micro text-muted">{a.kind === 'staff' ? 'Staff login' : 'Dealer login'}</p>
            {a.products ? (
              a.products.length ? (
                <ul className="flex flex-col gap-3" aria-label={a.products.length > 1 ? 'Products with this code' : 'Product'}>
                  {a.products.map((p) => (
                    <li key={p.id} className="flex items-center gap-3">
                      <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint text-muted">
                        {p.thumbUrl ? <img src={p.thumbUrl} alt="" width={64} height={64} className="size-full object-cover" /> : <ImageOff className="size-5" strokeWidth={1.5} aria-hidden />}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold break-words">{p.name}</span>
                        <span className="block text-xs break-words text-muted tabular-nums" translate="no">
                          {p.sku}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-pretty text-ink-2">
                  {owner ? 'No product matches the last 4 characters. Check them against the photo.' : 'No product in today’s catalogue matches the last 4 characters. Check them against the photo. The product may have been removed since.'}
                </p>
              )
            ) : null}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
              {(a.kind === 'staff'
                ? ([
                    ['Staff ID', a.code],
                    ['Name', a.name],
                    ['Department', a.department],
                    ['Designation', a.designation],
                    ['Role', a.role],
                    ['Organisation', a.organisation],
                    ['Mobile', a.mobile],
                    ['Status', a.status],
                  ] as const)
                : ([
                    ['Partner ID', a.code],
                    ['Name', a.name],
                    ['Firm', a.firm],
                    ['Mobile', a.mobile],
                    ['Role', a.role],
                    ['Status', a.status],
                  ] as const)
              ).map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted">{label}</dt>
                  <dd className="font-semibold break-words">
                    {label === 'Mobile' && value ? (
                      <a href={telHref(value)} className="underline underline-offset-4 tabular-nums">
                        {value}
                      </a>
                    ) : (
                      (value ?? 'None')
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}
