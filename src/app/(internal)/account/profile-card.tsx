'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { IdCard } from 'lucide-react';
import { Avatar } from '@/components/avatar';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import { Input } from '@/components/ui/form';
import { DialogFooterActions, SettingsDialogRow, useSettingsDialog } from '@/components/ui/settings-dialog';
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
  showEmergency: boolean;
  bloodGroup: string | null;
  emergencyPhone: string | null;
  hasCard: boolean;
  /** What the public ID card prints (the same fields get_public_staff_card returns). */
  card: { designation: string | null; department: string | null; organisation: string | null; employee_code: string; doj: string | null };
};

function ownEmergencyCopy(bloodGroup: string | null, emergencyPhone: string | null): string {
  const bg = bloodGroup?.trim();
  const em = emergencyPhone?.trim();
  if (bg && em) return `Shows ${bg} & emergency contact (${em}) on the back of the ID card.`;
  if (bg) return `Shows ${bg} on the back of the ID card.`;
  if (em) return `Shows emergency contact (${em}) on the back of the ID card.`;
  return 'Contact your manager to add your blood group or emergency phone.';
}

/**
 * "Profile & ID card" on /account: a settings row (the number's state in one line) that opens a dialog with your pass as anyone who
 * scans it sees it (the shared `Credential`, flippable), your mobile number and the two card switches. `hasCard` is false for the
 * owner, who has no public ID card: a plain portrait and the number only. The portrait is always read-only here: ID photos are
 * managed by Graphics & Digital Marketing.
 */
export function ProfileCard({ me, prompt }: { me: OwnProfile; /** Opens the same dialog from this line of text instead of the settings row. */ prompt?: string }) {
  const shown = me.showPhone && Boolean(me.phone);
  const value = me.hasCard ? `${me.phone ? (shown ? 'Phone shown on card' : 'Phone hidden on card') : 'No mobile number yet'}` : me.phone || 'No mobile number yet';
  return (
    <SettingsDialogRow
      icon={<IdCard />}
      label="Profile & ID card"
      value={value}
      title="Profile & ID card"
      size="md"
      trigger={
        prompt
          ? (open) => (
              <button type="button" onClick={open} aria-haspopup="dialog" className="min-h-11 px-1 text-left text-[13px] font-medium text-pretty text-gold-ink underline underline-offset-4">
                {prompt}
              </button>
            )
          : undefined
      }
    >
      <ProfileBody me={me} />
    </SettingsDialogRow>
  );
}

function ProfileBody({ me }: { me: OwnProfile }) {
  const router = useRouter();
  const { formId } = useSettingsDialog();
  const [pending, start] = useTransition();
  const [phone, setPhone] = useState(me.phone);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // The same test the public card applies: phone / emergency appear only while saved and switched on.
  const shown = me.showPhone && Boolean(me.phone);
  const emergencyShown = me.showEmergency && Boolean(me.bloodGroup || me.emergencyPhone);

  const run = (fn: () => Promise<ActionResult>, done: string) =>
    start(async () => {
      setMsg(null);
      try {
        const res = await fn();
        setMsg(res.ok ? { ok: true, text: done } : { ok: false, text: res.error });
      } catch {
        setMsg({ ok: false, text: 'That did not save. Check the connection and try again.' });
      }
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-5">
      {me.hasCard ? (
        <figure className="mx-auto flex w-full max-w-80 flex-col gap-2.5">
          <Credential
            heading="h2"
            hardware="slot"
            person={{
              full_name: me.name,
              ...me.card,
              blood_group: me.showEmergency ? me.bloodGroup : null,
              emergency_phone: me.showEmergency ? me.emergencyPhone : null,
            }}
            portrait={<CredentialPortrait name={me.name} src={me.avatarUrl} />}
            footer={
              <>
                <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', shown ? 'bg-ok' : 'bg-line-strong')} />
                <span>
                  {shown ? 'Your mobile number is shown' : 'Your mobile number is hidden'}
                  {emergencyShown ? ' · Emergency info on back' : ''}
                </span>
              </>
            }
          />
          <figcaption className="text-center text-xs text-pretty text-muted">This is shown when your ID card is scanned. Tap to flip.</figcaption>
        </figure>
      ) : (
        <div className="flex items-center gap-4">
          <Avatar name={me.name} src={me.avatarUrl} className="size-16 shrink-0 text-lg" />
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="text-base leading-snug font-semibold text-balance break-words text-ink">{me.name}</p>
            <p className="text-sm text-pretty text-muted">{me.detail}</p>
          </div>
        </div>
      )}

      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run(() => updateOwnCard({ phone }), 'Mobile number saved');
        }}
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-ink">
          Mobile number
          <Input type="tel" name="phone" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
      </form>

      {me.hasCard ? (
        <div className="divide-y divide-line border-y border-line">
          <div className="flex min-h-11 items-center justify-between gap-3 py-3 text-sm">
            <span id="show-phone-label">
              Show my number on my public ID card
              <span className="block text-xs text-muted">{me.phone ? 'Visible to anyone who scans the card.' : 'Save a mobile number first.'}</span>
            </span>
            {/* switching on needs the number behind it; switching off always works (054 repeats it) */}
            <Switch checked={me.showPhone} disabled={pending || (!me.showPhone && !me.phone)} aria-labelledby="show-phone-label" onCheckedChange={(on) => run(() => updateOwnCard({ show_phone_on_card: on }), 'Card updated')} />
          </div>
          <div className="flex min-h-11 items-center justify-between gap-3 py-3 text-sm">
            <span id="show-emergency-label">
              Show emergency info on card back
              <span className="block text-xs text-muted">{ownEmergencyCopy(me.bloodGroup, me.emergencyPhone)}</span>
            </span>
            <Switch
              checked={me.showEmergency}
              disabled={pending || (!me.showEmergency && !(me.bloodGroup?.trim() || me.emergencyPhone?.trim()))}
              aria-labelledby="show-emergency-label"
              onCheckedChange={(on) => run(() => updateOwnCard({ show_emergency_on_card: on }), 'Card updated')}
            />
          </div>
        </div>
      ) : null}
      <DialogFooterActions pending={pending} message={msg} cancelLabel="Close" submitLabel="Save number" submitDisabled={phone === me.phone} />
    </div>
  );
}
