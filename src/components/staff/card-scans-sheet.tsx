'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ScanLine, ShieldAlert, TriangleAlert } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { Sheet } from '@/components/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonRows } from '@/components/ui/skeleton';
import { runSafeAction } from '@/lib/net-action';
import {
  CARD_BUTTON_CLICK_EVENTS,
  CARD_SCAN_EVENT_LABEL,
  formatRelativeScanTime,
  formatScanLocationDevice,
  formatScanTimeIst,
  type CardScanRow,
  type CardScanSummary,
} from '@/lib/staff-card-scans-shared';
import { markCardAlertSeen } from '@/lib/card-alert-seen';
import { cn } from '@/lib/utils';
import { loadCardScansAction } from './card-scan-actions';

export const SCAN_FILTERS = ['All', 'Inactive when scanned', 'Active cards', 'Buttons tapped'] as const;
export type ScanFilter = (typeof SCAN_FILTERS)[number];

/** Renders IST timestamp cleanly on initial paint, then switches to live relative wording ("14 mins ago") after mount. */
export function RelativeScanTime({ iso }: { iso: string | null }) {
  const [label, setLabel] = useState<string>(() => (iso ? formatScanTimeIst(iso) : 'recently'));

  useEffect(() => {
    if (!iso) return;
    setLabel(formatRelativeScanTime(iso));
    const t = setInterval(() => setLabel(formatRelativeScanTime(iso)), 60_000);
    return () => clearInterval(t);
  }, [iso]);

  return <time dateTime={iso ?? undefined}>{label}</time>;
}

/**
 * Prominent crimson-tinted alert banner shown at the top of `/admin/employees` and `/team` whenever `revoked_7d > 0`.
 */
export function RevokedScanAlert({
  summary,
  onViewRevoked,
  onSeen,
}: {
  summary: CardScanSummary | null;
  onViewRevoked: () => void;
  onSeen: () => void;
}) {
  if (!summary || summary.revoked_7d <= 0) return null;

  const who =
    summary.latest_revoked_code && summary.latest_revoked_name
      ? `${summary.latest_revoked_code} (${summary.latest_revoked_name})`
      : summary.latest_revoked_code || summary.latest_revoked_name || 'An inactive ID card';
  const where = summary.latest_revoked_city ? `from ${summary.latest_revoked_city}` : 'from an unknown location';
  const device = summary.latest_revoked_device ? ` (${summary.latest_revoked_device})` : '';

  return (
    <section
      role="alert"
      aria-label="A card that was not active when scanned"
      className="flex flex-col gap-3 rounded-panel border border-danger/35 bg-danger/[0.07] p-4 shadow-contact sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-danger text-on-scrim">
          <TriangleAlert className="icon-strong size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink tabular-nums">
            {summary.revoked_7d === 1 ? 'A card that was not active when scanned' : `A card that was not active when scanned (${summary.revoked_7d} times)`}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-pretty text-ink-2">
            {who} was scanned <RelativeScanTime iso={summary.latest_revoked_at} /> {where}
            {device}.
          </p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2 max-sm:pl-[3.25rem]">
        <Button variant="outline" onClick={onViewRevoked} className="px-4">
          See details
        </Button>
        <Button variant="ghost" onClick={onSeen} className="px-3">
          Mark as seen
        </Button>
      </div>
    </section>
  );
}

/**
 * Reusable drawer displaying 30-day scan metrics, quick filter pills, and chronological scan/button events.
 */
