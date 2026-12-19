'use client';

import type { StaffCard } from '@/lib/auth/employee';
import type { CardQr, CardQrEmblem } from '@/lib/qr/card-qr';
import { entityOf } from '@/lib/entities';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { monogram } from '@/lib/qr/monogram';
import { fetchImageBlob } from '@/lib/images/cors-fetch';

/** Code 128 barcode of the Staff ID only (no name, no phone): what the card's 1D barcode holds. */
export async function barcodeDataUrl(code: string, opts: { height?: number; width?: number } = {}): Promise<string> {
  const { default: JsBarcode } = await import('jsbarcode');
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, { format: 'CODE128', displayValue: false, margin: 8, height: opts.height ?? 90, width: opts.width ?? 3, background: '#ffffff', lineColor: '#000000' });
  return canvas.toDataURL('image/png');
}

/** The public verification link a card's QR holds. */
export function cardLink(token: string): string {
  return `${getQrBaseUrl()}/id/${token}`;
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
        if (!data) emblemPictures.delete(src); // tried again next time
        return data;
      });
    emblemPictures.set(src, picture);
  }
  return picture;
}

/** The first emblem of the code that loads, as a data URL. Null when none does: the white circle then stays empty. */
async function loadEmblem(qr: CardQr): Promise<(CardQrEmblem & { picture: string }) | null> {
  for (const emblem of qr.emblems) {
    const picture = await pictureDataUrl(emblem.src);
    if (picture) return { ...emblem, picture };
  }
  return null;
}

/**
 * The staff QR as a PNG (rounded dots, company emblem, 4-module quiet zone), at least 1024px so it prints sharp. A phone
 * camera opens the public ID card from a card link.
 */
export async function staffQrDataUrl(text: string, organisation?: string | null, width = 1024): Promise<string> {
  const { CARD_QR_QUIET, cardQr } = await import('@/lib/qr/card-qr');
  const qr = cardQr(text, organisation);
  const emblem = await loadEmblem(qr);
  const modules = qr.size + 2 * CARD_QR_QUIET;
  const px = Math.ceil(Math.max(width, 1024) / modules);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = modules * px;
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
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, emblem.x, emblem.y, emblem.side, emblem.side);
  }
  return canvas.toDataURL('image/png');
}

/** What a card's QR holds: the public link. Without a token (never for a stored person) it holds the Staff ID. */
const cardQrText = (card: StaffCard) => (card.card_token ? cardLink(card.card_token) : card.employee_code);

/** The QR of one person's card, in their company's style. */
export function cardQrDataUrl(card: StaffCard): Promise<string> {
  return staffQrDataUrl(cardQrText(card), entityOf(card).value);
}

/** The portrait cropped to 4:5 as JPEG (jsPDF cannot embed WebP everywhere). Null when it cannot be loaded. */
async function portraitDataUrl(url: string): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(await fetchImageBlob(url));
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // A cropper portrait is already exactly 4:5, so `scale` fits it edge to edge and nothing is sliced off. An older photo of
    // another shape is still centre-cropped to 4:5.
    const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.imageSmoothingQuality = 'high'; // a 600 x 750 portrait is shrunk almost by half
    ctx.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}

const CARD_W = 85.6; // CR80 landscape, mm
const CARD_H = 54;
const MASTHEAD_MM = (9 * 25.4) / 72; // the card's 9 pt masthead
/** The QR with its 4-module quiet zone, top right: the code itself prints at about 30 mm. */
const QR_SIDE = 35.4;
const QR_X = CARD_W - QR_SIDE - 0.15;
const QR_Y = 0.5;
/** Name and details sit between the portrait and the QR's quiet zone. */
const TEXT_X = 24;
const TEXT_W = QR_X - TEXT_X - 0.3;

/**
 * A company masthead (INDFURN or VINMORE) in the wordmark face (`--font-wordmark`, the file the screen uses), drawn to a picture
 * because jsPDF only carries built-in fonts. Same spacing as `.font-wordmark`. Null when the face cannot be loaded: the card
 * prints Helvetica.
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
    ctx.font = font; // resizing a canvas resets its state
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

/**
 * One CR80 page per employee: portrait and details on the left, the verification QR on the right, the Staff ID barcode along the bottom.
 * Role and password are never printed or encoded.
 */
