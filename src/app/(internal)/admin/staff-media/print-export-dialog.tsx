'use client';

import { useEffect, useMemo, useState } from 'react';
import { Download, FileArchive, FileText, Loader2, ShieldCheck, TriangleAlert } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { QrStylePicker } from '@/components/staff/qr-style-picker';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { TRAY } from '@/components/ui/pill-styles';
import { entityOf } from '@/lib/entities';
import { getPermanentCardOrigin } from '@/lib/qr/base-url';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import {
  buildIdCardPdf,
  checkVinmoreEmblem,
  type CardPdfLayout,
  type EmergencyPrintPolicy,
  type PrintableStaffCard,
} from '@/lib/qr/id-card';
import { buildDesignerPrintPack } from '@/lib/qr/print-pack';
import { downloadBlob } from '@/lib/qr/stickers';
import type { CardPrintPerson } from '@/lib/staff-cards-shared';
import { cn } from '@/lib/utils';
import { logCardPrintExport } from './actions';

type ExportMode = 'pdf' | 'pack';

function toPrintable(p: CardPrintPerson): PrintableStaffCard {
  return {
    full_name: p.full_name,
    employee_code: p.employee_code,
    designation: p.designation,
    organisation: p.organisation,
    department: p.department,
    doj: p.sensitive_allowed ? p.doj : null,
    blood_group: p.sensitive_allowed ? p.blood_group : null,
    // Hidden personal numbers NEVER enter exports.
    phone: p.show_phone_on_card ? p.work_phone : null,
    emergency_phone: p.sensitive_allowed ? p.emergency_phone : null,
    card_token: p.id_card_token,
    photo_url: p.avatarUrl,
    show_phone_on_card: p.show_phone_on_card,
    show_emergency_on_card: p.show_emergency_on_card,
    desk_phone: p.desk_phone,
  };
}

