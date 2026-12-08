'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, CheckCircle2, FileDown, Package, PackageCheck, QrCode, ShieldAlert, Truck, X } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { StockPingList, useStockPings } from '@/components/stock-pings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Textarea } from '@/components/ui/form';
import { showFlash } from '@/components/flash';
import { DESPATCH_STATUS_LABEL, formatGatePassQr, normalizeVehicleNumber, type DespatchPass, type DespatchPassStatus, type GateVehicleLogEntry } from '@/lib/despatch-shared';
import { buildGatePassPdf } from '@/lib/pdf/gate-pass';
import type { StockCheck } from '@/lib/stock-checks-shared';
import { downloadBlob } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';
import { saveDespatchPackingAction } from './actions';

type Tab = 'pings' | 'ready' | 'issued' | 'exited' | 'logs';

const fmtIst = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(iso))
    : '';

function StatusPill({ status }: { status: DespatchPassStatus }) {
  const cls =
    status === 'EXITED_GATE'
      ? 'border-ok/30 bg-ok/[0.08] text-ok'
      : status === 'LOADED_GATE_PASS_ISSUED'
        ? 'border-primary/35 bg-primary/[0.08] text-primary'
        : 'border-accent/35 bg-accent/[0.08] text-accent-strong';
  return <Badge className={cls}>{DESPATCH_STATUS_LABEL[status]}</Badge>;
}

function GatePassQrBox({ passNumber, gateToken }: { passNumber: string; gateToken: string }) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const payload = formatGatePassQr(gateToken);
  useEffect(() => {
    import('qrcode')
      .then((QRCode) => QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 1, width: 220 }))
      .then(setQrUrl, () => setQrUrl(null));
  }, [payload]);

  return (
    <div className="flex flex-col items-center gap-2 rounded-panel border border-line bg-tint/45 p-3 text-center sm:flex-row sm:text-left">
      {qrUrl ? <img src={qrUrl} alt={`Gate Pass QR ${passNumber}`} width={96} height={96} className="size-24 shrink-0 rounded-lg border border-line bg-surface p-1.5" /> : null}
      <div className="min-w-0">
        <p className="micro text-muted">Scannable Security Gate Pass QR</p>
        <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">{passNumber}</p>
        <p className="mt-0.5 text-xs text-muted">Show or print for Security Guard to scan on vehicle exit.</p>
      </div>
    </div>
  );
}

