import type { Metadata } from 'next';
import Link from 'next/link';
import { ScrollText, Trophy } from 'lucide-react';
import { LedgerPanel, groupByMonth, ledgerRow } from '@/components/ledger';
import { PillLinks } from '@/components/pill-links';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import { requireRole } from '@/lib/auth/session';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { CHANNEL_LABEL, SEGMENTS, SEGMENT_LABEL, SESSION_BRANDS, SESSION_BRAND_LABEL, VISIT_CHANNELS } from '@/lib/customer-shared';
import { formatINR } from '@/lib/money';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABEL,
  getDaySplit,
  getScoreboard,
  istDays,
  listPriceAudit,
  parseDay,
  type AuditFilters,
  type DaySplit,
  type Scoreboard,
} from '@/lib/scoreboard';
import { cn } from '@/lib/utils';
import { CopySummary } from './copy-summary';
import { DateControls } from './date-controls';

export const metadata: Metadata = { title: 'Scoreboard & Audit' };
export const dynamic = 'force-dynamic';

const dayName = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
const stamp = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' });
const whole = (n: number) => formatINR(Math.round(n), { whole: true });

type Search = AuditFilters & { tab?: string };

export default async function ScoreboardPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireRole(['super_admin']); // owner only: the /admin layout also admits catalogue editors
  const sp = await searchParams;
  const tab = sp.tab === 'audit' ? 'audit' : 'board';

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-10">
      <h1 className="page-title">Scoreboard &amp; Audit</h1>
      <PillLinks
        variant="segmented"
        label="Scoreboard views"
        layoutId="scoreboard-tab"
        current={tab}
        items={[
          { key: 'board', label: 'Live Expo Scoreboard', href: '/admin/scoreboard' },
          { key: 'audit', label: 'B2B Price Audit Log', href: '/admin/scoreboard?tab=audit' },
        ]}
      />
      {tab === 'audit' ? <AuditTab filters={sp} /> : <BoardTab asked={sp.date} />}
    </div>
  );
}

const NOT_LOADED = 'If migration 026 has not been run in the Supabase SQL Editor yet, run it, then reload this page.';

async function BoardTab({ asked }: { asked?: string }) {
  const { today, yesterday } = istDays();
  const parsed = parseDay(asked);
  const date = parsed && parsed <= today ? parsed : today;
  const [board, split] = await Promise.all([getScoreboard(date), getDaySplit(date)]);
  const day = dayName.format(new Date(`${date}T12:00:00+05:30`));

  return (
    <div className="flex flex-col gap-5">
      <DateControls date={date} today={today} yesterday={yesterday} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{day}, India time</p>
        {board && split ? <CopySummary text={summaryText(day, board, split)} label={date === today ? "Copy today's summary" : 'Copy summary'} /> : null}
      </div>
      {board ? <Board board={board} split={split} /> : <ErrorNotice title="The scoreboard could not be loaded">{NOT_LOADED}</ErrorNotice>}
    </div>
  );
}

/** The day after, in words ("tomorrow" only reads right for today). */
const followUpLabel = (date: string) => (date === istDays().today ? 'Follow-ups due tomorrow' : 'Follow-ups due the next day');

function splitRows(board: Scoreboard, split: DaySplit) {
  const s = board.summary;
  const channelCount = { SHOWROOM: s.showroomVisits, PHONE: s.phoneVisits, EXPO: s.expoVisits, FIELD: s.fieldVisits };
  return {
    channels: VISIT_CHANNELS.map((c) => [CHANNEL_LABEL[c], channelCount[c]] as const),
    segments: SEGMENTS.map((k) => [SEGMENT_LABEL[k], split.segments[k]] as const),
    brands: SESSION_BRANDS.map((b) => [SESSION_BRAND_LABEL[b], split.brands[b]] as const),
  };
}

