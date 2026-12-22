'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, Inbox as InboxIcon, MessageSquareWarning, QrCode, ShieldAlert, Store } from 'lucide-react';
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
};

/**
 * The one place for "something needs you", in the staff top bar and the dealer header. The badge is unread alerts plus whatever
 * waits on screens the dock shows no number for (`useBell`, seeded by the layout). The panel reads its content when it is opened
 * and never before: what is waiting first, then the last 30 alerts. `alerts`: this login can be sent alerts at all, so the panel
 * offers to turn them on for this device.
 */
export function AlertsBell({ userId, alerts, note }: { userId: string; alerts: boolean; note: string }) {
  const pathname = usePathname();
  const { count, setCount } = useBell();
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
    setCount(res.inbox.unread + res.inbox.offDock); // what was just read is the truth
  }, [setCount]);

  function show() {
    setOpen(true);
    void load();
  }

  function read(alert: InboxAlert) {
    if (!alert.unread) return;
    setInbox((i) => i && { ...i, unread: Math.max(0, i.unread - 1), alerts: i.alerts.map((a) => (a.id === alert.id ? { ...a, unread: false } : a)) });
    setCount((n) => Math.max(0, n - 1));
    void markAlertRead(alert.id).catch(() => {});
  }

  async function readAll() {
    if (!inbox) return;
    setMarking(true);
    const res = await runSafeAction(async () => ({ ok: true as const, read: await markAllAlertsRead() }));
    setMarking(false);
    if (!res.ok) return setError(res.error);
    setInbox({ ...inbox, unread: 0, alerts: inbox.alerts.map((a) => ({ ...a, unread: false })) });
    setCount(inbox.offDock);
  }

  const today = inbox?.alerts.filter((a) => a.today) ?? [];
  const earlier = inbox?.alerts.filter((a) => !a.today) ?? [];

  return (
    <>
      <button
        type="button"
        aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
        title="Notifications"
        aria-haspopup="dialog"
        onClick={show}
        className="press-sm relative grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink"
      >
        <Bell className="size-[19px]" strokeWidth={1.7} aria-hidden />
        <CountBadge n={count} className="absolute top-0.5 right-0 ring-2 ring-surface" />
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        focusField={false}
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

          {inbox && !inbox.alerts.length ? (
            <EmptyState compact icon={<Bell />} title="No notifications">
              Updates requiring your attention will appear here.
            </EmptyState>
          ) : null}

          {alerts ? <PushOptIn userId={userId} note={note} className="sm:flex-col sm:items-start" /> : null}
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
            <span aria-hidden className={cn('mt-[7px] size-2 shrink-0 rounded-full', a.unread ? 'bg-danger' : 'bg-transparent')} />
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
