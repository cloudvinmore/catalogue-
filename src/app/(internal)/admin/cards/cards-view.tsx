'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import { ExternalLink, History, Loader2, Pause, Play, RotateCcw, Search, TriangleAlert } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { RelativeScanTime } from '@/components/staff/card-scans-sheet';
import { ActionMenu } from '@/components/ui/action-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select } from '@/components/ui/form';
import { FILTER_ON, TRAY } from '@/components/ui/pill-styles';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { entityOf } from '@/lib/entities';
import { runSafeAction } from '@/lib/net-action';
import type { CardOriginStatus } from '@/lib/qr/base-url';
import { checkVinmoreEmblem } from '@/lib/qr/id-card';
import { formatScanTimeIst } from '@/lib/staff-card-scans-shared';
import {
  CARD_REPLACE_REASONS,
  CARD_REPLACE_REASON_LABEL,
  type CardPrintExportRow,
  type CardReplaceReason,
  type StaffCardRegistryRow,
} from '@/lib/staff-cards-shared';
import { cn } from '@/lib/utils';
import { reassignStaffCard, replaceStaffCard, restoreStaffCard, setCardPaused, updateStaffCardMeta } from './actions';

export type StaffOption = {
  id: string;
  employee_code: string | null;
  full_name: string;
  organisation: string | null;
  is_active: boolean;
};

/** What a scan of the printed card does today. A switched-off account's card is refused whatever the card's own status says. */
type CardState = 'WORKING' | 'PAUSED' | 'CANCELLED';
const cardState = (c: StaffCardRegistryRow): CardState =>
  c.status === 'REVOKED' || !c.profile_id || !c.profile_active ? 'CANCELLED' : c.status === 'PAUSED' ? 'PAUSED' : 'WORKING';

const STATE_LABEL: Record<CardState, string> = { WORKING: 'Working', PAUSED: 'Paused', CANCELLED: 'Cancelled' };
const STATE_BADGE: Record<CardState, string> = {
  WORKING: 'border-ok/30 bg-ok/[0.08] text-ok',
  PAUSED: 'border-gold/45 bg-gold/[0.12] text-gold-ink',
  CANCELLED: 'border-danger/35 bg-danger/[0.09] text-danger',
};
const FILTERS = ['All', 'WORKING', 'PAUSED', 'CANCELLED'] as const;
type StateFilter = (typeof FILTERS)[number];
type Tab = 'cards' | 'exports';

const nameOf = (c: StaffCardRegistryRow | null) => c?.full_name ?? 'this person';

/** Why a cancelled card does not work, in one sentence. */
function cancelledWhy(c: StaffCardRegistryRow): string {
  if (c.status !== 'REVOKED') return c.profile_id ? 'Cancelled because the account is switched off.' : 'Cancelled: no staff account holds this card.';
  const why = c.revoked_reason ? (CARD_REPLACE_REASON_LABEL[c.revoked_reason] ?? c.revoked_reason) : null;
  return [`Cancelled${c.revoked_at ? ` on ${formatScanTimeIst(c.revoked_at)}` : ''}`, why, c.revoked_note].filter(Boolean).join(' · ');
}

