'use client';

import { swatchBackground } from '@/lib/color-presets';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { Armchair, ChevronDown, FileText, ImageOff, MessageCircle, Share2, ShoppingBag, Trash2, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/form';
import { PINNED_ON_PHONE } from '@/components/ui/task-bar';
import { SkeletonListPanel } from '@/components/ui/skeleton';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { QtyStepper } from '@/components/dealer/qty-stepper';
import { RecentlySent, SentCard } from '@/components/dealer/sent-enquiries';
import { cartPieces, removeCartLine, setCartQty, useCartLines, useHydrated } from '@/components/dealer/use-cart';
import { cartonLabel } from '@/lib/carton';
import { OutOfStockTag } from '@/components/out-of-stock-mark';
import { cn } from '@/lib/utils';
import { usePhotoShare, type HandedOff } from '@/components/dealer/use-photo-share';
import { useJustSent, useSentEnquiries } from '@/components/dealer/use-sent';
import { SETTLE } from '@/components/motion/presets';
import { dealerCartDetails, dealerEnquiryPhotos } from '@/app/(dealer-app)/dealer/enquiry/actions';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { DealerLineDetail } from '@/lib/dealer/catalogue';
import { clearEnquiry, lineKey, readEnquiry, writeEnquiry, type EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { dismissJustSent, recordSent } from '@/lib/dealer/sent-storage';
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

/**
 * Brand, finish dot, photo and whether the product is now out of stock, asked once per line (and again on `refresh`, after the server
 * refused a send). The saved cart itself holds none of them.
 */
function useRowDetails(lines: EnquiryLine[]) {
  const [details, setDetails] = useState<Record<string, DealerLineDetail>>({});
  const [round, setRound] = useState(0);
  const asked = useRef(new Set<string>());
  const refresh = useCallback(() => {
    asked.current.clear();
    setRound((n) => n + 1);
  }, []);
  useEffect(() => {
    const missing = lines.filter((l) => !asked.current.has(lineKey(l)));
    if (!missing.length) return;
    const forget = () => missing.forEach((l) => asked.current.delete(lineKey(l)));
    missing.forEach((l) => asked.current.add(lineKey(l)));
    dealerCartDetails(missing.map(({ productId, variantId }) => ({ productId, variantId })))
      .then((res) => (res.ok ? setDetails((d) => ({ ...d, ...Object.fromEntries(missing.map((l, i) => [lineKey(l), res.data.lines[i]])) })) : forget()))
      .catch(forget);
  }, [lines, round]);
  return { details, refresh };
}

/** WhatsApp has the enquiry: take those lines out of the cart and keep a price-free record to bring them back from. */
function moveToSent({ id, recipientName, text, phone, lines }: HandedOff) {
  const gone = new Set(lines.map(lineKey));
  writeEnquiry(readEnquiry().filter((l) => !gone.has(lineKey(l))));
  recordSent({ id, sentAt: new Date().toISOString(), recipientName, items: lines }, { justSent: { phone, text } });
  window.scrollTo({ top: 0 }); // the confirmation is at the top, and the tap was usually at the bottom
}

/**
 * The dealer's cart: change quantities, send it on WhatsApp with or without photos (logged first), or download it as a
 * price-free lookbook. A sent cart empties, and can be restored or sent again from the list below. No prices, no checkout.
 */
export function EnquiryList({ sender, isOwner }: Props) {
  const hydrated = useHydrated();
  const lines = useCartLines();
  const { details, refresh: refreshStock } = useRowDetails(lines);
  const [pending, start] = useTransition();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfFor, setPdfFor] = useState('');
  const [pdfPlace, setPdfPlace] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = useSentEnquiries();
  const message = useJustSent();
  const justSent = history.find((s) => s.id === message?.id) ?? null;
  const confirmation = hydrated && lines.length === 0 ? justSent : null;

  // The card says the cart was cleared: once something is in it again, the card is over for good.
  useEffect(() => {
    if (lines.length && message) dismissJustSent();
  }, [lines.length, message]);

  const photo = usePhotoShare({
    key: lines.map((l) => `${lineKey(l)}:${l.qty}`).join('|'),
    photoKey: lines.slice(0, SHARE_MAX_PHOTOS).map(lineKey).join('|'),
    lines: () => lines,
    sender,
    loadPhotos: () => listPhotos(lines),
    toFiles: (photos) => listFiles(sender.firm, lines, photos),
    onSent: moveToSent,
  });

  // A refused "Share with photos" reads the rows again too, so a product that went out of stock shows its flag.
  useEffect(() => {
    if (photo.error) refreshStock();
  }, [photo.error, refreshStock]);

  const send = () =>
    start(async () => {
      setError(null);
      const sent = await logAndOpenWhatsApp(lines, sender);
      if (!sent.ok) {
        refreshStock(); // the refusal may be "now out of stock": read the rows again so they are flagged
        return setError(sent.error);
      }
      photo.forget();
      moveToSent({ ...sent, lines });
    });

  const lookbook = async () => {
    setError(null);
    setPdfBusy(true);
    try {
      const productIds = [...new Set(lines.map((l) => l.productId))].slice(0, LOOKBOOK_MAX_PRODUCTS);
      const { blob, filename } = await fetchLookbookPdf({ productIds, customerName: pdfFor.trim() || undefined, customerLocation: pdfPlace.trim() || undefined }, '/api/dealer/lookbook-pdf');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to prepare the lookbook. Please try again.');
    } finally {
      setPdfBusy(false);
    }
  };

  const models = new Set(lines.map((l) => l.productId)).size;
  const pieces = cartPieces(lines);
  // Unavailable (discontinued / out-of-scope) and out-of-stock / promo sold-out items both block sending: remove them first.
  const unavailable = lines.filter((l) => details[lineKey(l)]?.unavailable);
  const soldOut = lines.filter((l) => !details[lineKey(l)]?.unavailable && details[lineKey(l)]?.outOfStock);
  const promoSoldOut = soldOut.some((l) => details[lineKey(l)]?.isPromo === true);
  const blocked = unavailable.length > 0 || soldOut.length > 0;
  const bannerText =
    unavailable.length === 1
      ? '1 product is no longer available. Remove it to continue.'
      : `${unavailable.length} products are no longer available. Remove them to continue.`;
  const removeBannerLabel = `Remove unavailable ${unavailable.length === 1 ? 'product' : 'products'}`;
  const blockedStatus = promoSoldOut
    ? 'Sold out — remove this item to send your enquiry'
    : 'Remove unavailable products to send your enquiry';

  return (
    <div className="flex flex-col gap-4 max-md:has-[[data-task-bar]]:pb-28">
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Cart</h1>
          {hydrated && lines.length ? (
            <p className="mt-1.5 text-sm text-muted tabular-nums" aria-live="polite">
              {models} {models === 1 ? 'product' : 'products'} · {pieces} {pieces === 1 ? 'piece' : 'pieces'}
            </p>
          ) : null}
        </div>
        {lines.length && !confirmClear ? (
          <Button variant="ghost" onClick={() => setConfirmClear(true)}>
            Clear cart
          </Button>
        ) : null}
      </header>

      {confirmClear && lines.length ? (
        <div role="group" aria-label="Clear the cart" className="fade-in flex flex-wrap items-center justify-end gap-2 rounded-card border border-danger/25 bg-danger/[0.04] p-3">
          <p className="mr-auto text-sm font-semibold">Remove all products from your cart?</p>
          <Button variant="ghost" onClick={() => setConfirmClear(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => (clearEnquiry(), setConfirmClear(false), setError(null))}>
            Clear cart
          </Button>
        </div>
      ) : null}

      {/* Always in the page, so a screen reader hears the cart being sent. */}
      <p role="status" className="sr-only">
        {confirmation ? 'Enquiry sent. Your cart is now empty.' : ''}
      </p>
      {confirmation && message ? <SentCard entry={confirmation} message={message} isOwner={isOwner} /> : null}

      {!hydrated ? (
        <SkeletonListPanel rows={3} thumb />
      ) : confirmation ? null : lines.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title="Your cart is empty"
          actions={
            <Link href="/dealer/catalogue" className={buttonVariants()}>
              Browse catalogue
            </Link>
          }
        >
          Browse the catalogue to add products.
        </EmptyState>
      ) : (
        <>
          {/* Products or colours no longer in this catalogue: block send until removed. */}
          {unavailable.length > 0 ? (
            <div role="alert" className="fade-in flex flex-wrap items-center gap-3 rounded-card border border-line bg-tint/70 px-4 py-3 text-ink-2">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-muted" />
              <p className="min-w-0 flex-1 basis-56 text-sm font-medium text-pretty">{bannerText}</p>
              <Button variant="outline" onClick={() => unavailable.forEach((l) => removeCartLine(lineKey(l)))}>
                <Trash2 aria-hidden /> {removeBannerLabel}
              </Button>
            </div>
          ) : null}

          {soldOut.length > 0 ? (
            <div role="alert" className="fade-in flex flex-wrap items-center gap-3 rounded-card border border-line bg-tint/70 px-4 py-3 text-ink-2">
              <p className="min-w-0 flex-1 basis-56 text-sm font-medium text-pretty">
                {promoSoldOut
                  ? 'Sold out — remove this item to send your enquiry.'
                  : soldOut.length === 1
                    ? '1 product in your cart is out of stock. Remove it to send your enquiry.'
                    : `${soldOut.length} products in your cart are out of stock. Remove them to send your enquiry.`}
              </p>
              <Button variant="outline" onClick={() => soldOut.forEach((l) => removeCartLine(lineKey(l)))}>
                <Trash2 aria-hidden /> {promoSoldOut ? 'Remove sold out' : 'Remove out of stock'}
              </Button>
            </div>
          ) : null}

          <ul className="flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {lines.map((l) => {
                const detail = details[lineKey(l)];
                const rowUnavailable = Boolean(detail?.unavailable);
                return (
                  <m.li key={lineKey(l)} layout="position" exit={{ opacity: 0, x: -16 }} transition={SETTLE} className={cn('flex gap-3 rounded-card border bg-surface p-3 shadow-contact', rowUnavailable ? 'border-line-strong' : 'border-line')}>
                    <CartRow line={l} detail={detail} />
                  </m.li>
                );
              })}
            </AnimatePresence>
          </ul>

          <div className="flex flex-col items-start gap-1.5">
            <Button variant="ghost" onClick={lookbook} disabled={pdfBusy}>
              <FileText aria-hidden /> {pdfBusy ? 'Preparing…' : 'Download lookbook (PDF)'}
            </Button>
            <details className="group w-full">
              <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 px-5 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
                Add a customer name or location
              </summary>
              <div className="mt-1 grid gap-3 px-1 pb-2 sm:grid-cols-2">
                <Field label="Prepared for (optional)" htmlFor="lookbook-for">
                  <Input id="lookbook-for" name="lookbook-for" value={pdfFor} onChange={(e) => setPdfFor(e.target.value)} maxLength={100} placeholder="e.g. Aravind Nair" autoComplete="off" />
                </Field>
                <Field label="Location (optional)" htmlFor="lookbook-place">
                  <Input id="lookbook-place" name="lookbook-place" value={pdfPlace} onChange={(e) => setPdfPlace(e.target.value)} maxLength={120} placeholder="e.g. Kochi" autoComplete="off" />
                </Field>
              </div>
            </details>
            {photo.supported && lines.length > SHARE_MAX_PHOTOS ? (
              <p className="px-5 text-xs text-pretty text-muted">
                Share with photos sends the first {SHARE_MAX_PHOTOS} photos. The message lists all {lines.length}.
              </p>
            ) : null}
          </div>

          {/* On a phone this is the one bar on the bottom edge (the dock steps aside); from 768px it floats above the dock. */}
          <div
            data-task-bar="phone"
            className={cn('flex flex-col gap-2 md:sticky md:bottom-[calc(5rem+env(safe-area-inset-bottom))] md:z-20 md:rounded-panel md:border md:border-line md:bg-surface md:p-2.5 md:shadow-float', PINNED_ON_PHONE)}
          >
            {photo.error ? (
              <p role="alert" className="px-1 text-sm text-danger">
                {photo.error}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="px-1 text-sm text-danger">
                {error}
              </p>
            ) : null}
            {photo.textLink ? (
              <a href={photo.textLink} onClick={photo.textSent} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary">
                Message not attached? Send as text
              </a>
            ) : null}
            <div className="flex gap-2">
              {/* The way on while the dock is away. */}
              <Link href="/dealer/catalogue" aria-label="Back to catalogue" className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'min-w-12 shrink-0 px-0 md:hidden')}>
                <Armchair aria-hidden />
              </Link>
              <Button size="lg" onClick={send} disabled={pending || blocked} className="min-w-0 flex-1">
                <MessageCircle aria-hidden /> {pending ? 'Sending…' : isOwner ? 'Send enquiry' : 'Send to firm owner'}
              </Button>
              {photo.supported ? (
                <Button size="lg" variant="outline" aria-label={photo.busy || photo.needsTap ? undefined : 'Share with photos'} onClick={() => (setError(null), void photo.share())} disabled={photo.busy || blocked} className="shrink-0 px-4 sm:flex-1">
                  <Share2 aria-hidden />
                  {photo.busy ? (
                    'Preparing…'
                  ) : photo.needsTap ? (
                    'Share now'
                  ) : (
                    <>
                      <span className="sm:hidden" aria-hidden>Photos</span>
                      <span className="max-sm:hidden">Share with photos</span>
                    </>
                  )}
                </Button>
              ) : null}
            </div>
            <p role="status" className="text-center text-xs text-pretty text-muted">
              {blocked
                ? blockedStatus
                : photo.needsTap
                  ? `Ready to share. Select your ${isOwner ? 'salesperson' : 'firm owner'} in WhatsApp.`
                  : 'Opens WhatsApp with your enquiry prepared'}
            </p>
          </div>
        </>
      )}

      {/* While the card is up, its own entry is left out of the list: one set of actions per enquiry. */}
      {hydrated ? <RecentlySent entries={history.filter((s) => s.id !== confirmation?.id)} cart={lines} sender={sender} /> : null}
    </div>
  );
}

