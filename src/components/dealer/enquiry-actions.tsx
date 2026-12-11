'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ArrowRight, Check, MessageCircle, Phone, Share2, ShoppingBag } from 'lucide-react';
import { buttonVariants, Button } from '@/components/ui/button';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { QtyStepper } from '@/components/dealer/qty-stepper';
import { removeCartLine, setCartQty, useCartLines } from '@/components/dealer/use-cart';
import { usePhotoShare } from '@/components/dealer/use-photo-share';
import { IconSwap } from '@/components/motion/icon-swap';
import { addToEnquiry, lineKey, type EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { photoFile } from '@/lib/dealer/share-files';
import { cn } from '@/lib/utils';

type Props = {
  product: { id: string; sku_code: string; name: string; variants: { id: string; variant_sku: string; color_name: string; image: string | null }[] };
  initialSku: string | null;
  sender: EnquirySender;
  salespersonPhone: string | null;
  /** A team login's enquiry goes to its own firm's owner. */
  toOwner: boolean;
};

/** How long "Added" shows before the button becomes the quantity stepper. */
const ADDED_MS = 900;

/** Product page actions: Add to cart (then its quantity, in place), Enquire on WhatsApp, Share photo, Call salesperson. Price-free. */
export function EnquiryActions({ product, initialSku, sender, salespersonPhone, toOwner }: Props) {
  const params = useSearchParams();
  const sku = (params.get('color') ?? initialSku ?? '').toUpperCase();
  const variant = product.variants.find((v) => v.variant_sku === sku) ?? product.variants[0] ?? null;
  const lines = useCartLines();
  const key = lineKey({ productId: product.id, variantId: variant?.id ?? null });
  const inCart = lines.find((l) => lineKey(l) === key) ?? null;
  const qty = inCart?.qty ?? 1;
  const [added, setAdded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<number | null>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const flashing = added === key;

  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), []);
  // The pressed button is replaced by the stepper: keyboard focus moves to "One more" instead of falling to the page.
  useEffect(() => {
    if (added === null && document.activeElement === document.body) plus.current?.focus({ preventScroll: true });
  }, [added]);

  const line = (): EnquiryLine => ({
    productId: product.id,
    variantId: variant?.id ?? null,
    sku: variant?.variant_sku ?? product.sku_code,
    name: product.name,
    colour: variant?.color_name ?? null,
    qty,
  });
  const image = variant?.image ?? null;
  const photo = usePhotoShare({
    key: `${variant?.id ?? product.id}:${qty}`,
    photoKey: image ? `${variant?.id}:${image}` : '',
    lines: () => [line()],
    sender,
    loadPhotos: async () => (image ? [await photoFile(image, variant?.variant_sku ?? product.sku_code)] : []),
    toFiles: (files) => files,
  });
  const canSharePhoto = photo.supported && image !== null;

  const add = () => {
    setError(null);
    if (!addToEnquiry(line())) {
      setError('Your cart is full (20 products). Send it first.');
      return;
    }
    setAdded(key);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAdded(null), ADDED_MS);
  };
  const send = () => {
    setError(null);
    start(async () => setError(await logAndOpenWhatsApp([line()], sender)));
  };

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="min-h-12">
        {inCart && !flashing ? (
          <div className="fade-in flex flex-wrap items-center gap-2">
            <QtyStepper qty={inCart.qty} name={product.name} onChange={(n) => setCartQty(key, n)} onRemove={() => removeCartLine(key)} plusRef={plus} />
            <ViewCartLink count={lines.length} />
          </div>
        ) : (
          <Button size="lg" onClick={add} aria-disabled={flashing || undefined} className={cn('w-full sm:w-auto sm:min-w-56', flashing && 'pointer-events-none bg-ok hover:bg-ok')}>
            <IconSwap swapKey={flashing ? 'added' : 'cart'}>{flashing ? <Check /> : <ShoppingBag />}</IconSwap>
            {flashing ? 'Added' : 'Add to cart'}
          </Button>
        )}
      </div>
      <p role="status" className="sr-only">
        {flashing ? 'Added to cart' : ''}
      </p>

      <div className="flex flex-wrap gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
        <Button size="lg" variant="outline" onClick={send} disabled={pending} className="basis-full sm:basis-auto">
          <MessageCircle aria-hidden /> {pending ? 'Sending…' : 'Enquire on WhatsApp'}
        </Button>
        {canSharePhoto ? (
          <Button size="lg" variant="outline" onClick={() => void photo.share()} disabled={photo.busy} className="px-3 sm:px-7">
            <Share2 aria-hidden /> {photo.busy ? 'Preparing…' : photo.needsTap ? 'Share now' : 'Share photo'}
          </Button>
        ) : null}
        {salespersonPhone ? (
          <a href={`tel:${salespersonPhone.replace(/[^\d+]/g, '')}`} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'px-3 sm:px-7')}>
            <Phone aria-hidden /> Call salesperson
          </a>
        ) : null}
      </div>

      {canSharePhoto && photo.needsTap ? (
        <p role="status" className="text-sm text-pretty text-muted">
          Ready. Tap Share now, then pick your {toOwner ? 'owner’s' : 'salesperson’s'} chat.
        </p>
      ) : null}
      {canSharePhoto && photo.textLink ? (
        <a href={photo.textLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">
          Message missing in WhatsApp? Send the text
        </a>
      ) : null}
      {error || photo.error ? (
        <p role="alert" className="text-sm text-danger">
          {error ?? photo.error}
        </p>
      ) : null}
    </div>
  );
}

/** The in-place way to the cart. While it is on screen the floating pill hides, so the same link is not shown twice. */
function ViewCartLink({ count }: { count: number }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    // The margins leave out what the top bar and the dock cover.
    const seen = new IntersectionObserver(([entry]) => root.toggleAttribute('data-cart-inline', entry.isIntersecting), { rootMargin: '-56px 0px -140px 0px' });
    seen.observe(el);
    return () => {
      seen.disconnect();
      root.removeAttribute('data-cart-inline');
    };
  }, []);
  return (
    <Link ref={ref} href="/dealer/enquiry" className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'px-5 tabular-nums')}>
      View cart ({count}) <ArrowRight aria-hidden />
    </Link>
  );
}
