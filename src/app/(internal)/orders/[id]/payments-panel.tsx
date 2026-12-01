'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { Banknote, Check, Copy, Link2, Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/form';
import { advanceFigures, formatINR, formatRupees, maxAdditionalAdvance, presetAdvance, whatsappLink } from '@/lib/money';
import { callApi, patchOrder } from '@/lib/orders-client';
import type { LinkRow, OrderStatus, PaymentRow } from '@/lib/orders-shared';
import { cn } from '@/lib/utils';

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
};

const MODE_LABEL: Record<PaymentRow['mode'], string> = { PAYMENT_LINK: 'Payment link', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' };
const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** Advance incentive calculator + the two ways to collect it: an expirable payment link, or cash / bank transfer recorded by staff. */
export function PaymentsPanel(p: Props) {
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [preset, setPreset] = useState<'25' | '50' | 'FULL' | 'CUSTOM' | null>(null);
  const [how, setHow] = useState<'LINK' | 'OFFLINE'>('LINK');
  const [expiry, setExpiry] = useState(30);
  const [offline, setOffline] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const open = p.status === 'PI_LOCKED' || p.status === 'ADVANCE_PAID';
  const add = amount === '' ? 0 : Number(amount);
  const room = maxAdditionalAdvance(p.grandTotal, p.advance.paid, p.advance.rate);
  const fig = advanceFigures(p.grandTotal, p.advance.paid, Number.isFinite(add) ? add : 0, p.advance.rate);
  const invalid = !(add > 0) || fig.overpaid;
  const active = p.links.find((l) => l.status === 'ACTIVE');

  function pick(kind: '25' | '50' | 'FULL' | 'CUSTOM') {
    setPreset(kind);
    setError(null);
    if (kind === 'CUSTOM') return setAmount('');
    setAmount(presetAdvance(p.grandTotal, p.advance.paid, p.advance.rate, kind === 'FULL' ? 'FULL' : (Number(kind) as 25 | 50)).toFixed(2));
  }

  async function createLink() {
    setBusy('link');
    setError(null);
    const r = await callApi('/api/payments/create-link', 'POST', { order_id: p.orderId, amount: add, expiry_minutes: expiry });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setAmount('');
    setPreset(null);
    router.refresh();
  }

  async function recordOffline() {
    setBusy('offline');
    setError(null);
    setDone(null);
    const r = await patchOrder(p.orderId, { op: 'record_advance', amount: add, mode: offline, reference: reference || undefined });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(`${MODE_LABEL[offline]} advance of ${formatINR(add)} recorded.`);
    setAmount('');
    setReference('');
    setPreset(null);
    router.refresh();
  }

  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-4 md:p-5" aria-labelledby="pay-title">
      <div>
        <h2 id="pay-title" className="text-lg font-semibold text-balance">
          Advance and payment
        </h2>
        <p className="text-sm text-muted">The prompt-payment discount ({p.advance.rate}%) is earned only on the advance actually paid.</p>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        {[
          ['Order total', formatRupees(p.grandTotal)],
          ['Advance paid', formatRupees(p.advance.paid)],
          ['Discount earned', formatRupees(p.advance.discount)],
          ['Balance payable', formatRupees(p.advance.balance)],
        ].map(([k, v], i) => (
          <div key={k} className={cn('rounded-xl bg-paper p-3', i === 3 && 'ring-1 ring-primary/15')}>
            <dt className="text-muted">{k}</dt>
            <dd className="text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {p.status === 'FULLY_PAID' ? (
        <p className="flex items-center gap-2 rounded-xl border border-ok/30 bg-ok/5 p-3 text-sm font-medium text-ok">
          <Check className="size-4" /> Paid in full. Nothing left to collect.
        </p>
      ) : null}

      {open ? (
        <>
          {active ? <ActiveLink link={active} docNumber={p.docNumber} customer={p.customer} mockMode={p.mockMode} /> : null}

          <div className="flex flex-col gap-3">
            <p id="adv-label" className="text-sm font-medium">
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
                  className={cn('h-11 rounded-full border px-4 text-sm font-medium disabled:opacity-40', preset === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong hover:border-primary')}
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
                onChange={(e) => {
                  setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 12));
                  setPreset('CUSTOM');
                }}
              />
            </div>

            <div className="rounded-xl bg-paper p-3 text-sm" aria-live="polite">
              {add > 0 && !fig.overpaid ? (
                <dl className="grid grid-cols-3 gap-3">
                  <div>
                    <dt className="text-muted">Advance</dt>
                    <dd className="font-semibold tabular-nums">{formatRupees(add)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Discount ({p.advance.rate}%)</dt>
                    <dd className="font-semibold tabular-nums">{formatRupees(Math.round((fig.discount - p.advance.discount) * 100) / 100)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Balance after</dt>
                    <dd className="font-semibold tabular-nums">{formatRupees(fig.balance)}</dd>
                  </div>
                </dl>
              ) : fig.overpaid ? (
                <p className="text-danger">That is more than this order needs. The most you can take now is {formatINR(room)}.</p>
              ) : (
                <p className="text-muted">Pick a preset or type an amount to see the discount and balance. You can take up to {formatINR(room)}.</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div role="group" aria-label="How is the advance paid" className="inline-flex self-start rounded-full border border-line-strong p-0.5">
              {(
                [
                  ['LINK', 'Payment link', Link2],
                  ['OFFLINE', 'Cash or bank', Banknote],
                ] as const
              ).map(([k, label, Icon]) => (
                <button key={k} type="button" aria-pressed={how === k} onClick={() => setHow(k)} className={cn('inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold', how === k ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink')}>
                  <Icon className="size-4" /> {label}
                </button>
              ))}
            </div>

            {how === 'LINK' ? (
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="expiry" className="mb-1.5 block text-sm font-medium">
                    Link expires in
                  </label>
                  <select id="expiry" name="expiry" value={expiry} onChange={(e) => setExpiry(Number(e.target.value))} className="h-11 rounded-lg border border-line-strong bg-surface px-3.5 text-[15px]">
                    {[15, 30, 45, 60].map((m) => (
                      <option key={m} value={m}>
                        {m} minutes
                      </option>
                    ))}
                  </select>
                </div>
                <Button onClick={createLink} disabled={invalid || busy !== null}>
                  {busy === 'link' ? <Loader2 className="animate-spin" /> : <Link2 />} {active ? 'Replace payment link' : 'Create payment link'}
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
                    <button key={k} type="button" aria-pressed={offline === k} onClick={() => setOffline(k)} className={cn('h-11 flex-1 rounded-full border text-sm font-medium', offline === k ? 'border-primary bg-primary text-on-primary' : 'border-line-strong hover:border-primary')}>
                      {label}
                    </button>
                  ))}
                </div>
                <label htmlFor="ref" className="sr-only">
                  UTR or receipt note
                </label>
                <Textarea id="ref" name="payment-reference" autoComplete="off" spellCheck={false} rows={2} value={reference} onChange={(e) => setReference(e.target.value.slice(0, 200))} placeholder={offline === 'CASH' ? 'Receipt number or note (optional)…' : 'UTR or reference (optional)…'} />
                <Button onClick={recordOffline} disabled={invalid || busy !== null} className="self-start">
                  {busy === 'offline' ? <Loader2 className="animate-spin" /> : <Banknote />} Record cash / bank advance
                </Button>
              </div>
            )}
          </div>
        </>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-ok">
          {done}
        </p>
      ) : null}

      {p.payments.length ? (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Received</h3>
          <ul className="divide-y divide-line rounded-xl border border-line text-sm">
            {p.payments.map((x) => (
              <li key={x.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">
                    {MODE_LABEL[x.mode]}
                    {x.method ? `, ${x.method.toUpperCase()}` : ''}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {when(x.at)}
                    {x.utr ? `, UTR ${x.utr}` : x.reference ? `, ${x.reference}` : ''}
                  </p>
                </div>
                <p className="shrink-0 font-semibold tabular-nums">{formatRupees(x.amount)}</p>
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
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!link.shortUrl) return;
    QRCode.toDataURL(link.shortUrl, { errorCorrectionLevel: 'M', margin: 1, width: 224 }).then(setQr, () => setQr(null));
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
  // The bank confirms through the webhook; pick that up without a manual reload.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, 8000);
    return () => clearInterval(t);
  }, [router]);

  const secs = left ?? 0;
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const text = `Hello ${customer.name.split(' ')[0] || 'there'}, please pay ${formatINR(link.amount)} as the advance for INDFURN ${docNumber} using this link (UPI or net banking): ${link.shortUrl}. It expires in ${Math.max(1, Math.ceil(secs / 60))} minutes.`;

  async function simulate() {
    setBusy(true);
    setMsg(null);
    const r = await callApi('/api/payments/mock-pay', 'POST', { link_id: link.id });
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-primary/20 bg-paper p-4 md:flex-row md:items-center" aria-label="Active payment link">
      {qr ? (
        <img src={qr} alt="QR code for the payment link" width={140} height={140} className="size-36 shrink-0 self-center rounded-xl border border-line bg-white p-1.5" />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-lg font-semibold tabular-nums">{formatRupees(link.amount)}</p>
          <p className={cn('text-sm font-semibold tabular-nums', left !== null && left < 120 ? 'text-danger' : 'text-ink')} role="timer" aria-label="Time left on the link">
            {left === null ? '…' : left > 0 ? `${mm}:${ss} left` : 'Expired'}
          </p>
        </div>
        {link.shortUrl ? <p className="truncate tabular-nums tracking-[0.03em] text-xs text-muted">{link.shortUrl}</p> : null}
        <div className="flex flex-wrap gap-2">
          <a
            href={whatsappLink(customer.whatsapp ?? customer.mobile, text)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary hover:bg-primary-hover"
          >
            <Send className="size-4" /> Send link on WhatsApp
          </a>
          <Button
            variant="outline"
            onClick={async () => {
              if (link.shortUrl) await navigator.clipboard?.writeText(link.shortUrl).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy link'}
          </Button>
          {mockMode && link.gateway === 'MOCK' ? (
            <Button variant="outline" onClick={simulate} disabled={busy || left === 0 || left === null}>
              {busy ? <Loader2 className="animate-spin" /> : null} Simulate payment paid (mock)
            </Button>
          ) : null}
        </div>
        {msg ? (
          <p role="alert" className="text-sm text-danger">
            {msg}
          </p>
        ) : null}
      </div>
    </div>
  );
}
