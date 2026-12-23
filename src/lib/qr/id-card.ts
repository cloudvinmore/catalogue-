'use client';

import type { StaffCard } from '@/lib/auth/employee';
import type { CardQr, CardQrEmblem, CardQrStyle } from '@/lib/qr/card-qr';
import { canCode128, code128Widths } from '@/lib/qr/code128';
import { entityOf } from '@/lib/entities';
import { buildPermanentCardQrUrl, getQrBaseUrl } from '@/lib/qr/base-url';
import { monogram } from '@/lib/qr/monogram';
import { fetchImageBlob } from '@/lib/images/cors-fetch';
import { formatDialNumber, dialDigits } from '@/lib/staff-pass';

/** Code 128 barcode of the Staff ID only (no name, no phone): what the card's 1D barcode holds. */
export async function barcodeDataUrl(code: string, opts: { height?: number; width?: number } = {}): Promise<string> {
  const { default: JsBarcode } = await import('jsbarcode');
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, {
    format: 'CODE128',
    displayValue: false,
    margin: 8,
    height: opts.height ?? 90,
    width: opts.width ?? 3,
    background: '#ffffff',
    lineColor: '#000000',
  });
  return canvas.toDataURL('image/png');
}

/** True vector SVG Code 128 barcode with 10-module quiet zones on both sides (for CorelDRAW / Illustrator). */
export function barcodeSvg(code: string, opts?: { height?: number }): string | null {
  if (!canCode128(code)) return null;
  const quiet = 10;
  const h = opts?.height ?? 60;
  const widths = code128Widths(code);
  let x = quiet;
  let d = '';
  widths.forEach((w, i) => {
    if (i % 2 === 0) d += `M${x} 0h${w}v${h}h-${w}z`;
    x += w;
  });
  const totalW = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${h}" width="${totalW * 4}" height="${h * 4}" shape-rendering="crispEdges"><rect width="${totalW}" height="${h}" fill="#FFFFFF"/><path d="${d}" fill="#000000"/></svg>`;
}

/** The public verification link a card's QR holds (lowercase `/id/` form for browser links). */
export function cardLink(token: string): string {
  return `${getQrBaseUrl()}/id/${token.toLowerCase()}`;
}

const emblemPictures = new Map<string, Promise<string | null>>();

function pictureDataUrl(src: string): Promise<string | null> {
  let picture = emblemPictures.get(src);
  if (!picture) {
    picture = fetch(src)
      .then(async (res) => {
        const blob = res.ok ? await res.blob() : null;
        if (!blob?.type.startsWith('image/')) return null;
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      })
      .catch(() => null)
      .then((data) => {
        if (!data) emblemPictures.delete(src); // retry next time once uploaded
        return data;
      });
    emblemPictures.set(src, picture);
  }
  return picture;
}

/** True when `public/icons/qr-emblem-vinmore.png` is present and serves an image. Never falls back to INDFURN. */
export async function checkVinmoreEmblem(): Promise<boolean> {
  try {
    const res = await fetch('/icons/qr-emblem-vinmore.png', { method: 'HEAD', cache: 'no-store' });
    return res.ok && (res.headers.get('content-type') ?? '').startsWith('image/');
  } catch {
    return false;
  }
}

/** The company's own emblem as a data URL, or null when missing (clean white circle remains empty). */
async function loadEmblem(qr: CardQr): Promise<(CardQrEmblem & { picture: string }) | null> {
  for (const emblem of qr.emblems) {
    const picture = await pictureDataUrl(emblem.src);
    if (picture) return { ...emblem, picture };
  }
  return null;
}

/**
 * The staff QR as a PNG (rounded dots, optional company emblem, 4-module quiet zone), at least 1024px so it prints sharp.
 * Pass `{ exactSize: true }` with `width = 2048` to produce an exact 2048 × 2048 px file for CorelDRAW / Photoshop / Illustrator.
 */
