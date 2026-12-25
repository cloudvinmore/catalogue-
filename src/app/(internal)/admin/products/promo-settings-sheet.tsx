'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { TRAY } from '@/components/ui/pill-styles';
import { runSafeAction } from '@/lib/net-action';
import { promoCampaignStatus, type PromoLedgerEntry, type PromoSettings } from '@/lib/promo-shared';
import { cn } from '@/lib/utils';
import { loadPromoLedgerAction, savePromoSettingsAction } from './actions';

const REASON_LABEL: Record<string, string> = {
  ORDER_ADD: 'Reserved on quotation',
  ORDER_QTY_CHANGE: 'Quotation quantity changed',
  ORDER_REMOVE: 'Removed from quotation',
  ORDER_CANCEL: 'Quotation cancelled',
  MANUAL_ADJUST: 'Manual adjustment',
  BULK_IMPORT: 'Bulk import',
};

const STAMP = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

/** Converts an ISO timestamp to an IST `datetime-local` input value (`YYYY-MM-DDTHH:mm`). */
function toIstInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16);
}

/** Converts an IST `datetime-local` value back to an ISO string with `+05:30`. */
function fromIstInput(val: string): string | null {
  const s = val.trim();
  if (!s) return null;
  const d = new Date(`${s}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function PromoSettingsSheet({
  open,
  onClose,
  settings,
  isOwner,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  settings: PromoSettings;
  isOwner: boolean;
  onSaved: (next: PromoSettings) => void;
}) {
  const [tab, setTab] = useState<'settings' | 'activity'>('settings');
  const [enabled, setEnabled] = useState(settings.enabled);
  const [title, setTitle] = useState(settings.title);
  const [dealerVisible, setDealerVisible] = useState(settings.dealer_visible);
  const [showDealerCount, setShowDealerCount] = useState(settings.show_dealer_promo_count);
  const [deductOn, setDeductOn] = useState<'draft' | 'issued'>(settings.deduct_on);
  const [startsAt, setStartsAt] = useState(() => toIstInput(settings.starts_at));
  const [endsAt, setEndsAt] = useState(() => toIstInput(settings.ends_at));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [ledger, setLedger] = useState<PromoLedgerEntry[] | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEnabled(settings.enabled);
    setTitle(settings.title);
    setDealerVisible(settings.dealer_visible);
    setShowDealerCount(settings.show_dealer_promo_count);
    setDeductOn(settings.deduct_on);
    setStartsAt(toIstInput(settings.starts_at));
    setEndsAt(toIstInput(settings.ends_at));
    setError(null);
  }, [open, settings]);

  const fetchLedger = useCallback(async () => {
    setLedgerLoading(true);
    setLedgerError(null);
    const res = await runSafeAction(() => loadPromoLedgerAction());
    setLedgerLoading(false);
    if (!res.ok) setLedgerError(res.error);
    else setLedger(res.data);
  }, []);

  useEffect(() => {
    if (open && tab === 'activity' && ledger === null && !ledgerLoading) {
      void fetchLedger();
    }
  }, [open, tab, ledger, ledgerLoading, fetchLedger]);

  async function save() {
    setSaving(true);
    setError(null);
    const startIso = fromIstInput(startsAt);
    const endIso = fromIstInput(endsAt);
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setSaving(false);
      setError('End date must be after start date.');
      return;
    }
    const res = await runSafeAction(() =>
      savePromoSettingsAction({
        enabled,
        title: title.trim() || 'Promotions',
        starts_at: startIso,
        ends_at: endIso,
        dealer_visible: dealerVisible,
        ...(isOwner ? { show_dealer_promo_count: showDealerCount } : {}),
        deduct_on: deductOn,
      }),
    );
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onSaved(res.data);
    showFlash('Promotions settings saved');
    onClose();
  }

  const draftPreview = promoCampaignStatus({
    enabled,
    title,
    starts_at: fromIstInput(startsAt),
    ends_at: fromIstInput(endsAt),
    dealer_visible: dealerVisible,
    show_dealer_promo_count: showDealerCount,
    deduct_on: deductOn,
  });

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Promotions"
      note="Control visibility, schedule, and live stock activity."
      size="lg"
      mobileFullScreen
      busy={saving}
      focusSelector={null}
      footer={
        tab === 'settings' ? (
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Save settings
            </Button>
          </DialogActions>
        ) : (
          <DialogActions>
            <Button variant="outline" onClick={() => void fetchLedger()} disabled={ledgerLoading}>
              <RefreshCw className={cn('size-4', ledgerLoading && 'animate-spin')} aria-hidden />
              Refresh
            </Button>
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <div role="tablist" aria-label="Promotions panel" className={cn('inline-flex self-start gap-0.5', TRAY)}>
          {([['settings', 'Settings'], ['activity', 'Stock activity']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                'press-sm hit-44 h-10 rounded-full px-4 text-sm font-semibold transition-colors',
                tab === key ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'settings' ? (
          <div className="flex flex-col gap-4">
            <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">Promotions catalogue live</p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Status: <span className="font-medium text-ink-2">{draftPreview}</span>
                  </p>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} disabled={saving} aria-label="Promotions catalogue live" />
              </div>

              <div className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">Visible to dealers</p>
                  <p className="mt-0.5 text-[13px] text-muted">Shows the Promotions tab inside the Dealer Portal when live.</p>
                </div>
                <Switch checked={dealerVisible} onCheckedChange={setDealerVisible} disabled={saving} aria-label="Visible to dealers" />
              </div>

              {isOwner ? (
                <div className="flex items-center justify-between gap-4 p-4">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-ink">Show stock counts to dealers</p>
                    <p className="mt-0.5 text-[13px] text-muted">Off by default: dealers only see Available or Sold out.</p>
                  </div>
                  <Switch checked={showDealerCount} onCheckedChange={setShowDealerCount} disabled={saving} aria-label="Show stock counts to dealers" />
                </div>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="promo-title" className="text-[13px] font-semibold text-ink-2">
                Tab & section title
              </label>
              <Input
                id="promo-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={40}
                placeholder="Promotions"
                disabled={saving}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="promo-starts" className="text-[13px] font-semibold text-ink-2">
                  Start date & time (IST, optional)
                </label>
                <Input
                  id="promo-starts"
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  disabled={saving}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="promo-ends" className="text-[13px] font-semibold text-ink-2">
                  End date & time (IST, optional)
                </label>
                <Input
                  id="promo-ends"
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  disabled={saving}
                />
              </div>
            </div>

            <fieldset className="flex flex-col gap-2" disabled={saving}>
              <legend className="text-[13px] font-semibold text-ink-2">Reserve stock when</legend>
              <div role="radiogroup" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    ['draft', 'Added to draft (recommended)', 'Holds pieces immediately so two salespeople cannot claim the same unit.'],
                    ['issued', 'Quotation issued', 'Validates live stock in drafts and deducts when the quotation is finalised.'],
                  ] as const
                ).map(([value, label, note]) => {
                  const on = deductOn === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setDeductOn(value)}
                      className={cn(
                        'press-sm flex flex-col gap-1 rounded-card border p-3.5 text-left transition-colors',
                        on ? 'border-primary bg-primary/[0.06] ring-1 ring-primary ring-inset' : 'border-line bg-surface hover:bg-tint/50',
                      )}
                    >
                      <span className="text-sm font-semibold text-ink">{label}</span>
                      <span className="text-xs leading-snug text-pretty text-muted">{note}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {error ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {error}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {ledgerLoading && !ledger ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Loading recent stock activity…
              </div>
            ) : ledgerError ? (
              <p role="alert" className="rounded-card border border-danger/30 bg-danger/[0.05] p-4 text-sm text-danger">
                {ledgerError}
              </p>
            ) : !ledger || ledger.length === 0 ? (
              <p className="rounded-card border border-line bg-tint/40 p-6 text-center text-sm text-muted">
                No promotional stock movements recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {ledger.map((entry) => {
                  const positive = entry.delta > 0;
                  const deltaStr = positive ? `+${entry.delta}` : `${entry.delta}`;
                  return (
                    <li key={entry.id} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-snug font-semibold text-ink">
                          {entry.product_name}
                          {entry.color_name ? <span className="font-normal text-ink-2"> · {entry.color_name}</span> : null}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {entry.actor_name ? `${entry.actor_name} · ` : ''}
                          {REASON_LABEL[entry.reason] ?? entry.reason}
                          {entry.order_number ? ` (${entry.order_number})` : ''}
                        </p>
                        {entry.note ? <p className="mt-1 text-xs text-ink-2">{entry.note}</p> : null}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className={cn('text-sm font-bold', positive ? 'text-ok' : 'text-accent-strong')}>{deltaStr}</p>
                        <p className="text-xs text-ink-2">{entry.balance_after === 0 ? 'Sold out' : `${entry.balance_after} left`}</p>
                        <p className="mt-0.5 text-[11px] text-muted">{STAMP.format(new Date(entry.created_at))}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </FloatingDialog>
  );
}
