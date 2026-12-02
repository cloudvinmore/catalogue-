'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Download, Loader2, Printer, QrCode } from 'lucide-react';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { buildStickerPdf, downloadBlob } from '@/lib/qr/stickers';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';

type VariantChoice = { id: string; variant_sku: string; color_name: string; color_hex: string | null };

/**
 * Inline scannable QR preview on `/admin/products/[id]` (and immediately after creating a product).
 * Encodes `<APP_URL>/p/<SKU>` with 1-tap PNG download and 1-tap 50×50 mm thermal label PDF export.
 */
export function ProductQrCard({
  productName,
  skuCode,
  brand,
  subBrand,
  piecesPerSet,
  variants,
  appUrl,
  justCreated = false,
}: {
  productName: string;
  skuCode: string;
  brand: Brand;
  subBrand: string | null;
  piecesPerSet: number;
  variants: VariantChoice[];
  appUrl: string;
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
  const qrUrl = `${appUrl.replace(/\/+$/, '')}/p/${encodeURIComponent(activeSku.toUpperCase())}`;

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
      setError(e instanceof Error ? e.message : 'Could not download PNG.');
    } finally {
      setBusy(null);
    }
  }

  async function printLabel() {
    setError(null);
    setBusy('pdf');
    try {
      const lines = [
        `${formatBrandLabel(brand)}${subBrand ? ` · ${subBrand}` : ''}`,
        productName,
        activeVariant ? `Colour: ${activeVariant.color_name}` : '',
        piecesPerSet > 1 ? `Set of ${piecesPerSet} pcs` : '',
      ];
      const blob = await buildStickerPdf([{ qr: qrUrl, title: activeSku, lines }], 'T50x50');
      downloadBlob(blob, `indfurn-label-${activeSku.toLowerCase()}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create label PDF.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {justCreated ? (
        <Alert tone="ok" className="flex items-center gap-2">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>Product saved. Its QR code is ready to scan, download, or print below.</span>
        </Alert>
      ) : null}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <QrCode className="size-4" /> Product QR label
          </CardTitle>
          <Link href="/admin/qr-studio" className="text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline">
            Bulk sheets in QR studio
          </Link>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex size-36 shrink-0 items-center justify-center self-center rounded-2xl border border-line bg-surface p-2 sm:self-start">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={`QR code for ${activeSku}`} className="size-full object-contain" />
            ) : (
              <Loader2 className="size-5 animate-spin text-muted" />
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div>
              <p className="tabular-nums tracking-[0.03em] text-sm font-semibold">{activeSku}</p>
              <p className="mt-0.5 truncate text-xs text-muted" title={qrUrl}>
                {qrUrl}
              </p>
            </div>

            {variants.length > 0 ? (
              <div className="max-w-sm">
                <label htmlFor="qr-sku-select" className="mb-1 block text-xs text-muted">
                  QR target SKU
                </label>
                <Select id="qr-sku-select" value={activeSku} onChange={(e) => setSelectedSku(e.target.value)} className="h-9 text-sm">
                  <option value={skuCode}>Product SKU — {skuCode}</option>
                  {variants.map((v) => (
                    <option key={v.id} value={v.variant_sku}>
                      {v.color_name} — {v.variant_sku}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void downloadPng()} disabled={busy !== null}>
                {busy === 'png' ? <Loader2 className="animate-spin" /> : <Download />} Download PNG
              </Button>
              <Button type="button" size="sm" onClick={() => void printLabel()} disabled={busy !== null}>
                {busy === 'pdf' ? <Loader2 className="animate-spin" /> : <Printer />} Print Label
              </Button>
            </div>

            {error ? <p className="text-xs text-danger">{error}</p> : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
