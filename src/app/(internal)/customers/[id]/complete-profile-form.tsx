'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, ShieldCheck, TriangleAlert } from 'lucide-react';
import { GstHealthCard } from '@/components/gst-health-card';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { useVisitingCards, VisitingCardFields } from '@/components/visiting-cards';
import { isB2B, type Segment } from '@/lib/customer-shared';
import { GSTIN_RE, type GstVerifyResult } from '@/lib/gst/types';
import { completeProfileSchema } from '@/lib/validation/customer';
import { completeCustomerProfile } from '../actions';

/** "Profile incomplete" notice for a quick capture, and the form that finishes it. */
export function CompleteProfileForm({
  userId,
  customerId,
  segment,
  initialBusiness,
  executives,
  mockMode,
}: {
  userId: string;
  customerId: string;
  segment: Segment;
  initialBusiness: string;
  executives: { id: string; full_name: string }[];
  mockMode: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [whatsapp, setWhatsapp] = useState('');
  const [business, setBusiness] = useState(initialBusiness);
  const [gstin, setGstin] = useState('');
  const [gst, setGst] = useState<Extract<GstVerifyResult, { ok: true }> | null>(null);
  const [gstError, setGstError] = useState<string | null>(null);
  const [gstBusy, setGstBusy] = useState(false);
  const [billing, setBilling] = useState('');
  const [shipSame, setShipSame] = useState(true);
  const [shipping, setShipping] = useState('');
  const [salesman, setSalesman] = useState('');
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null);
  const [saving, startSave] = useTransition();
  const cards = useVisitingCards(userId, (text) => setError(text ? { text } : null));

  const takesGstin = segment === 'B2B_REGISTERED' || segment === 'ARCHITECT_DESIGNER';
  const gstinReady = GSTIN_RE.test(gstin.trim().toUpperCase());

  async function checkGst(refresh = false) {
    setGstError(null);
    setGstBusy(true);
    try {
      const res = await fetch('/api/gst/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gstin: gstin.trim().toUpperCase(), refresh }) });
      const body = (await res.json()) as GstVerifyResult;
      if (!body.ok) {
        setGst(null);
        return setGstError(`${body.error} You can still save the profile.`);
      }
      setGst(body);
      if (!business.trim()) setBusiness(body.profile.tradeName || body.profile.legalName || '');
      if (!billing.trim() && body.profile.address) setBilling(body.profile.address);
    } catch {
      setGstError('GST check did not respond. You can still save the profile.');
    } finally {
      setGstBusy(false);
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = completeProfileSchema.safeParse({
      whatsapp_number: whatsapp,
      business_name: business,
      gstin: takesGstin ? gstin : '',
      billing_address: billing,
      shipping_same: shipSame,
      shipping_address: shipping,
      assigned_salesman_id: salesman,
      card_front_url: cards.front?.path ?? '',
      card_back_url: cards.back?.path ?? '',
    });
    if (!parsed.success) return setError({ text: parsed.error.issues[0]?.message ?? 'Check the form.' });
    startSave(async () => {
      const res = await completeCustomerProfile(customerId, parsed.data).catch(() => ({ ok: false as const, error: 'No connection. Try again.', existingId: undefined }));
      if (!res.ok) return setError({ text: res.error, existingId: res.existingId });
      router.refresh();
    });
  }

  return (
    <section aria-label="Profile incomplete" className="rounded-2xl border border-gold/40 bg-gold-soft/50 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
          <div>
            <p className="font-semibold text-gold-ink">Profile incomplete</p>
            <p className="text-sm text-ink-2">Saved from a quick capture.</p>
          </div>
        </div>
        {open ? null : <Button onClick={() => setOpen(true)}>Complete profile</Button>}
      </div>

      {open ? (
        <form onSubmit={save} className="mt-4 flex flex-col gap-5 rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <Field label="WhatsApp number" hint="Leave empty if it is the same as the mobile">
            <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="tel" autoComplete="off" className="h-12 text-base tabular-nums" />
          </Field>
          <Field label="Business or firm name" hint={isB2B(segment) ? undefined : 'Skip this for a retail buyer'}>
            <Input value={business} onChange={(e) => setBusiness(e.target.value)} autoComplete="off" className="h-12 text-base" />
          </Field>

          {takesGstin ? (
            <div className="flex flex-col gap-3.5 rounded-2xl border border-line bg-tint/35 p-4">
              <Field label="GSTIN" hint={mockMode ? 'Test mode: 32AABCH1234A1Z5 is a healthy sample' : undefined}>
                <Input
                  value={gstin}
                  onChange={(e) => {
                    setGstin(e.target.value.toUpperCase());
                    setGst(null);
                    setGstError(null);
                  }}
                  maxLength={15}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-12 text-base tracking-[0.06em] uppercase tabular-nums"
                />
              </Field>
              <Button type="button" variant="outline" onClick={() => void checkGst()} disabled={gstBusy || !gstinReady}>
                {gstBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Fetch and check GST health
              </Button>
              {gstError ? <Alert tone="error">{gstError}</Alert> : null}
              {gst ? <GstHealthCard profile={gst.profile} cached={gst.cached} fetchedAt={gst.fetchedAt} onRefresh={() => void checkGst(true)} refreshing={gstBusy} /> : null}
            </div>
          ) : null}

          <Field label="Billing address">
            <Textarea value={billing} onChange={(e) => setBilling(e.target.value)} rows={3} />
          </Field>
          <Checkbox label="Shipping address is the same as billing" checked={shipSame} onChange={(e) => setShipSame(e.target.checked)} className="min-h-11" />
          {shipSame ? null : (
            <Field label="Shipping address">
              <Textarea value={shipping} onChange={(e) => setShipping(e.target.value)} rows={3} />
            </Field>
          )}
          <Field label="Sales executive">
            <Select value={salesman} onChange={(e) => setSalesman(e.target.value)}>
              <option value="">None</option>
              {executives.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <VisitingCardFields cards={cards} />

          {error ? (
            <Alert tone="error">
              {error.text}{' '}
              {error.existingId ? (
                <Link href={`/customers/${error.existingId}`} className="font-semibold underline underline-offset-4">
                  Open their profile
                </Link>
              ) : null}
            </Alert>
          ) : null}
          <Button type="submit" size="lg" disabled={saving || !!cards.busy}>
            {saving ? <Loader2 className="animate-spin" /> : null} Save profile
          </Button>
        </form>
      ) : null}
    </section>
  );
}
