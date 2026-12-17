'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { createDealerInvite } from '@/app/(internal)/admin/dealers/actions';
import { Sheet } from '@/components/sheet';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { DEALER_BRANDS, type DealerOverview, type IssuedInvite } from '@/lib/dealer/shared';
import type { Brand } from '@/lib/types';

/** What a customer's profile already knows. `firm` is empty when no business name is saved yet. */
export type InvitePrefill = { firm: string; name: string; mobile: string; customerId: string; brands: Brand[] };

/**
 * The Sales Staff members to choose from. Passed for the owner and managers, who must name one (049); left out for a
 * salesperson, whose invite is their own.
 */
type Salespeople = DealerOverview['salespeople'];

function InviteForm({ prefill, salespeople, defaultSalespersonId }: { prefill?: InvitePrefill; salespeople?: Salespeople; defaultSalespersonId?: string | null }) {
  // Pre-filled only with someone on the list, so never with the manager or the owner.
  const [salespersonId, setSalesperson] = useState(salespeople?.some((p) => p.id === defaultSalespersonId) ? defaultSalespersonId! : '');
  const [form, setForm] = useState({ firm: prefill?.firm ?? '', name: prefill?.name ?? '', mobile: prefill?.mobile ?? '' });
  const [brands, setBrands] = useState<Brand[]>(prefill?.brands ?? []);
  const [saveFirm, setSaveFirm] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<IssuedInvite | null>(null);
  const [busy, start] = useTransition();
  const field = (key: keyof typeof form) => ({
    name: key,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      setError(null);
    },
  });

  if (invite) return <IssuedInvitePanel invite={invite} />;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (prefill && brands.length === 0) return setError('Choose at least one brand');
        if (salespeople && !salespersonId) return setError('Choose the assigned salesperson');
        start(async () => {
          const base = { ...form, salespersonId: salespeople ? salespersonId : null };
          const input = prefill ? { ...base, customerId: prefill.customerId, brands, saveFirm: !prefill.firm && saveFirm } : base;
          const res = await createDealerInvite(input).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
          if (res.ok) setInvite(res.data);
          else setError(res.error);
        });
      }}
    >
      <Field label="Firm name">
        <Input required maxLength={120} autoComplete="off" {...field('firm')} />
      </Field>
      {prefill && !prefill.firm ? (
        <Checkbox label="Save as this customer’s firm name" checked={saveFirm} onChange={(e) => setSaveFirm(e.target.checked)} className="-mt-2 min-h-11" />
      ) : null}
      <Field label="Contact name">
        <Input required maxLength={100} autoComplete="off" {...field('name')} />
      </Field>
      <Field label="Mobile number" hint="The dealer types this number to register.">
        <Input type="tel" inputMode="tel" required maxLength={20} autoComplete="off" {...field('mobile')} />
      </Field>
      {salespeople ? (
        <Field label="Assigned salesperson" hint={salespeople.length ? 'A Sales Staff member who will look after this dealer.' : 'No Sales Staff member can look after dealers yet. Add one on Staff, with Customers switched on.'}>
          <Select
            name="salesperson"
            required
            value={salespersonId}
            onChange={(e) => {
              setSalesperson(e.target.value);
              setError(null);
            }}
          >
            <option value="">Choose…</option>
            {salespeople.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {prefill ? (
        <fieldset>
          <legend className="text-[13px] font-semibold text-ink-2">Allowed brands</legend>
          <div className="mt-1.5 divide-y divide-line rounded-panel border border-line px-4">
            {DEALER_BRANDS.map((b) => (
              <Checkbox
                key={b.value}
                label={b.label}
                className="flex min-h-11 gap-3"
                checked={brands.includes(b.value)}
                onChange={(e) => {
                  const on = e.target.checked;
                  setBrands((all) => (on ? [...all, b.value] : all.filter((v) => v !== b.value)));
                  setError(null);
                }}
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Create invite
      </Button>
    </form>
  );
}

export function InviteSheet({ open, onClose, prefill, salespeople, defaultSalespersonId }: { open: boolean; onClose: () => void; prefill?: InvitePrefill; salespeople?: Salespeople; defaultSalespersonId?: string | null }) {
  return (
    // From a customer the fields arrive filled in, so the keyboard opens only when the firm name is still to be typed.
    <Sheet open={open} onClose={onClose} title={prefill ? 'Invite to Dealer Portal' : 'Invite dealer'} note="A new invite for the same mobile number replaces the earlier one." focusField={!prefill?.firm}>
      <InviteForm prefill={prefill} salespeople={salespeople} defaultSalespersonId={defaultSalespersonId} />
    </Sheet>
  );
}
