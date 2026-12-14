import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { ImageIcon } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requireRole } from '@/lib/auth/session';
import type { SettingsInput } from '@/lib/validation/employee';
import { buttonVariants } from '@/components/ui/button';
import { parseDiscountCaps } from '@/lib/discounts-shared';
import { DiscountCapsForm } from './discount-caps-form';
import { SalespersonApprovalCard } from './salesperson-approval-card';
import { SettingsForm } from './settings-form';

export const metadata: Metadata = { title: 'Settings' };

const DEFAULTS: SettingsInput = {
  company_profile: { name: 'INDFURN', gstin: '', address: '', state: 'Kerala', state_code: '32', phone: '', email: '' },
  company_bank_details: { account_name: '', bank_name: '', account_number: '', ifsc: '', branch: '', upi_id: '' },
  quotation_disclaimer: 'Subject to stock availability at the time of order confirmation.',
  pi_terms: '',
};

export default async function SettingsPage() {
  // Owner only (company GSTIN, bank details, terms). The /admin layout also admits catalogue editors, so this page checks
  // for itself (middleware does too).
  await requireRole(['super_admin']);
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('key, value');
  const stored = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const initial: SettingsInput = {
    company_profile: { ...DEFAULTS.company_profile, ...(stored.company_profile ?? {}) },
    company_bank_details: { ...DEFAULTS.company_bank_details, ...(stored.company_bank_details ?? {}) },
    quotation_disclaimer: String(stored.quotation_disclaimer ?? DEFAULTS.quotation_disclaimer),
    pi_terms: String(stored.pi_terms ?? DEFAULTS.pi_terms),
  };

  const caps = parseDiscountCaps(stored.discount_caps);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">Settings</h1>
      <SalespersonApprovalCard initial={stored.salesperson_dealer_approval?.enabled === true} />
      <DiscountCapsForm initial={{ sales_max_pct: caps.salesMaxPct, manager_max_pct: caps.managerMaxPct }} />
      <SettingsForm initial={initial} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4">
        <div className="min-w-0">
          <p className="font-semibold">Home banners</p>
          <p className="text-sm text-muted">Now with the products, so a catalogue editor can change them too.</p>
        </div>
        <Link href="/admin/products/banners" className={buttonVariants({ variant: 'outline' })}>
          <ImageIcon /> Open Home banners
        </Link>
      </div>
    </div>
  );
}