/** Plain text for WhatsApp. Counts, model names and codes only: never an amount, a customer name or a phone number. */
function summaryText(day: string, board: Scoreboard, split: DaySplit): string {
  const rows = splitRows(board, split);
  const line = (list: readonly (readonly [string, number])[]) => list.map(([label, n]) => `${label} ${n}`).join(', ');
  const models = board.topProducts.slice(0, 5).map((p, i) => `${i + 1}. ${p.name} (${p.sku})`);
  return [
    `INDFURN, ${day}`,
    '',
    `Visits: ${board.summary.totalVisits}`,
    `By channel: ${line(rows.channels)}`,
    `By customer type: ${line(rows.segments)}`,
    `By catalogue: ${line(rows.brands)}`,
    '',
    'Top models:',
    ...(models.length ? models : ['None yet']),
    '',
    `${followUpLabel(board.date)}: ${split.followUpsNextDay}`,
  ].join('\n');
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-panel border border-line bg-surface p-4 shadow-contact sm:p-5">
      <dt className="micro text-muted">{label}</dt>
      <dd className="text-[clamp(1.5rem,6vw,2.25rem)] leading-none font-bold tracking-[-0.03em] break-words text-ink tabular-nums">{value}</dd>
      {note ? <dd className="text-xs leading-relaxed text-muted tabular-nums">{note}</dd> : null}
    </div>
  );
}

