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

  const first = customerName.split(' ')[0] || 'there';
  const text =
    kind === 'QUOTATION'
      ? `Hello ${first}, thank you for visiting INDFURN. Your quotation ${docNumber} for ${formatINR(total)} (GST included) is attached. Subject to stock availability at the time of order confirmation.`
      : `Hello ${first}, your INDFURN proforma invoice ${docNumber} for ${formatINR(total)} (GST included) is attached.${balance != null && balance !== total ? ` Balance payable: ${formatINR(balance)}.` : ''}`;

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
    setNote('WhatsApp opened with the message. Attach the downloaded PDF.');
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2.5">
        <a href={href} download={`${docNumber}.pdf`} className={cn(buttonVariants({ variant: 'outline' }))}>
          <Download /> Download PDF
        </a>
        <Button onClick={share}>
          <Send /> Share on WhatsApp
        </Button>
      </div>
      {pdf === 'building' ? (
        <p className="text-sm text-muted" role="status">
          Building {docLabel}…{slow ? ` ${SLOW_NOTE}` : ''}
        </p>
      ) : pdf === 'failed' ? (
        <ErrorNotice title={`The ${docLabel} could not be built`} onRetry={() => setAttempt((n) => n + 1)}>
          {typeof navigator !== 'undefined' && !navigator.onLine ? 'The connection dropped. Reconnect, then tap Retry.' : 'The server did not send the file. Tap Retry; Download PDF also tries again.'}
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
