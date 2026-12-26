'use client';

import { useEffect, useState } from 'react';
import { Download, Send } from 'lucide-react';
import { buttonVariants, Button } from '@/components/ui/button';
import { formatINR, whatsappLink } from '@/lib/money';
import { cn } from '@/lib/utils';
import { ErrorNotice } from '@/components/ui/notice';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';

/**
 * Download the PDF and send it on WhatsApp. On phones with the Web Share API the PDF itself is shared; elsewhere
 * WhatsApp opens with the message ready and staff attach the downloaded file. Nothing public is ever created: no link to the PDF exists.
 */
export function ShareButtons({
  orderId,
  version,
  docNumber,
  kind,
  customerName,
  whatsapp,
  total,
  balance,
}: {
  orderId: string;
  /** Changes when the document's notes or row change, so the PDF held for sharing is fetched again (QA P1-10). */
  version: string;
  docNumber: string;
  kind: 'QUOTATION' | 'PI';
  customerName: string;
  whatsapp: string | null;
  total: number;
  balance?: number;
}) {
  const href = `/api/docs/${orderId}/pdf`;
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pdf, setPdf] = useState<'building' | 'ready' | 'failed'>('building');
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowStatus(pdf === 'building');
  const docLabel = kind === 'PI' ? 'Proforma PDF' : 'quotation PDF';

  // Fetch once so the share sheet opens instantly inside the tap (browsers drop the gesture if we await a download first).
  useEffect(() => {
    let live = true;
    setPdf('building');
    fetch(href, { cache: 'no-store' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!live) return;
        if (b) {
          setFile(new File([b], `${docNumber}.pdf`, { type: 'application/pdf' }));
          setPdf('ready');
        } else setPdf('failed');
      })
      .catch(() => {
        if (live) setPdf('failed');
      });
    return () => {
      live = false;
    };
  }, [href, docNumber, attempt, version]);

  const first = customerName.trim().split(/\s+/)[0] || 'Customer';
  const text =
    kind === 'QUOTATION'
      ? `Dear ${first},\n\nThank you for your interest in INDFURN. Please find attached your quotation ${docNumber} for ${formatINR(total)} (GST included).\n\nAvailability is subject to stock at the time of order confirmation.\n\nWarm regards,\nINDFURN`
      : `Dear ${first},\n\nPlease find attached your proforma invoice ${docNumber} for ${formatINR(total)} (GST included).${balance != null && balance !== total ? ` Balance payable: ${formatINR(balance)}.` : ''}\n\nWarm regards,\nINDFURN`;

  async function share() {
    setNote(null);
    if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text, title: docNumber });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    window.open(whatsappLink(whatsapp, text), '_blank', 'noopener');
    setNote('WhatsApp is open. Attach the downloaded PDF.');
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Side by side on every size; each takes the room its words need. */}
      <div className="flex flex-wrap gap-2">
        <a href={href} download={`${docNumber}.pdf`} className={cn(buttonVariants({ variant: 'outline' }), 'grow gap-1.5 px-3')}>
          <Download /> Download PDF
        </a>
        <Button onClick={share} className="grow gap-1.5 px-3">
          <Send /> Share on WhatsApp
        </Button>
      </div>
      {pdf === 'building' ? (
        <p className="text-sm text-muted" role="status">
          Preparing {docLabel}…{slow ? ` ${SLOW_NOTE}` : ''}
        </p>
      ) : pdf === 'failed' ? (
        <ErrorNotice title={`Unable to prepare the ${docLabel}`} onRetry={() => setAttempt((n) => n + 1)}>
          {typeof navigator !== 'undefined' && !navigator.onLine ? 'No internet connection. Reconnect, then select Retry.' : 'The file was not received. Select Retry, or use Download PDF.'}
        </ErrorNotice>
      ) : null}
      {note ? (
        <p className="text-sm text-muted" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
