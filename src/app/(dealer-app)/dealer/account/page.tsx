import type { Metadata } from 'next';
import { FileText, KeyRound, LogOut } from 'lucide-react';
import { requireDealer } from '@/lib/auth/session';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { legalPath } from '@/lib/dealer/legal-documents';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { formatMobile } from '@/lib/customer-shared';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { InstallRow } from '@/components/account/install-row';
import { NotificationsRow } from '@/components/account/notifications-card';
import { PartnerPassCard } from '@/components/dealer/partner-pass-card';
import { PhotoField } from '@/components/dealer/photo-field';
import { Card, CardContent } from '@/components/ui/card';
import { OwnPasswordForm } from '@/components/own-password-form';
import { SettingsDialogRow } from '@/components/ui/settings-dialog';
import { SettingsGroup, SettingsInfoRow, SettingsRow } from '@/components/ui/settings-list';
import { changeDealerPassword, dealerSignOut } from '../actions';

export const metadata: Metadata = { title: 'Settings' };

const accepted = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** What a dealer's phone tells them about (the complaint loop; the sentences match what `lib/notifications/complaints.ts` sends them). */
const DEALER_ALERTS = ['INDFURN decides on one of your complaints', 'A pickup or service visit is arranged', 'A credit note is issued', 'Your pickup QR is ready'];

export default async function DealerAccountPage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null;
  const { me, org } = viewer.context;
  const profile = await requireDealer();
  const complaintsOpen = await dealerComplaintsOpen();
  const staff = me.role === 'dealer_staff';
  const photoPath = staff ? me.avatar_url : null;
  const logoPath = org.firm_logo_path;
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, [photoPath, logoPath].filter((p): p is string => !!p));
  const photo = photoPath ? urls[photoPath] : null;
  const logo = logoPath ? urls[logoPath] : null;
  const where = [org.firm_address, org.firm_city].filter(Boolean).join(', ');

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 sm:gap-6">
      <div className="flex flex-col gap-4">
        <h1 className="page-title">Settings</h1>
        <PartnerPassCard
          firm={org.firm}
          dealerCode={org.dealer_code}
          personName={me.full_name}
          isStaff={staff}
          photoUrl={photo}
          logoUrl={logo}
          visibleBrands={viewer.visibleBrands}
        />
      </div>

      {/* Read only: INDFURN sets all of it. */}
      <SettingsGroup>
        {where ? <SettingsInfoRow label="Address" value={where} /> : null}
        {staff ? <SettingsInfoRow label="Your login" value={me.code} /> : null}
        <SettingsInfoRow label="Name" value={me.full_name} />
        <SettingsInfoRow label="Mobile" value={me.mobile ? formatMobile(me.mobile) : 'Not recorded'} />
      </SettingsGroup>
      <p className="-mt-3 px-1 text-xs text-pretty text-muted">
        Firm logo and details are managed by INDFURN. To register a new phone, contact {staff ? 'your firm owner' : 'your INDFURN salesperson'}.
      </p>

      {staff && me.photo_folder ? (
        <Card>
          <CardContent>
            <PhotoField folder={me.photo_folder} name={me.full_name} src={photo} logo={logo} className="size-20 text-xl">
              <h2 className="text-base font-semibold">Your photo</h2>
              <p className="text-sm text-pretty text-muted">Shown at the top of this app.</p>
            </PhotoField>
          </CardContent>
        </Card>
      ) : null}

      <SettingsGroup title="Security & app">
        <SettingsDialogRow icon={<KeyRound />} label="Password" value="Change your password" title="Change password" note={staff ? 'Forgotten your password? Contact your firm owner.' : 'Forgotten your password? Contact your INDFURN salesperson.'} size="md" focusSelector='input[name="current"]'>
          <OwnPasswordForm inDialog username={me.code} change={changeDealerPassword} note={staff ? 'Forgotten your password? Contact your firm owner.' : 'Forgotten your password? Contact your INDFURN salesperson.'} />
        </SettingsDialogRow>
        {complaintsOpen ? <NotificationsRow userId={profile.id} scope={DEALER_ALERTS} /> : null}
        <SettingsRow icon={<FileText />} label="Agreement & terms" value={me.terms_accepted_at ? `Accepted ${accepted.format(new Date(me.terms_accepted_at))}` : 'Read, print or save as PDF'} href={legalPath('account')} prefetch={false} />
        <InstallRow appName="Indfurn Partner app" />
      </SettingsGroup>

      <form action={dealerSignOut}>
        <SettingsGroup>
          <SettingsRow submit icon={<LogOut />} label="Sign out" tone="danger" />
        </SettingsGroup>
      </form>
    </div>
  );
}
