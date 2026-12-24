'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ListChecks } from 'lucide-react';
import Link from '@/components/app-link';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Select } from '@/components/ui/form';
import { CHANNEL_LABEL, OUTCOME_LABEL, TOOL_WORDS, type Channel, type Outcome } from '@/lib/mcp/activity';
import { cn } from '@/lib/utils';

export type ActivityRow = {
  id: number;
  name: string;
  channel: Channel;
  /** The tool in plain English. */
  action: string;
  summary: string | null;
  count: number | null;
  outcome: Outcome;
  /** Indian date and time, made on the server. */
  at: string;
};
type Filter = { person: string | null; tool: string | null; page: number };

const TONE: Record<Outcome, string> = {
  ok: 'border-ok/25 bg-ok/[0.06] text-ok',
  denied: 'border-danger/25 bg-danger/[0.05] text-danger',
  rate_limited: 'border-gold/40 bg-gold-soft/40 text-gold-ink',
  error: 'border-danger/25 bg-danger/[0.05] text-danger',
};

function href({ person, tool, page }: Filter): string {
  const q = new URLSearchParams({ tab: 'activity' });
  if (person) q.set('person', person);
  if (tool) q.set('tool', tool);
  if (page > 1) q.set('page', String(page));
  return `/admin/ai-access?${q}`;
}

/** What each key was used for. The words come from what was asked, already cleaned of keys, amounts and contact details. */
export function ActivityTab({ rows, older, people, filter }: { rows: ActivityRow[]; older: boolean; people: { value: string; label: string }[]; filter: Filter }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (next: Partial<Filter>) => start(() => router.replace(href({ ...filter, page: 1, ...next }), { scroll: false }));
  const filtered = filter.person !== null || filter.tool !== null;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Person">
          <Select value={filter.person ?? ''} onChange={(e) => go({ person: e.target.value || null })}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Action">
          <Select value={filter.tool ?? ''} onChange={(e) => go({ tool: e.target.value || null })}>
            <option value="">All actions</option>
            {Object.entries(TOOL_WORDS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {rows.length ? (
        <ul aria-busy={pending} className={cn('divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact transition-opacity', pending && 'opacity-60')}>
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-1.5 px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[15px] font-semibold break-words text-ink">{r.name}</span>
                <Badge>{CHANNEL_LABEL[r.channel]}</Badge>
                <span className={cn('ml-auto rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', TONE[r.outcome])}>{OUTCOME_LABEL[r.outcome]}</span>
              </div>
              <p className="text-sm break-words text-pretty text-ink-2">
                {r.action}
                {r.summary ? <span className="text-ink">: {r.summary}</span> : null}
              </p>
              <p className="text-[13px] text-muted tabular-nums">
                {r.at}
                {r.count !== null ? (
                  <>
                    <span aria-hidden> · </span>
                    {r.count.toLocaleString('en-IN')} {r.count === 1 ? 'result' : 'results'}
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<ListChecks />} title={filtered || filter.page > 1 ? 'Nothing matches' : 'No activity yet'}>
          {filtered || filter.page > 1 ? 'Choose another person or action.' : 'Every question an assistant asks INDFURN appears here.'}
        </EmptyState>
      )}

      {filter.page > 1 || older ? (
        <nav aria-label="Activity pages" className="flex justify-between gap-2">
          {filter.page > 1 ? (
            <Link href={href({ ...filter, page: filter.page - 1 })} className={buttonVariants({ variant: 'outline' })}>
              Newer
            </Link>
          ) : (
            <span />
          )}
          {older ? (
            <Link href={href({ ...filter, page: filter.page + 1 })} className={buttonVariants({ variant: 'outline' })}>
              Older
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
