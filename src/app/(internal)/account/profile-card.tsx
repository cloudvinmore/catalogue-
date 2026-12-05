'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Avatar } from '@/components/avatar';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { cn, type ActionResult } from '@/lib/utils';
import { updateOwnCard } from './actions';

export type OwnProfile = {
  id: string;
  name: string;
  detail: string;
  avatarUrl: string | null;
  phone: string;
  showPhone: boolean;
  hasCard: boolean;
  /** What the public ID card prints (the same fields get_public_staff_card returns). */
  card: { designation: string | null; department: string | null; organisation: string | null; employee_code: string };
};

/**
 * Your ID card and phone. Staff see their card exactly as an outsider who scans it does (the shared `Credential`); `hasCard` is
 * false for the owner, who has no public ID card: a plain portrait row instead. The portrait is always read-only here: ID
 * photos are managed by Graphics & Digital Marketing, never by the person themselves.
 */
export function ProfileCard({ me }: { me: OwnProfile }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [phone, setPhone] = useState(me.phone);
  const [note, setNote] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);

  const run = (fn: () => Promise<ActionResult>, done: string) =>
    start(async () => {
      setNote(null);
      try {
        const res = await fn();
        setNote(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
      } catch {
        setNote({ tone: 'error', text: 'That did not save. Check the connection and try again.' });
      }
      router.refresh();
    });

  return (
    <Card className={cn('flex flex-col gap-5 p-5', me.hasCard && 'md:grid md:grid-cols-[20rem_minmax(0,1fr)] md:items-start md:gap-x-8')}>
      {me.hasCard ? (
        <figure className="flex flex-col gap-2.5 md:row-span-4">
          <Credential
            heading="h2"
            person={{ full_name: me.name, ...me.card }}
            portrait={<CredentialPortrait name={me.name} src={me.avatarUrl} />}
            footer={me.showPhone && me.phone ? 'Your mobile number is shown' : 'Your mobile number is hidden'}
          />
          <figcaption className="text-center text-xs text-pretty text-muted">This is what anyone who scans your ID card sees.</figcaption>
        </figure>
      ) : (
        <div className="flex items-center gap-4">
          <Avatar name={me.name} src={me.avatarUrl} className="size-20 shrink-0 text-xl" />
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="text-lg leading-snug font-semibold text-balance break-words text-ink">{me.name}</h2>
            <p className="text-sm text-pretty text-muted">{me.detail}</p>
          </div>
        </div>
      )}

      <p className="text-xs text-pretty text-muted">ID photos are managed by the Graphics & Digital Marketing team.</p>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => updateOwnCard({ phone }), 'Mobile number saved');
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium text-ink">
          Mobile number
          <Input type="tel" name="phone" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <Button type="submit" variant="outline" disabled={pending || phone === me.phone}>
          Save number
        </Button>
      </form>

      {me.hasCard ? (
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>
            Show my number on my public ID card
            <span className="block text-xs text-muted">Anyone who scans the card can see it.</span>
          </span>
          <Switch checked={me.showPhone} disabled={pending} aria-label="Show my number on my public ID card" onCheckedChange={(on) => run(() => updateOwnCard({ show_phone_on_card: on }), 'Card updated')} />
        </div>
      ) : null}
      <div aria-live="polite">{note ? <Alert tone={note.tone}>{note.text}</Alert> : null}</div>
    </Card>
  );
}