function DespatchPassCard({ pass, onUpdated }: { pass: DespatchPass; onUpdated: (next: DespatchPass) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [printing, setPrinting] = useState(false);
  const [packed, setPacked] = useState<Record<string, boolean>>(() => ({ ...pass.packedItems }));
  const [vehicleNumber, setVehicleNumber] = useState(pass.vehicleNumber ?? '');
  const [driverName, setDriverName] = useState(pass.driverName ?? '');
  const [driverPhone, setDriverPhone] = useState(pass.driverPhone ?? '');
  const [warehouseNote, setWarehouseNote] = useState(pass.warehouseNote ?? '');
  const [error, setError] = useState<string | null>(null);

  const lockedExit = pass.status === 'EXITED_GATE';
  const totalItems = pass.items.length;
  const packedCount = pass.items.filter((i) => packed[i.itemId] === true).length;

  const toggleItem = (itemId: string) => {
    if (lockedExit) return;
    setPacked((prev) => {
      const next = { ...prev };
      if (next[itemId]) delete next[itemId];
      else next[itemId] = true;
      return next;
    });
  };

  const submit = (issuePass: boolean) => {
    setError(null);
    start(async () => {
      const res = await saveDespatchPackingAction({
        passId: pass.passId,
        packedItems: packed,
        vehicleNumber,
        driverName,
        driverPhone,
        warehouseNote,
        issuePass,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onUpdated(res.data);
      showFlash(issuePass ? `Gate Pass ${res.data.passNumber} issued.` : 'Loading progress saved.');
      router.refresh();
    });
  };

  const printSlip = async () => {
    setPrinting(true);
    try {
      const blob = await buildGatePassPdf(pass);
      downloadBlob(blob, `${pass.passNumber}.pdf`);
    } catch {
      setError('Could not generate Gate Pass slip PDF. Try again.');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <article className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink tabular-nums">{pass.passNumber}</h2>
            <StatusPill status={pass.status} />
            <Badge className="tabular-nums">{pass.docNumber}</Badge>
          </div>
          <p className="mt-1 text-sm font-semibold text-ink">{pass.customerLabel}</p>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            {packedCount} / {totalItems} lines ticked
            {pass.issuedAt ? ` · Pass issued ${fmtIst(pass.issuedAt)}` : ''}
            {pass.exitedAt ? ` · Exited gate ${fmtIst(pass.exitedAt)}` : ''}
          </p>
        </div>

        <Button type="button" variant="outline" size="sm" disabled={printing} onClick={printSlip}>
          <FileDown className="size-4" aria-hidden /> {printing ? 'Preparing slip…' : 'Print Gate Pass Slip'}
        </Button>
      </div>

      {/* Price-Free Loading Sheet */}
      <div>
        <p className="micro mb-2 text-muted">Price-free loading sheet ({pass.items.reduce((s, i) => s + i.qty, 0)} units)</p>
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line">
          {pass.items.map((item) => {
            const checked = packed[item.itemId] === true;
            return (
              <li key={item.itemId} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
                <button
                  type="button"
                  disabled={lockedExit || pending}
                  onClick={() => toggleItem(item.itemId)}
                  aria-pressed={checked}
                  aria-label={`Mark ${item.productName} packed`}
                  className={cn(
                    'flex size-11 shrink-0 items-center justify-center rounded-xl border transition-colors',
                    checked ? 'border-ok bg-ok text-white' : 'border-line-strong bg-paper text-muted hover:border-primary',
                    lockedExit && 'cursor-default opacity-80',
                  )}
                >
                  {checked ? <Check className="size-5" strokeWidth={2.4} /> : null}
                </button>

                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.productName} className="size-12 shrink-0 rounded-lg border border-line object-cover" />
                ) : (
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-line bg-tint text-muted">
                    <Package className="size-5" aria-hidden />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <p className={cn('text-sm font-semibold text-ink', checked && 'line-through decoration-ok/60')}>{item.productName}</p>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {item.colorName ? `${item.colorName} · ` : ''}
                    {item.sku}
                  </p>
                </div>

                <div className="shrink-0 rounded-full border border-line bg-tint px-3 py-1 text-sm font-bold text-ink tabular-nums">
                  Qty {item.qty}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Vehicle & Driver Details */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Vehicle number">
          <Input
            value={vehicleNumber}
            disabled={lockedExit || pending}
            onChange={(e) => setVehicleNumber(normalizeVehicleNumber(e.target.value))}
            placeholder="KL 07 AB 1234"
            className="uppercase tabular-nums"
          />
        </Field>
        <Field label="Driver name">
          <Input
            value={driverName}
            disabled={lockedExit || pending}
            onChange={(e) => setDriverName(e.target.value.slice(0, 100))}
            placeholder="Optional"
          />
        </Field>
        <Field label="Driver phone">
          <Input
            value={driverPhone}
            disabled={lockedExit || pending}
            inputMode="tel"
            onChange={(e) => setDriverPhone(e.target.value.slice(0, 20))}
            placeholder="Optional"
            className="tabular-nums"
          />
        </Field>
        <Field label="Warehouse note">
          <Textarea
            rows={1}
            value={warehouseNote}
            disabled={lockedExit || pending}
            onChange={(e) => setWarehouseNote(e.target.value.slice(0, 500))}
            placeholder="Loading bay, pallets, straps…"
          />
        </Field>
      </div>

      {error ? (
        <p role="alert" className="rounded-panel border border-danger/30 bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {(pass.status === 'LOADED_GATE_PASS_ISSUED' || pass.status === 'EXITED_GATE') ? (
        <GatePassQrBox passNumber={pass.passNumber} gateToken={pass.gateToken} />
      ) : null}

      {!lockedExit ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <Button type="button" variant="outline" disabled={pending} onClick={() => submit(false)}>
            <PackageCheck className="size-4" aria-hidden /> Save packing & vehicle
          </Button>
          <Button type="button" disabled={pending} onClick={() => submit(true)}>
            <QrCode className="size-4" aria-hidden />{' '}
            {pass.status === 'LOADED_GATE_PASS_ISSUED' ? 'Update Gate Pass QR' : 'Issue Gate Pass QR'}
          </Button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm font-semibold text-ok">
          <CheckCircle2 className="size-4" aria-hidden /> Verified out through Security Gate {pass.exitedAt ? `at ${fmtIst(pass.exitedAt)}` : ''}
        </p>
      )}
    </article>
  );
}

export function DespatchView({
  initialPasses,
  vehicleLogs,
  initialPings,
  openPings,
}: {
  initialPasses: DespatchPass[];
  vehicleLogs: GateVehicleLogEntry[];
  /** null = the server could not read them; the list fetches on its own. */
  initialPings: StockCheck[] | null;
  openPings: boolean;
}) {
  const [passes, setPasses] = useState<DespatchPass[]>(initialPasses);
  const [tab, setTab] = useState<Tab>(openPings ? 'pings' : 'ready');
  const stock = useStockPings(initialPings);
  const waitingPings = stock.pings.filter((p) => p.status === 'PENDING').length;
  // A link to ?tab=pings tapped while already on this page.
  useEffect(() => {
    if (openPings) setTab('pings');
  }, [openPings]);
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; caption: string } | null>(null);

  const ready = passes.filter((p) => p.status === 'READY_FOR_PACKING' || p.status === 'PACKING');
  const issued = passes.filter((p) => p.status === 'LOADED_GATE_PASS_ISSUED');
  const exited = passes.filter((p) => p.status === 'EXITED_GATE');

  const updateOne = (next: DespatchPass) => setPasses((prev) => prev.map((p) => (p.passId === next.passId ? next : p)));

  const shown = tab === 'ready' ? ready : tab === 'issued' ? issued : tab === 'exited' ? exited : [];

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Despatch queue" className="flex flex-wrap gap-2">
        {(
          [
            ['pings', 'Stock Pings'],
            ['ready', `Ready to Load (${ready.length})`],
            ['issued', `Gate Pass Issued (${issued.length})`],
            ['exited', `Exited Gate (${exited.length})`],
            ['logs', `Vehicle Photo Log (${vehicleLogs.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'press inline-flex h-11 items-center rounded-full border px-4 text-sm font-semibold transition-colors',
              tab === key ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink-2 hover:border-primary/40 hover:text-ink',
            )}
          >
            {label}
            {key === 'pings' ? <CountBadge n={waitingPings} className="ml-2" /> : null}
          </button>
        ))}
      </div>

      {tab === 'pings' ? (
        <StockPingList state={stock} />
      ) : tab === 'logs' ? (
        vehicleLogs.length === 0 ? (
          <EmptyState icon={<ShieldAlert />} title="No security vehicle entries yet">
            Incoming and outgoing vehicle number plate photos logged at the Security Gate appear here read-only.
          </EmptyState>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {vehicleLogs.map((log) => (
              <li key={log.id} className="overflow-hidden rounded-card border border-line bg-surface">
                {log.platePhotoUrl ? (
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto({ url: log.platePhotoUrl!, caption: `${log.direction} · ${log.vehicleNumber} · ${fmtIst(log.loggedAt)}` })}
                    className="block aspect-[16/10] w-full overflow-hidden bg-tint"
                  >
                    <img src={log.platePhotoUrl} alt={`Number plate ${log.vehicleNumber}`} className="size-full object-cover" />
                  </button>
                ) : null}
                <div className="flex flex-col gap-1 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-bold text-ink tabular-nums">{log.vehicleNumber}</span>
                    <Badge className={log.direction === 'OUT' ? 'border-ok/30 bg-ok/[0.08] text-ok' : 'border-primary/35 bg-primary/[0.08] text-primary'}>
                      {log.direction === 'IN' ? 'Incoming (IN)' : 'Outgoing (OUT)'}
                    </Badge>
                  </div>
                  {log.passNumber ? (
                    <p className="text-xs font-semibold text-ink-2 tabular-nums">
                      Gate Pass {log.passNumber}
                      {log.docNumber ? ` · ${log.docNumber}` : ''}
                    </p>
                  ) : null}
                  {log.driverName || log.purpose ? (
                    <p className="text-xs text-muted">{[log.driverName, log.purpose].filter(Boolean).join(' · ')}</p>
                  ) : null}
                  <p className="text-[11px] text-muted tabular-nums">
                    {fmtIst(log.loggedAt)}
                    {log.loggedByName ? ` · Guard ${log.loggedByName}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )
      ) : shown.length === 0 ? (
        <EmptyState icon={<Truck />} title={tab === 'ready' ? 'Nothing waiting to pack' : tab === 'issued' ? 'No gate passes at the exit gate' : 'No exited passes yet'}>
          {tab === 'ready'
            ? 'Orders appear here automatically as soon as Accounts verifies an advance or an online payment completes.'
            : 'Use Issue Gate Pass QR after ticking packed items and entering the vehicle number.'}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          {shown.map((pass) => (
            <DespatchPassCard key={pass.passId} pass={pass} onUpdated={updateOne} />
          ))}
        </div>
      )}

      {previewPhoto ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4 backdrop-blur-sm" onClick={() => setPreviewPhoto(null)}>
          <div className="relative max-h-[90dvh] max-w-2xl overflow-hidden rounded-panel bg-surface p-3 shadow-float" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-ink tabular-nums">{previewPhoto.caption}</p>
              <button type="button" onClick={() => setPreviewPhoto(null)} aria-label="Close photo" className="flex size-9 items-center justify-center rounded-full hover:bg-tint">
                <X className="size-4" />
              </button>
            </div>
            <img src={previewPhoto.url} alt={previewPhoto.caption} className="max-h-[76dvh] w-full rounded-lg object-contain" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
