'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Check, CheckCircle2, Loader2, Package, QrCode, RotateCcw, ShieldCheck, Truck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Textarea } from '@/components/ui/form';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { QrScanner } from '@/components/qr-scanner';
import { showFlash } from '@/components/flash';
import {
  DESPATCH_STATUS_LABEL,
  normalizeVehicleNumber,
  parseGatePassQr,
  type DespatchPass,
  type GateDirection,
  type GateVehicleLogEntry,
} from '@/lib/despatch-shared';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { confirmGateExitAction, lookupGatePassAction, saveGateVehicleLogAction } from './actions';

type Tab = 'vehicle' | 'scan';

type UploadedPhoto = {
  path: string;
  preview: string;
  kb: number;
};

const fmtIstTime = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(iso))
    : '';

function PlateCameraField({
  userId,
  photo,
  onUploaded,
  onClear,
  onError,
  label = 'Number plate camera photo',
}: {
  userId: string;
  photo: UploadedPhoto | null;
  onUploaded: (p: UploadedPhoto) => void;
  onClear: () => void;
  onError: (msg: string | null) => void;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'compress' | 'upload' | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setBusy('compress');
    onError(null);
    try {
      const blob = await compressToWebp(file, { maxDimension: 1200, targetMB: 0.14 });
      setBusy('upload');
      const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/png' ? 'png' : 'webp';
      const contentType = ext === 'jpg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'image/webp';
      const path = `${userId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await getBrowserClient().storage.from('gate-photos').upload(path, blob, { contentType, upsert: false });
      if (error) throw error;
      if (photo?.preview) URL.revokeObjectURL(photo.preview);
      onUploaded({ path, preview: URL.createObjectURL(blob), kb: Math.max(1, Math.round(blob.size / 1024)) });
    } catch {
      onError(navigator.onLine ? 'Could not upload the number plate photo. Try capturing again.' : 'Offline: reconnect and take the number plate photo again.');
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] font-semibold text-ink-2">{label}</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => void onPick(e.target.files?.[0])}
      />
      {photo ? (
        <div className="overflow-hidden rounded-panel border border-line bg-tint/40">
          <img src={photo.preview} alt="Captured vehicle number plate" className="max-h-56 w-full object-cover" />
          <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted">
            <span className="font-medium text-ok tabular-nums">Captured ({photo.kb} KB WebP)</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => inputRef.current?.click()}
                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface px-3 font-semibold text-ink hover:border-primary"
              >
                <RotateCcw className="size-3.5" aria-hidden /> Retake
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  if (photo.preview) URL.revokeObjectURL(photo.preview);
                  onClear();
                }}
                aria-label="Remove photo"
                className="inline-flex size-9 items-center justify-center rounded-full border border-line bg-surface text-muted hover:text-danger"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => inputRef.current?.click()}
          className="press flex min-h-14 w-full items-center justify-center gap-2.5 rounded-card border-2 border-dashed border-line-strong bg-tint/40 px-4 py-4 text-sm font-semibold text-ink transition-colors hover:border-primary hover:bg-tint"
        >
          {busy ? (
            <>
              <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
              <span>{busy === 'compress' ? 'Compressing plate photo…' : 'Uploading plate photo…'}</span>
            </>
          ) : (
            <>
              <Camera className="size-5 text-primary" aria-hidden />
              <span>Tap Camera to Capture Number Plate</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function GateView({
  userId,
  initialLogs,
}: {
  userId: string;
  initialLogs: GateVehicleLogEntry[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('vehicle');

  // Tab 1: Vehicle IN / OUT Log
  const [direction, setDirection] = useState<GateDirection>('IN');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [notes, setNotes] = useState('');
  const [logPhoto, setLogPhoto] = useState<UploadedPhoto | null>(null);
  const [logErr, setLogErr] = useState<string | null>(null);
  const [savingLog, startSaveLog] = useTransition();

  // Tab 2: Scan Despatch QR
  const [scannerKey, setScannerKey] = useState(0);
  const [rejectedQr, setRejectedQr] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [scanErr, setScanErr] = useState<string | null>(null);
  const [scannedPass, setScannedPass] = useState<DespatchPass | null>(null);
  const [exitVehicle, setExitVehicle] = useState('');
  const [exitPhoto, setExitPhoto] = useState<UploadedPhoto | null>(null);
  const [exitNotes, setExitNotes] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [confirmingExit, startConfirmExit] = useTransition();

  // Photo modal
  const [previewLog, setPreviewLog] = useState<{ url: string; caption: string } | null>(null);

  const submitVehicleLog = (e: React.FormEvent) => {
    e.preventDefault();
    setLogErr(null);
    if (!logPhoto) {
      setLogErr('Take a number plate photo first.');
      return;
    }
    startSaveLog(async () => {
      const res = await saveGateVehicleLogAction({
        direction,
        vehicleNumber,
        platePhotoPath: logPhoto.path,
        driverName,
        purpose,
        notes,
      });
      if (!res.ok) {
        setLogErr(res.error);
        return;
      }
      setVehicleNumber('');
      setDriverName('');
      setPurpose('');
      setNotes('');
      setLogPhoto(null);
      showFlash(`Vehicle ${direction} entry saved.`);
      router.refresh();
    });
  };

  async function processScannedCode(raw: string) {
    setScanErr(null);
    setRejectedQr(false);
    const token = parseGatePassQr(raw);
    if (!token) {
      setRejectedQr(true);
      return;
    }
    setLookingUp(true);
    try {
      const res = await lookupGatePassAction(token);
      if (!res.ok) {
        setScanErr(res.error);
        return;
      }
      setScannedPass(res.data);
      setExitVehicle(res.data.vehicleNumber ?? '');
      setExitNotes('');
      if (exitPhoto?.preview) URL.revokeObjectURL(exitPhoto.preview);
      setExitPhoto(null);
    } finally {
      setLookingUp(false);
    }
  }

  const resetScanner = () => {
    setRejectedQr(false);
    setScanErr(null);
    setScannedPass(null);
    setManualCode('');
    if (exitPhoto?.preview) URL.revokeObjectURL(exitPhoto.preview);
    setExitPhoto(null);
    setScannerKey((k) => k + 1);
  };

  const confirmDespatchExit = () => {
    if (!scannedPass) return;
    setScanErr(null);
    if (!exitPhoto) {
      setScanErr('Capture the outgoing vehicle number plate photo first.');
      return;
    }
    startConfirmExit(async () => {
      const res = await confirmGateExitAction({
        gateToken: scannedPass.gateToken,
        vehicleNumber: exitVehicle,
        platePhotoPath: exitPhoto.path,
        notes: exitNotes,
      });
      if (!res.ok) {
        setScanErr(res.error);
        return;
      }
      showFlash(`Gate Pass ${res.data.passNumber} verified out (${res.data.vehicleNumber}).`);
      resetScanner();
      setTab('vehicle');
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Outdoor 48px high-contrast tab switcher */}
      <div role="tablist" aria-label="Security gate modes" className="grid grid-cols-2 gap-2 rounded-panel border border-line bg-tint/60 p-1.5">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'vehicle'}
          onClick={() => setTab('vehicle')}
          className={cn(
            'flex min-h-12 items-center justify-center gap-2 rounded-card px-3 text-sm font-bold transition-colors',
            tab === 'vehicle' ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:text-ink',
          )}
        >
          <Camera className="size-4 shrink-0" aria-hidden />
          <span>Vehicle Log (IN / OUT)</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scan'}
          onClick={() => setTab('scan')}
          className={cn(
            'flex min-h-12 items-center justify-center gap-2 rounded-card px-3 text-sm font-bold transition-colors',
            tab === 'scan' ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:text-ink',
          )}
        >
          <QrCode className="size-4 shrink-0" aria-hidden />
          <span>Scan Despatch QR</span>
        </button>
      </div>

      {tab === 'vehicle' ? (
        <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
          <form onSubmit={submitVehicleLog} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6 lg:col-span-5">
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Log vehicle entry / exit</h2>

            <div role="group" aria-label="Vehicle direction" className="grid grid-cols-2 gap-2">
              {(
                [
                  ['IN', 'Incoming (IN)'],
                  ['OUT', 'Outgoing (OUT)'],
                ] as const
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  aria-pressed={direction === dir}
                  onClick={() => setDirection(dir)}
                  className={cn(
                    'flex min-h-12 items-center justify-center rounded-full border text-sm font-bold transition-colors',
                    direction === dir
                      ? dir === 'IN'
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-ok bg-ok text-white'
                      : 'border-line-strong bg-paper text-ink-2 hover:border-primary/50',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <PlateCameraField userId={userId} photo={logPhoto} onUploaded={setLogPhoto} onClear={() => setLogPhoto(null)} onError={setLogErr} />

            <Field label="Vehicle registration number">
              <Input
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(normalizeVehicleNumber(e.target.value))}
                placeholder="KL 07 AB 1234"
                className="h-12 text-base font-bold uppercase tracking-wide tabular-nums"
                required
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Driver name">
                <Input value={driverName} onChange={(e) => setDriverName(e.target.value.slice(0, 100))} placeholder="Optional" className="h-12" />
              </Field>
              <Field label="Purpose / party">
                <Input value={purpose} onChange={(e) => setPurpose(e.target.value.slice(0, 200))} placeholder="Raw material, Visitor…" className="h-12" />
              </Field>
            </div>

            <Field label="Security notes">
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 500))} placeholder="Seal / remarks (optional)" />
            </Field>

            {logErr ? (
              <p role="alert" className="rounded-panel border border-danger/30 bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger">
                {logErr}
              </p>
            ) : null}

            <Button type="submit" disabled={savingLog} className="h-12 w-full text-base font-bold">
              {savingLog ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save Vehicle Entry
            </Button>
          </form>

          <section aria-labelledby="today-log-h" className="flex flex-col gap-3 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 id="today-log-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
                Today&apos;s vehicle log ({initialLogs.length})
              </h2>
            </div>

            {initialLogs.length === 0 ? (
              <EmptyState icon={<Truck />} title="No vehicles logged today">
                Capture incoming or outgoing vehicle number plates on the form to start today&apos;s gate register.
              </EmptyState>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {initialLogs.map((log) => (
                  <li key={log.id} className="overflow-hidden rounded-card border border-line bg-surface">
                    {log.platePhotoUrl ? (
                      <button
                        type="button"
                        onClick={() => setPreviewLog({ url: log.platePhotoUrl!, caption: `${log.direction} · ${log.vehicleNumber} · ${fmtIstTime(log.loggedAt)}` })}
                        className="block aspect-[16/10] w-full overflow-hidden bg-tint"
                      >
                        <img src={log.platePhotoUrl} alt={`Number plate ${log.vehicleNumber}`} className="size-full object-cover" />
                      </button>
                    ) : null}
                    <div className="flex flex-col gap-1 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-base font-bold text-ink tabular-nums">{log.vehicleNumber}</span>
                        <Badge className={log.direction === 'OUT' ? 'border-ok/30 bg-ok/[0.08] text-ok' : 'border-primary/35 bg-primary/[0.08] text-primary'}>
                          {log.direction}
                        </Badge>
                      </div>
                      {log.passNumber ? (
                        <p className="text-xs font-semibold text-ok tabular-nums">
                          Gate Pass {log.passNumber}
                          {log.docNumber ? ` · ${log.docNumber}` : ''}
                        </p>
                      ) : null}
                      {log.driverName || log.purpose ? (
                        <p className="text-xs text-ink-2">{[log.driverName, log.purpose].filter(Boolean).join(' · ')}</p>
                      ) : null}
                      {log.notes ? <p className="text-xs text-muted">{log.notes}</p> : null}
                      <p className="mt-0.5 text-[11px] text-muted tabular-nums">
                        {fmtIstTime(log.loggedAt)}
                        {log.loggedByName ? ` · ${log.loggedByName}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : (
        <section aria-label="Scan Despatch QR" className="mx-auto flex w-full max-w-2xl flex-col gap-4">
          {rejectedQr ? (
            <QrRejectNotice title="Not an INDFURN Gate Pass QR" onScanAgain={resetScanner}>
              Scan the Gate Pass QR printed or shown by the Warehouse team (starts with INDFURN-GP).
            </QrRejectNotice>
          ) : scannedPass ? (
            <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink tabular-nums">{scannedPass.passNumber}</h2>
                    <Badge
                      className={
                        scannedPass.status === 'EXITED_GATE'
                          ? 'border-ok/30 bg-ok/[0.08] text-ok'
                          : scannedPass.status === 'LOADED_GATE_PASS_ISSUED'
                            ? 'border-primary/35 bg-primary/[0.08] text-primary'
                            : 'border-accent/35 bg-accent/[0.08] text-accent-strong'
                      }
                    >
                      {DESPATCH_STATUS_LABEL[scannedPass.status]}
                    </Badge>
                    <Badge className="tabular-nums">{scannedPass.docNumber}</Badge>
                  </div>
                  <p className="mt-1 text-base font-semibold text-ink">{scannedPass.customerLabel}</p>
                  {scannedPass.driverName || scannedPass.driverPhone ? (
                    <p className="mt-0.5 text-xs text-muted tabular-nums">
                      Driver: {[scannedPass.driverName, scannedPass.driverPhone].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                </div>
                <Button type="button" variant="outline" size="sm" onClick={resetScanner}>
                  <RotateCcw className="size-4" aria-hidden /> Scan another
                </Button>
              </div>

              <div>
                <p className="micro mb-2 text-muted">Approved items ({scannedPass.items.reduce((s, i) => s + i.qty, 0)} units · price-free)</p>
                <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line">
                  {scannedPass.items.map((item) => (
                    <li key={item.itemId} className="flex items-center gap-3 px-3 py-2.5">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt={item.productName} className="size-11 shrink-0 rounded-lg border border-line object-cover" />
                      ) : (
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-tint text-muted">
                          <Package className="size-4" aria-hidden />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">{item.productName}</p>
                        <p className="text-xs text-muted tabular-nums">
                          {item.colorName ? `${item.colorName} · ` : ''}
                          {item.sku}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-line bg-tint px-3 py-1 text-sm font-bold text-ink tabular-nums">
                        Qty {item.qty}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {scannedPass.status === 'EXITED_GATE' ? (
                <div className="flex items-center gap-2.5 rounded-panel border border-ok/30 bg-ok/[0.08] p-4 text-sm font-semibold text-ok">
                  <CheckCircle2 className="size-5 shrink-0" aria-hidden />
                  <span>
                    This Gate Pass already exited on vehicle {scannedPass.vehicleNumber || '—'}.
                  </span>
                </div>
              ) : scannedPass.status !== 'LOADED_GATE_PASS_ISSUED' ? (
                <div className="rounded-panel border border-accent/35 bg-accent/[0.08] p-4 text-sm font-medium text-accent-strong">
                  Warehouse has not issued this Gate Pass yet (current status: {DESPATCH_STATUS_LABEL[scannedPass.status]}). Ask Warehouse to issue the Gate Pass QR first.
                </div>
              ) : (
                <div className="flex flex-col gap-4 border-t border-line pt-4">
                  <PlateCameraField
                    userId={userId}
                    photo={exitPhoto}
                    onUploaded={setExitPhoto}
                    onClear={() => setExitPhoto(null)}
                    onError={setScanErr}
                    label="Outgoing vehicle number plate photo (required)"
                  />

                  <Field label="Confirm outgoing vehicle number">
                    <Input
                      value={exitVehicle}
                      onChange={(e) => setExitVehicle(normalizeVehicleNumber(e.target.value))}
                      placeholder="KL 07 AB 1234"
                      className="h-12 text-base font-bold uppercase tracking-wide tabular-nums"
                    />
                  </Field>

                  <Field label="Gate exit remarks">
                    <Textarea rows={2} value={exitNotes} onChange={(e) => setExitNotes(e.target.value.slice(0, 500))} placeholder="Optional security remark" />
                  </Field>

                  {scanErr ? (
                    <p role="alert" className="rounded-panel border border-danger/30 bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger">
                      {scanErr}
                    </p>
                  ) : null}

                  <Button type="button" disabled={confirmingExit} onClick={confirmDespatchExit} className="h-12 w-full bg-ok text-base font-bold text-white hover:bg-ok/90">
                    {confirmingExit ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-5" />} Confirm Gate Exit ✓
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Scan Warehouse Gate Pass QR</h2>
                {lookingUp ? <Loader2 className="size-5 animate-spin text-primary" aria-label="Looking up pass" /> : null}
              </div>

              <QrScanner key={scannerKey} onResult={(text) => void processScannedCode(text)} />

              {scanErr ? (
                <p role="alert" className="rounded-panel border border-danger/30 bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger">
                  {scanErr}
                </p>
              ) : null}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void processScannedCode(manualCode);
                }}
                className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center"
              >
                <Input
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Or paste INDFURN-GP:… token"
                  className="h-12 flex-1 tabular-nums"
                />
                <Button type="submit" variant="outline" disabled={lookingUp || !manualCode.trim()} className="h-12 shrink-0">
                  Check Gate Pass
                </Button>
              </form>
            </div>
          )}
        </section>
      )}

      {previewLog ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4 backdrop-blur-sm" onClick={() => setPreviewLog(null)}>
          <div className="relative max-h-[90dvh] max-w-2xl overflow-hidden rounded-panel bg-surface p-3 shadow-float" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-ink tabular-nums">{previewLog.caption}</p>
              <button type="button" onClick={() => setPreviewLog(null)} aria-label="Close photo" className="flex size-9 items-center justify-center rounded-full hover:bg-tint">
                <X className="size-4" />
              </button>
            </div>
            <img src={previewLog.url} alt={previewLog.caption} className="max-h-[76dvh] w-full rounded-lg object-contain" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
