'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banknote, Check, Copy, Link2, Loader2, Send } from 'lucide-react';
import { ErrorNotice } from '@/components/ui/notice';
import { IconSwap } from '@/components/motion/icon-swap';
import { SettleValue } from '@/components/motion/settle-value';
import { useBusyLabel } from '@/lib/use-slow-status';
import { Button, buttonVariants } from '@/components/ui/button';
import { formatLeft, istDate } from '@/lib/payments/expiry';
import { Input, Select, Textarea } from '@/components/ui/form';
import { advanceFigures, formatINR, formatRupees, maxAdditionalAdvance, presetAdvance, whatsappLink } from '@/lib/money';
import { callApi, patchOrder } from '@/lib/orders-client';
import { verifyPaymentAction } from '../actions';
import type { LinkRow, OrderStatus, PaymentRow } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';
import { PaymentVerifyButtons, VerificationStatusBadge } from '../payments-verify-panel';

type Props = {
  orderId: string;
  docNumber: string;
  status: OrderStatus;
  grandTotal: number;
  advance: { rate: number; paid: number; discount: number; balance: number };
  payments: PaymentRow[];
  links: LinkRow[];
  customer: { name: string; whatsapp: string | null; mobile: string };
  mockMode: boolean;
  canCollectPayments?: boolean;
  canVerifyPayments?: boolean;
  gatePass?: string | null;
};

