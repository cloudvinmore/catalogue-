'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import {
  ArrowLeftRight,
  ExternalLink,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { TRAY } from '@/components/ui/pill-styles';
import { runSafeAction } from '@/lib/net-action';
import type { CardOriginStatus } from '@/lib/qr/base-url';
import { checkVinmoreEmblem } from '@/lib/qr/id-card';
import { formatRelativeScanTime, formatScanTimeIst } from '@/lib/staff-card-scans-shared';
import {
  CARD_REPLACE_REASONS,
  CARD_REPLACE_REASON_LABEL,
  maskCardToken,
  type CardPrintExportRow,
  type CardReplaceReason,
  type StaffCardRegistryRow,
  type StaffCardStatus,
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

type StatusFilter = 'All' | StaffCardStatus;
type Tab = 'cards' | 'exports';

const STATUS_BADGE: Record<StaffCardStatus, string> = {
  ACTIVE: 'border-ok/30 bg-ok/[0.08] text-ok',
  PAUSED: 'border-gold/45 bg-gold/[0.12] text-gold-ink',
  REVOKED: 'border-danger/35 bg-danger/[0.09] text-danger',
};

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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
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
  const [metaJson, setMetaJson] = useState('{}');

  useEffect(() => {
    void checkVinmoreEmblem().then((ok) => setVinmoreMissing(!ok));
  }, []);

  const counts = useMemo(() => {
    const out = { All: cards.length, ACTIVE: 0, PAUSED: 0, REVOKED: 0 };
    for (const c of cards) out[c.status] += 1;
    return out;
  }, [cards]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return cards.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (!needle) return true;
      return `${c.full_name ?? ''} ${c.employee_code ?? ''} ${c.batch_label ?? ''} ${c.organisation ?? ''} ${c.token}`
        .toLowerCase()
        .includes(needle);
    });
  }, [cards, statusFilter, q]);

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

  return (
    <div className="flex flex-col gap-4">
      {/* Health banner */}
      <div className="grid gap-3 md:grid-cols-2">
        <div
          className={cn(
            'flex items-start gap-3 rounded-card border p-3.5 text-sm',
            originStatus.isProductionSafe ? 'border-ok/25 bg-ok/[0.05]' : 'border-danger/35 bg-danger/[0.06]',
          )}
        >
          {originStatus.isProductionSafe ? (
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-ok" aria-hidden />
          ) : (
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
          )}
          <div className="min-w-0">
            <p className="font-semibold text-ink">
              {originStatus.isProductionSafe ? 'Permanent QR origin locked' : 'Non-production QR origin'}
            </p>
            <p className="mt-0.5 truncate font-mono text-xs text-ink-2">
              {originStatus.origin.toUpperCase()}/I/&lt;48-HEX&gt;
            </p>
            {originStatus.reason ? <p className="mt-1 text-xs text-danger">{originStatus.reason}</p> : null}
          </div>
        </div>

        <div className="flex items-start justify-between gap-3 rounded-card border border-line bg-surface p-3.5 text-sm">
          <div className="min-w-0">
            <p className="font-semibold text-ink">Digital Marketing print access</p>
            <p className="mt-0.5 text-xs text-muted">
              DOJ, blood group &amp; emergency exports:{' '}
              <strong className={mediaPrintDetailsEnabled ? 'text-gold-ink' : 'text-ink'}>
                {mediaPrintDetailsEnabled ? 'Allowed (audited)' : 'Owner only'}
              </strong>
            </p>
            {vinmoreMissing ? (
              <p className="mt-1 text-xs font-medium text-gold-ink">
                Missing public/icons/qr-emblem-vinmore.png — Vinmore QRs print with a clean empty center.
              </p>
            ) : null}
          </div>
          <Link href="/account#company" className="shrink-0 text-xs font-semibold text-primary underline underline-offset-4">
            Settings
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Kpi label="Active cards" value={counts.ACTIVE} tone="ok" />
        <Kpi label="Paused" value={counts.PAUSED} tone={counts.PAUSED ? 'warn' : 'muted'} />
        <Kpi label="Revoked history" value={counts.REVOKED} tone={counts.REVOKED ? 'danger' : 'muted'} />
        <Kpi label="Print exports logged" value={exportsLog.length} tone="muted" />
      </div>

      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Permanent ID cards views" className={cn('inline-flex', TRAY)}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cards'}
            onClick={() => setTab('cards')}
            className={cn(
              'press hit-44 h-9 rounded-full px-4 text-sm font-semibold whitespace-nowrap',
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
              'press hit-44 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap',
              tab === 'exports' ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink',
            )}
          >
            <History className="size-4" aria-hidden />
            Export log ({exportsLog.length})
          </button>
        </div>

        <Link href="/admin/staff-media" className="text-sm font-semibold text-primary underline underline-offset-4">
          Open Print Export Studio &rarr;
        </Link>
      </div>

      {tab === 'cards' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-56">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Name, Staff ID, batch or token"
                aria-label="Search permanent cards"
                className="pl-10"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['All', 'ACTIVE', 'PAUSED', 'REVOKED'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={statusFilter === s}
                  onClick={() => setStatusFilter(s)}
                  className={cn(
                    'press-sm hit-44 h-10 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap',
                    statusFilter === s
                      ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink'
                      : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                  )}
                >
                  {s === 'All' ? `All (${counts.All})` : `${s[0]}${s.slice(1).toLowerCase()} (${counts[s]})`}
                </button>
              ))}
            </div>
          </div>

          {filtered.length ? (
            <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {filtered.map((c) => (
                <li key={c.token} className={cn('flex flex-col gap-3 p-4', c.status === 'REVOKED' && 'bg-paper')}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p translate="no" className="text-[15px] font-semibold text-ink">
                          {c.full_name ?? 'Unassigned card'}
                        </p>
                        {c.employee_code ? (
                          <span translate="no" className="text-xs font-semibold text-muted tabular-nums">
                            {c.employee_code}
                          </span>
                        ) : null}
                        <Badge className={STATUS_BADGE[c.status]}>{c.status}</Badge>
                        {c.profile_id && !c.profile_active ? <Badge className="border-danger/30 bg-danger/[0.06] text-danger">Account off</Badge> : null}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                        <span className="font-mono">{maskCardToken(c.token)}</span>
                        {c.organisation ? <span>{c.organisation}</span> : null}
                        {c.batch_label ? <span>Batch: {c.batch_label}</span> : null}
                        <span>Scans (30d): {c.scans_30d}</span>
                        {c.last_scan_at ? (
                          <span>
                            Last scan {formatRelativeScanTime(c.last_scan_at)}
                            {c.last_scan_city ? ` · ${c.last_scan_city}` : ''}
                          </span>
                        ) : null}
                      </p>
                      {c.pause_note && c.status === 'PAUSED' ? (
                        <p className="mt-1 text-xs text-gold-ink">Paused note: {c.pause_note}</p>
                      ) : null}
                      {c.status === 'REVOKED' && c.revoked_reason ? (
                        <p className="mt-1 text-xs text-danger">
                          Revoked ({CARD_REPLACE_REASON_LABEL[c.revoked_reason] ?? c.revoked_reason})
                          {c.revoked_note ? ` · ${c.revoked_note}` : ''}
                          {c.revoked_at ? ` · ${formatScanTimeIst(c.revoked_at)}` : ''}
                        </p>
                      ) : null}
                      {c.redirect_url ? (
                        <p className="mt-1 flex items-center gap-1 text-xs text-primary">
                          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate">Redirects to: {c.redirect_url}</span>
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {c.status === 'ACTIVE' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setPauseNote('');
                            setPausing(c);
                          }}
                        >
                          <Pause className="size-3.5" aria-hidden /> Pause
                        </Button>
                      ) : null}
                      {c.status === 'PAUSED' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => run(() => setCardPaused(c.token, 'ACTIVE'), 'Card resumed.')}
                        >
                          <Play className="size-3.5" aria-hidden /> Resume
                        </Button>
                      ) : null}
                      {c.status === 'REVOKED' && c.profile_id ? (
                        <Button variant="outline" size="sm" disabled={pending} onClick={() => setRestoring(c)}>
                          <RotateCcw className="size-3.5" aria-hidden /> Restore
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                          setTargetProfileId(c.profile_id ?? '');
                          setReassignNote('');
                          setReassigning(c);
                        }}
                      >
                        <ArrowLeftRight className="size-3.5" aria-hidden /> Reassign
                      </Button>
                      {c.status !== 'REVOKED' && c.profile_id ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            setReplaceReason('LOST');
                            setReplaceNote('');
                            setReplaceBatch('');
                            setConfirmCode('');
                            setReplacing(c);
                          }}
                        >
                          <RefreshCw className="size-3.5" aria-hidden /> Replace
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                          setMetaBatch(c.batch_label ?? '');
                          setMetaRedirect(c.redirect_url ?? '');
                          setMetaJson(JSON.stringify(c.custom_meta ?? {}, null, 2));
                          setEditingMeta(c);
                        }}
                      >
                        <Settings2 className="size-3.5" aria-hidden /> Advanced
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No cards match" compact>
              Clear your search or switch the status filter.
            </EmptyState>
          )}
        </div>
      ) : exportsLog.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {exportsLog.map((ex) => (
            <li key={ex.id} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">
                    {ex.export_kind === 'DESIGNER_PACK' ? 'Designer Pack (.zip)' : 'Bulk PVC PDF'}
                  </span>
                  <Badge>{ex.card_count} cards</Badge>
                  {ex.included_sensitive ? (
                    <Badge className="border-gold/45 bg-gold/[0.12] text-gold-ink">Included DOJ/blood/emergency</Badge>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted">
                  By {ex.exported_by_name}
                  {ex.exported_by_code ? ` (${ex.exported_by_code})` : ''}
                  {ex.layout ? ` · ${ex.layout}` : ''}
                </p>
              </div>
              <time dateTime={ex.created_at} className="shrink-0 text-xs text-muted tabular-nums">
                {formatScanTimeIst(ex.created_at)}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No print exports logged yet" compact>
          Bulk PVC PDF and Designer Pack downloads from Staff photos &amp; IDs will appear here.
        </EmptyState>
      )}

      {/* Pause modal */}
      <FloatingDialog
        open={!!pausing}
        onClose={() => setPausing(null)}
        size="sm"
        busy={pending}
        title="Pause physical card?"
        note={pausing ? `${pausing.full_name ?? 'Card'} (${pausing.employee_code ?? maskCardToken(pausing.token)})` : undefined}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setPausing(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                pausing &&
                run(() => setCardPaused(pausing.token, 'PAUSED', pauseNote), 'Card paused without breaking its printed QR.', () =>
                  setPausing(null),
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Pause card
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-2">
            Scanning this PVC card immediately shows a revoked warning — without destroying the printed QR. You can resume it anytime.
          </p>
          <Field label="Reason / note (optional)">
            <Input value={pauseNote} maxLength={240} onChange={(e) => setPauseNote(e.target.value)} placeholder="e.g. Temporarily misplaced at showroom" />
          </Field>
        </div>
      </FloatingDialog>

      {/* Replace (Lost/Stolen) modal with Staff ID confirmation */}
      <FloatingDialog
        open={!!replacing}
        onClose={() => setReplacing(null)}
        size="md"
        busy={pending}
        focusSelector={null}
        title="Replace lost or stolen PVC card?"
        note={replacing ? `${replacing.full_name ?? 'Staff'} (${expectedCode})` : undefined}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setReplacing(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pending || !codeConfirmed}
              onClick={() =>
                replacing?.profile_id &&
                run(
                  () =>
                    replaceStaffCard({
                      profileId: replacing.profile_id!,
                      reason: replaceReason,
                      note: replaceNote,
                      batchLabel: replaceBatch,
                    }),
                  'Old card marked revoked and new QR issued. Print a new PVC card for them.',
                  () => setReplacing(null),
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Permanently replace QR
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-4">
          <Alert tone="error" className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
            <span className="text-sm">
              The current printed PVC card immediately stops working and a new 192-bit token is issued. The old token stays in history so you can audit scans or restore a mistake.
            </span>
          </Alert>
          <Field label="Reason">
            <Select value={replaceReason} onChange={(e) => setReplaceReason(e.target.value as CardReplaceReason)}>
              {CARD_REPLACE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {CARD_REPLACE_REASON_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="New batch label (optional)">
            <Input value={replaceBatch} maxLength={120} onChange={(e) => setReplaceBatch(e.target.value)} placeholder="e.g. Reprint Dec 2026" />
          </Field>
          <Field label="Note (optional)">
            <Input value={replaceNote} maxLength={240} onChange={(e) => setReplaceNote(e.target.value)} placeholder="Details for audit trail" />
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

      {/* Restore modal */}
      <FloatingDialog
        open={!!restoring}
        onClose={() => setRestoring(null)}
        size="sm"
        busy={pending}
        title="Restore this revoked card?"
        note={restoring ? `${restoring.full_name ?? 'Staff'} · ${maskCardToken(restoring.token)}` : undefined}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setRestoring(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                restoring &&
                run(() => restoreStaffCard(restoring.token), 'Card restored as active.', () => setRestoring(null))
              }
            >
              Restore card
            </Button>
          </DialogActions>
        }
      >
        <p className="text-sm leading-relaxed text-ink-2">
          Only restore a card if it was revoked by mistake or found safely. The profile’s current replacement token will be marked revoked.
        </p>
      </FloatingDialog>

      {/* Reassign modal */}
      <FloatingDialog
        open={!!reassigning}
        onClose={() => setReassigning(null)}
        size="md"
        busy={pending}
        title="Reassign physical card token"
        note={reassigning ? maskCardToken(reassigning.token) : undefined}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setReassigning(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending || !targetProfileId}
              onClick={() =>
                reassigning &&
                run(
                  () => reassignStaffCard({ token: reassigning.token, newProfileId: targetProfileId, note: reassignNote }),
                  'Card token reassigned.',
                  () => setReassigning(null),
                )
              }
            >
              Reassign token
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-2">
            Links this existing printed QR token to another internal staff account (useful when recreating an account without reprinting the PVC card).
          </p>
          <Field label="Target staff member">
            <Select value={targetProfileId} onChange={(e) => setTargetProfileId(e.target.value)}>
              <option value="">Choose staff member</option>
              {staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({s.employee_code ?? 'no ID'}){s.is_active ? '' : ' — inactive'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Note (optional)">
            <Input value={reassignNote} maxLength={240} onChange={(e) => setReassignNote(e.target.value)} />
          </Field>
        </div>
      </FloatingDialog>

      {/* Advanced metadata / future redirect modal */}
      <FloatingDialog
        open={!!editingMeta}
        onClose={() => setEditingMeta(null)}
        size="md"
        busy={pending}
        title="Advanced card controls"
        note={editingMeta ? `${editingMeta.full_name ?? 'Card'} · ${maskCardToken(editingMeta.token)}` : undefined}
        footer={
          <DialogActions>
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
                      customMetaJson: metaJson,
                    }),
                  'Advanced card settings saved.',
                  () => setEditingMeta(null),
                )
              }
            >
              Save settings
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Print batch label">
            <Input value={metaBatch} maxLength={120} onChange={(e) => setMetaBatch(e.target.value)} placeholder="e.g. PVC Batch Dec 2026" />
          </Field>
          <Field
            label="Custom redirect URL (optional, future use)"
            hint="Leave blank to show the normal live ID card. Must start with https:// (active cards only)."
          >
            <Input value={metaRedirect} onChange={(e) => setMetaRedirect(e.target.value)} placeholder="https://indfurn.in/team/..." />
          </Field>
          <Field label="Custom JSON fields (future-proofing)" hint="Store future card attributes (e.g. branch map URL, bio, WhatsApp link) without changing printed QRs.">
            <Textarea value={metaJson} onChange={(e) => setMetaJson(e.target.value)} rows={4} className="font-mono text-xs" />
          </Field>
        </div>
      </FloatingDialog>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: number; tone: 'ok' | 'warn' | 'danger' | 'muted' }) {
  return (
    <div
      className={cn(
        'rounded-card border px-3.5 py-2.5',
        tone === 'ok' && 'border-ok/25 bg-ok/[0.05]',
        tone === 'warn' && 'border-gold/40 bg-gold/[0.09]',
        tone === 'danger' && 'border-danger/30 bg-danger/[0.06]',
        tone === 'muted' && 'border-line bg-surface',
      )}
    >
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-xl leading-none font-bold text-ink tabular-nums">{value}</p>
    </div>
  );
}
