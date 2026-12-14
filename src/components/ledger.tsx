import { cn } from '@/lib/utils';

const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const MONTH_KEY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Kolkata' });

export type MonthGroup<T> = { key: string; label: string; rows: T[] };

/** Splits rows that are already sorted newest first into consecutive month groups (India time), keeping their order. */
export function groupByMonth<T>(rows: T[], dateOf: (row: T) => string): MonthGroup<T>[] {
  const groups: MonthGroup<T>[] = [];
  for (const row of rows) {
    const d = new Date(dateOf(row));
    const key = MONTH_KEY.format(d);
    const last = groups.at(-1);
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, label: MONTH.format(d), rows: [row] });
  }
  return groups;
}

/**
 * One ledger: a single `surface` panel, a quiet month caption over each group, rows split by hairlines. `renderRow` returns the
 * row's inner content (usually one link); the panel owns the list markup, so every ledger in the app reads the same.
 */
export function LedgerPanel<T>({
  groups,
  rowKey,
  renderRow,
  label,
  className,
}: {
  groups: MonthGroup<T>[];
  rowKey: (row: T) => string;
  renderRow: (row: T) => React.ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <div aria-label={label} role="region" className={cn('divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface', className)}>
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={g.label ? `ledger-${g.key}` : undefined}>
          {g.label ? (
            <h2 id={`ledger-${g.key}`} className="micro border-b border-line bg-tint/55 px-4 py-2 text-muted sm:px-5">
              {g.label}
            </h2>
          ) : null}
          <ul className="divide-y divide-line">
            {g.rows.map((r) => (
              <li key={rowKey(r)} className="[contain-intrinsic-size:auto_76px] [content-visibility:auto]">
                {renderRow(r)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Ledger row link: full-width tap target with the hover wash; the row's own grid comes in `className`. */
export const ledgerRow = 'block px-4 py-3.5 transition-colors duration-150 hover:bg-tint/60 focus-visible:bg-tint/60 focus-visible:-outline-offset-2 sm:px-5';

/** A quiet status: a small coloured dot and the word in `ink-2`. Colour only reinforces the word. */
export function StatusDot({ dot, className, children }: { dot: string; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-ink-2', className)}>
      <span className={cn('size-1.5 shrink-0 rounded-full', dot)} aria-hidden />
      {children}
    </span>
  );
}
