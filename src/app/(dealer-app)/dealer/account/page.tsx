import type { Metadata } from 'next';
import Link from 'next/link';
import { requireDealerReady } from '@/lib/dealer/context';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { InstallAppButton } from '@/components/install-app-button';
import { dealerSignOut } from '../actions';

export const metadata: Metadata = { title: 'Account' };

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

export default async function DealerAccountPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  const { me, org } = context;
  const rows: [string, string][] = [
    ['Dealer ID', me.code],
    ['Name', me.full_name],
    ['Mobile', me.mobile ?? 'Not recorded'],
    ['Firm', org.firm],
    ['Terms accepted', me.terms_accepted_at ? date.format(new Date(me.terms_accepted_at)) : 'Not yet'],
  ];

  return (
    <div className="flex flex-col gap-5">
      <h1 className="page-title reveal">Account</h1>
      <Card>
        <CardContent>
          <dl className="divide-y divide-line">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="min-w-0 text-right text-sm font-semibold break-words tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <p className="text-sm text-pretty text-muted">
        This phone is registered to your account. To move to a new phone, or to reset your password, ask {me.role === 'dealer_staff' ? 'your firm’s owner' : 'your INDFURN salesperson'}.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/dealer/terms" className={buttonVariants({ variant: 'outline' })}>
          Read the terms
        </Link>
        <form action={dealerSignOut}>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
        <InstallAppButton />
      </div>
    </div>
  );
}
