'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, Loader2, UserPlus, UserRound } from 'lucide-react';
import { HealthBadge } from '@/components/customer-badges';
import { SEGMENT_LABEL, SEGMENT_SHORT, SESSION_BRAND_LABEL, SESSION_BRANDS, type ActiveCustomer, type SessionBrand } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { endCustomerSession, switchCustomerBrand } from '@/app/(internal)/customers/actions';

/**
 * The customer being presented to: name, segment, brand pool. One tap opens Switch brand / View customer / Switch customer / End visit.
 * With nobody active it is a prompt to start a visit (no customer data is shown or fetched).
 */
export function ActiveCustomerPill({ customer, brand }: { customer: ActiveCustomer | null; brand: string }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!customer) {
    return (
      <Link href="/customers/new" className="flex min-w-0 items-center gap-1.5 rounded-full border border-dashed border-line-strong bg-surface/70 px-3.5 py-1.5 text-xs font-semibold text-muted transition-colors hover:border-primary hover:text-ink">
        <UserPlus className="size-3.5 shrink-0" />
        <span className="truncate">Start a customer visit</span>
      </Link>
    );
  }

  const brandLabel = brand === 'BOTH' ? 'Both brands' : brand === 'GENERAL' ? 'General only' : SESSION_BRAND_LABEL[brand as SessionBrand] ?? brand;
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="flex max-w-full min-w-0 items-center gap-2 rounded-full border border-primary/35 bg-surface py-1 pr-3 pl-1 text-left text-xs shadow-[0_1px_2px_color-mix(in_srgb,var(--ink)_6%,transparent)] transition-colors hover:border-primary"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
          <UserRound className="size-3.5" />
        </span>
        <span className="min-w-0 truncate font-semibold">{customer.full_name}</span>
        <span className="shrink-0 rounded-full bg-tint px-2 py-0.5 text-[10px] font-semibold tracking-[0.12em] uppercase">{SEGMENT_SHORT[customer.segment]}</span>
        <span className="hidden shrink-0 text-muted sm:inline">{brandLabel}</span>
      </button>

      {open ? (
        <div role="menu" className="absolute top-full left-0 z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-surface p-3 shadow-float md:right-0 md:left-auto">
          <div className="px-1 pb-2">
            <p className="font-semibold">{customer.business_name || customer.full_name}</p>
            {customer.business_name ? <p className="text-sm text-muted">{customer.full_name}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium">{SEGMENT_LABEL[customer.segment]}</span>
              {customer.gst_health_status !== 'NOT_CHECKED' ? <HealthBadge status={customer.gst_health_status} /> : null}
            </div>
          </div>

          <p className="micro px-1 pt-2 pb-2 text-muted">Brand shown</p>
          <div className="grid grid-cols-3 gap-1.5">
            {SESSION_BRANDS.map((b) => (
              <button
                key={b}
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    await switchCustomerBrand(b);
                    setOpen(false);
                  })
                }
                className={cn('flex items-center justify-center gap-1 rounded-full border px-2 py-2 text-xs font-semibold transition-colors', brand === b ? 'border-primary bg-primary text-on-primary' : 'border-line-strong hover:border-primary')}
              >
                {brand === b ? <Check className="size-3" /> : null}
                {b === 'BOTH' ? 'Both' : SESSION_BRAND_LABEL[b]}
              </button>
            ))}
          </div>

          <div className="mt-3 flex flex-col gap-1 border-t border-line pt-2 text-sm font-medium">
            <Link role="menuitem" href={`/customers/${customer.customerId}`} onClick={() => setOpen(false)} className="rounded-xl px-2 py-2 hover:bg-ink/5">
              View customer
            </Link>
            <Link role="menuitem" href="/customers" onClick={() => setOpen(false)} className="rounded-xl px-2 py-2 hover:bg-ink/5">
              Switch customer
            </Link>
            <button
              type="button"
              role="menuitem"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  await endCustomerSession();
                  setOpen(false);
                })
              }
              className="flex items-center gap-2 rounded-xl px-2 py-2 text-left text-danger hover:bg-danger/5"
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : null} End visit
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
