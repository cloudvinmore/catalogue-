'use client';

import { useRef, useState } from 'react';
import Link from '@/components/app-link';
import { Download, FileUp, Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/form';
import {
  CHUNK_PRODUCTS,
  MAX_SHEET_ROWS,
  countPlan,
  emptyCounts,
  normalizeHeader,
  parseSheet,
  summariseChanges,
  type PlanItem,
  type PlanKind,
  type RowIssue,
  type SheetParse,
  type SheetProduct,
  type SheetRow,
} from '@/lib/bulk-products';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { IMPORT_COLUMNS, IMPORT_EXAMPLE_ROWS } from '@/lib/validation/import';
import { bulkSubmitForApproval, bulkUpdateProducts, exportProductsForBulkEdit, previewBulkProductSheet, type BulkApplyResult } from '../actions';

const COMMON_HELP: [string, string][] = [
  ['sku_code', 'Required. The product code. Rows with the same code are one product with several colours.'],
  ['name, brand, categories', 'Required for a new code. Brand is VESLA, Wonderwud or General. Separate categories and tags with |.'],
  ['sub_brand, tags, description, manufacturer_info', 'Optional. A blank cell keeps what is stored.'],
  ['gst_rate, pieces_per_set', 'GST is one of 0, 5, 12, 18 or 28. Pieces per set is 1 or more.'],
  ['availability', 'Ready stock, Made to order, Limited stock or Out of stock.'],
  ['moq, packing, box_dimensions, frame_material, leg_base, dimensions, seat_height, finish, weight, care, warranty, manufacturer', 'Optional specifications. dimensions is the product, box_dimensions the carton. No prices in these.'],
  ['assembly', 'Optional. Assembly required or Pre-assembled.'],
  ['is_active', 'yes or no. Only for a Manager: a request cannot switch a product on or off.'],
  ['variant_sku, color_name, color_hex, is_hero', 'One row per colour. A blank colour code becomes CODE-COLOUR. Only the colours named in the sheet are touched; photos are never changed.'],
];
const FULL_HELP: [string, string][] = [
  ['dp_price, mrp_price', 'Numbers only. MRP must not be below DP. A blank cell keeps the stored price. A new code needs both.'],
  ['price_delta', 'Extra price for one colour. Blank keeps the stored value.'],
];
const MEDIA_HELP: [string, string][] = [
  ['dp_price, mrp_price, gst_rate, price_delta', 'Live prices are never shown to you, so these columns come blank. Leave them blank to change details only. Fill DP and MRP together to propose new prices: a Manager approves them before they apply.'],
];

const KIND_LABEL: Record<PlanKind, string> = { new: 'New', update: 'Update', request: 'Change request', unchanged: 'Unchanged', error: 'Error' };
const KIND_TONE: Record<PlanKind, string> = {
  new: 'border-primary/30 bg-primary/[0.07] text-primary',
  update: 'border-line-strong bg-tint text-ink',
  request: 'border-line-strong bg-tint text-ink',
  unchanged: 'border-line bg-paper text-muted',
  error: 'border-danger/30 bg-danger/[0.06] text-danger',
};
const SHOWN = 300;

type Filter = 'all' | 'new' | 'update' | 'unchanged' | 'error';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function ImportView({ full }: { full: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<SheetParse | null>(null);
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<BulkApplyResult | null>(null);
  const products = useRef(new Map<string, SheetProduct>());

  const help = [...COMMON_HELP.slice(0, 4), ...(full ? FULL_HELP : MEDIA_HELP), ...COMMON_HELP.slice(4)];

  function helpSheet(XLSX: typeof import('xlsx')) {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Column', 'How to fill'],
      ['(blank cells)', 'A blank cell on an existing code keeps the stored value. Photos are always kept.'],
      ...help,
    ]);
    sheet['!cols'] = [{ wch: 40 }, { wch: 110 }];
    return sheet;
  }

  async function downloadTemplate() {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    // A request sheet never carries an example price: it would read as a proposal.
    const rows = full ? IMPORT_EXAMPLE_ROWS : IMPORT_EXAMPLE_ROWS.map((r) => ({ ...r, dp_price: '', mrp_price: '', gst_rate: '', price_delta: '' }));
    const sheet = XLSX.utils.json_to_sheet(rows, { header: [...IMPORT_COLUMNS] });
    sheet['!cols'] = IMPORT_COLUMNS.map((c) => ({ wch: Math.max(12, c.length + 2) }));
    XLSX.utils.book_append_sheet(wb, sheet, 'Products');
    XLSX.utils.book_append_sheet(wb, helpSheet(XLSX), 'How to fill');
    XLSX.writeFile(wb, 'indfurn-product-import-template.xlsx');
  }

  async function downloadCurrent() {
    setError(null);
    setBusy('Preparing the download…');
    const res = await runSafeAction(() => exportProductsForBulkEdit());
    if (!res.ok) {
      setBusy(null);
      return setError(res.error);
    }
    // A failure building the file (the sheet library, a full disk) must not leave every button locked (QA P1-18).
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const sheet = XLSX.utils.json_to_sheet(res.data.rows, { header: [...IMPORT_COLUMNS] });
      sheet['!cols'] = IMPORT_COLUMNS.map((c) => ({ wch: Math.max(12, c.length + 2) }));
      XLSX.utils.book_append_sheet(wb, sheet, 'Products');
      XLSX.utils.book_append_sheet(wb, helpSheet(XLSX), 'How to fill');
      XLSX.writeFile(wb, `indfurn-products-${today()}.xlsx`);
      showFlash(`Downloaded ${res.data.rows.length} rows`);
    } catch {
      setError('Unable to create the file. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  function reset() {
    setParsed(null);
    setItems(null);
    setResult(null);
    setError(null);
    setFilter('all');
    products.current.clear();
  }

  async function readFile(file: File) {
    reset();
    setFileName(file.name);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const name = wb.SheetNames.includes('Products') ? 'Products' : wb.SheetNames[0];
      const ws = wb.Sheets[name];
      const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: true, raw: true });
      const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
      const at = grid.findIndex((r) => r.some((c) => String(c ?? '').trim() !== ''));
      if (at < 0) return setError('The sheet is empty. Start from the template.');
      const header = grid[at].map((c) => normalizeHeader(String(c ?? '')));
      if (!header.includes('sku_code')) return setError('Missing column: sku_code. Start from the template or the downloaded catalogue.');
      const rows: SheetRow[] = [];
      for (let i = at + 1; i < grid.length; i++) {
        const cells: Record<string, unknown> = {};
        header.forEach((k, j) => {
          if (k) cells[k] = grid[i][j];
        });
        if (Object.values(cells).some((v) => String(v ?? '').trim() !== '')) rows.push({ row: firstRow + i + 1, cells });
      }
      if (!rows.length) return setError('The sheet has no data rows. Fill it from row 2.');
      if (rows.length > MAX_SHEET_ROWS) return setError(`Upload at most ${MAX_SHEET_ROWS} rows at a time.`);
      const sheet = parseSheet(rows);
      setParsed(sheet);
      products.current = new Map(sheet.products.map((p) => [p.sku_code, p]));
      await check(sheet.products);
    } catch (e) {
      setError(`Unable to read this file: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  }

  /** Each chunk is planned on the server against the live rows. Nothing is written. */
  async function check(list: SheetProduct[]) {
    const all: PlanItem[] = [];
    for (let i = 0; i < list.length; i += CHUNK_PRODUCTS) {
      setBusy(`Checking ${Math.min(i + CHUNK_PRODUCTS, list.length)} of ${list.length}…`);
      const res = await runSafeAction(() => previewBulkProductSheet(list.slice(i, i + CHUNK_PRODUCTS)));
      if (!res.ok) {
        setBusy(null);
        setItems(null);
        return setError(res.error);
      }
      all.push(...res.data.items);
    }
    setItems(all);
    setBusy(null);
  }

  async function apply() {
    if (!items) return;
    const todo = items.filter((i) => i.kind === 'new' || i.kind === 'update' || i.kind === 'request').flatMap((i) => products.current.get(i.sku) ?? []);
    if (!todo.length) return;
    const total: BulkApplyResult = { created: 0, updated: 0, requested: 0, unchanged: 0, failed: [] };
    setError(null);
    for (let i = 0; i < todo.length; i += CHUNK_PRODUCTS) {
      setBusy(`${full ? 'Saving' : 'Sending'} ${Math.min(i + CHUNK_PRODUCTS, todo.length)} of ${todo.length}…`);
      const batch = todo.slice(i, i + CHUNK_PRODUCTS);
      const res = await runSafeAction(() => (full ? bulkUpdateProducts(batch) : bulkSubmitForApproval(batch, note)));
      if (!res.ok) {
        total.failed.push(...batch.map((p) => ({ sku: p.sku_code, reason: res.error })));
        continue;
      }
      total.created += res.data.created;
      total.updated += res.data.updated;
      total.requested += res.data.requested;
      total.unchanged += res.data.unchanged;
      total.failed.push(...res.data.failed);
    }
    setBusy(null);
    setResult(total);
    refreshPendingCounts();
    const done = total.created + total.updated + total.requested;
    showFlash(total.failed.length ? `${done} saved, ${total.failed.length} not saved` : full ? `${done} products saved` : `${done} sent for approval`);
  }

  const counts = items ? countPlan(items) : emptyCounts();
  // Rows the sheet reader refused (a bad SKU, a bad price...): their product is left out whole, so they are not in the plan.
  const sheetErrors = new Set((parsed?.issues ?? []).map((i) => i.row)).size;
  const errors = counts.error + sheetErrors;
  const changed = counts.new + counts.update + counts.request;
  const shown = (items ?? []).filter((i) => filter === 'all' || (filter === 'update' ? i.kind === 'update' || i.kind === 'request' : i.kind === filter));
  const pills: [Filter, string, number][] = [
    ['all', 'All', items?.length ?? 0],
    ['new', 'New', counts.new],
    ['update', full ? 'Updated' : 'Changes', counts.update + counts.request],
    ['unchanged', 'Unchanged', counts.unchanged],
    ['error', 'Problems', counts.error],
  ];

  return (
    <div className="flex flex-col gap-4">
      {parsed ? null : (
        <ol className="divide-y divide-line rounded-panel border border-line bg-surface">
          <Step n={1} title="Download your products" text="An Excel file with everything in the catalogue now.">
            <Button variant="outline" onClick={() => void downloadCurrent()} disabled={!!busy}>
              <Download aria-hidden /> Download products
            </Button>
            <button type="button" onClick={() => void downloadTemplate()} disabled={!!busy} className="inline-flex min-h-11 items-center text-left text-sm font-medium text-primary underline underline-offset-4 disabled:text-muted">
              Only adding new ones? Use the blank sheet
            </button>
          </Step>
          <Step
            n={2}
            title="Update in Excel"
            text={
              full
                ? 'Empty cells change nothing. New products go live after a photo is added.'
                : 'Empty cells change nothing. The price columns are blank on purpose: leave them blank, or fill in both to suggest new prices.'
            }
          />
          <Step n={3} title={full ? 'Upload and preview before saving' : 'Upload and preview before sending'} text={full ? 'You see every change first. Nothing is saved until you confirm.' : 'You see every change first. A manager approves what you send.'}>
            <Button onClick={() => inputRef.current?.click()} disabled={!!busy}>
              <FileUp aria-hidden /> Upload file
            </Button>
          </Step>
        </ol>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void readFile(f);
          e.target.value = '';
        }}
      />

      {busy ? (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <Loader2 className="size-4 animate-spin" /> {busy}
        </p>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {parsed && items ? (
        <Card>
          <CardHeader>
            <CardTitle className="break-all">{fileName}</CardTitle>
            <p className="text-sm tabular-nums text-ink" aria-live="polite">
              <span className="font-semibold">{counts.new} new</span>, {counts.update + counts.request} to update, {counts.unchanged} unchanged,{' '}
              <span className={errors ? 'font-semibold text-danger' : undefined}>{errors} {errors === 1 ? 'problem' : 'problems'}</span>
            </p>
            <p className="text-xs text-muted">
              {parsed.rowCount} rows read as {parsed.products.length} products
              {!full && counts.request ? '. Changes to live products are sent as change requests' : ''}.
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {parsed.issues.length ? (
              <div>
                <p className="mb-2 text-sm font-semibold text-danger">
                  Rows that will be skipped ({sheetErrors}){parsed.skippedSkus.length ? `, with their ${parsed.skippedSkus.length === 1 ? 'product' : `${parsed.skippedSkus.length} products`}` : ''}
                </p>
                <IssueTable issues={parsed.issues} />
              </div>
            ) : null}
            {parsed.warnings.length ? (
              <div>
                <p className="mb-2 text-sm font-semibold">Check these</p>
                <IssueTable issues={parsed.warnings} />
              </div>
            ) : null}

            {items.length ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-2" role="group" aria-label="Filter the preview">
                  {pills.map(([id, label, n]) =>
                    id === 'all' || n > 0 ? (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={filter === id}
                        onClick={() => setFilter(id)}
                        className={cn(
                          'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold',
                          filter === id ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink hover:bg-tint',
                        )}
                      >
                        {label} <span className="tabular-nums opacity-80">{n}</span>
                      </button>
                    ) : null,
                  )}
                </div>
                <ul className="max-h-[32rem] divide-y divide-line overflow-auto rounded-field border border-line">
                  {shown.slice(0, SHOWN).map((i) => (
                    <li key={i.sku} className="flex flex-col gap-1 px-3 py-2.5 sm:px-4">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', KIND_TONE[i.kind])}>
                          {KIND_LABEL[i.kind]}
                        </span>
                        <span className="text-sm font-semibold" translate="no">
                          {i.sku}
                        </span>
                        <span className="min-w-0 text-sm break-words text-ink-2">{i.name}</span>
                        <span className="ml-auto text-xs text-muted tabular-nums">Row {i.row}</span>
                      </div>
                      {i.error ? <p className="text-[13px] break-words text-danger">{i.error}</p> : null}
                      {i.kind !== 'error' && i.kind !== 'unchanged' && i.changes.length ? (
                        <p className="text-[13px] break-words text-ink tabular-nums">{summariseChanges(i)}</p>
                      ) : null}
                      {i.notes.map((n) => (
                        <p key={n} className="text-xs break-words text-muted">
                          {n}
                        </p>
                      ))}
                    </li>
                  ))}
                  {!shown.length ? <li className="px-4 py-6 text-center text-sm text-muted">No rows</li> : null}
                </ul>
                {shown.length > SHOWN ? <p className="text-xs text-muted">Showing the first {SHOWN} of {shown.length}. All of them are saved.</p> : null}
              </div>
            ) : null}

            {result ? (
              <ResultPanel full={full} result={result} onAgain={reset} />
            ) : (
              <div className="flex flex-col gap-3">
                {!full && changed ? (
                  <Field label="Note for the approver (optional)" hint="Sent with every change request. At most 500 characters.">
                    <Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                  </Field>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={() => void apply()} disabled={!changed || !!busy}>
                    {busy ? <Loader2 className="animate-spin" /> : null}
                    {full ? `Save ${changed} ${changed === 1 ? 'product' : 'products'}` : `Send ${changed} for approval`}
                  </Button>
                  <Button variant="ghost" onClick={reset} disabled={!!busy}>
                    Choose another file
                  </Button>
                  {!changed ? <span className="text-sm text-muted">No changes found in this sheet.</span> : null}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function Step({ n, title, text, children }: { n: number; title: string; text: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-4 p-4 md:p-6">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-soft text-[15px] font-semibold text-ink tabular-nums">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="pt-1 text-[15px] font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-pretty text-muted">{text}</p>
        {children ? <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div> : null}
      </div>
    </li>
  );
}

function ResultPanel({ full, result, onAgain }: { full: boolean; result: BulkApplyResult; onAgain: () => void }) {
  const done = result.created + result.updated + result.requested;
  return (
    <div className="flex flex-col gap-3">
      <Alert tone={result.failed.length ? 'error' : 'ok'}>
        {full ? (
          <>
            Saved {result.created} new {result.created === 1 ? 'product' : 'products'} and {result.updated} {result.updated === 1 ? 'update' : 'updates'}.
            {result.created ? ' New products stay hidden until their photos are added.' : ''}
          </>
        ) : (
          <>
            Sent {result.created} new {result.created === 1 ? 'product' : 'products'} and {result.requested} change {result.requested === 1 ? 'request' : 'requests'} for approval.
            {result.created ? ' Add photos to the new ones from Pending.' : ''}
          </>
        )}
        {result.failed.length ? <span className="mt-2 block font-semibold">{result.failed.length} not saved:</span> : null}
        {result.failed.map((f) => (
          <span key={`${f.sku}-${f.reason}`} className="mt-1 block break-words">
            <span translate="no">{f.sku}</span>: {f.reason}
          </span>
        ))}
      </Alert>
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <Link href={full ? '/pending' : '/pending?tab=mine'} className={buttonVariants({ variant: 'outline' })}>
            {full ? 'Open Pending' : 'See what I sent'}
          </Link>
        ) : null}
        <Link href="/admin/products" className={buttonVariants({ variant: 'outline' })}>
          View products
        </Link>
        <Button variant="ghost" onClick={onAgain}>
          Check another file
        </Button>
      </div>
    </div>
  );
}

function IssueTable({ issues }: { issues: RowIssue[] }) {
  return (
    <div className="max-h-56 overflow-auto rounded-field border border-line">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-paper text-xs text-muted">
          <tr>
            <th className="px-3 py-1.5 font-medium">Row</th>
            <th className="px-3 py-1.5 font-medium">Column</th>
            <th className="px-3 py-1.5 font-medium">Problem</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {issues.slice(0, 300).map((i, idx) => (
            <tr key={idx}>
              <td className="px-3 py-1.5">{i.row || ''}</td>
              <td className="px-3 py-1.5">{i.field}</td>
              <td className="px-3 py-1.5 break-words">{i.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
