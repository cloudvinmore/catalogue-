'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, CheckCircle2, ChevronRight, ImagePlus, Loader2, Repeat2, ShieldCheck, X } from 'lucide-react';
import { GstHealthCard } from '@/components/gst-health-card';
import { ReturningVisitorCard } from '@/components/returning-visitor-card';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { GSTIN_RE, MOCK_TEST_GSTINS, type GstVerifyResult } from '@/lib/gst/types';
import { SEGMENT_LABEL, SEGMENTS, SESSION_BRAND_LABEL, SESSION_BRANDS, isB2B, type CustomerMatch, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { normalizePhone } from '@/lib/validation/employee';
import { onboardingSchema } from '@/lib/validation/customer';
import { cn } from '@/lib/utils';
import { createCustomerAndStartVisit, discardCardUploads, startCustomerSession } from '../actions';

const SEGMENT_NOTE: Record<Segment, string> = {
  B2B_REGISTERED: 'Has a GSTIN. Sees dealer price and MRP.',
  B2B_UNREGISTERED: 'No GSTIN. Sees dealer price and MRP.',
  RETAIL: 'Walk-in buyer. Sees MRP only.',
  ARCHITECT_DESIGNER: 'Sees MRP only. Negotiate by discount.',
};

type Card = { path: string; preview: string; kb: number };
type SearchSuggestion = { id: string; name: string; business: string | null; mobile: string; visit_count?: number };

export function OnboardingForm({ userId, executives, mockMode, next }: { userId: string; executives: { id: string; full_name: string }[]; mockMode: boolean; next?: string }) {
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
  const [hasSalesman, setHasSalesman] = useState(false);
  const [salesman, setSalesman] = useState('');
  const [front, setFront] = useState<Card | null>(null);
  const [back, setBack] = useState<Card | null>(null);
  const [cardBusy, setCardBusy] = useState<'front' | 'back' | null>(null);
  const [brand, setBrand] = useState<SessionBrand | ''>('');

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

  const b2b = segment ? isB2B(segment) : false;
  const gstinReady = GSTIN_RE.test(gstin.trim().toUpperCase());
  const mobileReady = /^[6-9][0-9]{9}$/.test(normalizePhone(mobile.trim()));
  const gstinVisible = segment === 'B2B_REGISTERED' || (segment === 'ARCHITECT_DESIGNER' && showGstin);

  // Live returning-visitor lookup: GSTIN first, then mobile (the API applies that order). Debounced; failures are silent.
  const lastKey = useRef('');
  useEffect(() => {
    const g = gstinVisible && gstinReady ? gstin.trim().toUpperCase() : '';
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
  }, [gstin, mobile, gstinReady, mobileReady, gstinVisible]);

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

  async function checkGst(refresh = false) {
    setGstError(null);
    if (!gstinReady) return setGstError('A GSTIN has 15 characters, like 32AABCH1234A1Z5');
    setGstBusy(true);
    try {
      const res = await fetch('/api/gst/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gstin: gstin.trim().toUpperCase(), refresh }) });
      const body = (await res.json()) as GstVerifyResult;
      if (!body.ok) {
        setGst(null);
        return setGstError(`${body.error} You can still save the visitor.`);
      }
      setGst(body);
      if (!business.trim() && body.profile.tradeName) setBusiness(body.profile.tradeName);
      else if (!business.trim() && body.profile.legalName) setBusiness(body.profile.legalName);
      if (!billing.trim() && body.profile.address) setBilling(body.profile.address);
    } catch {
      setGstError('GST check did not respond. You can still save the visitor.');
    } finally {
      setGstBusy(false);
    }
  }

  async function addCard(side: 'front' | 'back', file: File | undefined) {
    if (!file) return;
    setCardBusy(side);
    setError(null);
    try {
      const blob = await compressToWebp(file);
      const path = `cards/${userId}/${crypto.randomUUID()}-${side}.webp`;
      const { error: upErr } = await getBrowserClient().storage.from('visiting-cards').upload(path, blob, { contentType: 'image/webp', upsert: false });
      if (upErr) throw upErr;
      const card = { path, preview: URL.createObjectURL(blob), kb: Math.round(blob.size / 1024) };
      if (side === 'front') setFront(card);
      else setBack(card);
    } catch (e) {
      setError(`The ${side} of the card did not upload: ${e instanceof Error ? e.message : 'check the connection and try again'}.`);
    } finally {
      setCardBusy(null);
    }
  }

  function removeCard(side: 'front' | 'back') {
    const card = side === 'front' ? front : back;
    if (!card) return;
    if (side === 'front') setFront(null);
    else setBack(null);
    void discardCardUploads([card.path]);
  }

  function startExisting(id: string) {
    setMatchError(null);
    startReturning(async () => {
      const res = await startCustomerSession(id, b2b ? brand || undefined : undefined, { next });
      if (res.ok) router.push(res.data.redirect);
      else setMatchError(res.error);
    });
  }

  function save() {
    setError(null);
    setExistingId(null);
    const parsed = onboardingSchema.safeParse({
      full_name: fullName,
      mobile_number: mobile,
      whatsapp_same: waSame,
      whatsapp_number: whatsapp,
      business_name: business,
      segment: segment || undefined,
      gstin: gstinVisible ? gstin : '',
      billing_address: billing,
      shipping_same: shipSame,
      shipping_address: shipping,
      assigned_salesman_id: b2b && hasSalesman ? salesman : '',
      card_front_url: front?.path ?? '',
      card_back_url: back?.path ?? '',
      brand: segment && !isB2B(segment) ? 'BOTH' : brand || undefined,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the form.');
    startSave(async () => {
      const res = await createCustomerAndStartVisit(parsed.data, next);
      if (res.ok) return router.push(res.data.redirect);
      setError(res.error);
      if (res.existingId) setExistingId(res.existingId);
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      {match ? (
        <ReturningVisitorCard match={match} onStart={() => startExisting(match.id)} starting={starting} error={matchError} next={next} />
      ) : null}

      <div className="flex flex-col gap-5 rounded-3xl border border-line bg-surface p-5 sm:p-7">
        <Field label="Name">
          <Input
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              setTextSource('name');
              setDismissedQuery(null);
            }}
            autoComplete="off"
            placeholder="Full name"
            className="h-12 text-base"
            autoFocus
          />
        </Field>

        <Field label="Mobile number" hint="Spaces, hyphens and +91 are fine">
          <Input value={mobile} onChange={(e) => setMobile(e.target.value)} inputMode="tel" autoComplete="off" placeholder="98470 12345" className="h-12 text-base tabular-nums" />
        </Field>

        <div className="flex flex-col gap-2.5">
          <Checkbox label="WhatsApp number is the same as mobile" checked={waSame} onChange={(e) => setWaSame(e.target.checked)} />
          {!waSame ? (
            <Field label="WhatsApp number">
              <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="tel" autoComplete="off" className="h-12 text-base tabular-nums" />
            </Field>
          ) : null}
        </div>

        <Field label="Business or firm name" hint="Skip this for a walk-in retail buyer">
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

        <AlreadyVisitedSuggestions
          next={next}
          suggestions={suggestions.filter((s) => s.id !== match?.id)}
          hidden={dismissedQuery === activeTextQuery || activeTextQuery.length < 2}
          starting={starting}
          error={matchError}
          onStart={startExisting}
          onDismiss={() => setDismissedQuery(activeTextQuery)}
        />

        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">Customer type</legend>
          <div role="radiogroup" aria-label="Customer type" className="grid gap-2.5 sm:grid-cols-2">
            {SEGMENTS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={segment === s}
                onClick={() => setSegment(s)}
                className={cn(
                  'rounded-2xl border p-3.5 text-left transition-colors',
                  segment === s ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
                )}
              >
                <span className="block text-[15px] font-semibold">{SEGMENT_LABEL[s]}</span>
                <span className={cn('mt-0.5 block text-xs leading-relaxed', segment === s ? 'text-on-primary/80' : 'text-muted')}>{SEGMENT_NOTE[s]}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {segment === 'ARCHITECT_DESIGNER' && !showGstin ? (
          <button type="button" className="self-start text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover" onClick={() => setShowGstin(true)}>
            Add a GSTIN (optional)
          </button>
        ) : null}

        {gstinVisible ? (
          <div className="flex flex-col gap-3.5 rounded-2xl border border-line bg-tint/35 p-4 sm:p-5">
            <Field label="GSTIN" hint={segment === 'B2B_REGISTERED' ? 'Checks how regularly this dealer files GST returns' : undefined}>
              <div className="flex gap-2">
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
                  placeholder="32AABCH1234A1Z5"
                  className="h-12 flex-1 text-base tracking-[0.06em] uppercase tabular-nums"
                />
              </div>
            </Field>
            <Button onClick={() => void checkGst()} disabled={gstBusy || !gstinReady} variant="outline">
              {gstBusy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Fetch and check GST health
            </Button>
            {gstError ? <Alert tone="error">{gstError}</Alert> : null}
            {gst ? <GstHealthCard profile={gst.profile} cached={gst.cached} fetchedAt={gst.fetchedAt} onRefresh={() => void checkGst(true)} refreshing={gstBusy} /> : null}
            {mockMode ? (
              <div className="rounded-xl border border-line bg-surface/80 p-3 text-xs text-muted">
                <p className="mb-1.5 font-semibold text-ink-2">Test mode: these GSTINs give each rating</p>
                <ul className="flex flex-col gap-1.5">
                  {MOCK_TEST_GSTINS.map((t) => (
                    <li key={t.gstin} className="leading-relaxed">
                      <button
                        type="button"
                        className="font-medium tracking-[0.04em] text-primary underline underline-offset-4 tabular-nums hover:text-primary-hover"
                        onClick={() => {
                          setGstin(t.gstin);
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

        <Field label="Billing address">
          <Textarea value={billing} onChange={(e) => setBilling(e.target.value)} rows={3} />
        </Field>
        <div className="flex flex-col gap-2.5">
          <Checkbox label="Shipping address is the same as billing" checked={shipSame} onChange={(e) => setShipSame(e.target.checked)} />
          {!shipSame ? (
            <Field label="Shipping address">
              <Textarea value={shipping} onChange={(e) => setShipping(e.target.value)} rows={3} />
            </Field>
          ) : null}
        </div>

        {b2b ? (
          <div className="flex flex-col gap-2.5">
            <Checkbox label="An INDFURN salesman is already assigned" checked={hasSalesman} onChange={(e) => setHasSalesman(e.target.checked)} />
            {hasSalesman ? (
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
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-semibold text-ink-2">Visiting card</p>
          <p className="-mt-1 text-xs text-muted">Take a photo of each side. You type the details yourself.</p>
          <div className="grid grid-cols-2 gap-3">
            <CardSlot label="Front" card={front} busy={cardBusy === 'front'} onPick={(f) => void addCard('front', f)} onRemove={() => removeCard('front')} />
            <CardSlot label="Back" card={back} busy={cardBusy === 'back'} onPick={(f) => void addCard('back', f)} onRemove={() => removeCard('back')} />
          </div>
        </div>

        {b2b ? (
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">Which brand are you showing?</legend>
          <div role="radiogroup" aria-label="Brand to show" className="grid grid-cols-3 gap-2">
            {SESSION_BRANDS.map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={brand === b}
                onClick={() => setBrand(b)}
                className={cn(
                  'min-h-14 rounded-2xl border px-2 py-3 text-center text-sm font-semibold transition-colors',
                  brand === b ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
                )}
              >
                {SESSION_BRAND_LABEL[b]}
                <span className={cn('mt-0.5 block text-xs font-normal', brand === b ? 'text-on-primary/80' : 'text-muted')}>with General</span>
              </button>
            ))}
          </div>
        </fieldset>
        ) : null}
      </div>

      {error ? (
        <Alert tone="error">
          {error}{' '}
          {existingId ? (
            <button type="button" className="font-semibold underline underline-offset-4" onClick={() => startExisting(existingId)} disabled={starting}>
              Start a new visit for them
            </button>
          ) : null}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <Button size="lg" onClick={save} disabled={saving || !!cardBusy}>
          {saving ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Save and open catalogue
        </Button>
        <Link href="/customers" className="inline-flex h-11 items-center justify-center self-center rounded-full px-5 text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline">
          Cancel
        </Link>
      </div>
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
  onStart: (id: string) => void;
  onDismiss: () => void;
}) {
  if (hidden || suggestions.length === 0) return null;
  return (
    <section aria-label="Already visited" className="rounded-2xl border border-line-strong bg-tint/45 p-4">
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
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-surface p-3 transition-colors hover:border-line-strong">
              <Link href={next ? `/customers/${s.id}?next=${encodeURIComponent(next)}` : `/customers/${s.id}`} className="group flex min-w-0 flex-1 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-ink group-hover:underline">{s.business || s.name}</span>
                    <span className="rounded-full border border-line bg-tint/70 px-2.5 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
                      {visits} {visits === 1 ? 'visit' : 'visits'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted tabular-nums">
                    {s.business ? `${s.name} · ` : ''}
                    {s.mobile}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted group-hover:text-ink" aria-hidden />
              </Link>
              <Button type="button" size="sm" onClick={() => onStart(s.id)} disabled={starting}>
                {starting ? <Loader2 className="animate-spin" /> : null} Start visit
              </Button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function CardSlot({ label, card, busy, onPick, onRemove }: { label: string; card: Card | null; busy: boolean; onPick: (f: File | undefined) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className={cn('relative aspect-[3/2] overflow-hidden rounded-2xl border transition-colors', card ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-tint/30 hover:border-primary/50 hover:bg-tint/50')}>
        {card ? (
          <>
            <img src={card.preview} alt={`${label} of the visiting card`} className="size-full object-cover" />
            <button type="button" aria-label={`Remove ${label.toLowerCase()} photo`} onClick={onRemove} className="absolute top-2 right-2 flex size-10 items-center justify-center rounded-full bg-ink/80 text-on-primary backdrop-blur-sm transition-colors hover:bg-ink">
              <X className="size-3.5" />
            </button>
            <span className="absolute bottom-2 left-2 rounded-full bg-ink/75 px-2.5 py-0.5 text-[11px] font-medium text-on-primary tabular-nums backdrop-blur-sm">{card.kb} KB</span>
          </>
        ) : (
          <button type="button" onClick={() => input.current?.click()} disabled={busy} className="flex size-full flex-col items-center justify-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink">
            {busy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" strokeWidth={1.6} />}
            {busy ? 'Uploading' : `${label} of card`}
          </button>
        )}
      </div>
      {!card ? (
        <button type="button" onClick={() => input.current?.click()} className="inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-ink hover:underline">
          <ImagePlus className="size-3.5" aria-hidden /> Take photo or choose file
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={`${label} of the visiting card`}
        onChange={(e) => {
          onPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
