'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { SearchField } from '@/components/search-field';
import { Switch } from '@/components/ui/switch';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { saveDealerComplaintsGate } from './actions';

export type PilotFirm = { id: string; firm: string; code: string };
export type ComplaintsGate = { enabled: boolean; pilotIds: string[] };

/**
 * Content of a settings dialog (owner only): whether dealers can register complaints (044), for every firm or only the pilot firms
 * ticked here. Changes are drafted in the dialog and saved together with the footer button; the database reads the setting on every new complaint.
 */
export function DealerComplaintsCard({ initial, firms }: { initial: ComplaintsGate; firms: PilotFirm[] | null }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [gate, setGate] = useState(initial);
  const [query, setQuery] = useState('');
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const q = query.trim().toLowerCase();
  const shown = (firms ?? []).filter((f) => !q || f.firm.toLowerCase().includes(q) || f.code.toLowerCase().includes(q));
  const picked = (firms ?? []).filter((f) => gate.pilotIds.includes(f.id)).length;
  const changed = gate.enabled !== initial.enabled || [...gate.pilotIds].sort().join() !== [...initial.pilotIds].sort().join();

  return (
    <>
      <form
        id={formId}
        // Enter in the firm search must not save.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'search') e.preventDefault();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          start(async () => {
            const res = await runSafeAction(() => saveDealerComplaintsGate(gate));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash('Dealer complaints saved');
            router.refresh();
            close();
          });
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex min-h-11 items-center justify-between gap-4">
          <span id="dealer-complaints-label" className="min-w-0 text-sm text-ink">
            Open to every dealer
          </span>
          <Switch checked={gate.enabled} onCheckedChange={(enabled) => setGate((g) => ({ ...g, enabled }))} disabled={pending} aria-labelledby="dealer-complaints-label" />
        </div>

        <fieldset className={cn('flex min-w-0 flex-col gap-2 border-t border-line pt-4 transition-opacity', gate.enabled && 'opacity-60')}>
          <legend className="sr-only">Pilot firms</legend>
          <div className="flex items-baseline justify-between gap-3">
            <p aria-hidden className="text-[13px] font-semibold text-ink-2">
              Pilot firms
            </p>
            {picked ? <p className="text-xs text-muted tabular-nums">{picked} selected</p> : null}
          </div>
          {gate.enabled ? <p className="text-xs text-pretty text-muted">Every dealer has complaints while this is on. The pilot list is kept for later.</p> : null}
          {firms === null ? (
            <p className="text-sm text-danger">The dealer list could not be loaded. Reload the page to choose pilot firms.</p>
          ) : firms.length === 0 ? (
            <p className="text-sm text-muted">No active dealer firms yet.</p>
          ) : (
            <>
              {firms.length > 6 ? <SearchField value={query} onChange={setQuery} name="pilot-firm" label="Search dealer firms" placeholder="Firm or Partner ID" /> : null}
              {shown.length ? (
                <ul className="max-h-64 divide-y divide-line overflow-y-auto overscroll-contain">
                  {shown.map((f) => (
                    <li key={f.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-field px-2 hover:bg-tint/60 has-disabled:cursor-not-allowed">
                        <input
                          type="checkbox"
                          className="size-5 shrink-0 accent-[var(--primary)]"
                          checked={gate.pilotIds.includes(f.id)}
                          disabled={pending}
                          onChange={(e) => setGate((g) => ({ ...g, pilotIds: e.target.checked ? [...g.pilotIds, f.id] : g.pilotIds.filter((id) => id !== f.id) }))}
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
      </form>
      <DialogFooterActions pending={pending} message={msg} submitDisabled={!changed} />
    </>
  );
}
