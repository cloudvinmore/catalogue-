import { Building2, IdCard, Landmark, MessageSquareWarning, PackageOpen, Percent, ScrollText, Timer, UserCheck } from 'lucide-react';
import { requireRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { parseDiscountCaps } from '@/lib/discounts-shared';
import type { DealerOverview } from '@/lib/dealer/shared';
import { parseLoosePct } from '@/lib/money';
import type { SettingsInput } from '@/lib/validation/employee';
import { SettingsDialogRow } from '@/components/ui/settings-dialog';
import { SettingsGroup } from '@/components/ui/settings-list';
import { DealerComplaintsCard } from '../admin/settings/dealer-complaints-card';
import { DiscountCapsForm } from '../admin/settings/discount-caps-form';
import { LoosePieceCard } from '../admin/settings/loose-piece-card';
import { MediaPrintDetailsCard } from '../admin/settings/media-print-details-card';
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
  const mediaPrintDetails = stored.allow_media_print_card_details?.enabled === true;

  const company = initial.company_profile;
  const bankSet = Boolean(initial.company_bank_details.account_number.trim() || initial.company_bank_details.upi_id.trim());
  const termsSet = initial.pi_terms.trim() !== '' || initial.quotation_disclaimer !== DEFAULTS.quotation_disclaimer;

  return (
    <section id="company" aria-labelledby="company-h" className="flex scroll-mt-20 flex-col gap-4">
      <h2 id="company-h" className="font-display text-2xl leading-[1.15] text-ink">
        Company &amp; rules
      </h2>
      <SettingsGroup title="Documents">
      <SettingsDialogRow
        icon={<Building2 />}
        label="Company name, GST and address"
        value={[company.name, company.state].filter(Boolean).join(', ')}
        note="Printed on quotations and proforma invoices."
        size="lg"
      >
        <SettingsForm section="company" initial={initial} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<Landmark />} label="Bank & UPI details" value={bankSet ? initial.company_bank_details.bank_name.trim() || 'Added' : <span className="font-medium text-gold-ink">Not set</span>} note="Shown on proforma invoices." size="lg">
        <SettingsForm section="bank" initial={initial} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<ScrollText />} label="Quotation & proforma terms" value={termsSet ? 'Added' : 'Standard wording'} note="The text under the totals on quotations and proforma invoices." size="lg">
        <SettingsForm section="terms" initial={initial} />
      </SettingsDialogRow>
      </SettingsGroup>
      <SettingsGroup title="Pricing">
      <SettingsDialogRow
        icon={<Percent />}
        label="Discount limits"
        value={`Sales up to ${caps.salesMaxPct}%, managers up to ${caps.managerMaxPct}%`}
        note="Maximum discount per line for each role. The owner has no limit."
        size="md"
      >
        <DiscountCapsForm initial={{ sales_max_pct: caps.salesMaxPct, manager_max_pct: caps.managerMaxPct }} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<PackageOpen />}
        label="Loose-piece charge"
        value={loosePct ? `${loosePct}% extra on pieces outside a full carton` : 'No extra charge'}
        note="Applies to loose pieces at dealer price. MRP and issued quotations are unaffected."
        size="sm"
        focusSelector="input"
      >
        <LoosePieceCard initial={loosePct} />
      </SettingsDialogRow>
      </SettingsGroup>
      <SettingsGroup title="Dealers & returns">
      <SettingsDialogRow
        icon={<MessageSquareWarning />}
        label="Dealers can report complaints"
        value={complaintsGate.enabled ? 'On for every dealer' : complaintsGate.pilotIds.length ? `On for ${complaintsGate.pilotIds.length} ${complaintsGate.pilotIds.length === 1 ? 'dealer' : 'dealers'}` : 'Off'}
        note="Whether dealers can register complaints, for every firm or only the pilot firms."
        size="md"
      >
        <DealerComplaintsCard initial={complaintsGate} firms={pilotFirms} />
      </SettingsDialogRow>
      <SettingsDialogRow icon={<UserCheck />} label="Salespeople can approve dealers" value={approvals ? 'On, for dealers they invited' : 'Off'} note="Takes effect at once." size="sm">
        <SalespersonApprovalCard initial={approvals} />
      </SettingsDialogRow>
      <SettingsDialogRow
        icon={<Timer />}
        label="Time to check in a return"
        value={`${slaHours} ${slaHours === 1 ? 'hour' : 'hours'}`}
        note="The warehouse manager is notified if a return is not confirmed in time."
        size="sm"
        focusSelector="input"
      >
        <ReturnSlaCard initial={slaHours} />
      </SettingsDialogRow>
      </SettingsGroup>
      <SettingsGroup title="Staff ID cards">
      <SettingsDialogRow
        icon={<IdCard />}
        label="Digital Marketing print card details"
        value={mediaPrintDetails ? 'Allowed (audited)' : 'Owner only'}
        note="Controls whether DOJ, blood group and emergency phone are included in PVC print exports."
        size="sm"
      >
        <MediaPrintDetailsCard initial={mediaPrintDetails} />
      </SettingsDialogRow>
      </SettingsGroup>
    </section>
  );
}
