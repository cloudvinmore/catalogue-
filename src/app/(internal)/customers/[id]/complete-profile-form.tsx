'use client';

import { useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { DraftRestoredNote, useFormDraft } from '@/components/draft-keeper';
import { showFlash } from '@/components/flash';
import { GstHealthCard } from '@/components/gst-health-card';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import { useVisitingCards, VisitingCardFields } from '@/components/visiting-cards';
import { isB2B, type Segment } from '@/lib/customer-shared';
import { focusFirstInvalid, issuesByField } from '@/lib/form-focus';
import { GSTIN_RE, type GstVerifyResult } from '@/lib/gst/types';
import { useBusyLabel } from '@/lib/use-slow-status';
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
  gstOff,
}: {
  userId: string;
  customerId: string;
  segment: Segment;
  initialBusiness: string;
  executives: { id: string; full_name: string }[];
  mockMode: boolean;
  /** No GST provider yet: the GSTIN is only typed and saved, nothing is fetched or filled in. */
  gstOff: boolean;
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
  // Whoever fills this in looks after the customer, unless they choose someone else.
  const [salesman, setSalesman] = useState(() => (executives.some((x) => x.id === userId) ? userId : ''));
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, startSave] = useTransition();
  const cards = useVisitingCards(userId, (text) => setError(text ? { text } : null));
  const formRef = useRef<HTMLFormElement>(null);
  const fix = (k: string) => setFieldErrors((f) => (f[k] ? { ...f, [k]: '' } : f));
  const gstLabel = useBusyLabel(gstBusy, 'Verifying GST…', 'Verify GST');
  const saveLabel = useBusyLabel(saving, 'Saving profile…', 'Save profile');

  // Typed text survives an idle lock for the same person; opening the form again restores it.
  const draft = useFormDraft(
    `/customers/${customerId}#complete`,
    { whatsapp, business, gstin, billing, shipSame, shipping, salesman },
    (d) => {
      setOpen(true);
      if (typeof d.whatsapp === 'string') setWhatsapp(d.whatsapp);
      if (typeof d.business === 'string') setBusiness(d.business);
      if (typeof d.gstin === 'string') setGstin(d.gstin);
      if (typeof d.billing === 'string') setBilling(d.billing);
      if (typeof d.shipSame === 'boolean') setShipSame(d.shipSame);
      if (typeof d.shipping === 'string') setShipping(d.shipping);
      if (typeof d.salesman === 'string') setSalesman(d.salesman);
    },
  );
  const [draftNote, setDraftNote] = useState(true);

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
        return setGstError(`${body.error} You may still save this customer.`);
      }
      setGst(body);
      if (!business.trim()) setBusiness(body.profile.tradeName || body.profile.legalName || '');
      if (!billing.trim() && body.profile.address) setBilling(body.profile.address);
    } catch {
      setGstError('GST verification is unavailable. You may still save this customer.');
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
    if (!parsed.success) {
      setFieldErrors(issuesByField(parsed.error.issues));
      focusFirstInvalid(formRef.current);
      return;
    }
    setFieldErrors({});
    startSave(async () => {
      const res = await completeCustomerProfile(customerId, parsed.data).catch(() => ({
        ok: false as const,
        error: 'Unable to save changes. Check your connection and try again.',
        existingId: undefined,
      }));
      if (!res.ok) return setError({ text: res.error, existingId: res.existingId });
      draft.done();
      showFlash('Details saved. They now print on quotations.');
      router.refresh();
    });
  }

  return (
    <section aria-label="Incomplete profile" className="rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
          <div>
            <p className="font-semibold text-gold-ink">{segment === 'B2B_REGISTERED' ? 'GST number missing' : 'Incomplete profile'}</p>
            <p className="text-sm text-ink-2">{isB2B(segment) ? 'Firm name, GST and address print on quotations.' : 'Their address prints on quotations.'}</p>
          </div>
        </div>
        {open ? null : <Button onClick={() => setOpen(true)}>Add details</Button>}
      </div>

      {open ? (
        <form ref={formRef} onSubmit={save} noValidate className="mt-4 flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-5">
          {draft.restored && draftNote ? (
            <DraftRestoredNote
              onDiscard={() => {
                setDraftNote(false);
                draft.discard();
                setWhatsapp('');
                setBusiness(initialBusiness);
                setGstin('');
                setBilling('');
                setShipSame(true);
                setShipping('');
                setSalesman('');
              }}
            />
          ) : null}
          <Field label="WhatsApp number" hint="Leave empty if it is the same as the mobile" error={fieldErrors.whatsapp_number || undefined}>
            <Input
              value={whatsapp}
              onChange={(e) => {
                setWhatsapp(e.target.value);
                fix('whatsapp_number');
              }}
              inputMode="tel"
              autoComplete="off"
              className="h-12 text-base tabular-nums"
            />
          </Field>
          <Field label="Business or firm name" hint={isB2B(segment) ? undefined : 'Skip this for a retail buyer'} error={fieldErrors.business_name || undefined}>
            <Input
              value={business}
              onChange={(e) => {
                setBusiness(e.target.value);
                fix('business_name');
              }}
              autoComplete="off"
              className="h-12 text-base"
            />
          </Field>

          {takesGstin ? (
            <div className="flex flex-col gap-3.5 rounded-card border border-line bg-tint/35 p-4">
              <Field label="GSTIN" hint={gstOff ? 'GST verification is unavailable. Enter the firm name and address manually.' : mockMode ? 'Test mode: 32AABCH1234A1Z5 is a healthy sample' : undefined} error={fieldErrors.gstin || undefined}>
                <Input
                  value={gstin}
                  onChange={(e) => {
                    setGstin(e.target.value.toUpperCase().replace(/ /g, ''));
                    setGst(null);
                    setGstError(null);
                    fix('gstin');
                  }}
                  maxLength={15}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-12 text-base tracking-[0.06em] uppercase tabular-nums"
                />
              </Field>
              {gstOff ? null : (
                <Button type="button" variant="outline" onClick={() => void checkGst()} disabled={gstBusy || !gstinReady}>
                  <ShieldCheck /> {gstLabel}
                </Button>
              )}
              {gstError ? (
                <ErrorNotice title="GST verification did not finish" onRetry={() => void checkGst()}>
                  {gstError}
                </ErrorNotice>
              ) : null}
              {gst ? <GstHealthCard profile={gst.profile} cached={gst.cached} fetchedAt={gst.fetchedAt} onRefresh={() => void checkGst(true)} refreshing={gstBusy} /> : null}
            </div>
          ) : null}

          <Field label="Billing address" error={fieldErrors.billing_address || undefined}>
            <Textarea
              value={billing}
              onChange={(e) => {
                setBilling(e.target.value);
                fix('billing_address');
              }}
              rows={3}
            />
          </Field>
          <Checkbox label="Shipping address is the same as billing" checked={shipSame} onChange={(e) => setShipSame(e.target.checked)} className="min-h-11" />
          {shipSame ? null : (
            <Field label="Shipping address" error={fieldErrors.shipping_address || undefined}>
              <Textarea
                value={shipping}
                onChange={(e) => {
                  setShipping(e.target.value);
                  fix('shipping_address');
                }}
                rows={3}
              />
            </Field>
          )}
          <Field label="Assigned salesperson" error={fieldErrors.assigned_salesman_id || undefined}>
            <Select value={salesman} onChange={(e) => setSalesman(e.target.value)}>
              <option value="">No one yet</option>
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
            {saveLabel}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