export function CardsView({
  cards,
  exportsLog,
  staffOptions,
  mediaPrintDetailsEnabled,
  originStatus,
}: {
  cards: StaffCardRegistryRow[];
  exportsLog: CardPrintExportRow[];
  staffOptions: StaffOption[];
  mediaPrintDetailsEnabled: boolean;
  originStatus: CardOriginStatus;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('cards');
  const [stateFilter, setStateFilter] = useState<StateFilter>('All');
  const [q, setQ] = useState('');
  const [vinmoreMissing, setVinmoreMissing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Active dialogs
  const [pausing, setPausing] = useState<StaffCardRegistryRow | null>(null);
  const [pauseNote, setPauseNote] = useState('');
  const [replacing, setReplacing] = useState<StaffCardRegistryRow | null>(null);
  const [replaceReason, setReplaceReason] = useState<CardReplaceReason>('LOST');
  const [replaceNote, setReplaceNote] = useState('');
  const [replaceBatch, setReplaceBatch] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [restoring, setRestoring] = useState<StaffCardRegistryRow | null>(null);
  const [reassigning, setReassigning] = useState<StaffCardRegistryRow | null>(null);
  const [targetProfileId, setTargetProfileId] = useState('');
  const [reassignNote, setReassignNote] = useState('');
  const [editingMeta, setEditingMeta] = useState<StaffCardRegistryRow | null>(null);
  const [metaBatch, setMetaBatch] = useState('');
  const [metaRedirect, setMetaRedirect] = useState('');

  useEffect(() => {
    void checkVinmoreEmblem().then((ok) => setVinmoreMissing(!ok));
  }, []);

  const counts = useMemo(() => {
    const out = { All: cards.length, WORKING: 0, PAUSED: 0, CANCELLED: 0 };
    for (const c of cards) out[cardState(c)] += 1;
    return out;
  }, [cards]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return cards.filter((c) => {
      if (stateFilter !== 'All' && cardState(c) !== stateFilter) return false;
      if (!needle) return true;
      return `${c.full_name ?? ''} ${c.employee_code ?? ''} ${c.batch_label ?? ''} ${c.organisation ?? ''} ${c.token}`
        .toLowerCase()
        .includes(needle);
    });
  }, [cards, stateFilter, q]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string, onDone?: () => void) =>
    start(async () => {
      setNotice(null);
      const res = await runSafeAction(fn);
      if (!res.ok) {
        setNotice({ tone: 'error', text: res.error ?? 'Action failed.' });
        return;
      }
      setNotice({ tone: 'ok', text: okText });
      onDone?.();
      router.refresh();
    });

  const expectedCode = (replacing?.employee_code ?? '').trim().toUpperCase();
  const codeConfirmed = Boolean(expectedCode) && confirmCode.trim().toUpperCase() === expectedCode;
  const vinmoreCount = useMemo(
    () => cards.filter((c) => entityOf({ organisation: c.organisation, employee_code: c.employee_code }).value === 'Vinmore').length,
    [cards],
  );
  const target = staffOptions.find((o) => o.id === targetProfileId) ?? null;
  // Giving away the card its holder is using leaves them with a new one that is not printed yet.
  const holderNeedsNewCard = !!reassigning?.profile_id && cardState(reassigning) !== 'CANCELLED';

  // A dialog covers the page, so what went wrong is said inside it.
  const dialogOpen = !!(pausing || replacing || restoring || reassigning || editingMeta);
  const problem = notice?.tone === 'error' ? <Alert tone="error">{notice.text}</Alert> : null;
  const footer = (buttons: React.ReactNode) => (
    <div className="flex flex-col gap-2">
      {problem}
      <DialogActions>{buttons}</DialogActions>
    </div>
  );
  const open = (show: () => void) => {
    setNotice(null);
    show();
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      {!originStatus.isProductionSafe ? (
        <Alert tone="error" className="flex items-start gap-2.5">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>Do not print cards yet. The web address needs fixing. Contact support.</span>
        </Alert>
      ) : null}

      <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface text-xs sm:text-sm">
        {vinmoreMissing && vinmoreCount > 0 ? (
          <div role="status" className="flex items-center justify-between gap-2 bg-gold/[0.1] px-3 py-2 text-ink">
            <span className="flex min-w-0 items-center gap-1.5">
              <TriangleAlert className="size-4 shrink-0 text-gold-ink" aria-hidden />
              <span className="truncate">
                Vinmore logo missing ({vinmoreCount} {vinmoreCount === 1 ? 'card' : 'cards'} affected).
              </span>
            </span>
            <Link href="/admin/staff-media?print=1&qr=plain" className="hit-44 shrink-0 font-semibold whitespace-nowrap text-primary underline underline-offset-4">
              Print without logo
            </Link>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-ink-2">
          <span className="min-w-0 truncate">
            Digital Marketing card details: <strong className="text-ink">{mediaPrintDetailsEnabled ? 'allowed' : 'not allowed'}</strong>
          </span>
          <Link href="/account#company" className="hit-44 shrink-0 font-semibold whitespace-nowrap text-primary underline underline-offset-4">
            Change
          </Link>
        </div>
      </div>

      {notice && !dialogOpen ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Permanent ID cards views" className={cn('inline-flex', TRAY)}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cards'}
            onClick={() => setTab('cards')}
            className={cn(
              'press hit-44 h-9 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap sm:px-4',
              tab === 'cards' ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink',
            )}
          >
            Cards ({cards.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'exports'}
            onClick={() => setTab('exports')}
            className={cn(
              'press hit-44 inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap sm:px-4',
              tab === 'exports' ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink',
            )}
          >
            <History className="size-4" aria-hidden />
            Print history ({exportsLog.length})
          </button>
        </div>

        <Link href="/admin/staff-media?print=1" className="hit-44 text-sm font-semibold whitespace-nowrap text-primary underline underline-offset-4">
          Print ID cards
        </Link>
      </div>

      {tab === 'cards' ? (
        <div className="flex flex-col gap-2.5 sm:gap-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <div className="relative min-w-0 md:flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or Staff ID" aria-label="Search cards" className="pl-10" />
            </div>
            <div className="-mx-4 min-w-0 md:mx-0 md:shrink-0">
              <ScrollRail as="div" label="Card status" className="flex gap-1.5 px-4 py-0.5 md:px-0">
                {FILTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={stateFilter === s}
                    onClick={() => setStateFilter(s)}
                    className={cn(
                      'press-sm hit-44 inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap tabular-nums md:h-10',
                      stateFilter === s ? FILTER_ON : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                    )}
                  >
                    {s === 'All' ? 'All' : STATE_LABEL[s]} ({counts[s]})
                  </button>
                ))}
              </ScrollRail>
            </div>
          </div>

          {filtered.length ? (
            <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {filtered.map((c) => {
                const state = cardState(c);
                const accountOn = !!c.profile_id && c.profile_active;
                const menuItems = [
                  ...(state !== 'CANCELLED'
                    ? [{ key: 'replace', label: 'Print a new card', onSelect: () => open(() => { setReplaceReason('LOST'); setReplaceNote(''); setReplaceBatch(''); setConfirmCode(''); setReplacing(c); }) }]
                    : []),
                  { key: 'give', label: 'Give to someone else', onSelect: () => open(() => { setTargetProfileId(''); setReassignNote(''); setReassigning(c); }) },
                  { key: 'more', label: 'More settings', onSelect: () => open(() => { setMetaBatch(c.batch_label ?? ''); setMetaRedirect(c.redirect_url ?? ''); setEditingMeta(c); }) },
                ];
                const primaryAction =
                  state === 'WORKING' ? (
                    <Button variant="outline" size="sm" className="hit-44" disabled={pending} onClick={() => open(() => { setPauseNote(''); setPausing(c); })}>
                      <Pause className="size-3.5" aria-hidden /> Pause
                    </Button>
                  ) : state === 'PAUSED' ? (
                    <Button variant="outline" size="sm" className="hit-44" disabled={pending} onClick={() => run(() => setCardPaused(c.token, 'ACTIVE'), `${nameOf(c)}'s card works again.`)}>
                      <Play className="size-3.5" aria-hidden /> Resume
                    </Button>
                  ) : c.status === 'REVOKED' && accountOn ? (
                    <Button variant="outline" size="sm" className="hit-44" disabled={pending} onClick={() => open(() => setRestoring(c))}>
                      <RotateCcw className="size-3.5" aria-hidden /> Restore
                    </Button>
                  ) : null;

                return (
                  <li
                    key={c.token}
                    className={cn(
                      'flex flex-col gap-2 p-3.5 sm:p-4 md:flex-row md:items-center md:justify-between md:gap-4',
                      state === 'CANCELLED' && 'bg-paper',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                          <p translate="no" className="text-[15px] font-semibold break-words text-ink">
                            {c.full_name ?? 'No one'}
                          </p>
                          {c.employee_code ? (
                            <span translate="no" className="text-xs font-semibold text-muted tabular-nums">
                              {c.employee_code}
                            </span>
                          ) : null}
                          <Badge className={STATE_BADGE[state]}>{STATE_LABEL[state]}</Badge>
                        </div>
                        <div className="-my-1.5 -mr-1.5 shrink-0 md:hidden">
                          <ActionMenu label={`More for ${c.full_name ?? 'this card'}`} items={menuItems} />
                        </div>
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                        {c.organisation ? <span>{c.organisation}</span> : null}
                        {c.batch_label ? <span>Print batch: {c.batch_label}</span> : null}
                        <span className="tabular-nums">
                          Scanned {c.scans_30d} {c.scans_30d === 1 ? 'time' : 'times'} in 30 days
                        </span>
                        {c.last_scan_at ? (
                          <span>
                            Last scan <RelativeScanTime iso={c.last_scan_at} />
                            {c.last_scan_city ? `, ${c.last_scan_city}` : ''}
                          </span>
                        ) : null}
                      </p>
                      {state === 'PAUSED' && c.pause_note ? <p className="mt-1 text-xs text-gold-ink">Paused: {c.pause_note}</p> : null}
                      {state === 'CANCELLED' ? <p className="mt-1 text-xs text-danger">{cancelledWhy(c)}</p> : null}
                      {c.redirect_url && state === 'WORKING' ? (
                        <p className="mt-1 flex items-center gap-1 text-xs text-primary">
                          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate">Opens {c.redirect_url}</span>
                        </p>
                      ) : null}
                    </div>

                    {primaryAction ? <div className="flex items-center gap-2 md:hidden">{primaryAction}</div> : null}

                    <div className="hidden shrink-0 items-center gap-2 md:flex">
                      {primaryAction}
                      <ActionMenu label={`More for ${c.full_name ?? 'this card'}`} items={menuItems} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState title="No cards match" compact>
              Clear your search or choose another filter.
            </EmptyState>
          )}
        </div>
      ) : exportsLog.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {exportsLog.map((ex) => (
            <li key={ex.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{ex.export_kind === 'DESIGNER_PACK' ? 'Files for a designer' : 'PVC card PDF'}</span>
                  <Badge>{ex.card_count} {ex.card_count === 1 ? 'card' : 'cards'}</Badge>
                  {ex.included_sensitive ? <Badge className="border-gold/45 bg-gold/[0.12] text-gold-ink">With joining date or medical details</Badge> : null}
                </div>
                <p className="mt-1 text-xs text-muted">
                  By {ex.exported_by_name}
                  {ex.exported_by_code ? ` (${ex.exported_by_code})` : ''}
                </p>
              </div>
              <time dateTime={ex.created_at} className="shrink-0 text-xs text-muted tabular-nums">
                {formatScanTimeIst(ex.created_at)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Nothing printed yet" compact>
          Card downloads from Staff photos &amp; IDs are listed here.
        </EmptyState>
      )}

      <FloatingDialog
        open={!!pausing}
        onClose={() => setPausing(null)}
        size="sm"
        busy={pending}
        title="Pause this card?"
        note={pausing ? `${nameOf(pausing)} (${pausing.employee_code ?? 'no Staff ID'})` : undefined}
        footer={footer(
          <>
            <Button variant="ghost" onClick={() => setPausing(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => pausing && run(() => setCardPaused(pausing.token, 'PAUSED', pauseNote), `${nameOf(pausing)}'s card is paused.`, () => setPausing(null))}
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Pause card
            </Button>
          </>,
        )}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-pretty text-ink-2">
            The printed card stops working until you resume it: anyone who scans it is told it is not valid. Nothing needs printing again.
          </p>
          <Field label="Reason (optional)">
            <Input value={pauseNote} maxLength={240} onChange={(e) => setPauseNote(e.target.value)} placeholder="For example, misplaced at the showroom" />
          </Field>
        </div>
      </FloatingDialog>

      <FloatingDialog
        open={!!replacing}
        onClose={() => setReplacing(null)}
        size="md"
        busy={pending}
        focusSelector={null}
        title="Print a new card?"
        note={replacing ? `${nameOf(replacing)} (${expectedCode})` : undefined}
        footer={footer(
          <>
            <Button variant="ghost" onClick={() => setReplacing(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || !codeConfirmed}
              onClick={() =>
                replacing?.profile_id &&
                run(
                  () => replaceStaffCard({ profileId: replacing.profile_id!, reason: replaceReason, note: replaceNote, batchLabel: replaceBatch }),
                  `The old card is cancelled. Print a new card for ${nameOf(replacing)}.`,
                  () => setReplacing(null),
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Cancel the old card
            </Button>
          </>,
        )}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm font-medium text-pretty text-ink">
            The card {nameOf(replacing)} has now stops working for good. You will need to print a new one.
          </p>
          <Field label="Reason">
            <Select value={replaceReason} onChange={(e) => setReplaceReason(e.target.value as CardReplaceReason)}>
              {CARD_REPLACE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {CARD_REPLACE_REASON_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Print batch name (optional)">
            <Input value={replaceBatch} maxLength={120} onChange={(e) => setReplaceBatch(e.target.value)} placeholder="For example, Reprint Dec 2026" />
          </Field>
          <Field label="Note (optional)">
            <Input value={replaceNote} maxLength={240} onChange={(e) => setReplaceNote(e.target.value)} />
          </Field>
          <Field label={`Type ${expectedCode} to confirm`}>
            <Input
              value={confirmCode}
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(e) => setConfirmCode(e.target.value.toUpperCase())}
              className="uppercase tracking-wide tabular-nums"
              placeholder={expectedCode}
            />
          </Field>
        </div>
      </FloatingDialog>

      <FloatingDialog
        open={!!restoring}
        onClose={() => setRestoring(null)}
        size="sm"
        busy={pending}
        title="Make this card work again?"
        note={restoring ? nameOf(restoring) : undefined}
        footer={footer(
          <>
            <Button variant="ghost" onClick={() => setRestoring(null)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => restoring && run(() => restoreStaffCard(restoring.token), 'The old card works again.', () => setRestoring(null))}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Restore card
            </Button>
          </>,
        )}
      >
        <p className="text-sm leading-relaxed text-pretty text-ink-2">
          Do this only if the card was cancelled by mistake or has been found. Any newer card given to {nameOf(restoring)} stops working.
        </p>
      </FloatingDialog>

      <FloatingDialog
        open={!!reassigning}
        onClose={() => setReassigning(null)}
        size="md"
        busy={pending}
        focusSelector={null}
        title="Give this card to someone else?"
        note={reassigning?.full_name ? `Printed card of ${reassigning.full_name}` : 'Printed card with no holder'}
        footer={footer(
          <>
            <Button variant="ghost" onClick={() => setReassigning(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || !target}
              onClick={() =>
                reassigning &&
                target &&
                run(
                  () => reassignStaffCard({ token: reassigning.token, newProfileId: target.id, note: reassignNote }),
                  `The card now shows ${target.full_name}.`,
                  () => setReassigning(null),
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Give card
            </Button>
          </>,
        )}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-pretty text-ink-2">
            The card already printed starts showing the person you choose. Use this when someone is given a new account and keeps the same card.
          </p>
          <Field label="Give it to">
            <Select value={targetProfileId} onChange={(e) => setTargetProfileId(e.target.value)}>
              <option value="">Choose a person</option>
              {staffOptions
                .filter((o) => o.is_active && o.id !== reassigning?.profile_id)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.full_name} ({o.employee_code ?? 'no Staff ID'})
                  </option>
                ))}
            </Select>
          </Field>
          {target ? (
            <ul role="status" className="flex flex-col gap-1 rounded-card border border-gold/45 bg-gold/[0.1] px-4 py-3 text-sm text-ink">
              <li>{target.full_name}&apos;s own printed card is cancelled.</li>
              {holderNeedsNewCard ? <li>{nameOf(reassigning)} gets a new card, which needs printing.</li> : null}
            </ul>
          ) : null}
          <Field label="Note (optional)">
            <Input value={reassignNote} maxLength={240} onChange={(e) => setReassignNote(e.target.value)} />
          </Field>
        </div>
      </FloatingDialog>

      <FloatingDialog
        open={!!editingMeta}
        onClose={() => setEditingMeta(null)}
        size="md"
        busy={pending}
        title="More settings"
        note={editingMeta ? nameOf(editingMeta) : undefined}
        footer={footer(
          <>
            <Button variant="ghost" onClick={() => setEditingMeta(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                editingMeta &&
                run(
                  () =>
                    updateStaffCardMeta({
                      token: editingMeta.token,
                      batchLabel: metaBatch,
                      redirectUrl: metaRedirect,
                      // Nothing on this screen edits these; they are sent back as they are so a save never clears them.
                      customMetaJson: JSON.stringify(editingMeta.custom_meta ?? {}),
                    }),
                  'Card settings saved.',
                  () => setEditingMeta(null),
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save
            </Button>
          </>,
        )}
      >
        <div className="flex flex-col gap-4">
          <Field label="Print batch name">
            <Input value={metaBatch} maxLength={120} onChange={(e) => setMetaBatch(e.target.value)} placeholder="For example, Dec 2026 batch" />
          </Field>
          <Field label="Open a different web page instead (optional)" hint="Leave empty to show the normal ID card. The address must start with https://.">
            <Input value={metaRedirect} onChange={(e) => setMetaRedirect(e.target.value)} />
          </Field>
        </div>
      </FloatingDialog>
    </div>
  );
}