export function CardScansSheet({
  open,
  onClose,
  filter,
  onFilterChange,
  summary,
  onSummaryChange,
  scopeLabel,
  loadScans = loadCardScansAction,
}: {
  open: boolean;
  onClose: () => void;
  filter: ScanFilter;
  onFilterChange: (next: ScanFilter) => void;
  summary: CardScanSummary | null;
  onSummaryChange?: (next: CardScanSummary) => void;
  scopeLabel: string;
  loadScans?: typeof loadCardScansAction;
}) {
  const [scans, setScans] = useState<CardScanRow[]>([]);
  const [revokedScans, setRevokedScans] = useState<CardScanRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqTurn = useRef(0);

  const fetchScans = useCallback(
    async (onlyRevoked: boolean) => {
      const turn = ++reqTurn.current;
      setLoading(true);
      setError(null);
      const res = await runSafeAction(() => loadScans({ onlyRevoked, limit: 120 }));
      if (turn !== reqTurn.current) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (onlyRevoked) setRevokedScans(res.data.scans);
      else setScans(res.data.scans);
      if (res.data.summary && onSummaryChange) onSummaryChange(res.data.summary);
    },
    [loadScans, onSummaryChange],
  );

  useEffect(() => {
    if (!open) return;
    // Answers that arrive after the sheet was closed or left are ignored.
    let alive = true;
    void fetchScans(filter === 'Inactive when scanned');
    if (filter === 'Inactive when scanned') {
      // Also populate the full count pills in the background when opening directly to inactive-scan alerts.
      void loadScans({ onlyRevoked: false, limit: 120 }).then((res) => {
        if (!alive) return;
        if (res.ok) {
          setScans(res.data.scans);
          if (res.data.summary && onSummaryChange) onSummaryChange(res.data.summary);
        }
      });
    }
    return () => {
      alive = false;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node
      reqTurn.current++; // a request still on its way no longer writes anything
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleFilterChange(next: ScanFilter) {
    onFilterChange(next);
    if (next === 'Inactive when scanned' && revokedScans === null) {
      void fetchScans(true);
    } else if (next !== 'Inactive when scanned' && scans.length === 0) {
      void fetchScans(false);
    }
  }

  const counts = useMemo<Record<ScanFilter, number>>(() => {
    const revokedInAll = scans.filter((s) => s.card_status === 'INACTIVE').length;
    return {
      'All': scans.length,
      'Inactive when scanned': revokedScans ? revokedScans.length : revokedInAll,
      'Active cards': scans.filter((s) => s.card_status === 'ACTIVE').length,
      'Buttons tapped': scans.filter((s) => CARD_BUTTON_CLICK_EVENTS.includes(s.event_type)).length,
    };
  }, [scans, revokedScans]);

  const visibleScans = useMemo(() => {
    if (filter === 'Inactive when scanned') {
      return revokedScans ?? scans.filter((s) => s.card_status === 'INACTIVE');
    }
    if (filter === 'Active cards') return scans.filter((s) => s.card_status === 'ACTIVE');
    if (filter === 'Buttons tapped') return scans.filter((s) => CARD_BUTTON_CLICK_EVENTS.includes(s.event_type));
    return scans;
  }, [filter, scans, revokedScans]);

  const stats = summary ?? {
    total_30d: 0,
    unique_30d: 0,
    revoked_7d: 0,
    latest_revoked_at: null,
    latest_revoked_code: null,
    latest_revoked_name: null,
    latest_revoked_city: null,
    latest_revoked_device: null,
  };

  return (
    <Sheet open={open} onClose={onClose} title="ID card scan log" note={scopeLabel} focusField={false} className="lg:w-[40rem]">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-card border border-line bg-tint/55 px-3 py-2.5">
            <p className="text-xs leading-tight font-medium text-muted">Scans, 30 days</p>
            <p className="mt-1 text-xl leading-none font-bold text-ink tabular-nums">{stats.total_30d}</p>
          </div>
          <div className="rounded-card border border-line bg-tint/55 px-3 py-2.5">
            <p className="text-xs leading-tight font-medium text-muted">People</p>
            <p className="mt-1 text-xl leading-none font-bold text-ink tabular-nums">{stats.unique_30d}</p>
          </div>
          <div
            className={cn(
              'rounded-card border px-3 py-2.5',
              stats.revoked_7d > 0 ? 'border-danger/35 bg-danger/[0.07]' : 'border-line bg-tint/55',
            )}
          >
            <p className={cn('text-xs leading-tight font-medium', stats.revoked_7d > 0 ? 'text-danger' : 'text-muted')}>Inactive scans, 7d</p>
            <p className={cn('mt-1 text-xl leading-none font-bold tabular-nums', stats.revoked_7d > 0 ? 'text-danger' : 'text-ink')}>
              {stats.revoked_7d}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">Newest activity first</p>
          <Button
            variant="ghost"
            size="sm"
            className="hit-44 shrink-0"
            disabled={loading}
            onClick={() => fetchScans(filter === 'Inactive when scanned')}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden /> Refresh
          </Button>
        </div>

        <div role="group" aria-label="Filter card scans" className="flex flex-wrap gap-1.5">
          {SCAN_FILTERS.map((option) => {
            const on = filter === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={on}
                onClick={() => handleFilterChange(option)}
                className={cn(
                  'press-sm hit-44 inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-200',
                  on ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink hover:border-line-strong',
                )}
              >
                <span>{option}</span>
                <span className={cn('tabular-nums transition-colors duration-200', on ? 'text-ink-2' : 'text-muted')}>{counts[option] ?? 0}</span>
              </button>
            );
          })}
        </div>

        {error ? (
          <Alert tone="error" className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => fetchScans(filter === 'Inactive when scanned')}>
              Retry
            </Button>
          </Alert>
        ) : null}

        {loading && visibleScans.length === 0 ? (
          <div className="overflow-hidden rounded-panel border border-line bg-surface">
            <SkeletonRows count={5} thumb={false} label="Loading ID card scans" />
          </div>
        ) : visibleScans.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
            {visibleScans.map((s) => {
              const revoked = s.card_status === 'INACTIVE';
              const isEmergency = s.event_type === 'EMERGENCY_CALL';
              return (
                <li key={s.id} className={cn('flex flex-col gap-1.5 px-4 py-3', revoked && 'bg-danger/[0.03]')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span translate="no" className="text-sm font-semibold break-words text-ink">
                        {s.full_name}
                      </span>
                      <span translate="no" className="text-xs font-medium text-muted tabular-nums">
                        {s.employee_code}
                      </span>
                    </div>
                    <Badge
                      className={cn(
                        'shrink-0',
                        revoked
                          ? 'border-danger/35 bg-danger/[0.09] font-semibold text-danger'
                          : 'border-ok/30 bg-ok/[0.08] font-semibold text-ok',
                      )}
                    >
                      <span aria-hidden className={cn('size-1.5 rounded-full', revoked ? 'bg-danger' : 'bg-ok')} />
                      {revoked ? 'Not active then' : 'Active'}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                        isEmergency
                          ? 'border-danger/35 bg-danger/[0.08] text-danger'
                          : 'border-line bg-tint text-ink',
                      )}
                    >
                      {CARD_SCAN_EVENT_LABEL[s.event_type] ?? s.event_type}
                    </span>
                    <span className="min-w-0 break-words text-ink-2">{formatScanLocationDevice(s)}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    {s.scanner_name || s.scanner_code ? (
                      <span className="inline-flex items-center rounded-full bg-tint px-2 py-0.5 text-xs font-medium text-ink-2">
                        Scanned by {s.scanner_name ?? 'Staff'}
                        {s.scanner_code ? ` (${s.scanner_code})` : ''}
                      </span>
                    ) : (
                      <span />
                    )}
                    <time dateTime={s.created_at} className="shrink-0 tabular-nums">
                      {formatScanTimeIst(s.created_at)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            compact
            icon={filter === 'Inactive when scanned' ? <ShieldAlert aria-hidden /> : <ScanLine aria-hidden />}
            title={filter === 'Inactive when scanned' ? 'No inactive card was scanned' : 'No scans yet'}
            className="rounded-panel border border-dashed border-line-strong bg-surface/60"
          >
            {filter === 'Inactive when scanned'
              ? 'Scans of a card that was not active at the time appear here.'
              : 'Scans of staff ID cards appear here.'}
          </EmptyState>
        )}
      </div>
    </Sheet>
  );
}

/**
 * Coordinates the page header `Card scans` button, the `RevokedScanAlert` banner, and the shared `CardScansSheet` drawer
 * for both `/admin/employees` (Owner) and `/team` (Managers).
 * With `menu` (the owner's Staff page) the header is the one-row admin header instead: `back`, the title, the page's one
 * `primary` action and a `⋯` menu holding `menu` plus "Card scans" (with the revoked count); `extraActions` is then unused.
 */
export function CardScansHeader({
  title,
  subtitle,
  summary,
  scopeLabel,
  extraActions,
  loadScans,
  back,
  primary,
  menu,
  alertSeen = false,
  openOn,
}: {
  title: string;
  subtitle: string;
  summary: CardScanSummary | null;
  scopeLabel: string;
  extraActions?: React.ReactNode;
  loadScans?: typeof loadCardScansAction;
  back?: React.ReactNode;
  primary?: React.ReactNode;
  menu?: ActionMenuItem[];
  /** This browser already marked the latest cancelled-card scan as seen. */
  alertSeen?: boolean;
  /** Open the log at once, on this filter (a link from Home). */
  openOn?: ScanFilter;
}) {
  const [seenNow, setSeenNow] = useState(false);
  const [liveSummary, setLiveSummary] = useState<CardScanSummary | null>(summary);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<ScanFilter>(openOn ?? 'All');
  useEffect(() => {
    if (openOn) setOpen(true);
  }, [openOn]);

  useEffect(() => {
    setLiveSummary(summary);
  }, [summary]);

  function openSheet(initial: ScanFilter) {
    setFilter(initial);
    setOpen(true);
  }

  const revokedCount = liveSummary?.revoked_7d ?? 0;

  return (
    <>
      {menu ? (
        <div>
          {back}
          <div className="flex items-center justify-between gap-2">
            <h1 className="page-title min-w-0">{title}</h1>
            <div className="flex shrink-0 items-center gap-2">
              {primary}
              <ActionMenu
                label={`More ${title.toLowerCase()} tools`}
                items={[
                  ...menu,
                  {
                    key: 'card-scans',
                    label: 'ID card scan log',
                    icon: <ScanLine aria-hidden />,
                    badge: revokedCount > 0 ? <CountBadge n={revokedCount} /> : undefined,
                    onSelect: () => openSheet('All'),
                  },
                ]}
              />
            </div>
          </div>
          <p className="mt-1.5 max-w-2xl text-pretty text-sm text-muted">{subtitle}</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="page-title">{title}</h1>
            <p className="mt-1.5 text-pretty text-sm text-muted">{subtitle}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {extraActions}
            <Button variant="outline" onClick={() => openSheet('All')}>
              <ScanLine aria-hidden />
              <span>ID card scan log</span>
              {revokedCount > 0 ? <CountBadge n={revokedCount} /> : null}
            </Button>
          </div>
        </div>
      )}

      {alertSeen || seenNow ? null : (
        <RevokedScanAlert
          summary={liveSummary}
          onViewRevoked={() => openSheet('Inactive when scanned')}
          onSeen={() => {
            setSeenNow(true);
            if (liveSummary?.latest_revoked_at) markCardAlertSeen(liveSummary.latest_revoked_at);
          }}
        />
      )}

      <CardScansSheet
        open={open}
        onClose={() => setOpen(false)}
        filter={filter}
        onFilterChange={setFilter}
        summary={liveSummary}
        onSummaryChange={setLiveSummary}
        scopeLabel={scopeLabel}
        loadScans={loadScans}
      />
    </>
  );
}
