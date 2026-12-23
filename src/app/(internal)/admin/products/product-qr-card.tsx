'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { ChevronDown, CircleCheck, Download, Loader2, QrCode } from 'lucide-react';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { productLabelSticker, productQrLink } from '@/lib/qr/product-labels';
import { buildStickerPdf, downloadBlob } from '@/lib/qr/stickers';
import type { Brand } from '@/lib/types';

type VariantChoice = { id: string; variant_sku: string; color_name: string; color_hex: string | null };

/**
 * Inline scannable QR preview on `/admin/products/[id]` (and immediately after creating a product).
 * Encodes `<QR base URL>/p/<SKU>` with 1-tap PNG download and 1-tap 50×50 mm thermal label PDF export.
 */
export function ProductQrCard({
  productName,
  skuCode,
  brand,
  subBrand,
  piecesPerSet,
  variants,
  justCreated = false,
}: {
  productName: string;
  skuCode: string;
  brand: Brand;
  subBrand: string | null;
  piecesPerSet: number;
  variants: VariantChoice[];
  justCreated?: boolean;
}) {
  const [selectedSku, setSelectedSku] = useState(skuCode);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<'png' | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedSku((prev) => (prev === skuCode || variants.some((v) => v.variant_sku === prev) ? prev : skuCode));
  }, [skuCode, variants]);

  const activeVariant = useMemo(() => variants.find((v) => v.variant_sku === selectedSku) ?? null, [variants, selectedSku]);
  const activeSku = activeVariant?.variant_sku ?? skuCode;
  const qrUrl = productQrLink(activeSku);

  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((QRCode) => QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'M', margin: 2, width: 320 }))
      .then((url) => {
        if (live) setQrDataUrl(url);
      })
      .catch(() => {
        if (live) setQrDataUrl(null);
      });
    return () => {
      live = false;
    };
  }, [qrUrl]);

  async function downloadPng() {
    setError(null);
    setBusy('png');
    try {
      const QRCode = await import('qrcode');
      const dataUrl = await QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'M', margin: 2, width: 600 });
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      downloadBlob(blob, `indfurn-qr-${activeSku.toLowerCase()}.png`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to download the PNG.');
    } finally {
      setBusy(null);
    }
  }

  async function printLabel() {
    setError(null);
    setBusy('pdf');
    try {
      const sticker = productLabelSticker({ sku: activeSku, name: productName, brand, subBrand, color: activeVariant?.color_name, piecesPerSet });
      const blob = await buildStickerPdf([sticker], 'T50x50');
      downloadBlob(blob, `indfurn-label-${activeSku.toLowerCase()}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create the label PDF.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {justCreated ? (
        <Alert tone="ok" className="flex items-center gap-2">
          <CircleCheck className="size-4 shrink-0" />
          <span>Product saved. Its QR label is ready below.</span>
        </Alert>
      ) : null}

      <details open={justCreated || undefined} className="group rounded-panel border border-line bg-surface">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 md:px-6 [&::-webkit-details-marker]:hidden">
          <QrCode className="size-5 shrink-0 text-ink-2" aria-hidden />
          <span className="flex-1 text-[15px] font-semibold">QR label</span>
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="flex flex-col gap-4 border-t border-line p-4 sm:flex-row sm:items-start md:px-6">
          <div className="flex size-32 shrink-0 items-center justify-center self-center rounded-card border border-line bg-surface p-2 sm:self-start">
            {qrDataUrl ? <img src={qrDataUrl} alt={`QR code for ${activeSku}`} className="size-full object-contain" /> : <Loader2 className="size-5 animate-spin text-muted" aria-label="Loading" />}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {variants.length > 0 ? (
              <Field label="Label for" htmlFor="qr-sku-select">
                <Select id="qr-sku-select" value={activeSku} onChange={(e) => setSelectedSku(e.target.value)}>
                  <option value={skuCode}>The product, {skuCode}</option>
                  {variants.map((v) => (
                    <option key={v.id} value={v.variant_sku}>
                      {v.color_name}, {v.variant_sku}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void printLabel()} disabled={busy !== null}>
                {busy === 'pdf' ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />} Label PDF
              </Button>
              <Button variant="outline" onClick={() => void downloadPng()} disabled={busy !== null}>
                {busy === 'png' ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />} Picture
              </Button>
            </div>
            <Link href="/admin/qr-studio" className="inline-flex min-h-11 items-center self-start text-sm font-medium text-primary underline underline-offset-4">
              Print many labels
            </Link>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}
