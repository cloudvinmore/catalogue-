'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, ClipboardList, Inbox as InboxIcon, MessageSquareWarning, QrCode, ShieldAlert, Store } from 'lucide-react';
import Link from '@/components/app-link';
import { CountBadge } from '@/components/count-badge';
import { useBell } from '@/components/pending-count';
import { PushOptIn, resaveSubscription } from '@/components/push-opt-in';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/notice';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { SkeletonRows } from '@/components/ui/skeleton';
import { runSafeAction } from '@/lib/net-action';
import { loadInbox, markAlertRead, markAllAlertsRead } from '@/lib/notifications/actions';
import type { Inbox, InboxAlert, InboxQueue } from '@/lib/notifications/shared';
import { cn } from '@/lib/utils';

const QUEUE_ICON: Record<InboxQueue['key'], React.ReactNode> = {
  pending: <InboxIcon />,
  dealers: <Store />,
  complaints: <MessageSquareWarning />,
  blocked: <ShieldAlert />,
  pickup: <QrCode />,
  tasks: <ClipboardList />,
};

/**
 * The one place for "something needs you", in the staff top bar and the dealer header. The red number is only
 * what waits for this person where the dock shows none; unread news lights a small dot (`useBell`, seeded by the layout). The panel reads its content when it is opened
 * and never before: what is waiting first, then the last 30 alerts. `alerts`: this login can be sent alerts at all, so the panel
 * offers to turn them on for this device.
 */
export function AlertsBell({ userId, alerts, note }: { userId: string; alerts: boolean; note: string }) {
  const pathname = usePathname();
  const { bell, setBell } = useBell();
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (alerts) resaveSubscription(userId);
  }, [alerts, userId]);

  const load = useCallback(async () => {
    setError(null);
    const res = await runSafeAction(loadInbox);
    if (!res.ok) return setError(res.error);
    setInbox(res.inbox);
    setBell({ due: res.inbox.offDock, unread: res.inbox.unread }); // what was just read is the truth
  }, [setBell]);

  function show() {
    setOpen(true);
    void load();
  }

  function read(alert: InboxAlert) {
    if (!alert.unread) return;
    setInbox((i) => i && { ...i, unread: Math.max(0, i.unread - 1), alerts: i.alerts.map((a) => (a.id === alert.id ? { ...a, unread: false } : a)) });
    setBell((b) => ({ ...b, unread: Math.max(0, b.unread - 1) }));
    void markAlertRead(alert.id).catch(() => {});
  }

  async function readAll() {
    if (!inbox) return;
    setMarking(true);
    const res = await runSafeAction(async () => ({ ok: true as const, read: await markAllAlertsRead() }));
    setMarking(false);
    if (!res.ok) return setError(res.error);
    setInbox({ ...inbox, unread: 0, alerts: inbox.alerts.map((a) => ({ ...a, unread: false })) });
    setBell({ due: inbox.offDock, unread: 0 });
  }

  const today = inbox?.alerts.filter((a) => a.today) ?? [];
  const earlier = inbox?.alerts.filter((a) => !a.today) ?? [];

  return (
    <>
      <button
        type="button"
        aria-label={['Notifications', bell.due ? `${bell.due} need your attention` : '', bell.unread ? `${bell.unread} unread` : ''].filter(Boolean).join(', ')}
        title="Notifications"
        aria-haspopup="dialog"
        onClick={show}
        className="press-sm relative grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink"
      >
        <Bell className="size-5" aria-hidden />
        <CountBadge n={bell.due} className="absolute top-0.5 right-0 ring-2 ring-surface" />
        {!bell.due && bell.unread ? <span aria-hidden className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-surface" /> : null}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        focusField={false}
        // From a tablet up it hangs from the Bell itself instead of crossing the whole screen.
        className="md:inset-auto md:top-16 md:right-[max(2rem,calc((100vw-1440px)/2+3rem))] md:m-0 md:h-fit md:max-h-[min(40rem,calc(100dvh-6rem))] md:w-[23rem] md:rounded-panel md:backdrop:bg-ink/15 md:backdrop:backdrop-blur-none lg:inset-auto lg:top-16 lg:right-[max(3rem,calc((100vw-1440px)/2+3rem))] lg:m-0 lg:w-[23rem] lg:rounded-panel"
        footer={
          inbox?.unread ? (
            <Button variant="outline" className="w-full" onClick={() => void readAll()} disabled={marking}>
              {marking ? 'Updating…' : 'Mark all as read'}
            </Button>
          ) : undefined
        }
      >
        {/* A link inside closes the panel, even one to the screen already behind it. */}
        <div className="flex flex-col gap-5" onClick={(e) => (e.target as HTMLElement).closest('a') && setOpen(false)}>
          {alerts ? <PushOptIn userId={userId} note={note} /> : null}
          {error ? <ErrorNotice title={error} onRetry={() => void load()} /> : null}
          {!inbox && !error ? <SkeletonRows count={3} label="Loading notifications" /> : null}

          {inbox?.queues.length ? (
            <SettingsGroup>
              {inbox.queues.map((q) => (
                <SettingsRow key={q.key} href={q.href} prefetch={false} icon={QUEUE_ICON[q.key]} label={q.label} value={q.detail} badge={<CountBadge n={q.count} />} />
              ))}
            </SettingsGroup>
          ) : null}

          {today.length ? <AlertList title="Today" alerts={today} onRead={read} /> : null}
          {earlier.length ? <AlertList title="Earlier" alerts={earlier} onRead={read} /> : null}

          {inbox && !inbox.alerts.length && !inbox.queues.length ? (
            <EmptyState compact icon={<Bell />} title="No notifications yet">
              New alerts will show here.
            </EmptyState>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}

function AlertList({ title, alerts, onRead }: { title: string; alerts: InboxAlert[]; onRead: (a: InboxAlert) => void }) {
  return (
    <SettingsGroup title={title} id={`alerts-${title.toLowerCase()}`}>
      {alerts.map((a) => {
        const body = (
          <>
            <span aria-hidden className={cn('mt-[7px] size-2 shrink-0 rounded-full', a.unread ? 'bg-primary' : 'bg-transparent')} />
            <span className="min-w-0 flex-1">
              <span className={cn('block text-sm leading-snug break-words text-ink', a.unread ? 'font-semibold' : 'font-medium')}>
                {a.unread ? <span className="sr-only">Unread. </span> : null}
                {a.title}
              </span>
              <span className="mt-0.5 block text-[13px] leading-snug text-pretty break-words text-muted">{a.body}</span>
              <span className="mt-1 block text-xs text-muted tabular-nums">{a.when}</span>
            </span>
          </>
        );
        const row = 'flex min-h-14 w-full gap-3 px-4 py-3 text-left';
        return a.href ? (
          <Link
            key={a.id}
            href={a.href}
            prefetch={false}
            onClick={() => onRead(a)}
            className={cn(row, 'press transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary')}
          >
            {body}
          </Link>
        ) : (
          <div key={a.id} className={row}>
            {body}
          </div>
        );
      })}
    </SettingsGroup>
  );
}
