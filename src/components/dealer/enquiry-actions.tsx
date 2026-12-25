'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, MessageCircle, MessageSquareWarning, MoreHorizontal, Phone, Share2, ShoppingBag } from 'lucide-react';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';
import { buttonVariants, Button } from '@/components/ui/button';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { QtyStepper } from '@/components/dealer/qty-stepper';
import { removeCartLine, setCartQty, useCartLines } from '@/components/dealer/use-cart';
import { usePhotoShare } from '@/components/dealer/use-photo-share';
import { WishlistHeart } from '@/components/dealer/wishlist';
import { IconSwap } from '@/components/motion/icon-swap';
import { PINNED_ACTIONS } from '@/components/product-showcase';
import { addToEnquiry, lineKey, MAX_ENQUIRY_QTY, type EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { photoFile } from '@/lib/dealer/share-files';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';

type Props = {
  product: { id: string; sku_code: string; name: string; variants: { id: string; variant_sku: string; color_name: string; image: string | null; maxQty?: number }[] };
  initialSku: string | null;
  outOfStockVariantIds?: readonly string[];
  /** The whole product is out of stock. */
  soldOut?: boolean;
  sender: EnquirySender;
  salespersonPhone: string | null;
  /** A team login's enquiry goes to its own firm's owner. */
  toOwner: boolean;
  /** Where to report a problem with this product; null while complaints are closed to the firm. */
  complaintHref?: string | null;
  /** What Add to cart starts at: the minimum order, else one carton, else one. Any quantity can be set afterwards. */
  defaultQty?: number;
};

/** How long "Added" shows before the button becomes the quantity stepper. */
const ADDED_MS = 900;

/**
 * Product page actions. Share photo and Add to cart (then its quantity, in place) are pinned above the dock on a phone; Enquire on
 * WhatsApp stands in the page. Call salesperson and New complaint sit under `⋯`. An out-of-stock colour closes the cart and enquiries, so Call comes forward.
 * Price-free.
 */
export function EnquiryActions({ product, initialSku, outOfStockVariantIds = [], soldOut = false, sender, salespersonPhone, toOwner, complaintHref = null, defaultQty = 1 }: Props) {
  const params = useSearchParams();
  const sku = (params.get('color') ?? initialSku ?? '').toUpperCase();
  const oosSet = new Set(outOfStockVariantIds.map((id) => id.trim().toLowerCase()));
  const variant =
    product.variants.find((v) => v.variant_sku === sku) ??
    product.variants.find((v) => !oosSet.has(v.id.toLowerCase())) ??
    product.variants[0] ??
    null;
  // Out of stock (whole product or this colour): viewing stays open, cart and enquiries are closed.
  const blocked = soldOut || (variant ? oosSet.has(variant.id.toLowerCase()) : false);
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
  const canSharePhoto = !blocked && photo.supported && image !== null;

  const add = () => {
    if (blocked) return;
    setError(null);
    const cap = variant?.maxQty != null ? Math.min(MAX_ENQUIRY_QTY, Math.max(1, variant.maxQty)) : MAX_ENQUIRY_QTY;
    if (!addToEnquiry({ ...line(), qty: inCart?.qty ?? Math.min(cap, defaultQty) })) {
      setError('Your cart is full (20 products). Send your enquiry to continue.');
      return;
    }
    setAdded(key);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setAdded(null), ADDED_MS);
  };
  const send = () => {
    if (blocked) return;
    setError(null);
    start(async () => {
      const sent = await runSafeAction(() => logAndOpenWhatsApp([line()], sender));
      setError(sent.ok ? null : sent.error);
    });
  };

  const tel = salespersonPhone ? `tel:${salespersonPhone.replace(/[^\d+]/g, '')}` : null;
  const sharing = canSharePhoto && (photo.busy || photo.needsTap);
  const more: ActionMenuItem[] = [
    ...(tel && !blocked ? [{ key: 'call', label: 'Call salesperson', icon: <Phone aria-hidden />, href: tel }] : []),
    ...(complaintHref ? [{ key: 'complaint', label: 'New complaint', icon: <MessageSquareWarning aria-hidden />, href: complaintHref }] : []),
  ];

  return (
    <div className="flex w-full flex-col gap-3">
      {blocked ? null : (
        <>
          <div data-task-bar="phone" className={PINNED_ACTIONS}>
            {sharing ? (
              <Button size="lg" variant="outline" onClick={() => void photo.share()} disabled={photo.busy} className="basis-full md:basis-auto">
                <Share2 aria-hidden /> {photo.busy ? 'Preparing…' : 'Share now'}
              </Button>
            ) : canSharePhoto ? (
              <Button size="lg" variant="outline" onClick={() => void photo.share()} aria-label="Share photo" title="Share photo" className="w-12 shrink-0 px-0">
                <Share2 aria-hidden />
              </Button>
            ) : null}
            {inCart && !flashing ? (
              <>
                <QtyStepper
                  qty={inCart.qty}
                  max={variant?.maxQty}
                  name={product.name}
                  onChange={(n) => setCartQty(key, n)}
                  onRemove={() => removeCartLine(key)}
                  plusRef={plus}
                />
                <ViewCartLink count={lines.length} />
              </>
            ) : (
              <Button size="lg" onClick={add} aria-disabled={flashing || undefined} className={cn('min-w-0 flex-1 md:max-w-56', flashing && 'pointer-events-none bg-ok hover:bg-ok')}>
                <IconSwap swapKey={flashing ? 'added' : 'cart'}>{flashing ? <Check /> : <ShoppingBag />}</IconSwap>
                {flashing ? 'Added' : 'Add to cart'}
              </Button>
            )}
          </div>
        </>
      )}
      <p role="status" className="sr-only">
        {flashing ? 'Added to cart' : ''}
      </p>

      <div className="flex items-center gap-2 empty:hidden">
        {!blocked ? (
          <Button size="lg" variant="outline" onClick={send} disabled={pending} className="min-w-0 flex-1 px-4 sm:max-w-56">
            <MessageCircle aria-hidden /> {pending ? 'Sending…' : 'Enquire on WhatsApp'}
          </Button>
        ) : tel ? (
          <a href={tel} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'min-w-0 flex-1 px-4 sm:max-w-56')}>
            <Phone aria-hidden /> Call salesperson
          </a>
        ) : null}
        {/* Stays when the colour is unavailable: saving a design is interest, not an order. */}
        <WishlistHeart variant="button" productId={product.id} name={product.name} />
        {more.length ? (
          <ActionMenu items={more} label="More actions" trigger={{ className: cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'w-12 px-0'), content: <MoreHorizontal aria-hidden /> }} />
        ) : null}
      </div>

      {canSharePhoto && photo.needsTap ? (
        <p role="status" className="text-sm text-pretty text-muted">
          Ready to share. Select your {toOwner ? 'firm owner' : 'salesperson'} in WhatsApp.
        </p>
      ) : null}
      {canSharePhoto && photo.textLink ? (
        <a href={photo.textLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">
          Message not attached? Send as text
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

/** The in-place way to the cart, beside the stepper. */
function ViewCartLink({ count }: { count: number }) {
  return (
    <Link href="/dealer/enquiry" className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'min-w-0 flex-1 px-3 tabular-nums md:flex-none md:px-5')}>
      View cart ({count})
    </Link>
  );
}
