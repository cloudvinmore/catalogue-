'use client';

import { useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { DateInput } from '@/components/ui/date-input';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { cn } from '@/lib/utils';

const pill = 'press-sm inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors';

/** Today, Yesterday, This week (from Monday) or any earlier day (India time). The control that is on is the only place the day is written. */
export function DateControls({ date, today, yesterday, week }: { date: string; today: string; yesterday: string; week: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const other = !week && date !== today && date !== yesterday;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending || undefined}>
      {(
        [
          [!week && date === today, 'Today', '/admin/scoreboard'],
          [!week && date === yesterday, 'Yesterday', `/admin/scoreboard?date=${yesterday}`],
          [week, 'This week', '/admin/scoreboard?range=week'],
        ] as const
      ).map(([on, label, href]) => (
        <Link key={label} href={href} replace scroll={false} aria-current={on ? 'page' : undefined} className={cn(pill, on ? FILTER_ON : 'border-line-strong bg-surface text-ink hover:bg-tint')}>
          {label}
        </Link>
      ))}
      <div className="min-w-36 flex-1 sm:max-w-48">
        <DateInput
          key={date}
          name="date"
          aria-label="Another day"
          placeholder="Another day"
          defaultValue={other ? date : ''}
          max={today}
          className={cn('rounded-full', other && FILTER_ON)}
          onChange={(e) => {
            const day = e.target.value;
            if (day && day <= today && day >= '2020-01-01') start(() => router.replace(day === today ? '/admin/scoreboard' : `/admin/scoreboard?date=${day}`, { scroll: false }));
          }}
        />
      </div>
    </div>
  );
}
