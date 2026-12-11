'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { FileText, ImageOff, MessageCircle, Share2, ShoppingBag, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonListPanel } from '@/components/ui/skeleton';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { QtyStepper } from '@/components/dealer/qty-stepper';
import { cartPieces, removeCartLine, setCartQty, useCartLines, useHydrated } from '@/components/dealer/use-cart';
import { usePhotoShare } from '@/components/dealer/use-photo-share';
import { SETTLE } from '@/components/motion/presets';
import { dealerCartDetails, dealerEnquiryPhotos } from '@/app/(dealer-app)/dealer/enquiry/actions';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { DealerLineDetail } from '@/lib/dealer/catalogue';
import { clearEnquiry, lineKey, type EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { canShareFiles, photoFile, SHARE_MAX_PHOTOS, summaryCardFile } from '@/lib/dealer/share-files';
import { fetchLookbookPdf } from '@/lib/lookbook-client';
import { LOOKBOOK_MAX_PRODUCTS } from '@/lib/lookbook-shared';

type Props = { sender: EnquirySender; isOwner: boolean };

/** The primary photo of each of the first few lines, as files; null where there is none or it would not load. */
async function listPhotos(lines: EnquiryLine[]): Promise<(File | null)[]> {
  const first = lines.slice(0, SHARE_MAX_PHOTOS);
  const res = await dealerEnquiryPhotos(first.map((l) => ({ productId: l.productId, variantId: l.variantId })));
  if (!res.ok) throw new Error(res.error);
  return Promise.all(
    first.map((l, i) => {
      const url = res.data.urls[i];
      return url ? photoFile(url, l.sku).catch(() => null) : null;
    }),
  );
}

/** A phone that takes one file at a time, or a list with no photo at all, gets one drawn summary card instead. */
async function listFiles(firm: string, lines: EnquiryLine[], photos: (File | null)[]): Promise<File[]> {
  const files = photos.filter((f): f is File => f !== null);
  if (files.length > 0 && canShareFiles(files)) return files;
  return [await summaryCardFile(firm, lines, photos)];
}

/** Brand, finish dot and photo of each row, asked once per line. The saved cart itself holds none of them. */
function useRowDetails(lines: EnquiryLine[]) {
  const [details, setDetails] = useState<Record<string, DealerLineDetail | null>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const missing = lines.filter((l) => !asked.current.has(lineKey(l)));
    if (!missing.length) return;
    const forget = () => missing.forEach((l) => asked.current.delete(lineKey(l)));
    missing.forEach((l) => asked.current.add(lineKey(l)));
    dealerCartDetails(missing.map(({ productId, variantId }) => ({ productId, variantId })))
      .then((res) => (res.ok ? setDetails((d) => ({ ...d, ...Object.fromEntries(missing.map((l, i) => [lineKey(l), res.data.lines[i]])) })) : forget()))
      .catch(forget);
  }, [lines]);
  return details;
}

/**
 * The dealer's cart: change quantities, send it on WhatsApp with or without photos (logged first), or download it as a
 * price-free lookbook. No prices, no checkout.
 */
