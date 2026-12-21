'use client';

import { useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

const pill = 'press-sm inline-flex h-11 items-center rounded-full border px-4 text-[13px] whitespace-nowrap';

/** Today, Yesterday or any earlier day (India time), and a Refresh that reads the day again. */
export function DateControls({ date, today, yesterday }: { date: string; today: string; yesterday: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const open = (day: string) => start(() => router.replace(day === today ? '/admin/scoreboard' : `/admin/scoreboard?date=${day}`, { scroll: false }));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {(
        [
          [today, 'Today', '/admin/scoreboard'],
          [yesterday, 'Yesterday', `/admin/scoreboard?date=${yesterday}`],
        ] as const
      ).map(([day, label, href]) => (
        <Link
          key={day}
          href={href}
          replace
          scroll={false}
          aria-current={date === day ? 'page' : undefined}
          className={cn(pill, date === day ? 'border-primary bg-primary font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:bg-tint hover:text-ink')}
        >
          {label}
        </Link>
      ))}
      <Input
        key={date}
        type="date"
        name="date"
        aria-label="Another date"
        defaultValue={date}
        max={today}
        className="w-auto min-w-40 tabular-nums"
        onChange={(e) => {
          const day = e.target.value;
          if (day && day <= today && day >= '2020-01-01') open(day);
        }}
      />
      <Button variant="outline" disabled={pending} onClick={() => start(() => router.refresh())} className="ml-auto">
        <RefreshCw className={cn(pending && 'animate-spin motion-reduce:animate-none')} aria-hidden /> Refresh
      </Button>
    </div>
  );
}
