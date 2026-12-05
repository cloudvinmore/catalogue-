import { NextResponse } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import { listVerifiedPisForExport } from '@/lib/orders';
import { DESPATCH_STATUS_LABEL, STATUS_LABEL, type DespatchPassStatus } from '@/lib/orders-shared';
import { clientIp, rateLimit } from '@/lib/rate-limit';

const fmtIstDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(
        new Date(iso),
      )
    : '';

export async function GET(req: Request) {
  const auth = await authorizePermission('verify_payments');
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.error.includes('session') ? 401 : 403, headers: { 'Cache-Control': 'private, no-store' } });
  }
  if (!rateLimit(`export-verified-pis:${auth.profile.id}:${clientIp(req.headers)}`, 30, 60_000).ok) {
    return NextResponse.json({ ok: false, error: 'Too many export requests. Try again in a minute.' }, { status: 429, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const rows = await listVerifiedPisForExport();
  const XLSX = await import('xlsx');
  const data = rows.map((r) => ({
    'PI Number': r.piNumber,
    'PI Status': STATUS_LABEL[r.piStatus] ?? r.piStatus,
    'Locked Date (IST)': fmtIstDate(r.lockedAt),
    'Customer / Business': r.customerBusiness || r.customerName,
    'Contact Name': r.customerName,
    GSTIN: r.customerGstin || '',
    'Grand Total (INR)': r.grandTotal,
    'Verified Amount (INR)': r.verifiedAmount,
    'Advance Paid (INR)': r.advancePaid,
    'Balance Payable (INR)': r.balancePayable,
    'Latest Payment Mode': r.latestMode,
    'Latest Reference / UTR': r.latestReference,
    'Verified At (IST)': fmtIstDate(r.verifiedAt),
    'Verified By': r.verifiedBy || '',
    'Gate Pass #': r.despatchPassNumber || '',
    'Despatch Status': r.despatchStatus ? (DESPATCH_STATUS_LABEL[r.despatchStatus as DespatchPassStatus] ?? r.despatchStatus) : '',
  }));

  const sheet = XLSX.utils.json_to_sheet(
    data.length
      ? data
      : [
          {
            'PI Number': 'No verified PIs yet',
            'PI Status': '',
            'Locked Date (IST)': '',
            'Customer / Business': '',
            'Contact Name': '',
            GSTIN: '',
            'Grand Total (INR)': 0,
            'Verified Amount (INR)': 0,
            'Advance Paid (INR)': 0,
            'Balance Payable (INR)': 0,
            'Latest Payment Mode': '',
            'Latest Reference / UTR': '',
            'Verified At (IST)': '',
            'Verified By': '',
            'Gate Pass #': '',
            'Despatch Status': '',
          },
        ],
  );
  sheet['!cols'] = [
    { wch: 16 },
    { wch: 14 },
    { wch: 20 },
    { wch: 26 },
    { wch: 20 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 24 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Verified PIs');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="indfurn-verified-pis-${stamp}.xlsx"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
