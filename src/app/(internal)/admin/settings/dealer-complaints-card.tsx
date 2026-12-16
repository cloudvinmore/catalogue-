'use client';

import { useState, useTransition } from 'react';
import { SearchField } from '@/components/search-field';
import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { saveDealerComplaintsGate } from './actions';

export type PilotFirm = { id: string; firm: string; code: string };
type Gate = { enabled: boolean; pilotIds: string[] };

/**
 * Owner only: whether dealers see and can register complaints (044), for every firm or only for the pilot firms ticked
 * here. The database reads this on every new complaint.
 */
export function DealerComplaintsCard({ initial, firms }: { initial: Gate; firms: PilotFirm[] | null }) {
  const [gate, setGate] = useState(initial);
  const [query, setQuery] = useState('');
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const change = (next: Gate, done: string) => {
    if (pending) return;
    const before = gate;
    setGate(next);
    setMsg(null);
    start(async () => {
      const res = await saveDealerComplaintsGate(next).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) setGate(before);
      setMsg(res.ok ? { ok: true, text: done } : { ok: false, text: res.error });
    });
  };

  const togglePilot = (firm: PilotFirm, on: boolean) =>
    change(
      { ...gate, pilotIds: on ? [...gate.pilotIds, firm.id] : gate.pilotIds.filter((id) => id !== firm.id) },
      on ? `${firm.firm} added as a pilot.` : `${firm.firm} removed from the pilots.`,
    );

  const q = query.trim().toLowerCase();
  const shown = (firms ?? []).filter((f) => !q || f.firm.toLowerCase().includes(q) || f.code.toLowerCase().includes(q));
  const picked = (firms ?? []).filter((f) => gate.pilotIds.includes(f.id)).length;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="dealer-complaints-h" className="font-semibold">
              Dealer complaints
            </h2>
            <p id="dealer-complaints-note" className="mt-1 text-sm text-pretty text-muted">
              On: every dealer can register complaints. Off: only the pilot firms below can, and other dealers see no complaint screens. Staff screens are not affected.
            </p>
          </div>
          {/* The margin gives the 28px control its 44px touch area. */}
          <Switch
            className="mt-2"
            checked={gate.enabled}
            onCheckedChange={(enabled) => change({ ...gate, enabled }, enabled ? 'Open for every dealer.' : 'Closed, except for pilot firms.')}
            disabled={pending}
            aria-labelledby="dealer-complaints-h"
            aria-describedby="dealer-complaints-note"
          />
        </div>

        <fieldset className="flex min-w-0 flex-col gap-2 border-t border-line pt-4">
          <legend className="sr-only">Pilot firms</legend>
          <div className="flex items-baseline justify-between gap-3">
            <p aria-hidden className="text-[13px] font-semibold text-ink-2">
              Pilot firms
            </p>
            {picked ? <p className="text-xs text-muted tabular-nums">{picked} selected</p> : null}
          </div>
          {firms === null ? (
            <p className="text-sm text-danger">The dealer list could not be loaded. Reload the page to choose pilot firms.</p>
          ) : firms.length === 0 ? (
            <p className="text-sm text-muted">No active dealer firms yet.</p>
          ) : (
            <>
              {firms.length > 6 ? <SearchField value={query} onChange={setQuery} name="pilot-firm" label="Search dealer firms" placeholder="Firm or Partner ID" /> : null}
              {shown.length ? (
                <ul className="max-h-80 divide-y divide-line overflow-y-auto overscroll-contain">
                  {shown.map((f) => (
                    <li key={f.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-field px-2 hover:bg-tint/60 has-disabled:cursor-not-allowed">
                        <input
                          type="checkbox"
                          className="size-5 shrink-0 accent-[var(--primary)]"
                          checked={gate.pilotIds.includes(f.id)}
                          disabled={pending}
                          onChange={(e) => togglePilot(f, e.target.checked)}
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium break-words">{f.firm}</span>
                        <span className="shrink-0 text-xs text-muted tabular-nums" translate="no">
                          {f.code}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No firm matches that search.</p>
              )}
            </>
          )}
        </fieldset>

        <p role="status" className={msg?.ok === false ? 'text-sm text-danger empty:hidden' : 'text-sm text-ok empty:hidden'}>
          {msg?.text}
        </p>
      </CardContent>
    </Card>
  );
}
