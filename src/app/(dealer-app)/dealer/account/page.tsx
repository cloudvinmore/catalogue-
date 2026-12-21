import type { Metadata } from 'next';
import { FileText, KeyRound, LogOut } from 'lucide-react';
import { requireDealer } from '@/lib/auth/session';
import { requireDealerReady } from '@/lib/dealer/context';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { legalPath } from '@/lib/dealer/legal-documents';
import { brandNames } from '@/lib/dealer/shared';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { InstallRow } from '@/components/account/install-row';
import { NotificationsRow } from '@/components/account/notifications-card';
import { PhotoField } from '@/components/dealer/photo-field';
import { Card, CardContent } from '@/components/ui/card';
import { OwnPasswordForm } from '@/components/own-password-form';
import { SettingsDialogRow } from '@/components/ui/settings-dialog';
import { SettingsGroup, SettingsInfoRow, SettingsRow } from '@/components/ui/settings-list';
import { monogram } from '@/lib/qr/monogram';
import { changeDealerPassword, dealerSignOut } from '../actions';

export const metadata: Metadata = { title: 'Account' };

const accepted = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** What a dealer's phone tells them about (the complaint loop; the sentences match what `lib/notifications/complaints.ts` sends them). */
const DEALER_ALERTS = ['INDFURN decides on one of your complaints', 'A pickup or service visit is arranged', 'A credit note is issued', 'Your pickup QR is ready'];

export default async function DealerAccountPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  const { me, org } = context;
  const profile = await requireDealer();
  const complaintsOpen = await dealerComplaintsOpen();
  const staff = me.role === 'dealer_staff';
  const photoPath = staff ? me.avatar_url : null;
  const logoPath = org.firm_logo_path;
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, [photoPath, logoPath].filter((p): p is string => !!p));
  const logo = logoPath ? urls[logoPath] : null;
  const where = [org.firm_address, org.firm_city].filter(Boolean).join(', ');

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <h1 className="page-title reveal">Account</h1>

      {/* Read only: INDFURN sets all of it. */}
      <SettingsGroup>
        <div className="flex items-center gap-4 px-4 py-4">
          <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-surface">
            {logo ? (
              <img src={logo} alt={`${org.firm} logo`} draggable={false} className="size-full object-contain p-1.5" />
            ) : (
              <span aria-hidden className="font-display text-2xl font-semibold text-muted">
                {monogram(org.firm)}
              </span>
            )}
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-[24px] leading-tight font-semibold break-words">{org.firm}</h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Partner ID <span className="tabular-nums">{org.dealer_code}</span>
            </p>
          </div>
        </div>
        {where ? <SettingsInfoRow label="Address" value={where} /> : null}
        <SettingsInfoRow label="Brands" value={brandNames(org.allowed_brands) || 'None yet'} />
        {staff ? <SettingsInfoRow label="Your login" value={me.code} /> : null}
        <SettingsInfoRow label="Name" value={me.full_name} />
        <SettingsInfoRow label="Mobile" value={me.mobile ?? 'Not recorded'} />
      </SettingsGroup>
      <p className="-mt-3 px-1 text-xs text-pretty text-muted">
        Firm logo and details are managed by INDFURN. This phone is registered to your account; to move to a new phone, ask {staff ? 'your firm’s owner' : 'your INDFURN salesperson'}.
      </p>

      {staff && me.photo_folder ? (
        <Card>
          <CardContent>
            <PhotoField folder={me.photo_folder} name={me.full_name} src={photoPath ? urls[photoPath] : null} logo={logo} className="size-20 text-xl">
              <h2 className="text-base font-semibold">Your photo</h2>
              <p className="text-sm text-pretty text-muted">Shown at the top of this app.</p>
            </PhotoField>
          </CardContent>
        </Card>
      ) : null}

      <SettingsGroup title="Security & app">
        <SettingsDialogRow icon={<KeyRound />} label="Password" value="Change login password" title="Change password" note="Forgot it? Ask for a new phone code, which also sets a new password." size="md" focusSelector='input[name="current"]'>
          <OwnPasswordForm inDialog username={me.code} change={changeDealerPassword} note="Forgot it? Ask for a new phone code, which also sets a new password." />
        </SettingsDialogRow>
        {complaintsOpen ? <NotificationsRow userId={profile.id} scope={DEALER_ALERTS} /> : null}
        <SettingsRow icon={<FileText />} label="Agreement & terms" value={me.terms_accepted_at ? `Accepted ${accepted.format(new Date(me.terms_accepted_at))}` : 'Read, print or save as PDF'} href={legalPath('account')} prefetch={false} />
        <InstallRow appName="INDFURN Partner app" />
      </SettingsGroup>

      <form action={dealerSignOut}>
        <SettingsGroup>
          <SettingsRow submit icon={<LogOut />} label="Sign out" tone="danger" />
        </SettingsGroup>
      </form>
    </div>
  );
}
