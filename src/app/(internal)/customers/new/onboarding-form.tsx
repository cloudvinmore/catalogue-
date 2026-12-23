'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2, Repeat2, ShieldCheck, X } from 'lucide-react';
import { DraftRestoredNote, useFormDraft } from '@/components/draft-keeper';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { runSafeAction } from '@/lib/net-action';
import { focusFirstInvalid, issuesByField } from '@/lib/form-focus';
import { useBusyLabel } from '@/lib/use-slow-status';
import { GstHealthCard } from '@/components/gst-health-card';
import { ReturningVisitorCard } from '@/components/returning-visitor-card';
import { VisitLockPill } from '@/components/visit-lock';
import { useVisitingCards, VisitingCardFields } from '@/components/visiting-cards';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { TaskBar } from '@/components/ui/task-bar';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { GSTIN_RE, MOCK_TEST_GSTINS, type GstVerifyResult } from '@/lib/gst/types';
import { SEGMENTS, SESSION_BRAND_LABEL, SESSION_BRANDS, isB2B, PREFILL_MOBILE_KEY, type CustomerMatch, type Segment, type SessionBrand, type VisitChannel, type VisitLock } from '@/lib/customer-shared';
import { normalizePhone } from '@/lib/validation/employee';
import { gstinField, onboardingSchema, quickCustomerSchema, requiredMobile } from '@/lib/validation/customer';
import type { PastedDetails } from '@/lib/customer-paste';
import { cn } from '@/lib/utils';
import { PasteDetails, type PasteOutcome } from './paste-details';
import { createCustomerAndStartVisit, startCustomerSession } from '../actions';

/** The three kinds of customer; a dealer's GST registration below picks between the two dealer records. */
const TYPES = [
  { key: 'DEALER', label: 'Dealer', note: 'Dealer prices' },
  { key: 'RETAIL', label: 'Retail buyer', note: 'Retail price (MRP)' },
  { key: 'ARCHITECT_DESIGNER', label: 'Architect / designer', note: 'Retail price (MRP)' },
] as const;