export function EnquiryList({ sender, isOwner }: Props) {
  const hydrated = useHydrated();
  const lines = useCartLines();
  const details = useRowDetails(lines);
  const [pending, start] = useTransition();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const photo = usePhotoShare({
    key: lines.map((l) => `${lineKey(l)}:${l.qty}`).join('|'),
    photoKey: lines.slice(0, SHARE_MAX_PHOTOS).map(lineKey).join('|'),
    lines: () => lines,
    sender,
    loadPhotos: () => listPhotos(lines),
    toFiles: (photos) => listFiles(sender.firm, lines, photos),
  });

  const send = () =>
    start(async () => {
      setNote(null);
      const error = await logAndOpenWhatsApp(lines, sender);
      setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: 'Opened WhatsApp. Your cart stays here until you clear it.' });
    });

  const lookbook = async () => {
    setNote(null);
    setPdfBusy(true);
    try {
      const productIds = [...new Set(lines.map((l) => l.productId))].slice(0, LOOKBOOK_MAX_PRODUCTS);
      const { blob, filename } = await fetchLookbookPdf({ productIds }, '/api/dealer/lookbook-pdf');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setNote({ tone: 'error', text: e instanceof Error ? e.message : 'Could not build the lookbook.' });
    } finally {
      setPdfBusy(false);
    }
  };

  const models = new Set(lines.map((l) => l.productId)).size;
  const pieces = cartPieces(lines);

  return (
    <div className="flex flex-col gap-4">
      <header className="reveal flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Cart</h1>
          {hydrated && lines.length ? (
            <p className="mt-1.5 text-sm text-muted tabular-nums" aria-live="polite">
              {models} {models === 1 ? 'model' : 'models'} · {pieces} {pieces === 1 ? 'piece' : 'pieces'}
            </p>
          ) : null}
        </div>
        {lines.length && !confirmClear ? (
          <Button variant="ghost" onClick={() => setConfirmClear(true)}>
            Clear all
          </Button>
        ) : null}
      </header>

      {confirmClear && lines.length ? (
        <div role="group" aria-label="Clear the cart" className="fade-in flex flex-wrap items-center justify-end gap-2 rounded-card border border-danger/25 bg-danger/[0.04] p-3">
          <p className="mr-auto text-sm font-semibold">Remove everything from your cart?</p>
          <Button variant="ghost" onClick={() => setConfirmClear(false)}>
            Keep cart
          </Button>
          <Button variant="destructive" onClick={() => (clearEnquiry(), setConfirmClear(false), setNote(null))}>
            Clear all
          </Button>
        </div>
      ) : null}

      {!hydrated ? (
        <SkeletonListPanel rows={3} thumb />
      ) : lines.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title="Your cart is empty"
          actions={
            <Link href="/dealer/catalogue" className={buttonVariants()}>
              Browse catalogue
            </Link>
          }
        >
          Open a product and choose Add to cart.
        </EmptyState>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {lines.map((l) => (
                <m.li key={lineKey(l)} layout="position" exit={{ opacity: 0, x: -16 }} transition={SETTLE} className="flex gap-3 rounded-card border border-line bg-surface p-3 shadow-contact">
                  <CartRow line={l} detail={details[lineKey(l)]} />
                </m.li>
              ))}
            </AnimatePresence>
          </ul>

          <div className="flex flex-col items-start gap-1.5">
            <Button variant="ghost" onClick={lookbook} disabled={pdfBusy}>
              <FileText aria-hidden /> {pdfBusy ? 'Preparing…' : 'Download lookbook (PDF)'}
            </Button>
            {photo.supported && lines.length > SHARE_MAX_PHOTOS ? (
              <p className="px-5 text-xs text-pretty text-muted">
                Share with photos sends the first {SHARE_MAX_PHOTOS} photos. The message lists all {lines.length}.
              </p>
            ) : null}
          </div>

          {/* Stays above the dock while the cart is on screen. Solid, because it carries status and error text. */}
          <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 flex flex-col gap-2 rounded-panel border border-line bg-surface p-2.5 shadow-float">
            {photo.error ? (
              <p role="alert" className="px-1 text-sm text-danger">
                {photo.error}
              </p>
            ) : null}
            {note ? (
              <p role={note.tone === 'error' ? 'alert' : 'status'} className={note.tone === 'error' ? 'px-1 text-sm text-danger' : 'px-1 text-sm text-ink-2'}>
                {note.text}
              </p>
            ) : null}
            {photo.textLink ? (
              <a href={photo.textLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary">
                Message missing in WhatsApp? Send the text
              </a>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button size="lg" onClick={send} disabled={pending} className="sm:flex-1">
                <MessageCircle aria-hidden /> {pending ? 'Sending…' : isOwner ? 'Send cart on WhatsApp' : 'Send cart to my owner'}
              </Button>
              {photo.supported ? (
                <Button size="lg" variant="outline" onClick={() => (setNote(null), void photo.share())} disabled={photo.busy} className="sm:flex-1">
                  <Share2 aria-hidden /> {photo.busy ? 'Preparing…' : photo.needsTap ? 'Share now' : 'Share with photos'}
                </Button>
              ) : null}
            </div>
            <p role="status" className="text-center text-xs text-pretty text-muted">
              {photo.needsTap ? `Ready. Tap Share now, then pick your ${isOwner ? 'salesperson’s' : 'owner’s'} chat.` : 'Price-free list · Opens WhatsApp ready to send'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function CartRow({ line: l, detail }: { line: EnquiryLine; detail: DealerLineDetail | null | undefined }) {
  const key = lineKey(l);
  const colourQuery = l.variantId ? `?color=${encodeURIComponent(l.sku)}` : '';
  return (
    <>
      <Link href={`/dealer/products/${l.productId}${colourQuery}`} aria-hidden tabIndex={-1} className="press grid size-20 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
        {detail?.thumbUrl ? (
          <img src={detail.thumbUrl} alt="" width={80} height={80} loading="lazy" className="fade-in size-full object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
        ) : (
          <ImageOff className="size-5" strokeWidth={1.5} aria-hidden />
        )}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start gap-1">
          {/* One target for the name, code and colour. */}
          <Link href={`/dealer/products/${l.productId}${colourQuery}`} className="flex min-h-11 min-w-0 flex-1 flex-col rounded-tag">
            <span className="line-clamp-2 text-[15px] leading-snug font-semibold break-words">{l.name}</span>
            <span className="mt-0.5 truncate text-xs text-muted tabular-nums" translate="no">
              {detail?.brand ? `${formatBrandLabel(detail.brand)} · ` : ''}
              {l.sku}
            </span>
            {l.colour ? (
              <span className="mt-1 flex items-center gap-1.5 text-xs text-ink-2">
                <span className="size-3 shrink-0 rounded-full ring-1 ring-ink/25" style={{ background: detail?.colourHex ?? 'var(--tint)' }} aria-hidden />
                <span className="truncate">{l.colour}</span>
              </span>
            ) : null}
          </Link>
          <button type="button" aria-label={`Remove ${l.name}`} onClick={() => removeCartLine(key)} className="press-sm -mt-1.5 -mr-1.5 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-tint hover:text-danger">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="flex justify-end">
          <QtyStepper qty={l.qty} name={l.name} onChange={(n) => setCartQty(key, n)} />
        </div>
      </div>
    </>
  );
}
