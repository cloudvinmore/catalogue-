'use client';

import { useCallback, useEffect, useState } from 'react';
import { IdCard, Loader2, MessageCircle, Share2 } from 'lucide-react';
import { getActiveWhatsapp, getMyCardLink } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { canShareFile, fetchLookbookPdf, type LookbookPdf } from '@/lib/lookbook-client';
import { lookbookMessage, whatsappLookbookHref } from '@/lib/lookbook-shared';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { downloadBlob } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';

/**
 * These products as a price-free lookbook on WhatsApp. A phone only opens its share sheet straight from a tap, so the PDF has to
 * exist first: `auto` builds it as this appears (closing a visit), otherwise the first tap builds it and the next one shares it.
 * The message (with the salesperson's "Save my contact" card link) goes along as the caption; iOS drops text shared with a file, so
 * after a share "Send my card" opens the customer's chat with it. Where files cannot be shared (desktop), the PDF downloads and the
 * customer's chat opens with the message.
 */
export function SendLookbook({ productIds, customerName, label, auto = false, short = false, iconOnPhone = false, className }: { productIds: string[]; customerName: string | null; label: string; auto?: boolean; /** A narrow place: the waiting text is one word. */ short?: boolean; /** Phones show the icon alone until there is something to say. */ iconOnPhone?: boolean; className?: string }) {
  const [pdf, setPdf] = useState<LookbookPdf | null>(null);
  const [building, setBuilding] = useState(auto);
  const [phone, setPhone] = useState<string | null>(null);
  const [cardUrl, setCardUrl] = useState<string | null>(null);
  const [shared, setShared] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const ids = productIds.join(',');
  const count = productIds.length;

  const build = useCallback(() => {
    setFailed(null);
    setPdf(null);
    setShared(false);
    setBuilding(true);
    fetchLookbookPdf({ productIds: ids.split(','), customerName: customerName?.slice(0, 100) || undefined })
      .then(setPdf)
      .catch((e: unknown) => setFailed(e instanceof Error && navigator.onLine ? e.message : OFFLINE_ERROR))
      .finally(() => setBuilding(false));
    void getActiveWhatsapp()
      .then((res) => setPhone(res.ok ? res.data.phone : null))
      .catch(() => setPhone(null));
    // The owner, and anyone else without a public card, simply gets no card line.
    void getMyCardLink()
      .then((res) => setCardUrl(res.ok ? res.data.url : null))
      .catch(() => setCardUrl(null));
  }, [ids, customerName]);

  useEffect(() => {
    if (auto) return build();
    // other products: the PDF held is no longer the one on screen
    setPdf(null);
    setShared(false);
  }, [auto, build]);

  const chatHref = () => whatsappLookbookHref({ phone, customerName, count, cardUrl });

  async function send() {
    if (!pdf) return build();
    if (canShareFile(pdf.file)) {
      try {
        await navigator.share({ files: [pdf.file], title: 'INDFURN Lookbook', text: lookbookMessage({ customerName, count, cardUrl }) });
        setShared(true);
        return;
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return;
      }
    }
    window.open(chatHref(), '_blank', 'noopener,noreferrer');
    downloadBlob(pdf.blob, pdf.filename);
    showFlash('Lookbook downloaded. Attach it in the WhatsApp chat.');
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {failed ? <Alert tone="error">{failed}</Alert> : null}
      <Button type="button" variant="outline" size={short ? 'lg' : undefined} className={cn('w-full', iconOnPhone && !pdf && !failed ? 'max-md:w-12 max-md:px-0 md:px-4' : short ? 'px-4' : 'px-3')} onClick={() => void send()} disabled={building} aria-live="polite">
        {building ? <Loader2 className="animate-spin" aria-hidden /> : label === 'Share' ? <Share2 aria-hidden /> : <MessageCircle aria-hidden />}
        <span className={cn('truncate', iconOnPhone && !pdf && !failed && 'max-md:sr-only')}>{building ? (short ? 'Preparing…' : 'Preparing lookbook…') : pdf && !auto ? 'Share now' : failed ? 'Try again' : label}</span>
      </Button>
      {shared && cardUrl ? (
        <a href={chatHref()} target="_blank" rel="noopener noreferrer" className="fade-in press-sm mx-auto inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-ink-2 transition-colors hover:bg-tint/60 hover:text-ink">
          <IdCard className="size-4 text-muted" aria-hidden />
          Send my card
        </a>
      ) : null}
    </div>
  );
}