export async function buildIdCardPdf(cards: StaffCard[]): Promise<Blob> {
  const [{ jsPDF }, { cardQr, drawCardQrPdf }] = await Promise.all([import('jspdf'), import('@/lib/qr/card-qr')]);
  const doc = new jsPDF({ unit: 'mm', format: [CARD_W, CARD_H], orientation: 'landscape', compress: true });
  const marks = new Map<string, Awaited<ReturnType<typeof wordmarkPicture>>>();
  for (let i = 0; i < cards.length; i++) {
    if (i > 0) doc.addPage([CARD_W, CARD_H], 'landscape');
    const c = cards[i];
    const qr = cardQr(cardQrText(c), entityOf(c).value);
    const [emblem, bar, photo] = await Promise.all([
      loadEmblem(qr),
      barcodeDataUrl(c.employee_code, { height: 80, width: 3 }),
      c.photo_url ? portraitDataUrl(c.photo_url) : Promise.resolve(null),
    ]);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const entity = entityOf(c);
    if (!marks.has(entity.masthead)) marks.set(entity.masthead, await wordmarkPicture(entity.masthead));
    const mark = marks.get(entity.masthead);
    if (mark) doc.addImage(mark.data, 'PNG', 5, 7 - mark.baseline, mark.width, mark.height, `wordmark-${entity.masthead}`);
    else doc.text(entity.masthead, 5, 7);

    if (photo) doc.addImage(photo, 'JPEG', 5, 10, 17, 21.25);
    else {
      doc.setDrawColor(180);
      doc.rect(5, 10, 17, 21.25);
      doc.setFontSize(16);
      doc.text(monogram(c.full_name), 13.5, 22.5, { align: 'center' });
    }

    // Every detail is printed, always (blood group and emergency number are last): text gives way instead, first in size, then
    // in line spacing. A line that is only a little too wide gets a little smaller before it wraps.
    const fitted = (text: string, size: number, min: number) => {
      doc.setFontSize(size);
      const width = doc.getTextWidth(text);
      return width > TEXT_W ? Math.max(min, (size * TEXT_W) / width) : size;
    };
    const wrap = (text: string, size: number) => {
      doc.setFontSize(size);
      return doc.splitTextToSize(text, TEXT_W) as string[];
    };
    const mmPerPt = 25.4 / 72;

    // One line when it nearly fits, otherwise two, small enough that no word is broken in the middle.
    let nameSize = fitted(c.full_name, 10, 8.5);
    let name = wrap(c.full_name, nameSize);
    if (name.length > 1) {
      nameSize = Math.min(...c.full_name.split(/\s+/).map((word) => fitted(word, 8.5, 5)));
      name = wrap(c.full_name, nameSize);
      while (name.length > 2 && nameSize > 5) {
        nameSize -= 0.25;
        name = wrap(c.full_name, nameSize);
      }
    }
    name = name.slice(0, 2);
    const nameY = name.length > 1 ? 13 : 14;
    doc.setFontSize(nameSize);
    doc.text(name, TEXT_X, nameY, { lineHeightFactor: 1.12 });

    doc.setFont('helvetica', 'normal');
    // With an address to print, the details stop a little higher and leave it the strip above the barcode.
    const address = entity.address?.trim();
    const floor = address ? 33.2 : 36;
    const top = name.length > 1 ? nameY + nameSize * mmPerPt * 1.12 + 3.4 : 19.2;
    const details = [c.designation, c.department, c.employee_code && `ID  ${c.employee_code}`, c.doj && `DOJ  ${c.doj.split('-').reverse().join('-')}`, c.blood_group && `Blood  ${c.blood_group}`, c.emergency_phone && `Emergency  ${c.emergency_phone}`].filter((line): line is string => !!line);
    for (let size = 6.5; ; size -= 0.1) {
      const rows = details.flatMap((line) => {
        const lineSize = fitted(line, size, size - 0.9);
        return wrap(line, lineSize).map((text) => ({ text, size: lineSize }));
      });
      const step = rows.length > 1 ? Math.min(3.2, (floor - top) / (rows.length - 1)) : 3.2;
      if (step < size * mmPerPt * 1.08 && size > 4.5) continue;
      rows.forEach((row, n) => {
        doc.setFontSize(row.size);
        doc.text(row.text, TEXT_X, top + n * step);
      });
      break;
    }

    drawCardQrPdf(doc, qr, QR_X, QR_Y, QR_SIDE, emblem);
    doc.setFillColor(0, 0, 0);
    if (address) {
      doc.setFontSize(5);
      doc.text((doc.splitTextToSize(address, QR_X - 5.5) as string[]).slice(0, 2), 5, 35.6, { lineHeightFactor: 1.1 });
    }
    doc.addImage(bar, 'PNG', 5, 38, 76, 12);
    doc.setFontSize(6);
    doc.text(c.employee_code, CARD_W / 2, 52.4, { align: 'center' });
  }
  return doc.output('blob');
}
