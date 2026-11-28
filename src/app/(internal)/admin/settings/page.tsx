import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import type { SettingsInput } from '@/lib/validation/employee';
import { SettingsForm } from './settings-form';

export const metadata: Metadata = { title: 'Settings' };

const DEFAULTS: SettingsInput = {
  default_advance_discount_rate: 10,
  company_profile: { name: 'INDFURN', gstin: '', address: '', state: 'Kerala', state_code: '32', phone: '', email: '' },
  company_bank_details: { account_name: '', bank_name: '', account_number: '', ifsc: '', branch: '', upi_id: '' },
  quotation_disclaimer: 'Subject to stock availability at the time of order confirmation.',
  pi_terms: '',
};

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('key, value');
  const stored = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const initial: SettingsInput = {
    default_advance_discount_rate: Number(stored.default_advance_discount_rate ?? DEFAULTS.default_advance_discount_rate),
    company_profile: { ...DEFAULTS.company_profile, ...(stored.company_profile ?? {}) },
    company_bank_details: { ...DEFAULTS.company_bank_details, ...(stored.company_bank_details ?? {}) },
    quotation_disclaimer: String(stored.quotation_disclaimer ?? DEFAULTS.quotation_disclaimer),
    pi_terms: String(stored.pi_terms ?? DEFAULTS.pi_terms),
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">Settings</h1>
      <SettingsForm initial={initial} />
    </div>
  );
}
