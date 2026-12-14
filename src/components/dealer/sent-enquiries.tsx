'use client';

import { useState, useTransition } from 'react';
import { Check, CircleCheck, MessageCircle, ShoppingBag } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { lineKey, readEnquiry, writeEnquiry, MAX_ENQUIRY_LINES, type EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { mergeIntoCart, recordSent, type JustSent, type SentEnquiry } from '@/lib/dealer/sent-storage';
import { whatsappLink } from '@/lib/money';

/** The history keeps more than it shows, so an entry is not lost the moment a sixth one is sent. */
const SHOWN = 5;
/** Lines written out on one history entry before "and N more". */
const SUMMARY = 3;

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

const IST = 'Asia/Kolkata';
const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d);

/** "Just now", "12 min ago", "Today, 4:15 PM", "Yesterday, 4:15 PM", then "12 Nov, 4:15 PM". Indian time. */
function sentTime(iso: string, now = Date.now()): string {
  const then = new Date(iso);
  const minutes = Math.floor((now - then.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: IST }).format(then);
  if (istDay(then) === istDay(new Date(now))) return `Today, ${time}`;
  if (istDay(then) === istDay(new Date(now - 86_400_000))) return `Yesterday, ${time}`;
  return `${new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: IST }).format(then)}, ${time}`;
}

/** Puts lines back in the cart and says how many did not fit. */
function addToCart(lines: EnquiryLine[]): number {
  const merged = mergeIntoCart(readEnquiry(), lines);
  writeEnquiry(merged.lines);
  return merged.left;
}

/** Shown in place of the emptied cart: who it went to, and the two ways back if Send was never tapped in WhatsApp. */
export function SentCard({ entry, message, isOwner }: { entry: SentEnquiry; message: JustSent; isOwner: boolean }) {
  return (
    <section aria-labelledby="sent-title" className="fade-in flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div className="flex items-start gap-3">
        <CircleCheck className="mt-0.5 size-6 shrink-0 text-ok" strokeWidth={1.75} aria-hidden />
        <div className="min-w-0">
          <h2 id="sent-title" className="text-lg leading-snug font-bold tracking-[-0.02em] text-balance break-words">
            Sent to {entry.recipientName ?? (isOwner ? 'your salesperson' : 'your owner')}
          </h2>
          <p className="mt-0.5 text-sm text-ink-2 tabular-nums">On WhatsApp, {items(entry.items.length)}</p>
          <p className="mt-2 text-sm text-pretty text-muted">Your cart has been cleared. Didn&rsquo;t hit Send in WhatsApp?</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <a href={whatsappLink(message.phone, message.text)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'outline', className: 'sm:flex-1' })}>
          <MessageCircle aria-hidden /> Open WhatsApp again
        </a>
        <Button variant="outline" onClick={() => addToCart(entry.items)} className="sm:flex-1">
          <ShoppingBag aria-hidden /> Restore to cart
        </Button>
      </div>
    </section>
  );
}

/** What this phone has sent lately. A record of WhatsApp messages only: no order or stock status exists here. */
export function RecentlySent({ entries, cart, sender }: { entries: SentEnquiry[]; cart: EnquiryLine[]; sender: EnquirySender }) {
  if (!entries.length) return null;
  return (
    <section aria-labelledby="recent-title" className="mt-3 flex flex-col gap-3">
      <h2 id="recent-title" className="text-xl font-bold tracking-[-0.03em]">
        Recently sent
      </h2>
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {entries.slice(0, SHOWN).map((entry) => (
          <SentRow key={entry.id} entry={entry} cart={cart} sender={sender} />
        ))}
      </ul>
    </section>
  );
}

function SentRow({ entry, cart, sender }: { entry: SentEnquiry; cart: EnquiryLine[]; sender: EnquirySender }) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const inCart = entry.items.every((item) => cart.some((l) => lineKey(l) === lineKey(item) && l.qty >= item.qty));
  const when = sentTime(entry.sentAt);
  const more = entry.items.length - SUMMARY;

  // A new send, so it is logged again: the database picks today's recipient and re-checks each line. The cart is left alone.
  const sendAgain = () =>
    start(async () => {
      setProblem(null);
      const sent = await logAndOpenWhatsApp(entry.items, sender);
      if (!sent.ok) return setProblem(sent.error);
      recordSent({ id: sent.id, sentAt: new Date().toISOString(), recipientName: sent.recipientName, items: entry.items }, { replaces: entry.id });
    });

  const add = () => {
    const left = addToCart(entry.items);
    setProblem(left ? `Your cart is full (${MAX_ENQUIRY_LINES} products). ${items(left)} not added.` : null);
  };

  return (
    <li className="flex flex-col gap-2.5 p-3.5 sm:p-4">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold tabular-nums">{when}</span>
        <span className="shrink-0 text-xs text-muted tabular-nums">{items(entry.items.length)}</span>
      </p>
      <ul className="flex flex-col gap-0.5 text-[13px] text-ink-2">
        {entry.items.slice(0, SUMMARY).map((l) => (
          <li key={lineKey(l)} className="flex gap-3">
            {/* The name gives way first, so the colour is still readable on a phone. */}
            <span className="flex min-w-0 flex-1">
              <span className="truncate">{l.name}</span>
              {l.colour ? <span className="max-w-1/2 shrink-0 truncate">, {l.colour}</span> : null}
            </span>
            <span className="shrink-0 tabular-nums">Qty {l.qty}</span>
          </li>
        ))}
        {more > 0 ? <li className="text-muted tabular-nums">and {more} more</li> : null}
      </ul>
      {problem ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2 [&>*]:flex-1 sm:justify-end sm:[&>*]:flex-none">
        <Button variant="outline" onClick={sendAgain} disabled={pending} aria-label={`Send again, enquiry from ${when}`} className="px-3 sm:px-5">
          <MessageCircle aria-hidden /> {pending ? 'Sending…' : 'Send again'}
        </Button>
        <Button variant="outline" onClick={add} disabled={inCart} aria-label={inCart ? undefined : `Add to cart, enquiry from ${when}`} className="px-3 sm:px-5">
          {inCart ? <Check aria-hidden /> : <ShoppingBag aria-hidden />} {inCart ? 'In cart' : 'Add to cart'}
        </Button>
      </div>
    </li>
  );
}
