'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import { Check, ListPlus, MessageCircle, Minus, Phone, Plus, Share2 } from 'lucide-react';
import { buttonVariants, Button } from '@/components/ui/button';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { usePhotoShare } from '@/components/dealer/use-photo-share';
import {
  addToEnquiry,
  enquiryServerSnapshot,
  enquirySnapshot,
  MAX_ENQUIRY_QTY,
  parseEnquiry,
  subscribeEnquiry,
  type EnquiryLine,
} from '@/lib/dealer/enquiry-storage';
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

/** Product page actions: quantity, Send enquiry (WhatsApp), Share photo, Add to enquiry list, Call salesperson. Price-free. */
export function EnquiryActions({ product, initialSku, sender, salespersonPhone, toOwner }: Props) {
  const params = useSearchParams();
  const sku = (params.get('color') ?? initialSku ?? '').toUpperCase();
  const variant = product.variants.find((v) => v.variant_sku === sku) ?? product.variants[0] ?? null;
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const count = parseEnquiry(useSyncExternalStore(subscribeEnquiry, enquirySnapshot, enquiryServerSnapshot)).length;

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
  const step = (d: number) => setQty((q) => Math.min(MAX_ENQUIRY_QTY, Math.max(1, q + d)));

  const add = () => {
    setError(null);
    if (!addToEnquiry(line())) {
      setError('Your enquiry list is full (20 products). Send it first.');
      return;
    }
    setAdded(true);
    window.setTimeout(() => setAdded(false), 2500);
  };
  const send = () => {
    setError(null);
    start(async () => setError(await logAndOpenWhatsApp([line()], sender)));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <span id="enq-qty" className="text-sm text-muted">
          Quantity
        </span>
        <div role="group" aria-labelledby="enq-qty" className="inline-flex items-center rounded-full border border-line bg-surface">
          <button type="button" aria-label="One less" onClick={() => step(-1)} disabled={qty <= 1} className="press-sm grid size-11 place-items-center rounded-full disabled:opacity-40">
            <Minus className="size-4" aria-hidden />
          </button>
          <span aria-live="polite" className="min-w-10 text-center text-sm font-semibold tabular-nums">
            {qty}
          </span>
          <button type="button" aria-label="One more" onClick={() => step(1)} disabled={qty >= MAX_ENQUIRY_QTY} className="press-sm grid size-11 place-items-center rounded-full disabled:opacity-40">
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={send} disabled={pending}>
          <MessageCircle aria-hidden /> {pending ? 'Sending…' : 'Send enquiry (WhatsApp)'}
        </Button>
        {canSharePhoto ? (
          <Button size="lg" variant="outline" onClick={() => void photo.share()} disabled={photo.busy}>
            <Share2 aria-hidden /> {photo.busy ? 'Preparing…' : photo.needsTap ? 'Share now' : 'Share photo'}
          </Button>
        ) : null}
        <Button size="lg" variant="outline" onClick={add}>
          {added ? <Check aria-hidden /> : <ListPlus aria-hidden />} {added ? 'Added' : 'Add to enquiry list'}
        </Button>
        {salespersonPhone ? (
          <a href={`tel:${salespersonPhone.replace(/[^\d+]/g, '')}`} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
            <Phone aria-hidden /> Call salesperson
          </a>
        ) : null}
      </div>

      {canSharePhoto ? (
        <p role="status" className="text-sm text-pretty text-muted">
          {photo.needsTap ? 'Ready. Tap Share now. ' : ''}
          Share photo: pick your {toOwner ? 'owner’s' : 'salesperson’s'} WhatsApp chat to send with the photo.
        </p>
      ) : null}
      {canSharePhoto && photo.textLink ? (
        <a href={photo.textLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">
          Message missing in WhatsApp? Send the text
        </a>
      ) : null}

      {count > 0 ? (
        <Link href="/dealer/enquiry" className={cn('inline-flex min-h-11 items-center text-sm font-semibold text-primary')}>
          Open enquiry list ({count})
        </Link>
      ) : null}
      {error || photo.error ? (
        <p role="alert" className="text-sm text-danger">
          {error ?? photo.error}
        </p>
      ) : null}
    </div>
  );
}