export async function staffQrDataUrl(
  text: string,
  organisation?: string | null,
  width = 1024,
  opts?: { style?: CardQrStyle; exactSize?: boolean },
): Promise<string> {
  const { CARD_QR_QUIET, cardQr } = await import('@/lib/qr/card-qr');
  const qr = cardQr(text, organisation, { style: opts?.style });
  const emblem = qr.badge ? await loadEmblem(qr) : null;
  const modules = qr.size + 2 * CARD_QR_QUIET;
  const target = Math.max(width, 1024);
  const canvas = document.createElement('canvas');
  const px = opts?.exactSize ? target / modules : Math.ceil(target / modules);
  canvas.width = canvas.height = opts?.exactSize ? target : modules * px;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the QR code.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(px, px);
  ctx.translate(CARD_QR_QUIET, CARD_QR_QUIET);
  ctx.fillStyle = '#000000';
  ctx.fill(new Path2D(qr.path), 'evenodd');
  if (emblem) {
    const img = new Image();
    img.src = emblem.picture;
    await img.decode();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, emblem.x, emblem.y, emblem.side, emblem.side);
  }
  return canvas.toDataURL('image/png');
}

/** Standalone vector SVG of a staff verification QR with optional embedded PNG emblem (for CorelDRAW / Illustrator / Photoshop). */
export async function staffQrSvg(text: string, organisation?: string | null, title?: string, opts?: { style?: CardQrStyle }): Promise<string> {
  const { cardQr, cardQrSvg } = await import('@/lib/qr/card-qr');
  const qr = cardQr(text, organisation, { style: opts?.style });
  const emblem = qr.badge ? await loadEmblem(qr) : null;
  return cardQrSvg(qr, emblem, { title });
}

/** Strict permanent QR payload for a card: throws if `card_token` is missing or origin is unsafe (no silent fallback to Staff ID). */
function permanentQrText(card: StaffCard, opts?: { allowUnsafeOrigin?: boolean }): string {
  return buildPermanentCardQrUrl(card.card_token, { allowUnsafeOrigin: opts?.allowUnsafeOrigin });
}

/** Preview QR for on-screen display inside the app (uses current browser/configured origin for previews). */
export function cardQrDataUrl(card: StaffCard, style: CardQrStyle = 'logo'): Promise<string> {
  if (!card.card_token) return Promise.reject(new Error('This card has no verification token.'));
  return staffQrDataUrl(cardLink(card.card_token), entityOf(card).value, 1024, { style });
}

/**
 * The portrait cropped to 4:5 as JPEG (jsPDF / CorelDRAW / Photoshop universal format).
 * Exports at full 600 × 750 resolution by default so both horizontal and vertical print layouts stay razor sharp.
 */
export async function portraitDataUrl(url: string, opts?: { width?: number; height?: number; quality?: number }): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(await fetchImageBlob(url));
    const canvas = document.createElement('canvas');
    canvas.width = opts?.width ?? 600;
    canvas.height = opts?.height ?? 750;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', opts?.quality ?? 0.92);
  } catch {
    return null;
  }
}

export type CardPdfLayout = 'horizontal_front' | 'horizontal_duplex' | 'vertical_duplex';
export type EmergencyPrintPolicy = 'hide' | 'opted_in' | 'all';

export type PrintableStaffCard = StaffCard & {
  show_phone_on_card?: boolean;
  show_emergency_on_card?: boolean;
  desk_phone?: string | null;
};

export type CardPdfOptions = {
  layout?: CardPdfLayout;
  bleedMm?: 0 | 3;
  qrStyle?: CardQrStyle;
  emergencyPolicy?: EmergencyPrintPolicy;
  includeDoj?: boolean;
  allowUnsafeOrigin?: boolean;
};

const H_W = 85.6; // CR80 landscape trim, mm
const H_H = 54;
const V_W = 54; // CR80 portrait trim, mm
const V_H = 85.6;
const MASTHEAD_MM = (9 * 25.4) / 72; // 9 pt masthead
const QR_SIDE = 35.4; // 29.62 mm code + 4-module quiet zone

/**
 * A company masthead (INDFURN or VINMORE) in `--font-wordmark` drawn to canvas because jsPDF only embeds built-in fonts.
 */
