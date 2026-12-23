'use client';

import { useEffect, useState } from 'react';
import type { StaffCard } from '@/lib/auth/employee';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import { barcodeDataUrl, buildIdCardPdf, cardLink, cardQrDataUrl, type CardPdfOptions, type PrintableStaffCard } from '@/lib/qr/id-card';
import { monogram } from '@/lib/qr/monogram';
import { downloadBlob } from '@/lib/qr/stickers';
import type { EmployeeRow } from '@/lib/types';
import { QrStylePicker } from './qr-style-picker';

export const toCard = (
  e: Pick<EmployeeRow, 'full_name' | 'employee_code' | 'designation' | 'organisation' | 'department' | 'doj' | 'blood_group' | 'phone' | 'emergency_phone' | 'id_card_token' | 'avatarUrl'> & {
    show_phone_on_card?: boolean;
    show_emergency_on_card?: boolean;
    desk_phone?: string | null;
  },
): PrintableStaffCard => ({
  full_name: e.full_name,
  employee_code: e.employee_code ?? '',
  designation: e.designation,
  organisation: e.organisation,
  department: e.department,
  doj: e.doj,
  blood_group: e.blood_group,
  phone: e.phone,
  emergency_phone: e.emergency_phone,
  card_token: e.id_card_token,
  photo_url: e.avatarUrl,
  show_phone_on_card: e.show_phone_on_card,
  show_emergency_on_card: e.show_emergency_on_card,
  desk_phone: e.desk_phone ?? null,
});

/** Builds the CR80 ID-card PDF (QR + Staff ID barcode) for the given people and downloads it. */
export async function printIdCards(
  people: Parameters<typeof toCard>[0][],
  filename = `indfurn-staff-id-cards-${new Date().toISOString().slice(0, 10)}.pdf`,
  opts?: CardPdfOptions,
) {
  const cards = people.filter((p) => p.employee_code).map(toCard);
  if (!cards.length) return;
  downloadBlob(await buildIdCardPdf(cards, opts), filename);
}

/** What goes on this person's card: portrait, verification QR and Staff ID barcode, with optional live QR style toggle. */
export function CardPreview({
  card,
  qrStyle = 'logo',
  onQrStyleChange,
}: {
  card: StaffCard;
  qrStyle?: CardQrStyle;
  onQrStyleChange?: (style: CardQrStyle) => void;
}) {
  const [urls, setUrls] = useState<{ qr: string | null; bar: string } | null>(null);
  const key = `${qrStyle}:${JSON.stringify(card)}`;

  useEffect(() => {
    let live = true;
    void Promise.all([
      cardQrDataUrl(card, qrStyle).catch(() => null),
      barcodeDataUrl(card.employee_code, { height: 70 }),
    ]).then(([qr, bar]) => live && setUrls({ qr, bar }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="flex flex-col gap-3 rounded-card bg-tint/55 p-3">
      {onQrStyleChange ? <QrStylePicker value={qrStyle} onChange={onQrStyleChange} compact /> : null}
      <div className="flex flex-wrap items-center gap-5">
        <figure className="flex flex-col items-center gap-1">
          {card.photo_url ? (
            <img src={card.photo_url} alt={`Photo of ${card.full_name}`} width={102} height={128} className="h-32 w-[6.4rem] rounded-field object-cover" />
          ) : (
            <div aria-hidden className="flex h-32 w-[6.4rem] items-center justify-center rounded-field bg-tint text-3xl font-bold text-ink-2">
              {monogram(card.full_name)}
            </div>
          )}
          <figcaption className="text-xs text-muted">{card.photo_url ? 'Photo' : 'No photo yet'}</figcaption>
        </figure>
        <figure className="flex flex-col items-center gap-1">
          {urls?.qr ? (
            <img
              src={urls.qr}
              alt={`Verification QR (${qrStyle === 'plain' ? 'no logo, larger dots' : 'with company logo'}) for ${card.full_name}`}
              className="size-44 rounded-field bg-surface"
            />
          ) : (
            <div className="flex size-44 items-center justify-center rounded-field bg-surface px-3 text-center text-xs text-muted">
              {urls ? 'Missing card token' : ''}
            </div>
          )}
          <figcaption className="text-xs text-muted">
            {urls?.qr && card.card_token ? (
              <a href={cardLink(card.card_token)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">
                Open public card
              </a>
            ) : (
              'QR code'
            )}
          </figcaption>
        </figure>
        <figure className="flex min-w-0 flex-col items-center gap-1">
          {urls ? <img src={urls.bar} alt={`Staff ID barcode for ${card.employee_code}`} className="h-20 max-w-full rounded-field bg-surface" /> : <div className="h-20 w-56 max-w-full rounded-field bg-surface" />}
          <figcaption className="text-xs text-muted">Staff ID barcode ({card.employee_code})</figcaption>
        </figure>
        <p className="max-w-xs text-sm text-muted">A phone camera opens the public card from the QR. Signing in still needs the password or Face ID / fingerprint.</p>
      </div>
    </div>
  );
}
