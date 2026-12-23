'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { Alert } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { DialogFooterActions, SettingsDialogRow } from '@/components/ui/settings-dialog';
import { hasSubscription, pushChosenOff, pushEnvironment, setPushChosenOff, subscribeThisBrowser, unsubscribeThisBrowser } from '@/lib/push-client';
import { cn } from '@/lib/utils';

export type PushStatus = 'checking' | 'on' | 'off' | 'blocked' | 'ios-install' | 'unsupported' | 'unavailable';

const BADGE: Record<PushStatus, { label: string; dot: string; short: string }> = {
  checking: { label: 'Checking…', dot: 'bg-line-strong', short: 'Checking…' },
  on: { label: 'Enabled on this device', dot: 'bg-ok', short: 'On' },
  off: { label: 'Off on this device', dot: 'bg-line-strong', short: 'Off' },
  blocked: { label: 'Blocked in browser', dot: 'bg-danger', short: 'Blocked' },
  'ios-install': { label: 'Not supported on this browser', dot: 'bg-muted', short: 'Not available' },
  unsupported: { label: 'Not supported on this browser', dot: 'bg-muted', short: 'Not available' },
  unavailable: { label: 'Not supported on this browser', dot: 'bg-muted', short: 'Not available' },
};

const HELP: Partial<Record<PushStatus, string>> = {
  blocked: 'Notifications are blocked for this site. Allow them in your browser’s site settings, then open this page again.',
  'ios-install': 'Install the app to your Home Screen to enable notifications on iPhone.',
  unsupported: 'This browser does not support notifications.',
  unavailable: 'Notifications are not set up yet. Contact the owner.',
};

/** The dialog's content for a given state (kept apart from the browser checks so every state can be drawn on its own). */
export function NotificationsPanel({
  status,
  busy = false,
  note,
  scope,
  onToggle,
}: {
  status: PushStatus;
  busy?: boolean;
  note?: { tone: 'ok' | 'error'; text: string } | null;
  /** What this person's role is told about (`alertScope`). */
  scope: string[];
  onToggle: (next: boolean) => void;
}) {
  const badge = BADGE[status];
  const switchable = status === 'on' || status === 'off';
  const help = HELP[status];
  return (
    <div className="flex flex-col gap-4">
      <p className="inline-flex items-center gap-2 text-sm text-ink-2" role="status">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', badge.dot)} />
        {badge.label}
      </p>
      {switchable ? (
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span id="notifications-switch-label">
            Notifications on this device
            <span className="block text-xs text-muted">Shown on this phone or computer, even when the app is closed.</span>
          </span>
          <Switch checked={status === 'on'} disabled={busy} aria-labelledby="notifications-switch-label" onCheckedChange={onToggle} />
        </div>
      ) : null}
      {help ? <p className="text-sm text-pretty text-muted">{help}</p> : null}
      <div aria-live="polite">{note ? <Alert tone={note.tone}>{note.text}</Alert> : null}</div>

      <div className="border-t border-line pt-3">
        <h3 className="text-xs font-semibold text-ink-2">You will be notified when</h3>
        {scope.length ? (
          <ul className="mt-1.5 flex flex-col gap-1 text-sm text-pretty text-ink-2">
            {scope.map((line) => (
              <li key={line} className="flex gap-2">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-line-strong" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-sm text-pretty text-muted">No notifications apply to your role.</p>
        )}
      </div>
    </div>
  );
}

/**
 * The state of alerts on THIS device and the switch for them. It uses the existing Web Push route (`/api/push/subscribe`) through
 * `lib/push-client.ts`: on asks the browser for permission (from the tap), subscribes and saves; off removes the saved
 * subscription and remembers the choice on this browser, so the quiet re-save elsewhere in the app does not switch it back on.
 */
export function usePushToggle(userId: string) {
  const [status, setStatus] = useState<PushStatus>('checking');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const check = useCallback(async () => {
    const env = pushEnvironment();
    if (env !== 'ok') return setStatus(env);
    if (Notification.permission === 'denied') return setStatus('blocked');
    if (Notification.permission === 'granted' && !pushChosenOff(userId) && (await hasSubscription())) return setStatus('on');
    setStatus('off');
  }, [userId]);

  useEffect(() => {
    void check();
    // Allowing notifications in the browser's own settings happens outside the page: look again when the person comes back.
    const again = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [check]);

  async function toggle(next: boolean) {
    setBusy(true);
    setNote(null);
    try {
      if (next) {
        // The browser only asks in answer to a tap, so this is the first thing that happens.
        const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (permission === 'denied') return setStatus('blocked');
        if (permission !== 'granted') return setNote({ tone: 'error', text: 'Notifications were not allowed. Turn the switch on again and choose Allow.' });
        const problem = await subscribeThisBrowser();
        if (problem) return setNote({ tone: 'error', text: problem });
        setPushChosenOff(userId, false);
        setStatus('on');
        setNote({ tone: 'ok', text: 'Notifications are on for this device.' });
      } else {
        const problem = await unsubscribeThisBrowser();
        if (problem) return setNote({ tone: 'error', text: problem });
        setPushChosenOff(userId, true);
        setStatus('off');
        setNote({ tone: 'ok', text: 'Notifications are off for this device.' });
      }
    } catch {
      setNote({ tone: 'error', text: next ? 'Unable to turn on notifications. Check your connection and try again.' : 'Unable to turn off notifications. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  return { status, busy, note, toggle: (next: boolean) => void toggle(next) };
}

/** The "Notifications" settings row ("On" / "Off" / "Blocked") and the dialog with the switch and what the role is told about. */
export function NotificationsRow({ userId, scope }: { userId: string; scope: string[] }) {
  const { status, busy, note, toggle } = usePushToggle(userId);
  return (
    <SettingsDialogRow icon={status === 'on' ? <Bell /> : <BellOff />} label="Notifications" value={status === 'off' ? <span className="font-medium text-gold-ink">Off. Turn on</span> : BADGE[status].short} title="Notifications" size="md">
      <NotificationsPanel status={status} busy={busy} note={note} scope={scope} onToggle={toggle} />
      <DialogFooterActions noSubmit cancelLabel="Close" pending={busy} />
    </SettingsDialogRow>
  );
}