async function wordmarkPicture(word: string): Promise<{ data: string; width: number; height: number; baseline: number } | null> {
  try {
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-wordmark').trim();
    if (!family) return null;
    const size = 160;
    const font = `600 ${size}px ${family}`;
    if (!(await document.fonts.load(font, word)).length) return null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const letters = [...word];
    const gap = size * 0.2;
    ctx.font = font;
    const widths = letters.map((letter) => ctx.measureText(letter).width);
    canvas.width = Math.ceil(widths.reduce((sum, w) => sum + w, 0) + gap * (letters.length - 1));
    canvas.height = size;
    ctx.font = font;
    ctx.fillStyle = '#000000';
    const baseline = size * 0.8;
    let x = 0;
    letters.forEach((letter, i) => {
      ctx.fillText(letter, x, baseline);
      x += widths[i] + gap;
    });
    const mm = MASTHEAD_MM / size;
    return { data: canvas.toDataURL('image/png'), width: canvas.width * mm, height: size * mm, baseline: baseline * mm };
  } catch {
    return null;
  }
}

function drawCropMarks(doc: InstanceType<typeof import('jspdf').jsPDF>, bleed: number, trimW: number, trimH: number) {
  if (bleed <= 0) return;
  const gap = 0.8;
  const len = Math.max(1, bleed - gap - 0.2);
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.15);
  const corners = [
    [bleed, bleed, -1, -1],
    [bleed + trimW, bleed, 1, -1],
    [bleed, bleed + trimH, -1, 1],
    [bleed + trimW, bleed + trimH, 1, 1],
  ] as const;
  for (const [cx, cy, dx, dy] of corners) {
    doc.line(cx + dx * gap, cy, cx + dx * (gap + len), cy);
    doc.line(cx, cy + dy * gap, cx, cy + dy * (gap + len));
  }
}

function shouldShowEmergency(card: PrintableStaffCard, policy: EmergencyPrintPolicy): boolean {
  if (policy === 'hide') return false;
  if (policy === 'opted_in') return card.show_emergency_on_card === true;
  return true;
}

function formatDeskLine(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const d = dialDigits(raw);
  return d ? formatDialNumber(d) : raw.trim();
}

/**
 * Builds a CR80 print-ready PDF (optionally with 3 mm bleed & crop marks, duplex back side, and horizontal or vertical layout).
 * Fails closed if any card lacks a valid 48-hex `card_token` or if the QR domain is unsafe without explicit draft opt-in.
 */
