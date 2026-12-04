import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BadgeCheck, MessageCircle, Phone, UserPlus } from 'lucide-react';
import { monogram } from '@/lib/qr/monogram';
import { dialDigits, getPublicStaffCard } from '@/lib/staff-card';
import { CardEntrance } from './card-entrance';
import { CardShell } from './card-shell';

/*
 * The public face of a staff ID card. Anyone with a phone camera lands here, so it reads as a verification card and
 * nothing else: no links into the app, no sign-in, no install prompt (the root layout drops those for /id/*).
 */

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Employee verification · INDFURN' } };

const action = 'press flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-surface text-[13px] font-semibold text-ink hover:bg-tint';

export default async function PublicStaffCardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await getPublicStaffCard(token);
  if (!card) notFound();

  if (card.status === 'INACTIVE') {
    return (
      <CardShell>
        <div className="flex flex-col gap-3 rounded-3xl border border-line bg-surface px-6 py-12 text-center">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">ID card inactive</h1>
          <p className="text-sm text-pretty text-muted">This INDFURN employee credential is no longer active.</p>
        </div>
      </CardShell>
    );
  }

  const digits = card.phone ? dialDigits(card.phone) : null;
  const details = [
    { label: 'Department', value: card.department },
    { label: 'Organisation', value: card.organisation },
    { label: 'Staff ID', value: card.employee_code, mono: true },
  ].filter((d): d is { label: string; value: string; mono?: boolean } => Boolean(d.value));
  const checked = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <CardShell mark={false}>
      <CardEntrance>
        <article aria-labelledby="card-name" className="overflow-hidden rounded-[28px] border border-line/80 bg-surface shadow-float">
          <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div className="flex min-w-0 flex-col gap-1">
              <p translate="no" className="wordmark text-[22px] leading-none text-ink">
                INDFURN
              </p>
              <p className="micro whitespace-nowrap text-muted">Employee ID</p>
            </div>
            <p className="flex shrink-0 items-center gap-1.5 rounded-full border border-ok/30 bg-ok/10 py-1.5 pr-3 pl-2 text-[13px] font-semibold text-ink">
              <BadgeCheck className="size-[18px] text-ok" strokeWidth={2} aria-hidden />
              Verified employee
            </p>
          </header>

          <div className="flex flex-col items-center gap-5 px-6 pt-7 pb-6 text-center">
            <div className="rounded-[22px] p-1 ring-1 ring-line-strong">
              {card.photoUrl ? (
                <img
                  src={card.photoUrl}
                  alt={`Photo of ${card.full_name}`}
                  width={168}
                  height={208}
                  fetchPriority="high"
                  className="h-52 w-42 rounded-[18px] object-cover outline-1 -outline-offset-1 outline-ink/10"
                />
              ) : (
                <div aria-hidden className="flex h-52 w-42 items-center justify-center rounded-[18px] bg-tint font-display text-5xl font-bold text-ink-2">
                  {monogram(card.full_name)}
                </div>
              )}
            </div>
            <div className="flex w-full min-w-0 flex-col gap-1.5">
              <h1 id="card-name" translate="no" className="font-display text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-balance break-words text-ink">
                {card.full_name}
              </h1>
              {card.designation ? <p className="text-[15px] text-pretty text-ink-2">{card.designation}</p> : null}
            </div>
          </div>

          {details.length ? (
            <dl className="mx-5 divide-y divide-line border-t border-line">
              {details.map((d) => (
                <div key={d.label} className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="micro shrink-0 text-muted">{d.label}</dt>
                  <dd translate={d.mono ? 'no' : undefined} className={`min-w-0 text-right text-sm font-semibold break-words text-ink ${d.mono ? 'tabular-nums tracking-[0.02em]' : ''}`}>
                    {d.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          <footer className="mt-1 flex items-center justify-center gap-2 bg-tint px-5 py-3 text-xs text-muted">
            <span aria-hidden className="size-1.5 rounded-full bg-ok" />
            Active credential, checked {checked}
          </footer>
        </article>
      </CardEntrance>

      {digits ? (
        <div className="grid grid-cols-3 gap-2">
          <a href={`tel:+${digits}`} className={action}>
            <Phone className="size-5" aria-hidden /> Call
          </a>
          <a href={`https://wa.me/${digits}`} rel="noreferrer" className={action}>
            <MessageCircle className="size-5" aria-hidden /> WhatsApp
          </a>
          <a href={`/id/${token}/vcard`} download className={action}>
            <UserPlus className="size-5" aria-hidden /> Save contact
          </a>
        </div>
      ) : null}
    </CardShell>
  );
}