function CartRow({ line: l, detail }: { line: EnquiryLine; detail: DealerLineDetail | undefined }) {
  const key = lineKey(l);
  const unavailable = detail?.unavailable === true;
  const soldOut = !unavailable && detail?.outOfStock === true;
  const split = unavailable ? null : cartonLabel(l.qty, detail?.packQty);
  const colourQuery = l.variantId ? `?color=${encodeURIComponent(l.sku)}` : '';
  const body = (
    <>
      <span className="line-clamp-2 text-[15px] leading-snug font-semibold break-words">{l.name}</span>
      <span className="mt-0.5 truncate text-xs text-muted tabular-nums" translate="no">
        {detail?.brand ? `${formatBrandLabel(detail.brand)} · ` : ''}
        {l.sku}
      </span>
      {l.colour ? (
        <span className="mt-1 flex items-center gap-1.5 text-xs text-ink-2">
          <span className="size-3 shrink-0 rounded-full ring-1 ring-ink/25" style={{ background: swatchBackground(detail?.colourHex, l.colour) }} aria-hidden />
          <span className="truncate">{l.colour}</span>
        </span>
      ) : null}
    </>
  );
  const thumb = detail?.thumbUrl ? (
    <img src={detail.thumbUrl} alt="" width={80} height={80} loading="lazy" className="fade-in size-full object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
  ) : (
    <ImageOff className="size-5" aria-hidden />
  );
  return (
    <>
      {unavailable ? (
        <div aria-hidden className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
          {thumb}
        </div>
      ) : (
        <Link href={`/dealer/products/${l.productId}${colourQuery}`} aria-hidden tabIndex={-1} className="press grid size-20 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
          {thumb}
        </Link>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start gap-1">
          {unavailable ? (
            <div className="flex min-h-11 min-w-0 flex-1 flex-col">{body}</div>
          ) : (
            // One target for the name, code and colour.
            <Link href={`/dealer/products/${l.productId}${colourQuery}`} className="flex min-h-11 min-w-0 flex-1 flex-col rounded-tag">
              {body}
            </Link>
          )}
          <button type="button" aria-label={`Remove ${l.name}`} onClick={() => removeCartLine(key)} className="press-sm -mt-1.5 -mr-1.5 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-tint hover:text-danger">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {unavailable ? (
          // No quantity to change: the unavailable line can only be removed.
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-tint px-2.5 py-1 text-[10px] leading-none font-semibold tracking-[0.14em] text-ink-2 uppercase">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-muted" />
              No longer available
            </span>
            <Button variant="outline" onClick={() => removeCartLine(key)} aria-label={`Remove ${l.name} from your cart`}>
              <Trash2 aria-hidden /> Remove
            </Button>
          </div>
        ) : (
          <div className={cn('flex flex-wrap items-center gap-2', soldOut ? 'justify-between' : 'justify-end')}>
            {soldOut ? <OutOfStockTag label={detail?.isPromo ? 'Sold out' : undefined} /> : null}
            <QtyStepper qty={l.qty} name={l.name} onChange={(n) => setCartQty(key, n)} />
          </div>
        )}
        {split ? <p className="text-right text-xs text-pretty text-ink-2 tabular-nums">{split}</p> : null}
      </div>
    </>
  );
}
