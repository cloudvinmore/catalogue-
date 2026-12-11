'use client';

import Link from 'next/link';
import { useState, useSyncExternalStore, useTransition } from 'react';
import { FileText, MessageCircle, Minus, Plus, Share2, Trash2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { logAndOpenWhatsApp, type EnquirySender } from '@/components/dealer/enquiry-send';
import { usePhotoShare } from '@/components/dealer/use-photo-share';
import { dealerEnquiryPhotos } from '@/app/(dealer-app)/dealer/enquiry/actions';
import {
  clearEnquiry,
  enquiryServerSnapshot,
  enquirySnapshot,
  lineKey,
  MAX_ENQUIRY_QTY,
  parseEnquiry,
  subscribeEnquiry,
  writeEnquiry,
  type EnquiryLine,
} from '@/lib/dealer/enquiry-storage';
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

/** The dealer's enquiry list: change quantities, send it on WhatsApp with or without photos (logged first), or download it as a price-free lookbook. */
export function EnquiryList({ sender, isOwner }: Props) {
  const lines = parseEnquiry(useSyncExternalStore(subscribeEnquiry, enquirySnapshot, enquiryServerSnapshot));
  const [pending, start] = useTransition();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const setQty = (l: EnquiryLine, qty: number) => writeEnquiry(lines.map((x) => (lineKey(x) === lineKey(l) ? { ...x, qty: Math.min(MAX_ENQUIRY_QTY, Math.max(1, qty)) } : x)));
  const remove = (l: EnquiryLine) => writeEnquiry(lines.filter((x) => lineKey(x) !== lineKey(l)));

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
      setNote(error ? { tone: 'error', text: error } : { tone: 'ok', text: 'Opened WhatsApp with your list. It stays here until you clear it.' });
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

  if (lines.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-panel border border-line bg-surface p-5">
        <p className="text-sm text-pretty text-muted">Your enquiry list is empty. Open a product and choose Add to enquiry list.</p>
        <Link href="/dealer/catalogue" className={buttonVariants({ variant: 'outline' })}>
          Browse the catalogue
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ul className="divide-y divide-line rounded-panel border border-line bg-surface">
        {lines.map((l) => (
          <li key={lineKey(l)} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="font-semibold break-words">{l.name}</p>
              <p className="text-sm break-words text-muted">
                {l.colour ? `${l.colour} · ` : ''}
                {l.sku}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <div role="group" aria-label={`Quantity of ${l.name}`} className="inline-flex items-center rounded-full border border-line">
                <button type="button" aria-label="One less" disabled={l.qty <= 1} onClick={() => setQty(l, l.qty - 1)} className="press-sm grid size-11 place-items-center rounded-full disabled:opacity-40">
                  <Minus className="size-4" aria-hidden />
                </button>
                <span className="min-w-9 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                <button type="button" aria-label="One more" disabled={l.qty >= MAX_ENQUIRY_QTY} onClick={() => setQty(l, l.qty + 1)} className="press-sm grid size-11 place-items-center rounded-full disabled:opacity-40">
                  <Plus className="size-4" aria-hidden />
                </button>
              </div>
              <button type="button" aria-label={`Remove ${l.name}`} onClick={() => remove(l)} className="press-sm grid size-11 place-items-center rounded-full text-muted hover:text-danger">
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={send} disabled={pending}>
          <MessageCircle aria-hidden /> {pending ? 'Sending…' : isOwner ? 'Send to salesperson' : 'Send to my owner'}
        </Button>
        {photo.supported ? (
          <Button size="lg" variant="outline" onClick={() => (setNote(null), void photo.share())} disabled={photo.busy}>
            <Share2 aria-hidden /> {photo.busy ? 'Preparing…' : photo.needsTap ? 'Share now' : 'Share with photos'}
          </Button>
        ) : null}
        <Button size="lg" variant="outline" onClick={lookbook} disabled={pdfBusy}>
          <FileText aria-hidden /> {pdfBusy ? 'Preparing…' : 'Download lookbook (PDF)'}
        </Button>
        {confirmClear ? (
          <>
            <Button size="lg" variant="destructive" onClick={() => (clearEnquiry(), setConfirmClear(false))}>
              Clear {lines.length} {lines.length === 1 ? 'product' : 'products'}
            </Button>
            <Button size="lg" variant="ghost" onClick={() => setConfirmClear(false)}>
              Keep list
            </Button>
          </>
        ) : (
          <Button size="lg" variant="ghost" onClick={() => setConfirmClear(true)}>
            Clear list
          </Button>
        )}
      </div>
      {photo.supported ? (
        <p role="status" className="text-sm text-pretty text-muted">
          {photo.needsTap ? 'Ready. Tap Share now. ' : ''}
          Share with photos: pick your {isOwner ? 'salesperson’s' : 'owner’s'} WhatsApp chat.
          {lines.length > SHARE_MAX_PHOTOS ? ` Photos of the first ${SHARE_MAX_PHOTOS} go with it; the message lists all ${lines.length}.` : ''}
        </p>
      ) : null}
      {photo.textLink ? (
        <a href={photo.textLink} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-primary">
          Message missing in WhatsApp? Send the text
        </a>
      ) : null}
      {photo.error ? (
        <p role="alert" className="text-sm text-danger">
          {photo.error}
        </p>
      ) : null}
      {note ? (
        <p role={note.tone === 'error' ? 'alert' : 'status'} className={note.tone === 'error' ? 'text-sm text-danger' : 'text-sm text-muted'}>
          {note.text}
        </p>
      ) : null}
    </div>
  );
}