export async function buildIdCardPdf(cards: PrintableStaffCard[], opts: CardPdfOptions = {}): Promise<Blob> {
  const layout: CardPdfLayout = opts.layout ?? 'horizontal_front';
  const bleed = opts.bleedMm ?? 0;
  const qrStyle: CardQrStyle = opts.qrStyle === 'plain' ? 'plain' : 'logo';
  const emergencyPolicy: EmergencyPrintPolicy = opts.emergencyPolicy ?? 'all';
  const includeDoj = opts.includeDoj ?? true;
  const allowUnsafeOrigin = opts.allowUnsafeOrigin ?? false;

  const isVertical = layout === 'vertical_duplex';
  const duplex = layout !== 'horizontal_front';
  const trimW = isVertical ? V_W : H_W;
  const trimH = isVertical ? V_H : H_H;
  const pageW = trimW + 2 * bleed;
  const pageH = trimH + 2 * bleed;
  const orientation = isVertical ? 'portrait' : 'landscape';

  const [{ jsPDF }, { cardQr, drawCardQrPdf }] = await Promise.all([import('jspdf'), import('@/lib/qr/card-qr')]);
  const doc = new jsPDF({ unit: 'mm', format: [pageW, pageH], orientation, compress: true });
  const marks = new Map<string, Awaited<ReturnType<typeof wordmarkPicture>>>();

  let pageIndex = 0;
  const nextPage = () => {
    if (pageIndex > 0) doc.addPage([pageW, pageH], orientation);
    pageIndex += 1;
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, pageH, 'F');
    drawCropMarks(doc, bleed, trimW, trimH);
  };

  const mmPerPt = 25.4 / 72;

  for (const c of cards) {
    // Strictly validate token + origin before drawing a single page (no silent fallback to employee_code).
    const qrPayload = permanentQrText(c, { allowUnsafeOrigin });
    const entity = entityOf(c);
    const qr = cardQr(qrPayload, entity.value, { style: qrStyle });
    const [emblem, bar, photo] = await Promise.all([
      qr.badge ? loadEmblem(qr) : Promise.resolve(null),
      barcodeDataUrl(c.employee_code, { height: 80, width: 3 }),
      c.photo_url ? portraitDataUrl(c.photo_url, { width: 600, height: 750, quality: 0.92 }) : Promise.resolve(null),
    ]);
    if (!marks.has(entity.masthead)) marks.set(entity.masthead, await wordmarkPicture(entity.masthead));
    const mark = marks.get(entity.masthead);

    const showEm = shouldShowEmergency(c, emergencyPolicy);
    const blood = showEm ? c.blood_group?.trim() || null : null;
    const emergency = showEm ? c.emergency_phone?.trim() || null : null;
    const dojText = includeDoj && c.doj ? c.doj.split('-').reverse().join('-') : null;
    const workPhone = c.show_phone_on_card && c.phone?.trim() ? c.phone.trim() : null;
    const address = entity.address?.trim() || null;
    const deskText = formatDeskLine(c.desk_phone);

    const drawMasthead = (x: number, y: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(0, 0, 0);
      if (mark) doc.addImage(mark.data, 'PNG', x, y - mark.baseline, mark.width, mark.height, `wordmark-${entity.masthead}`);
      else doc.text(entity.masthead, x, y);
    };

    const fitted = (text: string, size: number, min: number, maxW: number) => {
      doc.setFontSize(size);
      const w = doc.getTextWidth(text);
      return w > maxW ? Math.max(min, (size * maxW) / w) : size;
    };
    const wrap = (text: string, size: number, maxW: number) => {
      doc.setFontSize(size);
      return doc.splitTextToSize(text, maxW) as string[];
    };

    if (!isVertical) {
      // -------- HORIZONTAL FRONT (exact CR80 geometry) --------
      nextPage();
      const ox = bleed;
      const oy = bleed;
      const qrX = ox + H_W - QR_SIDE - 0.15;
      const qrY = oy + 0.5;
      const textX = ox + 24;
      const textW = duplex ? ox + H_W - 5 - textX : qrX - textX - 0.3;

      drawMasthead(ox + 5, oy + 7);
      // Thin brass accent bar along left edge
      doc.setFillColor(184, 150, 74);
      doc.rect(ox, oy, 1.6, H_H, 'F');

      if (photo) doc.addImage(photo, 'JPEG', ox + 5, oy + 10, 17, 21.25);
      else {
        doc.setDrawColor(180);
        doc.rect(ox + 5, oy + 10, 17, 21.25);
        doc.setFontSize(16);
        doc.setTextColor(0, 0, 0);
        doc.text(monogram(c.full_name), ox + 13.5, oy + 22.5, { align: 'center' });
      }

      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'bold');
      let nameSize = fitted(c.full_name, duplex ? 11.5 : 10, 8.5, textW);
      let name = wrap(c.full_name, nameSize, textW);
      if (name.length > 1) {
        nameSize = Math.min(...c.full_name.split(/\s+/).map((word) => fitted(word, duplex ? 9.5 : 8.5, 5, textW)));
        name = wrap(c.full_name, nameSize, textW);
        while (name.length > 2 && nameSize > 5) {
          nameSize -= 0.25;
          name = wrap(c.full_name, nameSize, textW);
        }
      }
      name = name.slice(0, 2);
      const nameY = name.length > 1 ? oy + 13 : oy + 14;
      doc.setFontSize(nameSize);
      doc.text(name, textX, nameY, { lineHeightFactor: 1.12 });

      doc.setFont('helvetica', 'normal');
      const top = name.length > 1 ? nameY + nameSize * mmPerPt * 1.12 + 3.4 : oy + 19.2;
      if (!duplex) {
        const floor = address ? oy + 33.2 : oy + 36;
        const details = [
          c.designation,
          c.department,
          c.employee_code && `ID  ${c.employee_code}`,
          dojText && `DOJ  ${dojText}`,
          blood && `Blood  ${blood}`,
          emergency && `Emergency  ${emergency}`,
        ].filter((line): line is string => !!line);
        for (let size = 6.5; ; size -= 0.1) {
          const rows = details.flatMap((line) => {
            const lineSize = fitted(line, size, size - 0.9, textW);
            return wrap(line, lineSize, textW).map((text) => ({ text, size: lineSize }));
          });
          const step = rows.length > 1 ? Math.min(3.2, (floor - top) / (rows.length - 1)) : 3.2;
          if (step < size * mmPerPt * 1.08 && size > 4.5) continue;
          rows.forEach((row, n) => {
            doc.setFontSize(row.size);
            doc.text(row.text, textX, top + n * step);
          });
          break;
        }
        drawCardQrPdf(doc, qr, qrX, qrY, QR_SIDE, emblem);
        doc.setTextColor(0, 0, 0);
        if (address) {
          doc.setFontSize(5);
          doc.text(wrap(address, 5, qrX - ox - 5.5).slice(0, 2), ox + 5, oy + 35.6, { lineHeightFactor: 1.1 });
        }
        doc.addImage(bar, 'PNG', ox + 5, oy + 38, 76, 12);
        doc.setFontSize(6);
        doc.text(c.employee_code, ox + H_W / 2, oy + 52.4, { align: 'center' });
      } else {
        // Duplex Front: spacious typography + clean barcode band
        const frontDetails = [
          c.designation,
          c.department,
          `Company  ${entity.label}`,
          `Staff ID  ${c.employee_code}`,
          workPhone && `Phone  ${workPhone}`,
        ].filter((line): line is string => !!line);
        let yCursor = top;
        doc.setFontSize(7.5);
        for (const line of frontDetails) {
          const lines = wrap(line, 7.5, textW).slice(0, 2);
          doc.text(lines, textX, yCursor, { lineHeightFactor: 1.2 });
          yCursor += lines.length * 3.3;
        }
        doc.setFontSize(5.5);
        doc.setTextColor(95, 95, 95);
        doc.text(`OFFICIAL REPRESENTATIVE OF ${entity.masthead}`, ox + 5, oy + 35.5);
        doc.setTextColor(0, 0, 0);
        doc.addImage(bar, 'PNG', ox + 5, oy + 38, 76, 11.5);
        doc.setFontSize(6.5);
        doc.text(c.employee_code, ox + H_W / 2, oy + 52.2, { align: 'center' });

        // -------- HORIZONTAL BACK (full ~30 mm permanent QR + emergency/DOJ + notice) --------
        nextPage();
        doc.setFillColor(184, 150, 74);
        doc.rect(ox, oy, 1.6, H_H, 'F');
        drawCardQrPdf(doc, qr, ox + H_W - QR_SIDE - 1.5, oy + (H_H - QR_SIDE) / 2, QR_SIDE, emblem);

        const bx = ox + 5;
        const bw = H_W - QR_SIDE - 8.5;
        drawMasthead(bx, oy + 7);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.text('SCAN TO VERIFY IDENTITY LIVE', bx, oy + 12);

        doc.setFont('helvetica', 'normal');
        const backRows = [
          `Staff ID: ${c.employee_code}`,
          dojText && `Date of Joining: ${dojText}`,
          blood && `Blood Group: ${blood}`,
          emergency && `Emergency: ${emergency}`,
          deskText && `Office Desk: ${deskText}`,
        ].filter((line): line is string => !!line);
        let by = oy + 18;
        for (const row of backRows) {
          const isEmergency = row.startsWith('Blood') || row.startsWith('Emergency');
          doc.setFont('helvetica', isEmergency ? 'bold' : 'normal');
          doc.setTextColor(isEmergency ? 140 : 20, isEmergency ? 30 : 20, isEmergency ? 30 : 20);
          const wrapped = wrap(row, 6.8, bw).slice(0, 2);
          doc.text(wrapped, bx, by, { lineHeightFactor: 1.2 });
          by += wrapped.length * 3.4;
        }
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(70, 70, 70);
        const noticeLines: string[] = [`This official pass is the property of ${entity.label}. Status is verified live at scan time.`];
        if (address) noticeLines.push(address);
        doc.setFontSize(5.2);
        doc.text(wrap(noticeLines.join(' '), 5.2, bw).slice(0, 5), bx, oy + H_H - 9, { lineHeightFactor: 1.22 });
      }
    } else {
      // -------- VERTICAL FRONT (CR80 portrait 54 × 85.6 mm) --------
      nextPage();
      const ox = bleed;
      const oy = bleed;
      doc.setFillColor(184, 150, 74);
      doc.rect(ox, oy, V_W, 2.2, 'F');
      // Subtle punch-slot clearance guideline area above masthead (y = 0..8mm)
      drawMasthead(ox + 5, oy + 14.5);

      const pw = 24;
      const ph = 30;
      const px = ox + (V_W - pw) / 2;
      const py = oy + 18;
      if (photo) doc.addImage(photo, 'JPEG', px, py, pw, ph);
      else {
        doc.setDrawColor(180);
        doc.rect(px, py, pw, ph);
        doc.setFontSize(18);
        doc.setTextColor(0, 0, 0);
        doc.text(monogram(c.full_name), ox + V_W / 2, py + ph / 2 + 2, { align: 'center' });
      }

      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'bold');
      const vTextW = V_W - 8;
      let vNameSize = fitted(c.full_name.toUpperCase(), 11, 7, vTextW);
      let vName = wrap(c.full_name.toUpperCase(), vNameSize, vTextW).slice(0, 2);
      if (vName.length > 1) {
        vNameSize = Math.min(vNameSize, 9.2);
        vName = wrap(c.full_name.toUpperCase(), vNameSize, vTextW).slice(0, 2);
      }
      doc.setFontSize(vNameSize);
      doc.text(vName, ox + V_W / 2, py + ph + 6.5, { align: 'center', lineHeightFactor: 1.15 });

      let vy = py + ph + 6.5 + vName.length * vNameSize * mmPerPt * 1.18 + 1;
      doc.setFont('helvetica', 'normal');
      if (c.designation) {
        const dLines = wrap(c.designation, 7.6, vTextW).slice(0, 2);
        doc.setFontSize(7.6);
        doc.setTextColor(65, 65, 65);
        doc.text(dLines, ox + V_W / 2, vy, { align: 'center', lineHeightFactor: 1.18 });
        vy += dLines.length * 3.4;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(0, 0, 0);
      const sub = [c.department, entity.label].filter(Boolean).join(' · ');
      if (sub) doc.text(wrap(sub, 7, vTextW).slice(0, 1), ox + V_W / 2, vy + 0.8, { align: 'center' });

      // Code 128 barcode + Staff ID pinned near bottom
      doc.addImage(bar, 'PNG', ox + 6, oy + V_H - 18.5, V_W - 12, 9.5);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text(c.employee_code, ox + V_W / 2, oy + V_H - 6.2, { align: 'center' });

      // -------- VERTICAL BACK (full ~29.6 mm permanent QR + emergency/DOJ + notice) --------
      nextPage();
      doc.setFillColor(184, 150, 74);
      doc.rect(ox, oy, V_W, 2.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(80, 80, 80);
      doc.text('SCAN TO VERIFY IDENTITY LIVE', ox + V_W / 2, oy + 11.5, { align: 'center' });

      const vQrSide = 35.4; // exact 29.62 mm QR code + 4-module quiet zone
      drawCardQrPdf(doc, qr, ox + (V_W - vQrSide) / 2, oy + 13.5, vQrSide, emblem);

      let vby = oy + 52.5;
      const vRows = [
        `ID: ${c.employee_code}`,
        workPhone && `Phone: ${workPhone}`,
        dojText && `Date of Joining: ${dojText}`,
        blood && `Blood Group: ${blood}`,
        emergency && `Emergency: ${emergency}`,
        deskText && `Office Desk: ${deskText}`,
      ].filter((line): line is string => !!line);
      for (const row of vRows) {
        const isEm = row.startsWith('Blood') || row.startsWith('Emergency');
        doc.setFont('helvetica', isEm ? 'bold' : 'normal');
        doc.setTextColor(isEm ? 140 : 20, isEm ? 30 : 20, isEm ? 30 : 20);
        const lines = wrap(row, 6.8, V_W - 8).slice(0, 2);
        doc.text(lines, ox + V_W / 2, vby, { align: 'center', lineHeightFactor: 1.18 });
        vby += lines.length * 3.4;
      }

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(80, 80, 80);
      doc.setFontSize(5.2);
      const vNotice = [`Official property of ${entity.label}. Verified live at scan time.`, address].filter(Boolean).join(' ');
      doc.text(wrap(vNotice, 5.2, V_W - 9).slice(0, 4), ox + V_W / 2, oy + V_H - 9.5, { align: 'center', lineHeightFactor: 1.2 });
    }
  }

  return doc.output('blob');
}
