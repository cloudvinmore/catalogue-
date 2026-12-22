import { Building2, ImageIcon, Landmark, MessageSquareWarning, PackageOpen, Percent, ScrollText, Timer, UserCheck } from 'lucide-react';
import { requireRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { parseDiscountCaps } from '@/lib/discounts-shared';
import type { DealerOverview } from '@/lib/dealer/shared';
import { parseLoosePct } from '@/lib/money';
import type { SettingsInput } from '@/lib/validation/employee';
import { SettingsDialogRow } from '@/components/ui/settings-dialog';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { DealerComplaintsCard } from '../admin/settings/dealer-complaints-card';
import { DiscountCapsForm } from '../admin/settings/discount-caps-form';
import { LoosePieceCard } from '../admin/settings/loose-piece-card';
import { ReturnSlaCard } from '../admin/settings/return-sla-card';
import { SalespersonApprovalCard } from '../admin/settings/salesperson-approval-card';
import { SettingsForm } from '../admin/settings/settings-form';

const DEFAULTS: SettingsInput = {
  company_profile: { name: 'INDFURN', gstin: '', address: '', state: 'Kerala', state_code: '32', phone: '', email: '' },
  company_bank_details: { account_name: '', bank_name: '', account_number: '', ifsc: '', branch: '', upi_id: '' },
  quotation_disclaimer: 'Subject to stock availability at the time of order confirmation.',
  pi_terms: '',
};

/**
 * "Company & rules" on /account: the owner's settings, one row each with its current state in a line, the detail in a dialog.
 * OWNER ONLY. This is the only place the settings (`app_settings`) and the dealer firms list are read for /account, and it
 * checks the role itself before the first query: a manager, a salesperson or the Team never get a byte of it. Every save still goes
 * through the actions in `admin/settings/actions.ts` (each checks `super_admin` again) and Postgres RLS.
 */
export async function CompanyRules() {
  await requireRole(['super_admin']);
  const supabase = await createClient();
  const [{ data }, dealers] = await Promise.all([supabase.from('app_settings').select('key, value'), supabase.rpc('admin_list_dealers')]);
  if (dealers.error) console.error('[account] dealer firms', dealers.error.message);
  // Only what the pilot picker draws: the rest of the overview stays on the server.
  const pilotFirms = dealers.error
    ? null
    : (dealers.data as DealerOverview).dealers
        .filter((d) => d.status === 'ACTIVE')
        .map((d) => ({ id: d.id, firm: d.firm, code: d.dealer_code }))
        .sort((a, b) => a.firm.localeCompare(b.firm));
  const stored = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const initial: SettingsInput = {
    company_profile: { ...DEFAULTS.company_profile, ...(stored.company_profile ?? {}) },
    company_bank_details: { ...DEFAULTS.company_bank_details, ...(stored.company_bank_details ?? {}) },
    quotation_disclaimer: String(stored.quotation_disclaimer ?? DEFAULTS.quotation_disclaimer),
    pi_terms: String(stored.pi_terms ?? DEFAULTS.pi_terms),
  };

  const caps = parseDiscountCaps(stored.discount_caps);
  const loosePct = parseLoosePct(stored.loose_piece_rule);
  const slaRaw = Number((stored.return_sla as { hours?: unknown } | undefined)?.hours);
  const slaHours = Number.isFinite(slaRaw) ? Math.min(720, Math.max(1, Math.round(slaRaw))) : 24;
  const gate = stored.dealer_complaints as { enabled?: unknown; pilot_org_ids?: unknown } | undefined;
  const complaintsGate = {
    enabled: gate?.enabled === true,
    pilotIds: Array.isArray(gate?.pilot_org_ids) ? gate.pilot_org_ids.filter((id): id is string => typeof id === 'string') : [],
  };
  const approvals = stored.salesperson_dealer_approval?.enabled === true;

  const company = initial.company_profile;
  const termsSet = initial.pi_terms.trim() !== '' || initial.quotation_disclaimer !== DEFAULTS.quotation_disclaimer;

  return (
    <SettingsGroup id="company" title="Company & rules">
      <SettingsDialogRow
        icon={<Building2 />}
        label="Company & PDF details"
        value={[company.name, company.state].filter(Boolean).join(' · ')}
        note="Printed on quotations and proforma invoices."
        size="lg"
      >
        <SettingsForm section="company" initial={initial} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<Landmark />} label="Bank & UPI details" value={initial.company_bank_details.bank_name.trim() || 'Not set'} note="Shown on proforma invoices." size="lg">
        <SettingsForm section="bank" initial={initial} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<ScrollText />} label="Quotation & PI terms" value={termsSet ? 'Configured' : 'Default'} note="The text under the totals on quotations and proforma invoices." size="lg">
        <SettingsForm section="terms" initial={initial} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<Percent />}
        label="Discount limits"
        value={`Sales ${caps.salesMaxPct}% · Manager ${caps.managerMaxPct}%`}
        note="The most each person can discount a line. A bigger one is refused when it is added. You have no limit."
        size="md"
      >
        <DiscountCapsForm initial={{ sales_max_pct: caps.salesMaxPct, manager_max_pct: caps.managerMaxPct }} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<PackageOpen />}
        label="Loose-piece surcharge"
        value={`${loosePct}%`}
        note="Applied only to dealer-price loose pieces outside full cartons. Never applies to MRP customers or already-issued quotations/PIs."
        size="sm"
        focusSelector="input"
      >
        <LoosePieceCard initial={loosePct} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<MessageSquareWarning />}
        label="Dealer complaints"
        value={complaintsGate.enabled ? 'On for all' : complaintsGate.pilotIds.length ? `Pilot (${complaintsGate.pilotIds.length})` : 'Off'}
        note="Whether dealers can register complaints, for every firm or only the pilot firms."
        size="md"
      >
        <DealerComplaintsCard initial={complaintsGate} firms={pilotFirms} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<UserCheck />} label="Salesperson approvals" value={approvals ? 'On' : 'Off'} note="Takes effect at once." size="sm">
        <SalespersonApprovalCard initial={approvals} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<Timer />}
        label="Return SLA"
        value={`${slaHours} ${slaHours === 1 ? 'hour' : 'hours'}`}
        note="If the warehouse has not confirmed a picked-up return in this time, the warehouse manager is alerted once."
        size="sm"
        focusSelector="input"
      >
        <ReturnSlaCard initial={slaHours} />
      </SettingsDialogRow>
      <SettingsRow icon={<ImageIcon />} label="Home banners" value="Hero slides" href="/admin/products/banners" />
    </SettingsGroup>
  );
}
