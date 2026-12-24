import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import Link from '@/components/app-link';
import { ChartNoAxesColumn, ScrollText } from 'lucide-react';
import { LedgerPanel, groupByMonth, ledgerRow } from '@/components/ledger';
import { PillLinks } from '@/components/pill-links';
import { Button, buttonVariants } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select } from '@/components/ui/form';
import { DateInput } from '@/components/ui/date-input';
import { ErrorNotice } from '@/components/ui/notice';
import { requireRole } from '@/lib/auth/session';
import { monthStart, weekStart } from '@/lib/ist-date';
import { CHANNEL_LABEL, SEGMENTS, SEGMENT_LABEL, SESSION_BRANDS, SESSION_BRAND_LABEL, VISIT_CHANNELS } from '@/lib/customer-shared';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABEL,
  daysBetween,
  getDaySplit,
  getRangeBoard,
  getScoreboard,
  istDays,
  listPriceAudit,
  parseDay,
  type AuditFilters,
  type DaySplit,
  type Scoreboard,
} from '@/lib/scoreboard';
import { cn } from '@/lib/utils';
import { DateControls } from './date-controls';

export const metadata: Metadata = { title: 'Sales performance' };
export const dynamic = 'force-dynamic';

const stamp = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' });

type Search = AuditFilters & { tab?: string; range?: string };

export default async function ScoreboardPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireRole(['super_admin']); // owner only: the /admin layout also admits catalogue editors
  const sp = await searchParams;
  const tab = sp.tab === 'audit' ? 'audit' : 'board';

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Sales performance</h1>
      </div>
      <PillLinks
        variant="segmented"
        label="Sales performance views"
        layoutId="scoreboard-tab"
        current={tab}
        items={[
          { key: 'board', label: 'Performance', href: '/admin/scoreboard' },
          { key: 'audit', label: 'Dealer price log', href: '/admin/scoreboard?tab=audit' },
        ]}
      />
      {tab === 'audit' ? (
        <AuditTab filters={sp} />
      ) : (
        <BoardTab asked={sp.date} range={sp.range === 'month' ? 'month' : sp.range === 'week' ? 'week' : 'day'} />
      )}
    </div>
  );
}

const NOT_LOADED = 'This feature is awaiting a system update. Contact technical support.';

