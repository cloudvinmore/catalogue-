'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Loader2 } from 'lucide-react';
import { Avatar } from '@/components/avatar';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import { ConfirmButton } from '@/components/confirm-button';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { uploadStaffPhoto } from '@/lib/images/staff-photo';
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
 * Your photo and phone. Staff see their ID card exactly as an outsider who scans it does (the shared `Credential`), with the
 * photo and number controls beside it. `hasCard` is false for the owner, who has no public ID card: a plain portrait row
 * instead. Without `canEditAvatar` the portrait is read-only: no file input and no photo buttons.
 */
export function ProfileCard({ me, canEditAvatar }: { me: OwnProfile; canEditAvatar: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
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

  const upload = (file: File) =>
    run(async () => {
      const path = await uploadStaffPhoto(me.id, file);
      return path ? updateOwnCard({ avatar_path: path }) : { ok: false, error: 'The photo did not upload. Try a different picture.' };
    }, 'Photo saved');

  return (
    <Card className={cn('flex flex-col gap-5 p-5', me.hasCard && 'md:grid md:grid-cols-[20rem_minmax(0,1fr)] md:items-start md:gap-x-8')}>
      {canEditAvatar ? (
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) upload(file);
          }}
        />
      ) : null}

      {me.hasCard ? (
        <figure className="flex flex-col gap-2.5 md:row-span-4">
          <Credential
            heading="h2"
            person={{ full_name: me.name, ...me.card }}
            portrait={
              canEditAvatar ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => input.current?.click()}
                  aria-label={me.avatarUrl ? 'Change photo' : 'Add photo'}
                  className="press group relative block rounded-card focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:opacity-70"
                >
                  <CredentialPortrait name={me.name} src={me.avatarUrl} />
                  <span aria-hidden className="absolute inset-0 rounded-card bg-scrim/0 transition-colors duration-200 group-hover:bg-scrim/25" />
                  <span aria-hidden className="absolute right-2 bottom-2 flex size-9 items-center justify-center rounded-full border-2 border-surface bg-primary text-on-primary shadow-lift">
                    {pending ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
                  </span>
                </button>
              ) : (
                <CredentialPortrait name={me.name} src={me.avatarUrl} />
              )
            }
            footer={me.showPhone && me.phone ? 'Your mobile number is shown' : 'Your mobile number is hidden'}
          />
          <figcaption className="text-center text-xs text-pretty text-muted">This is what anyone who scans your ID card sees.</figcaption>
        </figure>
      ) : (
        <div className="flex items-center gap-4">
          {canEditAvatar ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => input.current?.click()}
              aria-label={me.avatarUrl ? 'Change photo' : 'Add photo'}
              className="press group relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:opacity-70"
            >
              <Avatar name={me.name} src={me.avatarUrl} className="size-20 text-xl" />
              <span aria-hidden className="absolute inset-0 rounded-full bg-scrim/0 transition-colors duration-200 group-hover:bg-scrim/30" />
              <span aria-hidden className="absolute -right-0.5 -bottom-0.5 flex size-8 items-center justify-center rounded-full border-2 border-surface bg-primary text-on-primary shadow-lift">
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
              </span>
            </button>
          ) : (
            <Avatar name={me.name} src={me.avatarUrl} className="size-20 shrink-0 text-xl" />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="text-lg leading-snug font-semibold text-balance break-words text-ink">{me.name}</h2>
            <p className="text-sm text-pretty text-muted">{me.detail}</p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-ink">Photo</p>
        {canEditAvatar ? (
          <div className="-ml-3 flex flex-wrap items-center">
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => input.current?.click()} className="hit-44 px-3">
              {me.avatarUrl ? 'Change photo' : 'Add photo'}
            </Button>
            {me.avatarUrl ? (
              <ConfirmButton variant="ghost" size="sm" disabled={pending} confirmLabel="Tap again to remove" className="hit-44 px-3" onConfirm={() => run(() => updateOwnCard({ avatar_path: null }), 'Photo removed')}>
                Remove photo
              </ConfirmButton>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-pretty text-muted">Profile photos are updated by your Manager or Digital Marketing team.</p>
        )}
      </div>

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
