'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { promoCampaignStatus, type PromoSettings } from '@/lib/promo-shared';
import { cn } from '@/lib/utils';
import { savePromoCampaignSettingsAction } from './actions';

function toIstInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16);
}

function fromIstInput(val: string): string | null {
  const s = val.trim();
  if (!s) return null;
  const d = new Date(`${s}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Campaign settings dialog for `/admin/promotions`:
 * - Promotions live (On / Off)
 * - Visible to dealers (On / Off)
 * - Optional campaign start/end window in IST
 * - Stock deduction timing: Event day ("When added to draft") vs Post-event ("When quotation is issued")
 * - Owner-only switch: Show exact stock numbers to dealers (default OFF)
 */
export function PromoSettingsDialog({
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
  const [enabled, setEnabled] = useState(settings.enabled);
  const [title, setTitle] = useState(settings.title);
  const [dealerVisible, setDealerVisible] = useState(settings.dealer_visible);
  const [showDealerCount, setShowDealerCount] = useState(settings.show_dealer_promo_count);
  const [deductOn, setDeductOn] = useState<'draft' | 'issued'>(settings.deduct_on);
  const [startsAt, setStartsAt] = useState(() => toIstInput(settings.starts_at));
  const [endsAt, setEndsAt] = useState(() => toIstInput(settings.ends_at));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const statusPreview = promoCampaignStatus({
    enabled,
    title,
    starts_at: fromIstInput(startsAt),
    ends_at: fromIstInput(endsAt),
    dealer_visible: dealerVisible,
    show_dealer_promo_count: showDealerCount,
    deduct_on: deductOn,
  });

  async function save() {
    setSaving(true);
    setError(null);
    const startIso = fromIstInput(startsAt);
    const endIso = fromIstInput(endsAt);
    if (startIso && endIso && Date.parse(endIso) <= Date.parse(startIso)) {
      setSaving(false);
      setError('End date must be after start date.');
      return;
    }
    const res = await runSafeAction(() =>
      savePromoCampaignSettingsAction({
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

  const statusLabel = { live: 'Live', scheduled: 'Scheduled', ended: 'Ended', paused: 'Off' }[statusPreview];

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Promotions settings"
      size="md"
      mobileFullScreen
      busy={saving}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Save settings
          </Button>
        </DialogActions>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          <div className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-ink">Promotions live</p>
              <p className="mt-0.5 text-[13px] text-muted">
                Current state: <span className="font-semibold text-ink-2">{statusLabel}</span>
              </p>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} disabled={saving} aria-label="Promotions live" />
          </div>

          <div className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-ink">Visible to dealers</p>
              <p className="mt-0.5 text-[13px] text-muted">Shows in-stock models in the Dealer Portal. Sold-out items stay hidden for dealers.</p>
            </div>
            <Switch checked={dealerVisible} onCheckedChange={setDealerVisible} disabled={saving} aria-label="Visible to dealers" />
          </div>

          {isOwner ? (
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-ink">Show exact stock numbers to dealers</p>
                <p className="mt-0.5 text-[13px] text-muted">Off by default. Dealers only see Available or Sold out.</p>
              </div>
              <Switch
                checked={showDealerCount}
                onCheckedChange={setShowDealerCount}
                disabled={saving}
                aria-label="Show exact stock numbers to dealers"
              />
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-campaign-title" className="text-[13px] font-semibold text-ink-2">
            Section title
          </label>
          <Input
            id="promo-campaign-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={40}
            placeholder="Promotions"
            disabled={saving}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-ink-2">Campaign window (IST, optional)</span>
            {startsAt || endsAt ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setStartsAt('');
                  setEndsAt('');
                }}
                className="hit-44 text-xs font-semibold text-primary underline underline-offset-4"
              >
                Clear dates
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="promo-start-ist" className="text-xs font-medium text-muted">
                Start date &amp; time
              </label>
              <Input
                id="promo-start-ist"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="promo-end-ist" className="text-xs font-medium text-muted">
                End date &amp; time
              </label>
              <Input
                id="promo-end-ist"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                disabled={saving}
              />
            </div>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2" disabled={saving}>
          <legend className="text-[13px] font-semibold text-ink-2">Stock deduction timing</legend>
          <div role="radiogroup" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                [
                  'draft',
                  'When added to draft',
                  'Event day mode. Locks stock immediately so two salespeople cannot double-book the last piece.',
                ],
                [
                  'issued',
                  'When quotation is issued',
                  'Post-event mode. Deducts stock only when a quotation is finalized.',
                ],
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
    </FloatingDialog>
  );
}