async function BoardTab({ asked, range }: { asked?: string; range: 'day' | 'week' | 'month' }) {
  const { today, yesterday } = istDays();
  const parsed = parseDay(asked);
  const date = range === 'day' && parsed && parsed <= today ? parsed : today;
  const dayBefore = istDays(Date.parse(`${date}T12:00:00+05:30`)).yesterday;
  // This week runs Monday to today (compared with last week); This month runs from the 1st to today (no prior-period call).
  const days = range === 'month' ? daysBetween(monthStart(today), today) : range === 'week' ? daysBetween(weekStart(today), today) : [date];
  const earlier =
    range === 'week'
      ? days.map((d) => new Date(Date.parse(`${d}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10))
      : range === 'day'
        ? [dayBefore]
        : null;
  const [board, split, prior] = await Promise.all([
    range === 'day' ? getScoreboard(date) : getRangeBoard(days),
    getDaySplit(days[0], date),
    earlier ? (range === 'week' ? getRangeBoard(earlier) : getScoreboard(dayBefore)) : Promise.resolve(null),
  ]);
  const period: Period =
    range === 'month'
      ? { when: 'this month', before: '', label: '', href: null, today: true }
      : range === 'week'
        ? { when: 'this week', before: 'last week', label: 'Last week', href: null, today: true }
        : {
            when: date === today ? 'today' : 'on this day',
            before: date === today ? 'yesterday' : 'the day before',
            label: date === today ? 'Yesterday' : 'The day before',
            href: `/admin/scoreboard?date=${dayBefore}`,
            today: date === today,
          };

  return (
    <div className="flex flex-col gap-5">
      <DateControls date={date} today={today} yesterday={yesterday} range={range} />
      {board ? (
        <Board board={board} split={split} period={period} prior={prior ? { visits: prior.summary.totalVisits, quotes: prior.summary.quotationsCount } : null} />
      ) : (
        <ErrorNotice title="Unable to load sales performance">{NOT_LOADED}</ErrorNotice>
      )}
    </div>
  );
}

/** How the chosen day or week reads. `href` opens the earlier period, where the address can name it. */
type Period = { when: string; before: string; label: string; href: string | null; today: boolean };

function splitRows(board: Scoreboard, split: DaySplit) {
  const s = board.summary;
  const channelCount = { SHOWROOM: s.showroomVisits, PHONE: s.phoneVisits, EXPO: s.expoVisits, FIELD: s.fieldVisits };
  return {
    channels: VISIT_CHANNELS.map((c) => [CHANNEL_LABEL[c], channelCount[c]] as const),
    segments: SEGMENTS.map((k) => [SEGMENT_LABEL[k], split.segments[k]] as const),
    brands: SESSION_BRANDS.map((b) => [SESSION_BRAND_LABEL[b], split.brands[b]] as const),
  };
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-panel border border-line bg-surface p-4 shadow-contact sm:p-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-[clamp(1.5rem,6vw,2.25rem)] leading-none font-bold tracking-[-0.03em] break-words text-ink tabular-nums">{value}</dd>
      {note ? <dd className="text-[13px] text-muted tabular-nums">{note}</dd> : null}
    </div>
  );
}

function SplitList({ title, rows }: { title: string; rows: readonly (readonly [string, number])[] }) {
  const shown = rows.filter(([, n]) => n > 0);
  return (
    <div className="min-w-0">
      <h3 className="text-[13px] font-semibold text-ink-2">{title}</h3>
      {shown.length ? null : <p className="mt-2 text-sm text-muted">None</p>}
      <dl className="mt-2 flex flex-col gap-1.5">
        {shown.map(([label, n]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 text-sm">
            <dt className="min-w-0 truncate text-ink-2">{label}</dt>
            <dd className="font-semibold text-ink tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type Prior = { visits: number; quotes: number };
const nVisits = (n: number) => `${n} ${n === 1 ? 'visit' : 'visits'}`;
const nQuotes = (n: number) => `${n} ${n === 1 ? 'quotation' : 'quotations'}`;

function Board({ board, split, period, prior }: { board: Scoreboard; split: DaySplit | null; period: Period; prior: Prior | null }) {
  const s = board.summary;
  const isToday = period.today;
  const when = period.when;
  // A place in a ranking is earned: people with nothing on the day are named below it, without a number.
  const active = board.leaderboard.filter((r) => r.visitsCount || r.quotationsCount);
  const idle = board.leaderboard.filter((r) => !r.visitsCount && !r.quotationsCount);

  if (!s.totalVisits && !s.quotationsCount && !active.length) {
    return (
      <section className="rounded-panel border border-line bg-surface p-5 shadow-contact sm:p-6">
        <h2 className="font-display text-2xl leading-[1.15] text-balance text-ink">{isToday ? `No visits or quotations yet ${when}` : `No visits or quotations ${when}`}</h2>
        {prior ? (
          <p className="mt-2 text-[15px] text-ink-2 tabular-nums">
            {period.label} had {prior.visits || prior.quotes ? `${nVisits(prior.visits)} and ${nQuotes(prior.quotes)}` : 'none either'}.
          </p>
        ) : null}
        {split?.followUpsNextDay ? (
          <p className="mt-1 text-[15px] text-ink-2 tabular-nums">
            {split.followUpsNextDay} {split.followUpsNextDay === 1 ? 'follow-up is' : 'follow-ups are'} due {isToday ? 'tomorrow' : 'the next day'}.
          </p>
        ) : null}
        {period.href && prior && (prior.visits || prior.quotes) ? (
          <Link href={period.href} replace scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'mt-4')}>
            Show {period.before}
          </Link>
        ) : null}
      </section>
    );
  }

  return (
    <>
      {/* Locked PIs and their value are not shown: PI locking was retired (028), so both would read zero for ever. */}
      <dl className="grid grid-cols-2 gap-3">
        <Tile label="Visits" value={String(s.totalVisits)} note={prior ? `${period.label}: ${prior.visits}` : undefined} />
        <Tile label="Quotations" value={String(s.quotationsCount)} note={prior ? `${period.label}: ${prior.quotes}` : undefined} />
      </dl>

      {split ? (
        <section aria-label="Visit split" className="grid gap-5 rounded-panel border border-line bg-surface p-4 shadow-contact sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
          <SplitList title="Kind of visit" rows={splitRows(board, split).channels} />
          <SplitList title="Customer type" rows={splitRows(board, split).segments} />
          <SplitList title="Catalogue shown" rows={splitRows(board, split).brands} />
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink-2">{isToday ? 'Follow-ups due tomorrow' : 'Follow-ups due the next day'}</h3>
            <p className="mt-2 text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{split.followUpsNextDay}</p>
          </div>
        </section>
      ) : (
        <ErrorNotice title="Unable to load the visit summary">Reload this page to try again.</ErrorNotice>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section aria-labelledby="leaders-h" className="flex flex-col gap-3">
          <h2 id="leaders-h" className="text-lg font-semibold text-ink">
            Sales team
          </h2>
          {active.length ? (
            <ol className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {active.map((row, i) => (
                <li key={row.staffId} className="flex min-h-14 items-center gap-3 px-4 py-2.5 sm:px-5">
                  <span className="w-5 shrink-0 text-right text-sm font-semibold text-muted tabular-nums">{i + 1}</span>
                  <p className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{row.fullName}</p>
                  <p className="shrink-0 text-sm text-ink-2 tabular-nums">
                    {[row.visitsCount ? nVisits(row.visitsCount) : null, row.quotationsCount ? nQuotes(row.quotationsCount) : null].filter(Boolean).join(', ')}
                  </p>
                </li>
              ))}
            </ol>
          ) : board.leaderboard.length ? (
            <p className="rounded-panel border border-line bg-surface px-5 py-6 text-sm text-muted">No visit or quotation by the sales team {when}.</p>
          ) : (
            <EmptyState icon={<ChartNoAxesColumn />} title="No sales staff yet">
              Active sales staff and managers who handle customers or quotations are ranked here.
            </EmptyState>
          )}
          {idle.length ? (
            <Disclosure label={`Nothing ${isToday ? 'yet ' : ''}${when} (${idle.length})`}>
              <p className="text-sm leading-relaxed text-ink-2">{idle.map((r) => r.fullName).join(', ')}</p>
            </Disclosure>
          ) : null}
        </section>

        <section aria-labelledby="models-h" className="flex flex-col gap-3">
          <h2 id="models-h" className="text-lg font-semibold text-ink">
            Most viewed and quoted
          </h2>
          {board.topProducts.length ? (
            <ol className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
              {board.topProducts.map((p) => (
                <li key={p.productId}>
                  <Link href={`/products/${p.productId}`} className={cn(ledgerRow, 'flex items-center justify-between gap-3')}>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{p.name}</span>
                      <span translate="no" className="block truncate text-[13px] text-muted">
                        {p.sku}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted tabular-nums">
                      <span className="block text-sm font-semibold text-ink">
                        {p.quotedQty ? `${p.quotedQty} ${p.quotedQty === 1 ? 'piece' : 'pieces'} quoted` : ''}
                      </span>
                      <span className="block">
                        {p.viewsCount} {p.viewsCount === 1 ? 'view' : 'views'}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className="rounded-panel border border-line bg-surface px-5 py-8 text-center text-sm text-muted">No product activity {when}.</p>
          )}
        </section>
      </div>
    </>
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
          <Input type="search" name="q" autoComplete="off" maxLength={60} placeholder="Name, customer or code" defaultValue={filters.q} />
        </Field>
        <Field label="What was done">
          <Select name="action" defaultValue={filters.action ?? ''}>
            <option value="">Anything</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {AUDIT_ACTION_LABEL[a]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Day">
          <DateInput name="date" defaultValue={filters.date} />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-3">
          <Button type="submit" variant="outline">Apply filters</Button>
          {filtered ? (
            <Link href="/admin/scoreboard?tab=audit" className="hit-44 text-sm text-muted underline-offset-4 hover:text-ink hover:underline">
              Clear filters
            </Link>
          ) : null}
        </div>
      </form>

      {!log ? (
        <ErrorNotice title="Unable to load the price log">{NOT_LOADED}</ErrorNotice>
      ) : log.rows.length ? (
        <>
          <LedgerPanel
            label="Dealer price log"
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
                  <span className="block text-xs text-muted">{r.customerName ? `Customer: ${r.customerName}` : 'No customer at the time'}</span>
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
        <EmptyState icon={<ScrollText />} title={filtered ? 'No entries match these filters' : 'No entries logged'}>
          {filtered ? 'Change or clear the filters.' : 'Each time someone shows dealer prices, it is listed here.'}
        </EmptyState>
      )}
    </div>
  );
}
