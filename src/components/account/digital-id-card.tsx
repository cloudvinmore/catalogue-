'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { QrCode } from 'lucide-react';
import { getMyCardLink } from '@/app/(internal)/customers/actions';
import { Avatar } from '@/components/avatar';
import type { CardLink } from '@/components/my-card-sheet';
import { entityOf } from '@/lib/entities';
import { cn } from '@/lib/utils';
import { OFFLINE_ERROR } from '@/lib/net-action';

const loadSheet = () => import('@/components/my-card-sheet');
const MyCardSheet = dynamic(() => loadSheet().then((mod) => mod.MyCardSheet), { ssr: false });

export type DigitalIdCardProps = {
  fullName: string;
  role: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  employeeCode: string | null;
  avatarUrl: string | null;
  /** True only when `sharesOwnCard(profile)` passes on the server (never Owner, Digital Marketing, Team, or drivers). */
  canShowQr: boolean;
};

/**
 * Apple Wallet–inspired medium-size horizontal Digital Staff ID Card shown by default at the top of `/account`.
 * Only staff with `canShowQr` get the `Show QR` pill and tap-to-open `MyCardSheet`; everyone else (including the Owner)
 * sees a static card with zero QR control and zero card-link fetch.
 */
export function DigitalIdCard({ fullName, role, designation, department, organisation, employeeCode, avatarUrl, canShowQr }: DigitalIdCardProps) {
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<CardLink>({ url: null, error: null });

  const entity = entityOf({ organisation, employee_code: employeeCode });
  const isVinmore = entity.idPrefix === 'VN';
  const subtitle = designation?.trim() || role;
  const distinctDept = department && department !== role ? department : null;
  const qrDetail = distinctDept ? `${role}, ${distinctDept}` : role;

  const load = useCallback(() => {
    if (!canShowQr) return;
    void loadSheet();
    getMyCardLink()
      .then((res) => setCard(res.ok ? { url: res.data.url, organisation: res.data.organisation, error: null } : { url: null, error: res.error }))
      .catch(() => setCard((c) => (c.url ? c : { url: null, error: navigator.onLine ? 'Unable to load your card. Please try again.' : OFFLINE_ERROR })));
  }, [canShowQr]);

  useEffect(() => {
    if (!canShowQr) return;
    const t = setTimeout(load, 800);
    return () => clearTimeout(t);
  }, [canShowQr, load]);

  const inner = (
    <>
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0 left-0 w-1.5',
          isVinmore ? 'bg-linear-to-b from-gold-ink via-primary to-gold' : 'bg-linear-to-b from-gold via-accent to-gold-ink',
        )}
      />

      <Avatar
        name={fullName}
        src={avatarUrl}
        className="size-16 shrink-0 rounded-card object-[50%_20%] text-base shadow-sm ring-1 ring-line-strong/70 sm:size-[72px] sm:text-lg"
      />

      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span translate="no" className="micro inline-flex items-center gap-1.5 text-gold-ink">
          {entity.masthead}
          <span aria-hidden className="size-1 rounded-full bg-gold" />
        </span>
        <span translate="no" className="mt-1 line-clamp-2 font-display text-lg leading-[1.15] font-bold text-ink sm:text-[21px]">
          {fullName}
        </span>
        <span className="mt-0.5 truncate text-[13px] font-medium text-ink-2">{subtitle}</span>
        <span className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-medium text-muted">
          {employeeCode ? (
            <span translate="no" className="font-mono font-semibold tracking-tight text-ink-2 tabular-nums">
              {employeeCode}
            </span>
          ) : null}
          {employeeCode && distinctDept ? <span aria-hidden>·</span> : null}
          {distinctDept ? <span className="truncate">{distinctDept}</span> : null}
          {employeeCode || distinctDept ? <span aria-hidden>·</span> : null}
          <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-ok">
            <span aria-hidden className="size-1.5 rounded-full bg-ok" />
            Active
          </span>
        </span>
      </span>

      {canShowQr ? (
        <span
          aria-hidden
          className="inline-flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-card border border-line-strong/80 bg-surface px-2 text-[10px] font-semibold text-ink shadow-sm transition-colors group-hover:border-primary/40 group-hover:bg-tint/60 min-[440px]:flex-row min-[440px]:gap-1.5 min-[440px]:rounded-full min-[440px]:px-3 min-[440px]:text-xs"
        >
          <QrCode className="size-4 shrink-0 text-primary" strokeWidth={1.9} />
          <span className="min-[440px]:hidden">QR</span>
          <span className="hidden whitespace-nowrap min-[440px]:inline">Show QR</span>
        </span>
      ) : null}
    </>
  );

  const shellClass = cn(
    'relative flex min-h-[142px] w-full max-w-md items-center gap-3 overflow-hidden rounded-gallery border border-line bg-surface bg-linear-to-br from-surface via-surface to-gold-soft/30 py-4 pr-4 pl-5 shadow-contact sm:gap-4 sm:py-5 sm:pr-5 sm:pl-6',
    canShowQr && 'group press cursor-pointer text-left hover:border-line-strong hover:shadow-lift focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
  );

  if (!canShowQr) {
    return (
      <section aria-label="Staff ID card" className={shellClass}>
        {inner}
      </section>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          load();
        }}
        aria-label={`Show QR card for ${fullName}`}
        className={shellClass}
      >
        {inner}
      </button>
      {open ? <MyCardSheet fullName={fullName} detail={qrDetail} avatarUrl={avatarUrl} link={card} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