function SplitList({ title, rows }: { title: string; rows: readonly (readonly [string, number])[] }) {
  return (
    <div className="min-w-0">
      <h3 className="micro text-muted">{title}</h3>
      <dl className="mt-2 flex flex-col gap-1.5">
        {rows.map(([label, n]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 text-sm">
            <dt className="min-w-0 truncate text-ink-2">{label}</dt>
            <dd className="font-semibold text-ink tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Board({ board, split }: { board: Scoreboard; split: DaySplit | null }) {
  const s = board.summary;
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Total visits" value={String(s.totalVisits)} note={`Showroom ${s.showroomVisits} · Phone ${s.phoneVisits} · Expo ${s.expoVisits} · Field ${s.fieldVisits}`} />
        <Tile label="Quotations" value={String(s.quotationsCount)} />
        <Tile label="Locked PIs" value={String(s.lockedPiCount)} />
        <Tile label="Locked PI value" value={whole(s.lockedPiValue)} note="Including GST" />
      </dl>

      {split ? (
        <section aria-label="Visit split" className="grid gap-5 rounded-panel border border-line bg-surface p-4 shadow-contact sm:grid-cols-3 sm:p-5">
          <SplitList title="Customer type" rows={splitRows(board, split).segments} />
          <SplitList title="Catalogue shown" rows={splitRows(board, split).brands} />
          <div className="min-w-0">
            <h3 className="micro text-muted">{followUpLabel(board.date)}</h3>
            <p className="mt-2 text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{split.followUpsNextDay}</p>
          </div>
        </section>
      ) : (
        <ErrorNotice title="The visit split could not be loaded">Reload this page to try again.</ErrorNotice>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section aria-labelledby="leaders-h" className="flex flex-col gap-3">
          <h2 id="leaders-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
            Sales Leaderboard
          </h2>
          {board.leaderboard.length ? (
            <ol className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {board.leaderboard.map((row, i) => {
                const idle = !row.visitsCount && !row.quotationsCount && !row.lockedPiCount;
                return (
                  <li key={row.staffId} className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className={cn('w-6 shrink-0 text-right text-sm font-bold tabular-nums', !idle && i < 3 ? 'text-gold-ink' : 'text-muted')}>{i + 1}</span>
                      <div className="min-w-0">
                        <p className={cn('truncate font-semibold', idle ? 'text-ink-2' : 'text-ink')}>{row.fullName}</p>
                        <p translate="no" className="text-xs text-muted tabular-nums">
                          {row.employeeCode}
                        </p>
                      </div>
                    </div>
                    <dl className="grid grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,2fr)] gap-2 pl-9 text-right sm:w-[22rem] sm:shrink-0 sm:pl-0">
                      <Figure label="Visits" value={String(row.visitsCount)} />
                      <Figure label="Quotes" value={String(row.quotationsCount)} />
                      <Figure label="Locked PIs" value={String(row.lockedPiCount)} />
                      <Figure label="₹ Closed" value={whole(row.lockedPiValue)} strong />
                    </dl>
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState icon={<Trophy />} title="No sales staff yet">
              Active sales staff and managers who handle customers or orders are ranked here.
            </EmptyState>
          )}
        </section>

        <section aria-labelledby="models-h" className="flex flex-col gap-3">
          <h2 id="models-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
            Top Viewed &amp; Quoted Models
          </h2>
          {board.topProducts.length ? (
            <ol className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {board.topProducts.map((p) => (
                <li key={p.productId}>
                  <Link href={`/products/${p.productId}`} className={cn(ledgerRow, 'flex items-center justify-between gap-3')}>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{p.name}</span>
                      <span className="block truncate text-xs text-muted tabular-nums">
                        {formatBrandLabel(p.brand)} · {p.sku}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted tabular-nums">
                      <span className="block text-sm font-semibold text-ink">{p.quotedQty} pcs quoted</span>
                      <span className="block">
                        {p.viewsCount} {p.viewsCount === 1 ? 'view' : 'views'}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className="rounded-panel border border-line bg-surface px-5 py-8 text-center text-sm text-muted">No product was viewed with a customer or quoted on this day.</p>
          )}
        </section>
      </div>
    </>
  );
}

function Figure({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-muted">{label}</dt>
      <dd className={cn('truncate text-sm tabular-nums', strong ? 'font-bold text-ink' : 'font-medium text-ink-2')}>{value}</dd>
    </div>
  );
}

async function AuditTab({ filters }: { filters: Search }) {
  const log = await listPriceAudit(filters);
  const filtered = Boolean(filters.q || filters.action || filters.date || filters.before);
  const older = new URLSearchParams({ tab: 'audit' });
  for (const key of ['q', 'action', 'date'] as const) if (filters[key]) older.set(key, filters[key]!);
  if (log?.next) older.set('before', String(log.next));

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        // a new set of filters remounts the fields, so Clear filters empties them
        key={`${filters.q ?? ''}|${filters.action ?? ''}|${filters.date ?? ''}`}
        className="grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-3"
      >
        <input type="hidden" name="tab" value="audit" />
        <Field label="Search">
          <Input type="search" name="q" autoComplete="off" maxLength={60} placeholder="Name, Staff ID, customer or SKU…" defaultValue={filters.q} />
        </Field>
        <Field label="Action">
          <Select name="action" defaultValue={filters.action ?? ''}>
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {AUDIT_ACTION_LABEL[a]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date">
          <Input type="date" name="date" defaultValue={filters.date} />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-3">
          <Button type="submit">Apply filters</Button>
          {filtered ? (
            <Link href="/admin/scoreboard?tab=audit" className="hit-44 text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
              Clear filters
            </Link>
          ) : null}
        </div>
      </form>

      {!log ? (
        <ErrorNotice title="The audit log could not be loaded">{NOT_LOADED}</ErrorNotice>
      ) : log.rows.length ? (
        <>
          <LedgerPanel
            label="B2B price audit log"
            groups={groupByMonth(log.rows, (r) => r.createdAt)}
            rowKey={(r) => String(r.id)}
            renderRow={(r) => (
              <div className="grid gap-x-4 gap-y-1 px-4 py-3.5 sm:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center sm:px-5">
                <p className="text-xs text-muted tabular-nums">{stamp.format(new Date(r.createdAt))}</p>
                <p className="min-w-0 truncate text-sm">
                  <span className="font-semibold text-ink">{r.actorName}</span>{' '}
                  <span translate="no" className="text-xs text-muted tabular-nums">
                    {r.actorCode}
                  </span>
                </p>
                <p className="min-w-0 text-sm break-words text-ink-2">
                  {AUDIT_ACTION_LABEL[r.action]}
                  {r.productSku ? (
                    <span translate="no" className="font-semibold text-ink tabular-nums">
                      {' '}
                      {r.productSku}
                    </span>
                  ) : null}
                  <span className="block text-xs text-muted">{r.customerName ? `Customer: ${r.customerName}` : 'No active customer'}</span>
                </p>
              </div>
            )}
          />
          {log.next ? (
            <Link href={`/admin/scoreboard?${older.toString()}`} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
              Older entries
            </Link>
          ) : null}
        </>
      ) : (
        <EmptyState icon={<ScrollText />} title={filtered ? 'No entry matches these filters' : 'Nothing logged yet'}>
          {filtered ? 'Change or clear the filters.' : 'Staff switching to B2B prices or opening a product with dealer price are listed here.'}
        </EmptyState>
      )}
    </div>
  );
}
