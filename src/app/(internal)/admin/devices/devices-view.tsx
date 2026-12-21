'use client';

import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Loader2, LogOut } from 'lucide-react';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import type { DeviceLockMode } from '@/lib/device/lock';
import { cn } from '@/lib/utils';
import { createTabletCode, revokeSharedTablet, setLockMode, signOutEveryone } from './actions';

export type TabletItem = { id: string; label: string; uaSummary: string | null; meta: string };
export type BlockItem = { id: number; who: string; what: string; uaSummary: string | null; detail: string };

const MODES: { value: DeviceLockMode; label: string; note: string }[] = [
  { value: 'off', label: 'Off', note: 'Anyone with an ID and password can sign in on any device. Each person’s first device is noted.' },
  { value: 'audit', label: 'Audit', note: 'Nobody is stopped. Sign-ins from a second device are listed below, so you can see who Enforce would stop.' },
  { value: 'enforce', label: 'Enforce', note: 'A second device is refused. Anyone signed in before the lock was set up has to sign in once more.' },
];

type Message = { tone: 'ok' | 'error'; text: string } | null;

export function DevicesView({ mode, personalCount, tablets, events }: { mode: DeviceLockMode; personalCount: number; tablets: TabletItem[]; events: BlockItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Message>(null);
  const [label, setLabel] = useState('');
  const [issued, setIssued] = useState<{ code: string; until: string } | null>(null);

  const run = (fn: () => Promise<Message>) =>
    start(async () => {
      setMsg(null);
      const out = await runSafeAction(fn);
      setMsg(out && 'ok' in out ? { tone: 'error', text: out.error } : out);
      router.refresh();
    });

  const changeMode = (next: DeviceLockMode) =>
    run(async () => {
      const res = await setLockMode(next);
      return res.ok ? { tone: 'ok', text: `Device lock set to ${MODES.find((m) => m.value === next)!.label}.` } : { tone: 'error', text: res.error };
    });

  return (
    <div className="flex flex-col gap-4">
      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>Device lock</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div role="group" aria-label="Lock mode" className="inline-flex self-start rounded-full border border-line bg-tint p-1">
            {MODES.map((m) =>
              m.value === 'enforce' && mode !== 'enforce' ? (
                // Enforce signs people out, so it takes two taps.
                <ConfirmButton key={m.value} aria-pressed={false} variant="ghost" size="sm" className="h-10 px-4 text-sm" confirmLabel="Tap again to enforce" disabled={pending} onConfirm={() => changeMode('enforce')}>
                  {m.label}
                </ConfirmButton>
              ) : (
                <button
                  key={m.value}
                  type="button"
                  aria-pressed={mode === m.value}
                  disabled={pending || mode === m.value}
                  onClick={() => changeMode(m.value)}
                  className={cn('press hit-44 h-10 rounded-full px-4 text-sm font-semibold', mode === m.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
                >
                  {m.label}
                </button>
              ),
            )}
          </div>
          <p className="text-sm text-pretty text-ink-2">{MODES.find((m) => m.value === mode)!.note}</p>
          <p className="text-sm text-muted">
            {personalCount} {personalCount === 1 ? 'person has' : 'people have'} a registered device.{' '}
            <Link href="/admin/employees" className="font-medium text-ink underline underline-offset-4">
              Reset a device or switch someone’s lock off under Staff
            </Link>
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Shared showroom tablets</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {tablets.length ? (
            <ul className="divide-y divide-line">
              {tablets.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="block truncate font-semibold text-ink">{t.label}</span>
                    <DeviceInfoLabel uaSummary={t.uaSummary} meta={t.meta} compact />
                  </span>
                  <ConfirmButton
                    variant="outline"
                    size="sm"
                    className="hit-44"
                    confirmLabel="Tap again to remove"
                    disabled={pending}
                    onConfirm={() =>
                      run(async () => {
                        const res = await revokeSharedTablet(t.id);
                        return res.ok ? { tone: 'ok', text: `${t.label} removed.` } : { tone: 'error', text: res.error };
                      })
                    }
                  >
                    Remove
                  </ConfirmButton>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No shared tablets yet.</p>
          )}

          <p className="text-sm text-pretty text-ink-2">
            On the tablet, open <code className="font-semibold">/login</code> (not <code className="font-semibold">/owner/login</code>), install the Indfurn Team app, then enter this code.
          </p>

          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                setIssued(null);
                const res = await createTabletCode(label);
                if (!res.ok) return { tone: 'error', text: res.error };
                setIssued({
                  code: res.data.code,
                  until: new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(res.data.expiresAt)),
                });
                setLabel('');
                return null;
              });
            }}
          >
            <Field label="Tablet name" className="sm:flex-1">
              <Input name="tablet_name" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Showroom iPad 1" maxLength={60} autoComplete="off" />
            </Field>
            <Button type="submit" disabled={pending || label.trim().length < 2}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Add tablet
            </Button>
          </form>

          {issued ? (
            <div role="status" className="rounded-panel border border-gold/40 bg-gold-soft/50 p-4">
              <p className="text-sm text-ink">
                Tap “Set up as showroom tablet” on that page and enter this code before {issued.until}. It is shown once.
              </p>
              <p translate="no" className="mt-2 text-3xl font-bold tracking-[0.18em] text-ink tabular-nums">
                {issued.code.slice(0, 4)} {issued.code.slice(4)}
              </p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Blocked sign-ins, last 30 days</CardTitle>
          {mode === 'audit' ? <p className="text-sm text-muted">In Audit these people were let in.</p> : null}
        </CardHeader>
        <CardContent>
          {events.length ? (
            <ul className="divide-y divide-line">
              {events.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <p className="text-sm font-semibold text-ink">{e.who}</p>
                  <p className="text-sm text-ink-2">{e.what}</p>
                  <DeviceInfoLabel uaSummary={e.uaSummary} meta={e.detail} compact />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nothing in the last 30 days.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sign out everyone</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <p className="text-sm text-pretty text-ink-2">
            For a lost tablet or a leaked password. Everyone except you has to sign in again.
            {mode === 'enforce' ? '' : ' This works only while the lock is set to Enforce.'}
          </p>
          <ConfirmButton
            variant="destructive"
            confirmLabel="Tap again to sign out everyone"
            disabled={pending || mode !== 'enforce'}
            onConfirm={() =>
              run(async () => {
                const res = await signOutEveryone();
                return res.ok ? { tone: 'ok', text: `Done. ${res.data.count} ${res.data.count === 1 ? 'session' : 'sessions'} ended.` } : { tone: 'error', text: res.error };
              })
            }
          >
            <LogOut aria-hidden /> Sign out everyone
          </ConfirmButton>
        </CardContent>
      </Card>
    </div>
  );
}
