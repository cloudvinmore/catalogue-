import type { Metadata } from 'next';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { requireDealerReady } from '@/lib/dealer/context';
import { brandNames } from '@/lib/dealer/shared';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { PhotoField } from '@/components/dealer/photo-field';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { InstallAppButton } from '@/components/install-app-button';
import { OwnPasswordForm } from '@/components/own-password-form';
import { monogram } from '@/lib/qr/monogram';
import { changeDealerPassword, dealerSignOut } from '../actions';

export const metadata: Metadata = { title: 'Account' };

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

export default async function DealerAccountPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  const { me, org } = context;
  const staff = me.role === 'dealer_staff';
  const photoPath = staff ? me.avatar_url : null;
  const logoPath = org.firm_logo_path;
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, [photoPath, logoPath].filter((p): p is string => !!p));
  const logo = logoPath ? urls[logoPath] : null;
  const where = [org.firm_address, org.firm_city].filter(Boolean).join(', ');

  const firmRows: [string, string][] = [
    ['Partner ID', org.dealer_code],
    ['City and address', where || 'Not added yet'],
    ['Brands', brandNames(org.allowed_brands) || 'None yet'],
  ];
  const rows: [string, string][] = [
    ...(staff ? ([['Your login', me.code]] as [string, string][]) : []),
    ['Name', me.full_name],
    ['Mobile', me.mobile ?? 'Not recorded'],
    ['Terms accepted', me.terms_accepted_at ? date.format(new Date(me.terms_accepted_at)) : 'Not yet'],
  ];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <h1 className="page-title reveal">Account</h1>

      {/* Read only: INDFURN sets all of it. */}
      <section aria-labelledby="firm-h" className="overflow-hidden rounded-panel border border-line bg-surface shadow-contact">
        <div className="flex flex-col items-center gap-3 border-b border-line px-5 py-6 text-center">
          <span className="grid h-28 w-full max-w-64 place-items-center overflow-hidden rounded-card border border-line bg-surface">
            {logo ? (
              <img src={logo} alt={`${org.firm} logo`} draggable={false} className="size-full object-contain p-3" />
            ) : (
              <span aria-hidden className="font-display text-4xl font-semibold text-muted">
                {monogram(org.firm)}
              </span>
            )}
          </span>
          <h2 id="firm-h" className="font-display text-[28px] leading-tight font-semibold break-words">
            {org.firm}
          </h2>
        </div>
        <Rows rows={firmRows} className="px-5" />
        <p className="flex items-center gap-2 border-t border-line bg-tint/60 px-5 py-3 text-xs text-muted">
          <Lock className="size-3.5 shrink-0" aria-hidden /> Firm logo and details are managed by INDFURN.
        </p>
      </section>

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

      <Card>
        <CardContent>
          <Rows rows={rows} />
        </CardContent>
      </Card>

      <OwnPasswordForm username={me.code} change={changeDealerPassword} note="Forgot it? Ask for a new phone code, which also sets a new password." />

      <p className="text-sm text-pretty text-muted">
        This phone is registered to your account. To move to a new phone, ask {staff ? 'your firm’s owner' : 'your INDFURN salesperson'}.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/dealer/terms" className={buttonVariants({ variant: 'outline' })}>
          Read the terms
        </Link>
        <InstallAppButton />
        <form action={dealerSignOut}>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
      </div>
    </div>
  );
}

function Rows({ rows, className }: { rows: [string, string][]; className?: string }) {
  return (
    <dl className={`divide-y divide-line ${className ?? ''}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-3 first:pt-3 last:pb-3">
          <dt className="shrink-0 text-sm text-muted">{label}</dt>
          <dd className="min-w-0 text-right text-sm font-semibold break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
