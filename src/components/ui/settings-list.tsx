import * as React from 'react';
import Link from '@/components/app-link';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A grouped list in the iOS Settings manner: a small title, then one rounded card of hairline-divided rows. Every row is an icon, a
 * short label, one line of current state and a chevron; the detail lives behind the tap (a `FloatingDialog`), never on the page.
 * `id` lets a link land on the group (`/account#company`).
 */
export function SettingsGroup({ title, id, children, className }: { title?: string; id?: string; children: React.ReactNode; className?: string }) {
  const headingId = id ? `${id}-h` : undefined;
  return (
    <section id={id} aria-labelledby={title ? headingId : undefined} className={cn('flex scroll-mt-20 flex-col gap-2', className)}>
      {title ? (
        <h2 id={headingId} className="micro px-1 text-muted">
          {title}
        </h2>
      ) : null}
      <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">{children}</div>
    </section>
  );
}

const ROW =
  'flex min-h-14 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary';

type Tone = 'default' | 'danger' | 'primary';
// Quiet line icons, no filled tile: the label carries the row, the icon only helps the eye find it.
const ICON_TONE: Record<Tone, string> = { default: 'text-ink-2', danger: 'text-danger', primary: 'text-primary' };
const LABEL_TONE: Record<Tone, string> = { default: 'text-ink', danger: 'text-danger', primary: 'text-primary' };

function RowBody({ icon, label, value, badge, chevron, tone }: { icon?: React.ReactNode; label: string; value?: React.ReactNode; badge?: React.ReactNode; chevron: boolean; tone: Tone }) {
  return (
    <>
      {icon ? (
        <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center [&_svg]:size-5 [&_svg]:stroke-[1.5]', ICON_TONE[tone])}>
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[15px] leading-snug font-medium', LABEL_TONE[tone])}>{label}</span>
        {value ? <span className="mt-0.5 block line-clamp-2 text-[13px] leading-snug text-muted">{value}</span> : null}
      </span>
      {badge}
      {chevron ? <ChevronRight className="size-4 shrink-0 text-muted/80" strokeWidth={1.5} aria-hidden /> : null}
    </>
  );
}

type RowProps = {
  icon?: React.ReactNode;
  label: string;
  /** One line of current state. */
  value?: React.ReactNode;
  /** A trailing pill (a count, "New"). */
  badge?: React.ReactNode;
  /** `primary` marks the one main action of a group (Approve dealer); `danger` a destructive one. */
  tone?: Tone;
  /** A button row that is waiting on something (a save in flight). */
  disabled?: boolean;
  className?: string;
} & (
  | { href: string; prefetch?: boolean; onClick?: undefined; submit?: undefined }
  | { href?: undefined; onClick: () => void; submit?: undefined }
  | { href?: undefined; onClick?: undefined; submit: true }
);

/**
 * One row. With `href` it is a link, with `onClick` a button that opens something (marked as opening a dialog), with `submit` the
 * submit button of the form around it (Sign out). The chevron says "there is more behind this"; a submit row has none.
 */
export function SettingsRow({ icon, label, value, badge, tone = 'default', disabled, className, ...rest }: RowProps & Pick<React.ComponentProps<'button'>, 'aria-haspopup' | 'aria-expanded'>) {
  const cls = cn(ROW, 'press hover:bg-tint/55 disabled:pointer-events-none disabled:opacity-55', className);
  if (rest.href !== undefined && /^https?:\/\//.test(rest.href)) {
    // Another site (WhatsApp): a plain anchor in a new tab, never the app router.
    return (
      <a href={rest.href} target="_blank" rel="noreferrer" className={cls}>
        <RowBody icon={icon} label={label} value={value} badge={badge} chevron tone={tone} />
      </a>
    );
  }
  if (rest.href !== undefined) {
    return (
      <Link href={rest.href} prefetch={rest.prefetch} className={cls}>
        <RowBody icon={icon} label={label} value={value} badge={badge} chevron tone={tone} />
      </Link>
    );
  }
  if (rest.submit) {
    return (
      <button type="submit" className={cls}>
        <RowBody icon={icon} label={label} value={value} badge={badge} chevron={false} tone={tone} />
      </button>
    );
  }
  return (
    <button type="button" disabled={disabled} onClick={rest.onClick} aria-haspopup={rest['aria-haspopup'] ?? 'dialog'} aria-expanded={rest['aria-expanded']} className={cls}>
      <RowBody icon={icon} label={label} value={value} badge={badge} chevron tone={tone} />
    </button>
  );
}

/** A row that only states a fact (Partner ID, firm name): label left, value right, nothing to tap. */
export function SettingsInfoRow({ icon, label, value }: { icon?: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3.5 px-4 py-3">
      {icon ? (
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center text-ink-2 [&_svg]:size-5 [&_svg]:stroke-[1.5]">
          {icon}
        </span>
      ) : null}
      <span className="shrink-0 text-[15px] font-medium text-ink">{label}</span>
      <span className="min-w-0 flex-1 text-right text-[14px] break-words text-muted tabular-nums">{value}</span>
    </div>
  );
}