export function PrintExportDialog({
  open,
  people,
  onClose,
  onDone,
}: {
  open: boolean;
  people: CardPrintPerson[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [mode, setMode] = useState<ExportMode>('pdf');
  const [qrStyle, setQrStyle] = useState<CardQrStyle>('logo');
  const [pdfLayout, setPdfLayout] = useState<CardPdfLayout>('horizontal_duplex');
  const [bleedMm, setBleedMm] = useState<0 | 3>(3);
  const [emergencyPolicy, setEmergencyPolicy] = useState<EmergencyPrintPolicy>('opted_in');
  const [includeDoj, setIncludeDoj] = useState(true);

  // Designer pack options (approved defaults: CSV always + QR SVG + QR PNG 2048 + Photos checked; barcodes & XLSX optional)
  const [includeQrSvg, setIncludeQrSvg] = useState(true);
  const [includeQrPng, setIncludeQrPng] = useState(true);
  const [includePhotos, setIncludePhotos] = useState(true);
  const [includeBarcodes, setIncludeBarcodes] = useState(false);
  const [includeXlsx, setIncludeXlsx] = useState(false);

  const [allowDraftOrigin, setAllowDraftOrigin] = useState(false);
  const [vinmoreMissingEmblem, setVinmoreMissingEmblem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const originStatus = useMemo(() => getPermanentCardOrigin(), []);
  const sensitiveAllowed = people.some((p) => p.sensitive_allowed);
  const hasVinmore = useMemo(() => people.some((p) => entityOf(p).value === 'Vinmore'), [people]);
  const missingPhotos = useMemo(() => people.filter((p) => !p.avatarUrl).length, [people]);
  const missingTokens = useMemo(() => people.filter((p) => !/^[0-9a-f]{48}$/i.test(p.id_card_token)).length, [people]);

  useEffect(() => {
    if (!open || !hasVinmore || qrStyle !== 'logo') {
      setVinmoreMissingEmblem(false);
      return;
    }
    void checkVinmoreEmblem().then((ok) => setVinmoreMissingEmblem(!ok));
  }, [open, hasVinmore, qrStyle]);

  const effectiveEmergency: EmergencyPrintPolicy = sensitiveAllowed ? emergencyPolicy : 'hide';
  const effectiveDoj = sensitiveAllowed ? includeDoj : false;
  const blockedByOrigin = !originStatus.isProductionSafe && !allowDraftOrigin;
  const blockedByToken = missingTokens > 0;
  const canExport = people.length > 0 && !busy && !blockedByOrigin && !blockedByToken;

  async function runExport() {
    if (!canExport) return;
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      const codes = people.map((p) => p.employee_code);
      if (mode === 'pdf') {
        setProgress(`Generating ${people.length} card${people.length === 1 ? '' : 's'}…`);
        const blob = await buildIdCardPdf(people.map(toPrintable), {
          layout: pdfLayout,
          bleedMm,
          qrStyle,
          emergencyPolicy: effectiveEmergency,
          includeDoj: effectiveDoj,
          allowUnsafeOrigin: allowDraftOrigin,
        });
        const date = new Date().toISOString().slice(0, 10);
        const suffix = pdfLayout === 'vertical_duplex' ? 'Vertical' : pdfLayout === 'horizontal_duplex' ? 'Horizontal_Duplex' : 'Horizontal_Front';
        downloadBlob(blob, `INDFURN_Staff_PVC_Cards_${suffix}_${qrStyle}_${date}.pdf`);
        const includedSensitive = sensitiveAllowed && (effectiveDoj || effectiveEmergency !== 'hide');
        void logCardPrintExport({
          exportKind: 'BULK_PDF',
          layout: `${pdfLayout}${bleedMm ? '_bleed3mm' : ''}_qr_${qrStyle}`,
          employeeCodes: codes,
          includedSensitive,
        });
        onDone(`Downloaded PVC PDF (${people.length} ${people.length === 1 ? 'card' : 'cards'})`);
      } else {
        const result = await buildDesignerPrintPack(people, {
          qrStyle,
          includeQrSvg,
          includeQrPng,
          includePhotos,
          includeBarcodes,
          includeXlsx,
          includeDoj: effectiveDoj,
          emergencyPolicy: effectiveEmergency,
          allowUnsafeOrigin: allowDraftOrigin,
          onProgress: (done, total, name) => setProgress(`Preparing ${done}/${total}: ${name}`),
        });
        downloadBlob(result.blob, result.filename);
        void logCardPrintExport({
          exportKind: 'DESIGNER_PACK',
          layout: [
            includeQrSvg ? 'svg' : '',
            includeQrPng ? 'png' : '',
            includePhotos ? 'photos' : '',
            includeBarcodes ? 'barcode' : '',
            includeXlsx ? 'xlsx' : '',
            `qr_${qrStyle}`,
          ]
            .filter(Boolean)
            .join('+'),
          employeeCodes: codes,
          includedSensitive: result.includedSensitive,
        });
        onDone(`Downloaded Designer Pack (${result.count} ${result.count === 1 ? 'card' : 'cards'})`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to generate print export.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      size="lg"
      busy={busy}
      focusSelector={null}
      title="Export staff PVC ID cards"
      note={`${people.length} selected · Zero prices, zero owner or dealer accounts`}
      footer={
        <div className="flex flex-col gap-2">
          {error ? <Alert tone="error">{error}</Alert> : null}
          {progress ? <p className="text-xs font-medium text-muted">{progress}</p> : null}
          <DialogActions>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!canExport} onClick={runExport}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
              {mode === 'pdf' ? 'Download PVC PDF' : 'Download Designer .zip'}
            </Button>
          </DialogActions>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Origin lock indicator */}
        <div
          className={cn(
            'flex items-start gap-2.5 rounded-card border p-3 text-xs',
            originStatus.isProductionSafe ? 'border-ok/25 bg-ok/[0.05]' : 'border-danger/35 bg-danger/[0.06]',
          )}
        >
          {originStatus.isProductionSafe ? (
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
          ) : (
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">
              QR link: <span className="font-mono">{originStatus.origin.toUpperCase()}/I/&lt;48-HEX-TOKEN&gt;</span>
            </p>
            <p className="mt-0.5 text-ink-2">
              {originStatus.isProductionSafe
                ? 'Production HTTPS origin verified. Name and Staff ID never appear inside the QR URL.'
                : `${originStatus.reason ?? 'Not a permanent production HTTPS domain.'} Final PVC cards must be exported from your live production domain.`}
            </p>
            {!originStatus.isProductionSafe ? (
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 font-semibold text-danger">
                <input
                  type="checkbox"
                  checked={allowDraftOrigin}
                  onChange={(e) => setAllowDraftOrigin(e.target.checked)}
                  className="size-4 accent-danger"
                />
                Export as non-print test draft ONLY (do NOT send to PVC printer)
              </label>
            ) : null}
          </div>
        </div>

        {/* Warnings */}
        {vinmoreMissingEmblem ? (
          <Alert tone="info" className="border-gold/45 bg-gold/[0.1] text-xs text-ink">
            <strong>Vinmore QR emblem missing:</strong> <code>public/icons/qr-emblem-vinmore.png</code> has not been added yet. Vinmore QR codes will export with a <strong>clean emblem-free white center</strong> (never the INDFURN logo).
          </Alert>
        ) : null}
        {missingPhotos > 0 ? (
          <Alert tone="info" className="border-gold/45 bg-gold/[0.1] text-xs text-ink">
            {missingPhotos} selected {missingPhotos === 1 ? 'person has' : 'people have'} no photo yet. PDF cards will use initials; Designer Pack will skip their photo file.
          </Alert>
        ) : null}
        {missingTokens > 0 ? (
          <Alert tone="error" className="text-xs">
            {missingTokens} selected {missingTokens === 1 ? 'person is' : 'people are'} missing a permanent 48-character card token. Export blocked to prevent printing a non-permanent QR.
          </Alert>
        ) : null}

        {/* QR style (applies to BOTH Bulk PVC PDF & Designer Pack .zip) */}
        <QrStylePicker value={qrStyle} onChange={setQrStyle} disabled={busy} />

        {/* Mode switch */}
        <div role="tablist" aria-label="Export format" className={cn('inline-flex self-start', TRAY)}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pdf'}
            onClick={() => setMode('pdf')}
            className={cn(
              'press hit-44 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap',
              mode === 'pdf' ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink',
            )}
          >
            <FileText className="size-4" aria-hidden /> Bulk PVC PDF
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pack'}
            onClick={() => setMode('pack')}
            className={cn(
              'press hit-44 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap',
              mode === 'pack' ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink',
            )}
          >
            <FileArchive className="size-4" aria-hidden /> Designer Pack (.zip)
          </button>
        </div>

        {mode === 'pdf' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="CR80 card layout">
              <Select value={pdfLayout} onChange={(e) => setPdfLayout(e.target.value as CardPdfLayout)}>
                <option value="horizontal_duplex">Horizontal Front &amp; Back (85.6 × 54 mm)</option>
                <option value="vertical_duplex">Vertical Front &amp; Back (54 × 85.6 mm)</option>
                <option value="horizontal_front">Horizontal Front Only (85.6 × 54 mm)</option>
              </Select>
            </Field>
            <Field label="Bleed & crop marks">
              <Select value={String(bleedMm)} onChange={(e) => setBleedMm(e.target.value === '3' ? 3 : 0)}>
                <option value="3">3 mm bleed + corner crop marks (recommended)</option>
                <option value="0">Exact trim size (no bleed)</option>
              </Select>
            </Field>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 rounded-card border border-line bg-tint/40 p-3.5 text-sm">
            <p className="text-xs font-semibold text-ink-2">Included in CorelDRAW / Photoshop / Illustrator .zip</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="inline-flex min-h-9 items-center gap-2 text-ink">
                <input type="checkbox" checked disabled className="size-4 accent-primary" />
                <span>manifest.csv (UTF-8 BOM, always)</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" checked={includeQrSvg} onChange={(e) => setIncludeQrSvg(e.target.checked)} className="size-4 accent-primary" />
                <span>qr_svg/ (vector + embedded emblem)</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" checked={includeQrPng} onChange={(e) => setIncludeQrPng(e.target.checked)} className="size-4 accent-primary" />
                <span>qr_png_2048/ (2048×2048 px PNG)</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} className="size-4 accent-primary" />
                <span>photos/ (600×750 4:5 JPEG)</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" checked={includeBarcodes} onChange={(e) => setIncludeBarcodes(e.target.checked)} className="size-4 accent-primary" />
                <span>barcodes_svg/ (optional — tied to Staff ID)</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-ink">
                <input type="checkbox" checked={includeXlsx} onChange={(e) => setIncludeXlsx(e.target.checked)} className="size-4 accent-primary" />
                <span>manifest.xlsx (optional Excel sheet)</span>
              </label>
            </div>
            <p className="text-xs text-muted">
              Files are named <code>&lt;StaffID&gt;_&lt;SafeFullName&gt;_QR.svg</code>. Staff ID and Name appear ONLY in filenames and manifest columns — never inside the QR URL.
            </p>
          </div>
        )}

        {/* Privacy & emergency controls */}
        <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3.5">
          <p className="text-xs font-semibold text-ink-2">Privacy &amp; card-back details</p>
          {sensitiveAllowed ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Emergency info (Blood group & emergency phone)">
                <Select value={emergencyPolicy} onChange={(e) => setEmergencyPolicy(e.target.value as EmergencyPrintPolicy)}>
                  <option value="opted_in">Only where opted in (show_emergency_on_card)</option>
                  <option value="all">Print for all selected staff</option>
                  <option value="hide">Do not print emergency info</option>
                </Select>
              </Field>
              <label className="flex min-h-11 cursor-pointer items-end gap-2 pb-1 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={includeDoj}
                  onChange={(e) => setIncludeDoj(e.target.checked)}
                  className="mb-0.5 size-4 accent-primary"
                />
                <span>Include Date of Joining (DOJ)</span>
              </label>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-muted">
              DOJ, blood group, and emergency phone are currently <strong>Owner-only</strong>. The owner can enable audited Digital Marketing print exports in Settings &rarr; Company &amp; rules.
            </p>
          )}
          <p className="text-xs text-muted">
            Personal mobile numbers are exported <strong>only</strong> when “Show work phone on public ID card” is switched on. Every bulk export is recorded in Admin &rarr; Permanent ID cards &rarr; Export log.
          </p>
        </div>
      </div>
    </FloatingDialog>
  );
}