const card = (on: boolean) =>
  cn('press-sm rounded-card border text-center transition-colors', on ? 'border-primary bg-primary/[0.07] text-ink ring-1 ring-primary ring-inset' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40');

/** What each catalogue shows, in the words under its button. */
const BRAND_NOTE: Record<SessionBrand, string> = {
  WESTLA: 'VESLA products only',
  WONDERWOOD: 'Wonderwud products only',
  GENERAL: 'General products only',
  BOTH: 'All three brands',
};

type SearchSuggestion = { id: string; name: string; business: string | null; mobile: string; visit_count?: number; lock?: VisitLock | null };

export function OnboardingForm({
  userId,
  executives,
  mockMode,
  gstOff,
  next,
  quick = false,
  channel = 'SHOWROOM',
}: {
  userId: string;
  executives: { id: string; full_name: string }[];
  mockMode: boolean;
  /** No GST provider yet: the GSTIN is only typed and saved, nothing is fetched or filled in. */
  gstOff: boolean;
  next?: string;
  /** The 30-second capture: name, mobile, type and a note; the profile is completed later. */
  quick?: boolean;
  channel?: VisitChannel;
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [waSame, setWaSame] = useState(true);
  const [whatsapp, setWhatsapp] = useState('');
  const [business, setBusiness] = useState('');
  const [segment, setSegment] = useState<Segment | ''>('');
  const [gstin, setGstin] = useState('');
  const [showGstin, setShowGstin] = useState(false);
  const [billing, setBilling] = useState('');
  const [shipSame, setShipSame] = useState(true);
  const [shipping, setShipping] = useState('');
  const [salesman, setSalesman] = useState(() => (executives.some((x) => x.id === userId) ? userId : ''));
  const [note, setNote] = useState('');
  const [brand, setBrand] = useState<SessionBrand | ''>('');
  /** A GSTIN read from a pasted message: looked up even before a B2B type is chosen. */
  const [pastedGstin, setPastedGstin] = useState('');

  const [match, setMatch] = useState<CustomerMatch | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [textSource, setTextSource] = useState<'name' | 'business'>('name');
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [starting, startReturning] = useTransition();
  const [saving, startSave] = useTransition();

  const [gst, setGst] = useState<Extract<GstVerifyResult, { ok: true }> | null>(null);
  const [gstError, setGstError] = useState<string | null>(null);
  const [gstBusy, setGstBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [existingId, setExistingId] = useState<string | null>(null);

  const cards = useVisitingCards(userId, setError);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLDivElement>(null);
  /** Fields that were left with a valid value: they show a green check until they are edited again. */
  const [fieldOk, setFieldOk] = useState<Record<string, boolean>>({});
  /** Clear one field's message the moment it is edited. */
  const fix = (k: string) => {
    setFieldErrors((f) => (f[k] ? { ...f, [k]: '' } : f));
    setFieldOk((f) => (f[k] ? { ...f, [k]: false } : f));
  };
  /** Check one field as it is left, with the same rule Save uses. An empty box says nothing until Save asks for it. */
  const check = (k: string, value: string) => {
    if (!value.trim()) return;
    const result = (k === 'gstin' ? gstinField : requiredMobile).safeParse(value);
    setFieldErrors((f) => ({ ...f, [k]: result.success ? '' : (result.error.issues[0]?.message ?? '') }));
    setFieldOk((f) => ({ ...f, [k]: result.success }));
  };
  const gstLabel = useBusyLabel(gstBusy, 'Verifying GST…', 'Verify GST');

  // Typed text survives an idle lock or an ended session for the same person (2 h, this tab only). Never card photos.
  const draft = useFormDraft(
    quick ? '/customers/new?quick' : '/customers/new',
    { fullName, mobile, waSame, whatsapp, business, segment, gstin, billing, shipSame, shipping, note, brand },
    (d) => {
      if (typeof d.fullName === 'string') setFullName(d.fullName);
      if (typeof d.mobile === 'string') setMobile(d.mobile);
      if (typeof d.waSame === 'boolean') setWaSame(d.waSame);
      if (typeof d.whatsapp === 'string') setWhatsapp(d.whatsapp);
      if (typeof d.business === 'string') setBusiness(d.business);
      if (typeof d.segment === 'string' && (SEGMENTS as readonly string[]).includes(d.segment)) setSegment(d.segment as Segment);
      if (typeof d.gstin === 'string') setGstin(d.gstin);
      if (typeof d.billing === 'string') setBilling(d.billing);
      if (typeof d.shipSame === 'boolean') setShipSame(d.shipSame);
      if (typeof d.shipping === 'string') setShipping(d.shipping);
      if (typeof d.note === 'string') setNote(d.note);
      if (typeof d.brand === 'string' && (SESSION_BRANDS as readonly string[]).includes(d.brand)) setBrand(d.brand as SessionBrand);
    },
  );
  const [draftNote, setDraftNote] = useState(true);
  function discardDraft() {
    draft.discard();
    setFullName('');
    setMobile('');
    setWaSame(true);
    setWhatsapp('');
    setBusiness('');
    setSegment('');
    setGstin('');
    setBilling('');
    setShipSame(true);
    setShipping('');
    setNote('');
    setBrand('');
    setPastedGstin('');
  }
  const b2b = segment ? isB2B(segment) : false;
  const registered = segment === 'B2B_REGISTERED' || (segment === 'ARCHITECT_DESIGNER' && showGstin);

  function chooseRegistration(yes: boolean) {
    if (segment === 'ARCHITECT_DESIGNER') setShowGstin(yes);
    else setSegment(yes ? 'B2B_REGISTERED' : 'B2B_UNREGISTERED');
    fix('segment');
    fix('gstin');
  }

  // A new caller's number arrives through sessionStorage (never the URL) and is read once.
  useEffect(() => {
    const prefill = sessionStorage.getItem(PREFILL_MOBILE_KEY);
    if (!prefill) return;
    sessionStorage.removeItem(PREFILL_MOBILE_KEY);
    setMobile(prefill);
  }, [quick]);
  const gstinReady = GSTIN_RE.test(gstin.trim().toUpperCase());
  const mobileReady = /^[6-9][0-9]{9}$/.test(normalizePhone(mobile.trim()));
  const gstinVisible = !quick && (segment === 'B2B_REGISTERED' || (segment === 'ARCHITECT_DESIGNER' && showGstin));

  // Live returning-visitor lookup: GSTIN first, then mobile (the API applies that order). Debounced; failures are silent.
  const lastKey = useRef('');
  useEffect(() => {
    const g = gstinReady && (gstinVisible || gstin === pastedGstin) ? gstin.trim().toUpperCase() : '';
    const m = mobileReady ? normalizePhone(mobile.trim()) : '';
    const key = `${g}|${m}`;
    if (key === '|' || key === lastKey.current) return;
    const t = setTimeout(async () => {
      lastKey.current = key;
      try {
        const res = await fetch('/api/customers/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gstin: g || undefined, mobile: m || undefined }) });
        if (!res.ok) return;
        const body = (await res.json()) as { match: CustomerMatch | null };
        setMatch(body.match);
        if (body.match && SESSION_BRANDS.includes(body.match.default_brand_view as SessionBrand)) setBrand(body.match.default_brand_view as SessionBrand);
      } catch {
        /* lookup is a convenience, never a blocker */
      }
    }, 450);
    return () => clearTimeout(t);
  }, [gstin, pastedGstin, mobile, gstinReady, mobileReady, gstinVisible]);

  // Live returning-customer detection as staff types Personal Name or Business/Firm Name (min 2 chars, debounced).
  const activeTextQuery =
    textSource === 'business'
      ? business.trim().length >= 2
        ? business.trim()
        : fullName.trim()
      : fullName.trim().length >= 2
        ? fullName.trim()
        : business.trim();
  const lastSearchQ = useRef('');
  useEffect(() => {
    if (activeTextQuery.length < 2) {
      lastSearchQ.current = '';
      setSuggestions([]);
      return;
    }
    if (activeTextQuery === lastSearchQ.current) return;
    const controller = new AbortController();
    const t = setTimeout(async () => {
      lastSearchQ.current = activeTextQuery;
      try {
        const res = await fetch('/api/customers/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: activeTextQuery }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const body = (await res.json()) as { results?: SearchSuggestion[] };
        setSuggestions(body.results ?? []);
      } catch {
        /* lookup is a convenience, never a blocker */
      }
    }, 350);
    return () => {
      controller.abort();
      clearTimeout(t);
    };
  }, [activeTextQuery]);

  async function checkGst(refresh = false, value = gstin) {
    const number = value.trim().toUpperCase();
    setGstError(null);
    if (!GSTIN_RE.test(number)) return setGstError('GSTIN must be 15 characters (e.g. 32ABCDE1234F1Z5)');
    setGstBusy(true);
    try {
      const res = await fetch('/api/gst/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gstin: number, refresh }) });
      const body = (await res.json()) as GstVerifyResult;
      if (!body.ok) {
        setGst(null);
        return setGstError(`${body.error} You may still save this customer.`);
      }
      setGst(body);
      // Functional updates: the boxes may have been filled (typed or pasted) while the check was running.
      const firm = body.profile.tradeName || body.profile.legalName;
      if (firm) setBusiness((current) => (current.trim() ? current : firm));
      const address = body.profile.address;
      if (address) setBilling((current) => (current.trim() ? current : address));
    } catch {
      setGstError('GST verification is unavailable. You may still save this customer.');
    } finally {
      setGstBusy(false);
    }
  }

  /** Pasted details go into empty boxes only; typed text is never replaced. The customer type is never chosen here. */
  function applyPaste(d: PastedDetails): PasteOutcome {
    const outcome: PasteOutcome = { filled: [], kept: [] };
    const put = (label: string, value: string | null, current: string, set: (v: string) => void) => {
      if (!value) return;
      if (current.trim()) {
        if (current.trim() !== value) outcome.kept.push(label);
        return;
      }
      set(value);
      outcome.filled.push(label);
    };
    put('mobile', d.mobile, mobile, (v) => {
      setMobile(v);
      fix('mobile_number');
    });
    put('contact name', d.name, fullName, (v) => {
      setFullName(v);
      fix('full_name');
      setTextSource('name');
    });
    put('firm name', d.business, business, (v) => {
      setBusiness(v);
      setTextSource('business');
    });
    if (!quick) {
      put('WhatsApp number', d.whatsapp, waSame ? '' : whatsapp, (v) => {
        setWaSame(false);
        setWhatsapp(v);
      });
      put('billing address', d.address, billing, setBilling);
    }
    setDismissedQuery(null);
    put('GSTIN', d.gstin, gstin, (v) => {
      setGstin(v);
      setPastedGstin(v);
      fix('gstin');
      setGst(null);
      if (segment === 'ARCHITECT_DESIGNER') setShowGstin(true);
      if (!quick && !gstOff && (segment === 'B2B_REGISTERED' || segment === 'ARCHITECT_DESIGNER')) void checkGst(false, v);
    });
    return outcome;
  }

  function chooseGstinType() {
    setSegment('B2B_REGISTERED');
    fix('segment');
    if (!gstOff) void checkGst(false, gstin);
  }

  function startExisting(id: string, name?: string) {
    setMatchError(null);
    startReturning(async () => {
      const res = await runSafeAction(() => startCustomerSession(id, brand || undefined, { next, channel }));
      if (res.ok) {
        draft.done();
        showFlash(`Now attending ${match?.id === id ? match.business_name || match.full_name : name ?? 'the customer'}`);
        router.push(res.data.redirect);
      }
      else setMatchError(res.error);
    });
  }

  const saveLabel = useBusyLabel(saving, 'Saving customer…', 'Save customer');

  function save() {
    setError(null);
    setExistingId(null);
    const brandChoice = brand || undefined; // the catalogue chosen for this visit, for every customer type
    const quickInput = { full_name: fullName, mobile_number: mobile, segment: segment || undefined, business_name: b2b ? business : '', brand: brandChoice, note, channel, profile_complete: false };
    const parsed = quick ? quickCustomerSchema.safeParse(quickInput) : onboardingSchema.safeParse({
      channel,
      full_name: fullName,
      mobile_number: mobile,
      whatsapp_same: waSame,
      whatsapp_number: whatsapp,
      business_name: segment === 'RETAIL' ? '' : business,
      segment: segment || undefined,
      gstin: gstinVisible ? gstin : '',
      billing_address: billing,
      shipping_same: shipSame,
      shipping_address: shipping,
      assigned_salesman_id: b2b ? salesman : '',
      card_front_url: cards.front?.path ?? '',
      card_back_url: cards.back?.path ?? '',
      brand: brandChoice,
    });
    if (!parsed.success) {
      const byField = issuesByField(parsed.error.issues);
      setFieldErrors(byField);
      const count = Object.keys(byField).length;
      setError(count > 1 ? `${count} fields require attention.` : null);
      focusFirstInvalid(formRef.current);
      return;
    }
    setFieldErrors({});
    startSave(async () => {
      const res = await runSafeAction(() => createCustomerAndStartVisit(parsed.data, next));
      if (res.ok) {
        draft.done();
        showFlash(quick ? `Now attending ${fullName.trim()}. Complete their profile later from Customers.` : `Now attending ${(b2b && business.trim()) || fullName.trim()}`);
        return router.push(res.data.redirect);
      }
      setError(res.error);
      if ('existingId' in res && res.existingId) setExistingId(res.existingId);
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {match ? (
        <ReturningVisitorCard match={match} onStart={() => startExisting(match.id)} starting={starting} error={matchError} next={next} />
      ) : null}

      {draft.restored && draftNote ? <DraftRestoredNote onDiscard={() => { discardDraft(); setDraftNote(false); }} /> : null}

      <div ref={formRef} className="flex flex-col gap-5 rounded-panel border border-line bg-surface p-4 sm:p-7">
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-base font-semibold text-ink">Who is this customer?</legend>
          <div
            role="radiogroup"
            aria-label="Who is this customer?"
            aria-invalid={fieldErrors.segment ? true : undefined}
            aria-describedby={fieldErrors.segment ? 'segment-error' : undefined}
            tabIndex={fieldErrors.segment ? -1 : undefined}
            className="grid gap-2 outline-none sm:grid-cols-3"
          >
            {TYPES.map((t) => {
              const on = t.key === 'DEALER' ? b2b : segment === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    if (on) return;
                    setSegment(t.key === 'DEALER' ? 'B2B_REGISTERED' : t.key);
                    fix('segment');
                  }}
                  className={cn(card(on), 'flex min-h-14 items-center justify-between gap-3 px-4 py-2.5 sm:min-h-16 sm:flex-col sm:justify-center sm:gap-0.5 sm:px-1.5')}
                >
                  <span className="block text-sm font-semibold whitespace-nowrap">{t.label}</span>
                  <span className={cn('block text-[13px]', on ? 'text-ink-2' : 'text-muted')}>{t.note}</span>
                </button>
              );
            })}
          </div>
          {fieldErrors.segment ? (
            <p id="segment-error" className="text-[13px] font-medium text-danger">
              {fieldErrors.segment}
            </p>
          ) : null}
        </fieldset>

        {b2b || (!quick && segment === 'ARCHITECT_DESIGNER') ? (
          <fieldset>
            <legend className="mb-2.5 text-[13px] font-semibold text-ink-2">GST number</legend>
            <div role="radiogroup" aria-label="GST number" className="grid grid-cols-2 gap-2">
              {[true, false].map((yes) => (
                <button key={String(yes)} type="button" role="radio" aria-checked={registered === yes} onClick={() => chooseRegistration(yes)} className={cn(card(registered === yes), 'min-h-11 px-2 text-sm font-semibold')}>
                  {yes ? 'Has a GST number' : 'No GST number'}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}

        {gstinVisible ? (
          <div className="flex flex-col gap-3.5 rounded-card border border-line bg-tint/35 p-4 sm:p-5">
            <Field label="GST number (GSTIN)" error={fieldErrors.gstin || undefined} ok={fieldOk.gstin ? '15 characters, format looks right' : null} hint={gstOff ? 'Type the firm name and address yourself.' : segment === 'B2B_REGISTERED' ? 'Checks how regularly this dealer files GST returns' : undefined}>
                <Input
                  value={gstin}
                  onChange={(e) => {
                    setGstin(e.target.value.toUpperCase().replace(/ /g, ''));
                    fix('gstin');
                    setGst(null);
                    setGstError(null);
                  }}
                  onBlur={() => check('gstin', gstin)}
                  maxLength={15}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="32AABCH1234A1Z5"
                  className="h-12 text-base tracking-[0.06em] uppercase tabular-nums"
                />
            </Field>
            {gstOff ? null : (
              <Button onClick={() => void checkGst()} disabled={gstBusy || !gstinReady} variant="outline">
                <ShieldCheck /> {gstLabel}
              </Button>
            )}
            {gstError ? (
              <ErrorNotice title="GST verification did not finish" onRetry={gstinReady ? () => void checkGst() : undefined}>
                {gstError}
              </ErrorNotice>
            ) : null}
            {gst ? <GstHealthCard profile={gst.profile} cached={gst.cached} fetchedAt={gst.fetchedAt} onRefresh={() => void checkGst(true)} refreshing={gstBusy} /> : null}
            {mockMode ? (
              <div className="rounded-panel border border-line bg-surface/80 p-3 text-[13px] text-muted">
                <p className="mb-1.5 font-semibold text-ink-2">Test mode: these GSTINs give each rating</p>
                <ul className="flex flex-col gap-1.5">
                  {MOCK_TEST_GSTINS.map((t) => (
                    <li key={t.gstin} className="leading-relaxed">
                      <button
                        type="button"
                        className="font-medium tracking-[0.04em] text-primary underline underline-offset-4 tabular-nums hover:text-primary-hover"
                        onClick={() => {
                          setGstin(t.gstin);
                          fix('gstin');
                          setGst(null);
                          setGstError(null);
                        }}
                      >
                        {t.gstin}
                      </button>{' '}
                      {t.health === 'HEALTHY' ? 'healthy' : t.health === 'CAUTION' ? 'caution' : 'high risk'}: {t.note}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-5 sm:grid-cols-2 sm:items-start">
          <PasteDetails
            onApply={applyPaste}
            offerGstin={!quick && !!pastedGstin && gstin === pastedGstin && segment !== 'B2B_REGISTERED' && segment !== 'ARCHITECT_DESIGNER'}
            onUseGstin={chooseGstinType}
          />
        <Field label="Contact name" error={fieldErrors.full_name || undefined}>
          <Input
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              fix('full_name');
              setTextSource('name');
              setDismissedQuery(null);
            }}
            autoComplete="off"
            placeholder="Full name"
            className="h-12 text-base"
            autoFocus={quick}
          />
        </Field>
        <Field label="Mobile number" error={fieldErrors.mobile_number || undefined} ok={fieldOk.mobile_number ? '10-digit mobile' : null}>
          <Input
            value={mobile}
            onChange={(e) => {
              setMobile(e.target.value);
              fix('mobile_number');
            }} onBlur={() => check('mobile_number', mobile)} type="tel" inputMode="tel" autoComplete="off" placeholder="98470 12345" className="h-12 text-base tabular-nums" />
        </Field>
        </div>

        {/* A retail buyer has no firm. */}
        {segment === 'RETAIL' || (quick && !b2b) ? null : (
        <Field label="Business or firm name (optional)" hint="Shown on quotations" error={fieldErrors.business_name || undefined}>
          <Input
            value={business}
            onChange={(e) => {
              setBusiness(e.target.value);
              setTextSource('business');
              setDismissedQuery(null);
            }}
            autoComplete="off"
            className="h-12 text-base"
          />
        </Field>

        )}

        {quick ? null : (
        <div className="flex flex-col gap-2.5">
          <Checkbox label="WhatsApp number is the same as mobile" checked={waSame} onChange={(e) => setWaSame(e.target.checked)} />
          {!waSame ? (
            <Field label="WhatsApp number" error={fieldErrors.whatsapp_number || undefined} ok={fieldOk.whatsapp_number ? '10-digit mobile' : null}>
              <Input
                value={whatsapp}
                onChange={(e) => {
                  setWhatsapp(e.target.value);
                  fix('whatsapp_number');
                }} onBlur={() => check('whatsapp_number', whatsapp)} type="tel" inputMode="tel" autoComplete="off" className="h-12 text-base tabular-nums" />
            </Field>
          ) : null}
        </div>

        )}

        <AlreadyVisitedSuggestions
          next={next}
          suggestions={suggestions.filter((s) => s.id !== match?.id)}
          hidden={dismissedQuery === activeTextQuery || activeTextQuery.length < 2}
          starting={starting}
          error={matchError}
          onStart={startExisting}
          onDismiss={() => setDismissedQuery(activeTextQuery)}
        />

        {quick ? null : (
        <>
        <Field label="Billing address (optional)" error={fieldErrors.billing_address || undefined}>
          <Textarea value={billing} onChange={(e) => setBilling(e.target.value)} rows={3} />
        </Field>
        <div className="flex flex-col gap-2.5">
          <Checkbox label="Shipping address is the same as billing" checked={shipSame} onChange={(e) => setShipSame(e.target.checked)} />
          {!shipSame ? (
            <Field label="Shipping address" error={fieldErrors.shipping_address || undefined}>
              <Textarea value={shipping} onChange={(e) => setShipping(e.target.value)} rows={3} />
            </Field>
          ) : null}
        </div>

        {b2b ? (
          <Field label="Assigned salesperson (optional)">
            <Select value={salesman} onChange={(e) => setSalesman(e.target.value)}>
              <option value="">Not assigned</option>
              {executives.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.full_name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <VisitingCardFields cards={cards} />
        </>
        )}

        {segment ? (
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">Catalogue to present</legend>
          <p className="-mt-1 text-[13px] text-muted">The customer sees only this catalogue while you attend them, starting as soon as you save.</p>
          <div
            role="radiogroup"
            aria-label="Catalogue to present"
            aria-invalid={fieldErrors.brand ? true : undefined}
            aria-describedby={fieldErrors.brand ? 'brand-error' : undefined}
            tabIndex={fieldErrors.brand ? -1 : undefined}
            className="grid grid-cols-2 gap-2 outline-none sm:grid-cols-4"
          >
            {SESSION_BRANDS.map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={brand === b}
                onClick={() => {
                  setBrand(b);
                  fix('brand');
                }}
                className={cn(
                  card(brand === b),
                  'min-h-14 px-2 py-3 text-sm font-semibold',
                )}
              >
                {SESSION_BRAND_LABEL[b]}
                <span className={cn('mt-0.5 block text-[13px] font-normal', brand === b ? 'text-ink-2' : 'text-muted')}>{BRAND_NOTE[b]}</span>
              </button>
            ))}
          </div>
          {fieldErrors.brand ? (
            <p id="brand-error" className="text-[13px] font-medium text-danger">
              {fieldErrors.brand}
            </p>
          ) : null}
        </fieldset>
        ) : null}

        {quick ? (
          <Field label="Products of interest (optional)" error={fieldErrors.note || undefined}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} autoComplete="off" className="h-12 text-base" />
          </Field>
        ) : null}
      </div>

      <TaskBar
        width="max-w-3xl"
        status={error ? (
          <Alert tone="error">
            {error}{' '}
            {existingId ? (
              <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => startExisting(existingId)} disabled={starting}>
                Attend
              </button>
            ) : null}
          </Alert>
        ) : null}
      >
        <Button onClick={save} disabled={saving || !!cards.busy}>
          {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {saveLabel}
        </Button>
        <Link href={next || '/customers'} className={buttonVariants({ variant: 'ghost', className: 'mr-auto -ml-3' })}>
          Cancel
        </Link>
      </TaskBar>
    </div>
  );
}

function AlreadyVisitedSuggestions({
  suggestions,
  hidden,
  starting,
  error,
  onStart,
  onDismiss,
  next,
}: {
  next?: string;
  suggestions: SearchSuggestion[];
  hidden: boolean;
  starting: boolean;
  error: string | null;
  onStart: (id: string, name: string) => void;
  onDismiss: () => void;
}) {
  if (hidden || suggestions.length === 0) return null;
  return (
    <section aria-label="Already visited" className="rounded-card border border-line-strong bg-tint/45 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-full border border-line bg-surface text-primary">
            <Repeat2 className="size-3.5" aria-hidden />
          </span>
          <p className="text-sm font-semibold text-ink">Already visited</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="flex size-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
          aria-label="Dismiss suggestions"
        >
          <X className="size-4" />
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {suggestions.map((s) => {
          const visits = s.visit_count ?? 1;
          return (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2.5 rounded-panel border border-line bg-surface p-3 transition-colors hover:border-line-strong">
              <Link href={next ? `/customers/${s.id}?next=${encodeURIComponent(next)}` : `/customers/${s.id}`} className="group flex min-w-0 flex-1 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-ink group-hover:underline">{s.business || s.name}</span>
                    <span className="rounded-full border border-line bg-tint/70 px-2.5 py-0.5 text-xs font-medium text-ink-2 tabular-nums">
                      {visits} {visits === 1 ? 'visit' : 'visits'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-muted tabular-nums">
                    {s.business ? `${s.name} · ` : ''}
                    {s.mobile}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted group-hover:text-ink" aria-hidden />
              </Link>
              {s.lock ? (
                <VisitLockPill lock={s.lock} />
              ) : (
                <Button type="button" onClick={() => onStart(s.id, s.business || s.name)} disabled={starting}>
                  {starting ? <Loader2 className="animate-spin" /> : null} Attend
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
