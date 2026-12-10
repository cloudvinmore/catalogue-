'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { whatsappLink } from '@/lib/money';
import { DEFAULT_EXPO_EVENT, expoWhatsappMessage } from '@/lib/qr/payload';
import { cn } from '@/lib/utils';
import { requiredMobile } from '@/lib/validation/customer';

/*
 * The visitor's "scan to enquire" QR on kiosk product slides. It opens WhatsApp on the visitor's own phone with the model
 * already written; nothing about it is stored on the server. Number and event name live on this device only.
 */

const STORAGE_KEY = 'indfurn_kiosk_visitor_qr';
const EVENT_MAX = 60;

export type VisitorQr = { on: boolean; phone: string; event: string };

const OFF: VisitorQr = { on: false, phone: '', event: DEFAULT_EXPO_EVENT };

function read(): VisitorQr {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<VisitorQr> | null;
    if (!saved) return OFF;
    const phone = requiredMobile.safeParse(typeof saved.phone === 'string' ? saved.phone : '');
    const event = typeof saved.event === 'string' ? saved.event.trim().slice(0, EVENT_MAX) : '';
    return { on: saved.on === true && phone.success, phone: phone.success ? phone.data : '', event: event || DEFAULT_EXPO_EVENT };
  } catch {
    return OFF; // storage blocked or not ours: stays off
  }
}

/** Off until someone on this device enters a number. */
export function useVisitorQr(): [VisitorQr, (next: VisitorQr) => void] {
  const [value, setValue] = useState<VisitorQr>(OFF);
  useEffect(() => setValue(read()), []);
  const save = useCallback((next: VisitorQr) => {
    setValue(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: kept until the page closes */
    }
  }, []);
  return [value, save];
}

export const formatKioskMobile = (phone: string) => `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;

/** The QR as one SVG path, drawn at once (no flash between slides) with its 4-module quiet zone on `surface`. */
function QrSvg({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) if (modules.get(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
    return { path: d, size: modules.size };
  }, [text]);

  return (
    <svg
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="size-[168px] shrink-0 rounded-field bg-surface text-ink xl:size-[192px]"
    >
      <path d={path} fill="currentColor" />
    </svg>
  );
}

export function VisitorQrCard({ qr, name, sku, className }: { qr: VisitorQr; name: string; sku: string; className?: string }) {
  return (
    <div className={cn('glass flex flex-col items-center gap-2 rounded-card border border-line p-2 shadow-float lg:flex-row lg:gap-4 lg:pr-5', className)}>
      <QrSvg text={whatsappLink(qr.phone, expoWhatsappMessage(name, sku, qr.event))} label={`QR code to ask about ${name} on WhatsApp`} />
      <p className="max-w-[168px] text-center text-sm leading-snug font-semibold text-balance text-ink lg:max-w-[9rem] lg:text-left lg:text-base">
        Scan to enquire on WhatsApp
      </p>
    </div>
  );
}

export function VisitorQrSettings({ value, onSave, onClose }: { value: VisitorQr; onSave: (next: VisitorQr) => void; onClose: () => void }) {
  const [phone, setPhone] = useState(value.phone);
  const [event, setEvent] = useState(value.event);
  const [error, setError] = useState<string>();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = requiredMobile.safeParse(phone);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Enter a 10-digit Indian mobile');
    onSave({ on: true, phone: parsed.data, event: event.trim() || DEFAULT_EXPO_EVENT });
    onClose();
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Visitor QR settings"
      noValidate
      className="flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-float select-text"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">Visitor WhatsApp QR</h2>
        <button type="button" aria-label="Close" onClick={onClose} className="press-sm hit-44 -mr-1 flex size-8 items-center justify-center rounded-full text-ink-2 hover:bg-tint">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <Field label="WhatsApp number" error={error}>
        <Input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          placeholder="10-digit mobile"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(undefined);
          }}
        />
      </Field>
      <Field label="Seen at" hint="Goes into the visitor's message.">
        <Input autoComplete="off" maxLength={EVENT_MAX} value={event} onChange={(e) => setEvent(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Show QR</Button>
        {value.on ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onSave({ ...value, on: false });
              onClose();
            }}
          >
            Turn off
          </Button>
        ) : null}
      </div>
    </form>
  );
}
