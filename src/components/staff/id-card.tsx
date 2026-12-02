'use client';

import { useEffect, useState } from 'react';
import type { StaffCard } from '@/lib/auth/employee';
import { barcodeDataUrl, buildIdCardPdf, cardQrDataUrl } from '@/lib/qr/id-card';
import { downloadBlob } from '@/lib/qr/stickers';
import type { EmployeeRow } from '@/lib/types';

export const toCard = (e: Pick<EmployeeRow, 'full_name' | 'employee_code' | 'designation' | 'organisation' | 'department' | 'doj' | 'blood_group' | 'phone' | 'emergency_phone'>): StaffCard => ({
  full_name: e.full_name,
  employee_code: e.employee_code ?? '',
  designation: e.designation,
  organisation: e.organisation,
  department: e.department,
  doj: e.doj,
  blood_group: e.blood_group,
  phone: e.phone,
  emergency_phone: e.emergency_phone,
});

/** Builds the CR80 ID-card PDF (QR + Staff ID barcode) for the given people and downloads it. */
export async function printIdCards(people: Parameters<typeof toCard>[0][], filename = `indfurn-staff-id-cards-${new Date().toISOString().slice(0, 10)}.pdf`) {
  const cards = people.filter((p) => p.employee_code).map(toCard);
  if (!cards.length) return;
  downloadBlob(await buildIdCardPdf(cards), filename);
}

/** Shows the two codes that go on this person's card: the full-details QR and the Staff ID barcode. */
export function CardPreview({ card }: { card: StaffCard }) {
  const [urls, setUrls] = useState<{ qr: string; bar: string } | null>(null);
  const key = JSON.stringify(card);

  useEffect(() => {
    let live = true;
    void Promise.all([cardQrDataUrl(card, 360), barcodeDataUrl(card.employee_code, { height: 70 })]).then(([qr, bar]) => live && setUrls({ qr, bar }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="flex flex-wrap items-center gap-5 rounded-xl border border-line bg-paper p-3">
      <figure className="flex flex-col items-center gap-1">
        {urls ? <img src={urls.qr} alt={`Full details QR for ${card.full_name}`} className="size-32 rounded-md bg-surface" /> : <div className="size-32 rounded-md bg-surface" />}
        <figcaption className="text-xs text-muted">Full details QR</figcaption>
      </figure>
      <figure className="flex min-w-0 flex-col items-center gap-1">
        {urls ? <img src={urls.bar} alt={`Staff ID barcode for ${card.employee_code}`} className="h-20 max-w-full rounded-md bg-surface" /> : <div className="h-20 w-56 max-w-full rounded-md bg-surface" />}
        <figcaption className="text-xs text-muted">Staff ID barcode ({card.employee_code})</figcaption>
      </figure>
      <p className="max-w-xs text-sm text-muted">Both only help find the account. Signing in still needs the password or Face ID / fingerprint.</p>
    </div>
  );
}
