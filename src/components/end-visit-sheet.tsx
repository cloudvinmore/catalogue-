'use client';

import { useCallback, useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarPlus, IdCard, Loader2, MessageCircle } from 'lucide-react';
import { endCustomerSessionWithFollowup, getActiveWhatsapp, getMyCardLink } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { useShortlist } from '@/components/shortlist';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import { addDaysIst, todayIstDate } from '@/lib/followups-shared';
import { canShareFile, fetchLookbookPdf, type LookbookPdf } from '@/lib/lookbook-client';
import { lookbookMessage, whatsappLookbookHref } from '@/lib/lookbook-shared';
import { downloadBlob } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';

type Preset = '1' | '2' | '3' | '7' | 'custom';

/**
 * Confirmation sheet shown when ending a customer visit: schedule a 1-tap follow-up right as the customer leaves,
 * or close without a reminder in one tap. With pieces on the shortlist, closing also saves them to the visit's interest,
 * the follow-up starts at 2 days, and their lookbook can be sent on WhatsApp first.
 */
export function EndVisitSheet({
  open,
  onClose,
  customerName,
}: {
  open: boolean;
  onClose: () => void;
  customerName?: string | null;
}) {
  const router = useRouter();
  const shortlist = useShortlist();
  const productIds = shortlist?.items.map((i) => i.id) ?? [];
  const count = productIds.length;
  const [preset, setPreset] = useState<Preset>('1');
  const [customDate, setCustomDate] = useState(() => addDaysIst(1));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const formId = useId();

  // Each time the sheet opens: the default date follows whether there is anything to follow up on.
  useEffect(() => {
    if (open) setPreset(count > 0 ? '2' : '1');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only on opening, never over a choice made in the sheet

  const dueDate = preset === 'custom' ? customDate : addDaysIst(Number(preset));

  function endWithFollowup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => endCustomerSessionWithFollowup({ dueDate, note }, productIds));
      if (!res.ok) return setError(res.error);
      shortlist?.clear();
      setNote('');
      onClose();
      showFlash('Follow-up scheduled & session closed');
      router.refresh();
    });
  }

  function endOnly() {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => endCustomerSessionWithFollowup(undefined, productIds));
      if (!res.ok) return setError(res.error);
      shortlist?.clear();
      setNote('');
      onClose();
      router.refresh();
    });
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      focusSelector={null}
      busy={pending}
      title="Close session"
      note={
        count > 0
          ? `${count} shortlisted ${count === 1 ? 'piece is' : 'pieces are'} saved to ${customerName || 'this visit'} when you close.`
          : customerName
            ? `Optionally schedule a follow-up for ${customerName} before closing.`
            : 'Optionally schedule a follow-up reminder before closing this visit.'
      }
      footer={
        <div className="flex flex-col gap-2">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <DialogActions className="sm:flex-col-reverse sm:[&>*]:w-full">
            <Button type="button" variant="outline" onClick={endOnly} disabled={pending} className="hover:border-danger hover:text-danger">
              Close without follow-up
            </Button>
            <Button type="submit" form={formId} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />}
              Schedule follow-up &amp; close
            </Button>
          </DialogActions>
        </div>
      }
    >
      {open && count > 0 ? <SendLookbook productIds={productIds} customerName={customerName ?? null} /> : null}
      <form id={formId} onSubmit={endWithFollowup} className="flex flex-col gap-3.5">
        <div>
          <p className="micro mb-2 text-muted">Follow-up date</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Follow-up date">
            {(
              [
                { key: '1', label: 'Tomorrow' },
                ...(count > 0 ? [{ key: '2', label: 'In 2 days' } as const] : []),
                { key: '3', label: 'In 3 days' },
                { key: '7', label: 'In 7 days' },
                { key: 'custom', label: 'Custom date' },
              ] as const
            ).map((o) => (
              <button
                key={o.key}
                type="button"
                role="radio"
                aria-checked={preset === o.key}
                onClick={() => {
                  setPreset(o.key);
                  setError(null);
                }}
                className={cn(
                  'press-sm inline-flex h-10 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors',
                  preset === o.key
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-line bg-paper text-ink-2 hover:border-line-strong hover:text-ink',
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {preset === 'custom' ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="end-visit-followup-date" className="micro text-muted">
              Due date
            </label>
            <Input
              id="end-visit-followup-date"
              type="date"
              value={customDate}
              min={todayIstDate()}
              onChange={(e) => setCustomDate(e.target.value)}
              required
            />
          </div>
        ) : null}

        <Input
          type="text"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional note (e.g. Call with fabric quote)"
          aria-label="Follow-up note"
        />
      </form>
    </FloatingDialog>
  );
}

/**
 * The shortlist as a lookbook on WhatsApp, in one tap. The PDF is built as the sheet opens, because a phone only opens its
 * share sheet straight from a tap. The message (with the salesperson's "Save my contact" card link) goes along as the
 * caption; iOS drops text shared with a file, so after a share "Send my card" opens the customer's chat with it.
 * Where files cannot be shared (desktop), the PDF downloads and the customer's chat opens with the message.
 */
function SendLookbook({ productIds, customerName }: { productIds: string[]; customerName: string | null }) {
  const [pdf, setPdf] = useState<LookbookPdf | null>(null);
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
    fetchLookbookPdf({ productIds: ids.split(','), customerName: customerName?.slice(0, 100) || undefined })
      .then(setPdf)
      .catch((e: unknown) => setFailed(e instanceof Error && navigator.onLine ? e.message : 'You appear offline. The lookbook was not built.'));
  }, [ids, customerName]);

  useEffect(() => {
    build();
    void getActiveWhatsapp().then((res) => {
      if (res.ok) setPhone(res.data.phone);
    });
    // The owner, and anyone else without a public card, simply gets no card line.
    void getMyCardLink()
      .then((res) => setCardUrl(res.ok ? res.data.url : null))
      .catch(() => setCardUrl(null));
  }, [build]);

  const chatHref = () => whatsappLookbookHref({ phone, customerName, count, cardUrl });

  async function send() {
    if (!pdf) return;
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

  if (failed) {
    return (
      <div className="flex flex-col gap-2">
        <Alert tone="error">{failed}</Alert>
        <Button type="button" variant="outline" onClick={build}>
          Try the lookbook again
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Button type="button" variant="outline" onClick={() => void send()} disabled={!pdf}>
        {pdf ? <MessageCircle className="text-ok" aria-hidden /> : <Loader2 className="animate-spin" aria-hidden />}
        {pdf ? 'WhatsApp lookbook' : 'Preparing lookbook…'}
      </Button>
      {shared && cardUrl ? (
        <a
          href={chatHref()}
          target="_blank"
          rel="noopener noreferrer"
          className="fade-in press-sm mx-auto inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-ink-2 transition-colors hover:bg-tint/60 hover:text-ink"
        >
          <IdCard className="size-4 text-muted" aria-hidden />
          Send my card
        </a>
      ) : null}
    </div>
  );
}