const MODE_LABEL: Record<PaymentRow['mode'], string> = { PAYMENT_LINK: 'Payment link', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' };
const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** Advance incentive calculator + the two ways to collect it: an expirable payment link, or cash / bank transfer recorded by staff. */
export function PaymentsPanel(p: Props) {
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [preset, setPreset] = useState<'25' | '50' | 'FULL' | 'CUSTOM' | null>(null);
  const [how, setHow] = useState<'LINK' | 'OFFLINE'>('LINK');
  const [expiry, setExpiry] = useState<string>('2880');
  const [expiryDate, setExpiryDate] = useState('');
  const [offline, setOffline] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [reference, setReference] = useState('');
  const [verifyNow, setVerifyNow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState<'link' | 'offline' | null>(null);
  const linkLabel = useBusyLabel(busy === 'link', 'Creating payment link…', '');
  const offlineLabel = useBusyLabel(busy === 'offline', 'Recording advance…', 'Record cash / bank advance');

  const open = p.status === 'PI_LOCKED' || p.status === 'ADVANCE_PAID';
  const add = amount === '' ? 0 : Number(amount);
  const room = maxAdditionalAdvance(p.grandTotal, p.advance.paid, p.advance.rate);
  const fig = advanceFigures(p.grandTotal, p.advance.paid, Number.isFinite(add) ? add : 0, p.advance.rate);
  const invalid = !(add > 0) || fig.overpaid;
  const active = p.links.find((l) => l.status === 'ACTIVE');

  // "Payment received": the link that was open on this screen is now PAID (found by polling, or after any refresh).
  const waitingFor = useRef<string | null>(active?.id ?? null);
  const [received, setReceived] = useState(false);
  useEffect(() => {
    if (waitingFor.current && p.links.some((l) => l.id === waitingFor.current && l.status === 'PAID')) setReceived(true);
    if (active) waitingFor.current = active.id;
  }, [p.links, active]);

  // While a link is open and this tab is visible, ask every 5 s whether anything changed (for at most 30 minutes).
  const activeId = active?.id;
  const activeExpires = active?.expiresAt;
  useEffect(() => {
    if (!activeId || !activeExpires || new Date(activeExpires).getTime() <= Date.now()) return;
    const stopAt = Date.now() + 30 * 60_000;
    let version: string | null = null;
    const timer = setInterval(async () => {
      if (Date.now() > stopAt || Date.now() > new Date(activeExpires).getTime()) return clearInterval(timer);
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch(`/api/orders/${p.orderId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { linkStatus: string | null; version: string };
        const changed = version !== null && body.version !== version;
        version = body.version;
        if (body.linkStatus !== 'ACTIVE') clearInterval(timer);
        if (changed || body.linkStatus !== 'ACTIVE') router.refresh();
      } catch {
        /* offline for a moment: try again on the next tick */
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [activeId, activeExpires, p.orderId, router]);

  function pick(kind: '25' | '50' | 'FULL' | 'CUSTOM') {
    setPreset(kind);
    setError(null);
    if (kind === 'CUSTOM') return setAmount('');
    setAmount(presetAdvance(p.grandTotal, p.advance.paid, p.advance.rate, kind === 'FULL' ? 'FULL' : (Number(kind) as 25 | 50)).toFixed(2));
  }

  async function createLink() {
    setBusy('link');
    setError(null);
    setFailed(null);
    setDone(null);
    const r = await callApi('/api/payments/create-link', 'POST', { order_id: p.orderId, amount: add, ...(expiry === 'CUSTOM' ? { expires_on_date: expiryDate } : { expiry_minutes: Number(expiry) }) });
    setBusy(null);
    if (!r.ok) {
      setFailed('link');
      return setError(r.error);
    }
    setDone(`Payment link for ${formatINR(add)} is ready. Send it to the customer from the link card.`);
    setAmount('');
    setPreset(null);
    router.refresh();
  }

  async function recordOffline() {
    setBusy('offline');
    setError(null);
    setFailed(null);
    setDone(null);
    const r = await patchOrder(p.orderId, { op: 'record_advance', amount: add, mode: offline, reference: reference || undefined });
    setBusy(null);
    if (!r.ok) {
      setFailed('offline');
      return setError(r.error);
    }
    let extra = '';
    if (verifyNow && p.canVerifyPayments) {
      const paymentId = (r.data as { payment_id?: string }).payment_id;
      const v = paymentId ? await verifyPaymentAction({ paymentId, status: 'VERIFIED' }) : null;
      extra = v?.ok ? ' Verified and sent to the warehouse.' : ' It is saved, but could not be verified yet. Verify it from the list below.';
    }
    setDone(`${MODE_LABEL[offline]} advance of ${formatINR(add)} recorded.${extra}`);
    setAmount('');
    setReference('');
    setPreset(null);
    router.refresh();
  }

  return (
    <section className="flex flex-col gap-6 rounded-card border border-line bg-surface p-5 sm:p-6" aria-labelledby="pay-title">
      <div>
        <h2 id="pay-title" className="font-display text-[24px] leading-tight font-medium tracking-[-0.01em] text-balance">
          Advance and payment
        </h2>
        <p className="mt-1 text-sm text-muted tabular-nums">The prompt-payment discount ({p.advance.rate}%) is earned only on the advance actually paid.</p>
      </div>

      {received ? (
        <p role="status" className="flex items-center gap-2 rounded-panel border border-ok/30 bg-ok/[0.08] p-3.5 text-sm font-semibold text-ok">
          <Check className="size-4 shrink-0" aria-hidden /> Payment received
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
        {[
          ['Order total', formatRupees(p.grandTotal)],
          ['Advance paid', formatRupees(p.advance.paid)],
          ['Discount earned', formatRupees(p.advance.discount)],
          ['Balance payable', formatRupees(p.advance.balance)],
        ].map(([k, v], i) => (
          <div key={k} className={cn('min-w-0 rounded-panel border border-line p-3.5', i === 3 ? 'border-primary/30 bg-tint/80' : 'bg-tint/45')}>
            <dt className="micro text-muted">{k}</dt>
            <dd className="mt-1 truncate text-lg font-semibold text-ink tabular-nums">
              <SettleValue value={v} />
            </dd>
          </div>
        ))}
      </dl>

      {p.status === 'FULLY_PAID' ? (
        <p className="flex items-center gap-2 rounded-panel border border-ok/25 bg-ok/[0.07] p-3.5 text-sm font-medium text-ok">
          <Check className="size-4 shrink-0" /> Paid in full. Nothing left to collect.
        </p>
      ) : null}

      {open && p.canCollectPayments !== false ? (
        <>
          {active ? <ActiveLink link={active} docNumber={p.docNumber} customer={p.customer} mockMode={p.mockMode} /> : null}

          <div className="flex flex-col gap-3">
            <p id="adv-label" className="text-[13px] font-semibold text-ink-2">
              Advance to collect now
            </p>
            <div role="group" aria-labelledby="adv-label" className="flex flex-wrap gap-2">
              {(
                [
                  ['25', '25%'],
                  ['50', '50%'],
                  ['FULL', 'Full settlement'],
                  ['CUSTOM', 'Custom ₹'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={preset === k}
                  onClick={() => pick(k)}
                  disabled={k !== 'CUSTOM' && room <= 0}
                  className={cn(
                    'h-11 rounded-full border px-4 text-sm font-semibold tabular-nums transition-colors disabled:opacity-40',
                    preset === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="max-w-xs">
              <label htmlFor="adv-amount" className="sr-only">
                Advance amount in rupees
              </label>
              <Input
                id="adv-amount"
                name="advance-amount"
                autoComplete="off"
                spellCheck={false}
                inputMode="decimal"
                placeholder="Amount in ₹…"
                value={amount}
                aria-invalid={fig.overpaid}
                className="tabular-nums"
                onChange={(e) => {
                  setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 12));
                  setPreset('CUSTOM');
                }}
              />
            </div>

            <div className="rounded-panel border border-line bg-tint/45 p-3.5 text-sm" aria-live="polite">
              {add > 0 && !fig.overpaid ? (
                <dl className="grid grid-cols-3 gap-3">
                  <div className="min-w-0">
                    <dt className="micro text-muted">Advance</dt>
                    <dd className="mt-1 font-semibold text-ink tabular-nums">{formatRupees(add)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="micro text-muted tabular-nums">Discount ({p.advance.rate}%)</dt>
                    <dd className="mt-1 font-semibold text-ok tabular-nums">{formatRupees(Math.round((fig.discount - p.advance.discount) * 100) / 100)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="micro text-muted">Balance after</dt>
                    <dd className="mt-1 font-semibold text-ink tabular-nums">{formatRupees(fig.balance)}</dd>
                  </div>
                </dl>
              ) : fig.overpaid ? (
                <p className="text-danger tabular-nums">That is more than this order needs. The most you can take now is {formatINR(room)}.</p>
              ) : (
                <p className="text-muted tabular-nums">Pick a preset or type an amount to see the discount and balance. You can take up to {formatINR(room)}.</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-3.5">
            <div role="group" aria-label="How is the advance paid" className="inline-flex max-w-full flex-wrap self-start rounded-full border border-line bg-tint/70 p-1">
              {(
                [
                  ['LINK', 'Payment link', Link2],
                  ['OFFLINE', 'Cash or bank', Banknote],
                ] as const
              ).map(([k, label, Icon]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={how === k}
                  onClick={() => setHow(k)}
                  className={cn(
                    'inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors',
                    how === k ? 'bg-primary text-on-primary shadow-[0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_18%,transparent)]' : 'text-muted hover:text-ink',
                  )}
                >
                  <Icon className="size-4" aria-hidden /> {label}
                </button>
              ))}
            </div>

            {how === 'LINK' ? (
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="expiry" className="mb-1.5 block text-[13px] font-semibold text-ink-2">
                    Link expires in
                  </label>
                  <Select id="expiry" name="expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="w-auto min-w-44 tabular-nums">
                    <option value="1440">1 Day</option>
                    <option value="2880">2 Days</option>
                    <option value="4320">3 Days</option>
                    <option value="5760">4 Days</option>
                    <option value="10080">7 Days</option>
                    <option value="CUSTOM">Custom Date…</option>
                    <option value="30">30 Minutes (Instant counter pay)</option>
                    <option value="120">2 Hours</option>
                  </Select>
                  {expiry === 'CUSTOM' ? (
                    <div className="mt-2">
                      <Input id="expiry-date" type="date" aria-label="Expiry date" value={expiryDate} min={istDate(0)} max={istDate(30)} onChange={(e) => setExpiryDate(e.target.value)} className="w-auto" />
                      <p className="mt-1 text-xs text-muted">Valid until 11:59 PM IST on selected date</p>
                    </div>
                  ) : null}
                </div>
                <Button onClick={createLink} disabled={invalid || busy !== null || (expiry === 'CUSTOM' && !expiryDate)}>
                  <Link2 /> {busy === 'link' ? linkLabel : active ? 'Replace payment link' : 'Create payment link'}
                </Button>
                <p className="basis-full text-xs text-muted">Pays by UPI QR, UPI ID or net banking. The balance updates when the bank confirms.</p>
              </div>
            ) : (
              <div className="flex max-w-md flex-col gap-3">
                <div role="group" aria-label="Payment mode" className="flex gap-2">
                  {(
                    [
                      ['CASH', 'Cash'],
                      ['BANK_TRANSFER', 'Bank transfer'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={offline === k}
                      onClick={() => setOffline(k)}
                      className={cn(
                        'h-11 flex-1 rounded-full border text-sm font-semibold transition-colors',
                        offline === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label htmlFor="ref" className="sr-only">
                  UTR or receipt note
                </label>
                <Textarea id="ref" name="payment-reference" autoComplete="off" spellCheck={false} rows={2} value={reference} onChange={(e) => setReference(e.target.value.slice(0, 200))} placeholder={offline === 'CASH' ? 'Receipt number or note (optional)…' : 'UTR or reference (optional)…'} />
                {p.canVerifyPayments ? (
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input type="checkbox" checked={verifyNow} onChange={(e) => setVerifyNow(e.target.checked)} className="size-4 accent-[var(--color-primary)]" />
                    Verify now and send to the warehouse
                  </label>
                ) : null}
                <Button onClick={recordOffline} disabled={invalid || busy !== null} className="self-start">
                  <Banknote /> {offlineLabel}
                </Button>
              </div>
            )}
          </div>
        </>
      ) : null}

      {error ? (
        <ErrorNotice
          title={failed === 'link' ? 'Payment link was not created' : failed === 'offline' ? 'Advance was not recorded' : 'That did not go through'}
          // Only the link is offered again: a new link replaces any open one. A cash entry is never repeated on its own.
          onRetry={failed === 'link' && !invalid ? () => void createLink() : undefined}
        >
          {error}
          {failed === 'offline' ? ' Check the payments list above before entering it again.' : ''}
        </ErrorNotice>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-ok">
          {done}
        </p>
      ) : null}

      {p.payments.length ? (
        <div>
          <h3 className="micro mb-2.5 text-muted">Received</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface text-sm">
            {p.payments.map((x) => (
              <li key={x.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {MODE_LABEL[x.mode]}
                    {x.method ? `, ${x.method.toUpperCase()}` : ''}
                  </p>
                  <p className="truncate text-xs text-muted tabular-nums">
                    {when(x.at)}
                    {x.utr ? `, UTR ${x.utr}` : x.reference ? `, ${x.reference}` : ''}
                  </p>
                  <VerificationStatusBadge
                    status={x.verifiedStatus}
                    verifiedByName={x.verifiedByName}
                    verifiedAt={x.verifiedAt}
                    note={x.verificationNote}
                    gatePass={x.verifiedStatus === "VERIFIED" ? p.gatePass : null}
                  />
                  {p.canVerifyPayments ? <PaymentVerifyButtons paymentId={x.id} status={x.verifiedStatus} /> : null}
                </div>
                <p className="shrink-0 font-semibold text-ink tabular-nums">{formatRupees(x.amount)}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ActiveLink({ link, docNumber, customer, mockMode }: { link: LinkRow; docNumber: string; customer: Props['customer']; mockMode: boolean }) {
  const router = useRouter();
  const [left, setLeft] = useState<number | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    const url = link.shortUrl;
    if (!url) return;
    import('qrcode')
      .then((QRCode) => QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 224 }))
      .then(setQr, () => setQr(null));
  }, [link.shortUrl]);

  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(link.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [link.expiresAt]);
  useEffect(() => {
    if (left === 0) router.refresh();
  }, [left, router]);
  const secs = left ?? 0;
  const longLeft = secs >= 86_400;
  const expiryStamp = new Date(link.expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const leftLabel = secs >= 3600 ? `Expires in ${formatLeft(secs)}${longLeft ? ` · ${expiryStamp}` : ''}` : `${formatLeft(secs)} left`;
  const leftPhrase = secs >= 86_400 ? `${Math.floor(secs / 86_400)} day(s)` : secs >= 3600 ? `${Math.ceil(secs / 3600)} hour(s)` : `${Math.max(1, Math.ceil(secs / 60))} minutes`;
  const text = `Hello ${customer.name.split(' ')[0] || 'there'}, please pay ${formatINR(link.amount)} as the advance for INDFURN ${docNumber} using this link (UPI or net banking): ${link.shortUrl}. It expires in ${leftPhrase}.`;

  async function simulate() {
    setBusy(true);
    setMsg(null);
    const r = await callApi('/api/payments/mock-pay', 'POST', { link_id: link.id });
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4 rounded-card border border-line-strong bg-tint/40 p-4 sm:p-5 md:flex-row md:items-center lg:flex-col xl:flex-row" aria-label="Active payment link">
      {qr ? (
        <img src={qr} alt="QR code for the payment link" width={140} height={140} className="size-36 shrink-0 self-center rounded-panel border border-line bg-surface p-2" />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xl font-semibold text-ink tabular-nums">{formatRupees(link.amount)}</p>
          <p
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-semibold tabular-nums',
              left !== null && left < 120 ? 'border-danger/25 bg-danger/[0.06] text-danger' : 'border-line bg-surface text-ink',
            )}
            role="timer"
            aria-label="Time left on the link"
          >
            {left === null ? '…' : left > 0 ? leftLabel : 'Expired'}
          </p>
        </div>
        {left === 0 ? (
          <p role="status" className="text-sm font-medium text-danger">
            Link expired. Create a new one.
          </p>
        ) : null}
        {link.shortUrl ? <p className="truncate text-xs tracking-[0.03em] text-muted tabular-nums select-all">{link.shortUrl}</p> : null}
        <div className="flex flex-wrap gap-2">
          <a
            href={whatsappLink(customer.whatsapp ?? customer.mobile, text)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants()}
          >
            <Send className="size-4" /> Send link on WhatsApp
          </a>
          <Button
            variant="outline"
            onClick={async () => {
              // "Copied" only when the clipboard really took it (it refuses on plain http, in some in-app browsers, or without a link).
              let ok = false;
              if (link.shortUrl && navigator.clipboard?.writeText) {
                ok = await navigator.clipboard.writeText(link.shortUrl).then(
                  () => true,
                  () => false,
                );
              }
              setCopied(ok ? 'copied' : 'failed');
              setTimeout(() => setCopied('idle'), ok ? 1800 : 4000);
            }}
          >
            <IconSwap swapKey={copied === 'copied' ? 'check' : 'copy'}>{copied === 'copied' ? <Check /> : <Copy />}</IconSwap>
            <span key={copied} className="fade-in">
              {copied === 'copied' ? 'Copied' : 'Copy link'}
            </span>
          </Button>
          {mockMode && link.gateway === 'MOCK' ? (
            <Button variant="outline" onClick={simulate} disabled={busy || left === 0 || left === null}>
              {busy ? <Loader2 className="animate-spin" /> : null} Simulate payment paid (mock)
            </Button>
          ) : null}
        </div>
        {copied === 'failed' ? (
          <p role="status" className="fade-in text-sm text-ink-2">
            Could not copy here. Press and hold the link above to copy it.
          </p>
        ) : null}
        {msg ? (
          <p role="alert" className="text-sm text-danger">
            {msg}
          </p>
        ) : null}
      </div>
    </div>
  );
}
