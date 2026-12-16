import { entityOf } from '@/lib/entities';
import { dialDigits, getPublicStaffCard } from '@/lib/staff-card';

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, ' ');

/** "Save Contact": only for an active card whose phone is shown. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const card = await getPublicStaffCard(token);
  if (!card || card.status !== 'ACTIVE' || !card.phone) return new Response('Not found', { status: 404 });
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${esc(card.full_name)}`,
    `N:;${esc(card.full_name)};;;`,
    `ORG:${esc(entityOf(card).value)}`,
    card.designation ? `TITLE:${esc(card.designation)}` : null,
    `TEL;TYPE=CELL:+${dialDigits(card.phone)}`,
    'END:VCARD',
  ].filter(Boolean);
  return new Response(`${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/vcard; charset=utf-8',
      'Content-Disposition': `attachment; filename="${card.employee_code}.vcf"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
