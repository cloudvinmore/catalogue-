import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { TRACE_CODE_RE } from '@/lib/dealer/trace-code';
import type { LookbookProduct } from '@/lib/lookbook-shared';
import { loadPdfThumbs } from '@/lib/pdf/pdf-images';
import { assertPriceFree } from '@/lib/price-guard';
import { cardQr, drawCardQrPdf, type CardQr, type CardQrEmblem } from '@/lib/qr/card-qr';
import { shownSpecRows } from '@/lib/specs';
import type { Brand } from '@/lib/types';

export type LookbookMeta = {
  customerName?: string | null;
  /** Where the customer is, printed under their name on the cover. Never stored. */
  customerLocation?: string | null;
  note?: string | null;
  salespersonName?: string | null;
  salespersonPhone?: string | null;
  /** LB-YYYY-NNNN from log_lookbook_share: printed on the cover and in every footer. */
  ref?: string | null;
  /** Who prepared it: "INDFURN" staff or a dealer login. Printed as "by <name>". */
  preparedBy?: string | null;
  /**
   * Staff lookbooks only, opt-in: the salesperson's public card (`<base>/id/<token>`). With it the PDF closes with a contact
   * block (portrait + a QR to the card). Never set for the owner or a dealer lookbook.
   */
  contactCardUrl?: string | null;
  /** Signed URL of the same person's portrait (staff-avatars), drawn in the contact block. */
  contactPhoto?: string | null;
  /** The same person's company: whose emblem sits in the middle of the QR. INDFURN when empty. */
  contactOrganisation?: string | null;
  /**
   * Staff lookbooks only: the 6-character login part of the maker's trace code (`staffLoginRef`), printed as "Ref · XXXXXX" at the
   * end of every footer, so a leaked PDF names the login that made it. Never set for the owner or a dealer lookbook. Price-free.
   */
  staffRef?: string | null;
};

/** The first emblem of the code that is in public/ (traced into this route by next.config.ts). Null leaves the circle empty. */
async function loadEmblem(qr: CardQr): Promise<(CardQrEmblem & { picture: Uint8Array }) | null> {
  for (const emblem of qr.emblems) {
    try {
      return { ...emblem, picture: new Uint8Array(await readFile(path.join(process.cwd(), 'public', 'icons', path.basename(emblem.src)))) };
    } catch {
      /* not added yet: try the next one */
    }
  }
  return null;
}

const COLOUR_DISCLAIMER =
  'Colours and finishes are shown as accurately as photography and screens allow. Natural materials, production batches and lighting can make the delivered piece differ slightly in shade, grain and texture. Please see a physical sample when an exact colour match matters.';

const CARD_URL_RE = /^https?:\/\/[^\s/?#]+\/id\/[0-9a-f]{48}$/;

type Rgb = [number, number, number];

const SPEC_PRIORITY = ['dimensions', 'seat_height', 'frame_material', 'finish', 'availability', 'moq', 'packing', 'assembly', 'warranty', 'leg_base', 'weight', 'box_dimensions', 'care', 'manufacturer'];
const specRank = (key: string) => {
  const i = SPEC_PRIORITY.indexOf(key);
  return i < 0 ? SPEC_PRIORITY.length : i;
};

const INK: Rgb = [26, 23, 20];
const INK_2: Rgb = [61, 56, 50];
const MUTED: Rgb = [98, 91, 82];
const HAIR: Rgb = [228, 222, 211];
const HAIR_STRONG: Rgb = [201, 193, 179];
const MAT: Rgb = [244, 241, 235];
const SURFACE: Rgb = [255, 255, 255];
const GOLD: Rgb = [184, 135, 70];

/**
 * The official VESLA / Wonderwud wordmarks (public/brands, traced into both lookbook routes by next.config.ts). `height` is in mm;
 * neither artwork has a descender, so the bottom edge sits on the text baseline. General has no artwork and stays text.
 */
const WORDMARK_FILES: Partial<Record<Brand, { file: string; height: number }>> = {
  WESTLA: { file: 'vesla-white.png', height: 3 },
  WONDERWOOD: { file: 'wonderwud-white.png', height: 4 },
};

type Wordmark = { png: Uint8Array; ratio: number; height: number };

/** The artwork is white on transparent: keep its alpha and fill it with ink for the white page. Missing = the name is typed. */
async function loadWordmarks(brands: Brand[]): Promise<Map<Brand, Wordmark>> {
  const out = new Map<Brand, Wordmark>();
  for (const brand of new Set(brands)) {
    const mark = WORDMARK_FILES[brand];
    if (!mark) continue;
    try {
      const sharp = (await import('sharp')).default;
      const art = sharp(await readFile(path.join(process.cwd(), 'public', 'brands', mark.file))).ensureAlpha();
      const { data, info } = await art.extractChannel(3).raw().toBuffer({ resolveWithObject: true });
      const { width, height } = info;
      const png = await sharp({ create: { width, height, channels: 3, background: { r: INK[0], g: INK[1], b: INK[2] } } })
        .joinChannel(data, { raw: { width, height, channels: 1 } })
        .png()
        .toBuffer();
      out.set(brand, { png: new Uint8Array(png), ratio: width / height, height: mark.height });
    } catch {
      /* fall back to the typed name */
    }
  }
  return out;
}

const BRAND_DOT: Record<Brand, Rgb> = {
  WESTLA: [176, 63, 31],
  WONDERWOOD: [22, 60, 43],
  GENERAL: [107, 110, 98],
};

const W = 210;
const H = 297;
const M = 14;
const CONTENT_W = W - M * 2;
const RIGHT = W - M;

function parseHexRgb(hex: string | null): Rgb | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

/** Strips any unintended rupee glyph as a belt-and-suspenders guard on editorial copy. */
function safeEditorialText(value: string): string {
  return value.replaceAll('₹', ' ').replace(/\s+/g, ' ').trim();
}

export async function buildLookbookPdf(
  products: LookbookProduct[],
  meta: LookbookMeta = {},
): Promise<{ bytes: Uint8Array; filename: string }> {
  // Defence-in-depth: fail closed if any price field ever reaches the Lookbook generator.
  assertPriceFree({ products, meta }, 'buildLookbookPdf');

  const cleanCardUrl = meta.contactCardUrl && CARD_URL_RE.test(meta.contactCardUrl) ? meta.contactCardUrl : '';
  const [thumbs, portraits] = await Promise.all([
    loadPdfThumbs(
      products.map((p) => p.heroUrl),
      { width: 520, height: 520, fit: 'cover', background: '#F4F1EB', quality: 86 },
    ),
    // Only with a card: the portrait belongs to the contact block and nowhere else.
    cleanCardUrl && meta.contactPhoto
      ? loadPdfThumbs([meta.contactPhoto], { width: 300, height: 380, fit: 'cover', background: '#FFFFFF', quality: 88 })
      : Promise.resolve(new Map<string, Uint8Array>()),
  ]);
  const wordmarks = await loadWordmarks(products.map((p) => p.brand));
  const portrait = meta.contactPhoto ? portraits.get(meta.contactPhoto) : undefined;
  const contactQr = cleanCardUrl ? cardQr(cleanCardUrl, meta.contactOrganisation) : null;
  const contactEmblem = contactQr ? await loadEmblem(contactQr) : null;

  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const dateDisplay = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());

  const cleanCustomer = meta.customerName ? safeEditorialText(meta.customerName).slice(0, 100) : '';
  const cleanLocation = meta.customerLocation ? safeEditorialText(meta.customerLocation).slice(0, 120) : '';
  const cleanNote = meta.note ? safeEditorialText(meta.note).slice(0, 300) : '';
  const cleanSalesName = meta.salespersonName ? safeEditorialText(meta.salespersonName).slice(0, 80) : '';
  const cleanSalesPhone = meta.salespersonPhone ? safeEditorialText(meta.salespersonPhone).slice(0, 24) : '';
  const cleanRef = meta.ref && /^LB-[0-9]{4}-[0-9]{4}$/.test(meta.ref) ? meta.ref : '';
  const cleanStaffRef = meta.staffRef && TRACE_CODE_RE.test(meta.staffRef) ? meta.staffRef : '';
  const cleanBy = safeEditorialText(meta.preparedBy ?? cleanSalesName).slice(0, 80);

  doc.setProperties({
    title: cleanCustomer ? `INDFURN Lookbook · ${cleanCustomer}` : 'INDFURN Furniture Lookbook',
    creator: 'INDFURN Smart Catalogue',
  });

  const txt = (
    str: string,
    x: number,
    y: number,
    o: { size?: number; bold?: boolean; color?: Rgb; align?: 'left' | 'right' | 'center'; maxW?: number } = {},
  ): number => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size ?? 9);
    doc.setTextColor(...(o.color ?? INK));
    if (o.maxW) {
      const lines = doc.splitTextToSize(str, o.maxW) as string[];
      doc.text(lines, x, y, { align: o.align ?? 'left' });
      return lines.length;
    }
    doc.text(str, x, y, { align: o.align ?? 'left' });
    return 1;
  };

  /* ---- Cover ---- */
  doc.setFillColor(...MAT);
  doc.rect(0, 0, W, H, 'F');
  doc.setFillColor(...GOLD);
  doc.rect(M, 52, 18, 0.9, 'F');
  txt('INDFURN', M, 46, { size: 30, bold: true, color: INK });
  // The makes in this selection, opposite the name.
  let markRight = RIGHT;
  for (const [brand, mark] of [...wordmarks].sort(([a], [b]) => b.localeCompare(a))) {
    const h = mark.height * 1.4;
    const w = h * mark.ratio;
    markRight -= w;
    doc.addImage(mark.png, 'PNG', markRight, 46 - h, w, h, `wordmark-${brand}`);
    markRight -= 8;
  }
  txt('CURATED FURNITURE LOOKBOOK', M, 66, { size: 9, bold: true, color: GOLD });
  txt(`${products.length} ${products.length === 1 ? 'selected piece' : 'selected pieces'}`, M, 76, { size: 20, bold: true, color: INK });

  let cy = 92;
  if (cleanCustomer || cleanLocation) {
    txt('PREPARED FOR', M, cy, { size: 7.5, bold: true, color: MUTED });
    cy += 6;
    if (cleanCustomer) cy += txt(cleanCustomer, M, cy, { size: 15, bold: true, color: INK, maxW: CONTENT_W }) * 6.4;
    if (cleanLocation) cy += txt(cleanLocation, M, cy, { size: 10, color: INK_2, maxW: CONTENT_W }) * 4.6;
  }
  if (cleanBy) {
    cy += 3;
    txt('PREPARED BY', M, cy, { size: 7.5, bold: true, color: MUTED });
    cy += 6;
    cy += txt(cleanBy, M, cy, { size: 12, color: INK_2, maxW: CONTENT_W }) * 5.4;
    if (cleanSalesPhone) {
      txt(cleanSalesPhone, M, cy, { size: 9.5, color: MUTED });
      cy += 5;
    }
  }
  if (cleanNote) {
    cy += 5;
    cy += txt(cleanNote, M, cy, { size: 9.5, color: INK_2, maxW: CONTENT_W - 20 }) * 4.6;
  }

  // Up to four photos of the selection along the lower half of the cover.
  const tileSize = (CONTENT_W - 3 * 5) / 4;
  const coverTiles = products.filter((p) => p.heroUrl && thumbs.get(p.heroUrl)).slice(0, 4);
  coverTiles.forEach((p, i) => {
    const tx = M + i * (tileSize + 5);
    const ty = H - 78;
    doc.setFillColor(...SURFACE);
    doc.roundedRect(tx, ty, tileSize, tileSize, 2, 2, 'F');
    try {
      doc.addImage(thumbs.get(p.heroUrl as string) as Uint8Array, 'JPEG', tx, ty, tileSize, tileSize);
    } catch {
      /* a photo that will not decode leaves the white tile */
    }
    doc.setDrawColor(...HAIR_STRONG);
    doc.setLineWidth(0.2);
    doc.roundedRect(tx, ty, tileSize, tileSize, 2, 2, 'D');
  });

  txt(dateDisplay, M, H - 30, { size: 9, bold: true, color: INK });
  if (cleanRef) txt(`Ref ${cleanRef}`, RIGHT, H - 30, { size: 9, bold: true, color: INK, align: 'right' });

  /* ---- 2 Editorial Product Cards Per Page ---- */
  const FOOTER_RESERVED = 20;
  const CARD_GAP = 8;

  const drawProductCard = (p: LookbookProduct, cardY: number, cardH: number) => {
    // Architectural white surface card with stone hairline
    doc.setFillColor(...SURFACE);
    doc.setDrawColor(...HAIR_STRONG);
    doc.setLineWidth(0.25);
    doc.roundedRect(M, cardY, CONTENT_W, cardH, 3, 3, 'FD');

    const pad = 6;
    const imgSize = Math.min(72, cardH - pad * 2 - 7);
    const imgX = M + pad;
    const imgY = cardY + pad;

    // Warm stone photo mat + image
    doc.setFillColor(...MAT);
    doc.roundedRect(imgX, imgY, imgSize, imgSize, 2, 2, 'F');

    const bytes = p.heroUrl ? thumbs.get(p.heroUrl) : undefined;
    let drewPhoto = false;
    if (bytes) {
      try {
        doc.addImage(bytes, 'JPEG', imgX, imgY, imgSize, imgSize);
        drewPhoto = true;
      } catch {
        drewPhoto = false;
      }
    }
    if (!drewPhoto) {
      txt('Photo coming soon', imgX + imgSize / 2, imgY + imgSize / 2 + 1, {
        size: 8.5,
        color: MUTED,
        align: 'center',
      });
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.roundedRect(imgX, imgY, imgSize, imgSize, 2, 2, 'D');

    // Brand badge strip directly under photo frame
    const brandY = imgY + imgSize + 4.8;
    const subBrand = p.sub_brand ? safeEditorialText(p.sub_brand) : '';
    const mark = wordmarks.get(p.brand);
    if (mark) {
      const markW = mark.height * mark.ratio;
      doc.addImage(mark.png, 'PNG', imgX, brandY - mark.height, markW, mark.height, `wordmark-${p.brand}`);
      if (subBrand) txt(`· ${subBrand}`, imgX + markW + 2, brandY, { size: 8, bold: true, color: INK_2, maxW: imgSize - markW - 2 });
    } else {
      doc.setFillColor(...(BRAND_DOT[p.brand] ?? BRAND_DOT.GENERAL));
      doc.circle(imgX + 1.5, brandY - 1, 1.3, 'F');
      const brandText = subBrand ? `${formatBrandLabel(p.brand)} · ${subBrand}` : formatBrandLabel(p.brand);
      txt(brandText, imgX + 4.2, brandY, { size: 8, bold: true, color: INK_2, maxW: imgSize - 5 });
    }

    // Right column details
    const dx = imgX + imgSize + 7;
    const dw = RIGHT - pad - dx;
    let dy = cardY + pad + 4;

    const categoryLine = [
      p.categories.slice(0, 2).map(safeEditorialText).filter(Boolean).join(' · '),
      p.pieces_per_set > 1 ? `Set of ${p.pieces_per_set}` : '',
    ]
      .filter(Boolean)
      .join('  ·  ');

    if (categoryLine) {
      txt(categoryLine.toUpperCase(), dx, dy, { size: 7, bold: true, color: GOLD, maxW: dw });
      dy += 4.5;
    }

    // Font first: jsPDF measures the split in whatever font is current.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    const nameLines = (doc.splitTextToSize(safeEditorialText(p.name), dw) as string[]).slice(0, 2);
    doc.setTextColor(...INK);
    doc.text(nameLines, dx, dy);
    dy += nameLines.length * 5.2 + 0.5;

    txt(`Code: ${safeEditorialText(p.sku_code)}`, dx, dy, { size: 8, color: MUTED });
    dy += 5.5;

    // Swatches row (colour dots + colour names)
    if (p.swatches.length > 0) {
      txt('AVAILABLE FINISHES', dx, dy, { size: 7, bold: true, color: MUTED });
      dy += 4.2;

      let sx = dx;
      let sy = dy;
      const shownSwatches = p.swatches.slice(0, 8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);

      for (const sw of shownSwatches) {
        const name = safeEditorialText(sw.name).slice(0, 22);
        const itemW = 5 + doc.getTextWidth(name) + 4;
        if (sx + itemW > dx + dw) {
          sx = dx;
          sy += 4.5;
          if (sy > dy + 5) break; // keep at most 2 crisp swatch rows
        }
        const rgb = parseHexRgb(sw.hex);
        if (rgb) {
          doc.setFillColor(...rgb);
        } else {
          doc.setFillColor(...MAT);
        }
        doc.setDrawColor(...HAIR_STRONG);
        doc.setLineWidth(0.2);
        doc.circle(sx + 1.5, sy - 0.9, 1.4, 'FD');
        doc.setTextColor(...INK_2);
        doc.text(name, sx + 4, sy);
        sx += itemW;
      }

      if (p.swatches.length > shownSwatches.length) {
        const more = `+${p.swatches.length - shownSwatches.length} more`;
        if (sx + 16 <= dx + dw) {
          doc.setTextColor(...MUTED);
          doc.text(more, sx, sy);
        }
      }
      dy = sy + 5.2;
    }

    // Concise description (max 2–3 lines, clipped cleanly inside card bounds)
    // Eight fit on the card: what a buyer asks first, then whatever else the product records.
    // A product with no details yet lists only its stored availability (the manufacturer text is not printed here, so it is not asked):
    // never the made-up warranty / manufacturer lines. An empty block draws no rule, no grid and no gap.
    const specBlock = shownSpecRows(p.specs, p.description, null)
      .rows.sort((a, b) => specRank(a.key) - specRank(b.key))
      .slice(0, 8);
    const colW = (dw - 4) / 2;
    // Measured in the font it is drawn in (jsPDF splits by the current font), and cut with an ellipsis inside the column.
    const fitColumn = (value: string, size: number, bold: boolean, maxLines: number): string[] => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(value, colW) as string[];
      if (lines.length <= maxLines) return lines;
      const kept = lines.slice(0, maxLines);
      let last = kept[maxLines - 1].trimEnd();
      while (last && doc.getTextWidth(`${last}…`) > colW) last = last.slice(0, -1).trimEnd();
      kept[maxLines - 1] = `${last}…`;
      return kept;
    };
    const specLines: { cells: { label: string[]; value: string[] }[]; extra: number }[] = [];
    for (let i = 0; i < specBlock.length; i += 2) {
      const cells = specBlock.slice(i, i + 2).map((s) => ({
        label: fitColumn(safeEditorialText(s.label).toUpperCase(), 6.5, true, 1),
        value: fitColumn(safeEditorialText(s.value), 8, false, 2),
      }));
      // A value on two lines makes its row one line taller.
      specLines.push({ cells, extra: (Math.max(1, ...cells.map((c) => c.value.length)) - 1) * 3.3 });
    }
    const specHeight = specLines.reduce((h, row) => h + 8.5 + row.extra, 0);
    const maxDescBottom = cardY + cardH - pad - (specLines.length ? specHeight + 8 : 2);
    if (p.description && dy + 5 < maxDescBottom) {
      const wrappedDesc = doc.splitTextToSize(safeEditorialText(p.description), dw) as string[];
      const maxLines = Math.max(1, Math.min(3, Math.floor((maxDescBottom - dy) / 3.8)));
      const clip = wrappedDesc.slice(0, maxLines);
      if (wrappedDesc.length > maxLines && clip.length > 0) {
        clip[clip.length - 1] = `${clip[clip.length - 1].slice(0, -1)}…`;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...INK_2);
      doc.text(clip, dx, dy);
      dy += clip.length * 3.8 + 3;
    }

    // Key specifications 2-column grid
    if (specBlock.length > 0 && dy + 10 < cardY + cardH - pad) {
      doc.setDrawColor(...HAIR);
      doc.setLineWidth(0.2);
      doc.line(dx, dy, dx + dw, dy);
      dy += 4.2;

      for (const row of specLines) {
        if (dy + 7 + row.extra > cardY + cardH - pad + 1) break;
        row.cells.forEach((cell, col) => {
          const x = dx + col * (colW + 4);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.5);
          doc.setTextColor(...MUTED);
          doc.text(cell.label, x, dy);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(...INK);
          doc.text(cell.value, x, dy + 3.4);
        });
        dy += 8.5 + row.extra;
      }
    }
  };

  const PAGE_TOP = M + 13;
  const cardH = Math.min(118, (H - FOOTER_RESERVED - PAGE_TOP - CARD_GAP) / 2);

  const addInnerPage = () => {
    doc.addPage();
    txt('INDFURN', M, M + 4, { size: 11, bold: true, color: INK });
    txt('CURATED FURNITURE LOOKBOOK', M + 22, M + 4, { size: 7.5, bold: true, color: GOLD });
    if (cleanCustomer) {
      txt(`Prepared for ${cleanCustomer}`, RIGHT, M + 4, { size: 8, color: MUTED, align: 'right' });
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.line(M, M + 7, RIGHT, M + 7);
  };

  // Layout cards cleanly: up to 2 products per page
  for (let i = 0; i < products.length; i += 2) {
    addInnerPage();
    drawProductCard(products[i], PAGE_TOP, cardH);
    if (products[i + 1]) {
      drawProductCard(products[i + 1], PAGE_TOP + cardH + CARD_GAP, cardH);
    }
  }

  /* ---- Closing contact block (staff lookbooks with a public card only): portrait, name, phone, QR to /id/<token> ---- */
  const drawContactBlock = (top: number) => {
    const boxH = 66;
    const pad = 8;
    doc.setFillColor(...SURFACE);
    doc.setDrawColor(...HAIR_STRONG);
    doc.setLineWidth(0.25);
    doc.roundedRect(M, top, CONTENT_W, boxH, 3, 3, 'FD');

    // Portrait (3:4), or the initials on the stone mat when there is no photo.
    const pw = 32;
    const ph = 40;
    const px = M + pad;
    const py = top + (boxH - ph) / 2;
    doc.setFillColor(...MAT);
    doc.roundedRect(px, py, pw, ph, 2, 2, 'F');
    let drewPortrait = false;
    if (portrait) {
      try {
        doc.addImage(portrait, 'JPEG', px, py, pw, ph);
        drewPortrait = true;
      } catch {
        drewPortrait = false;
      }
    }
    if (!drewPortrait) {
      const initials = cleanSalesName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? '')
        .join('');
      txt(initials || 'IN', px + pw / 2, py + ph / 2 + 2.5, { size: 16, bold: true, color: INK_2, align: 'center' });
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.roundedRect(px, py, pw, ph, 2, 2, 'D');

    // QR to the public card in the Staff ID style, drawn as vectors (crisp at any print size), quiet zone included.
    const qrSize = 46;
    const qx = RIGHT - pad - qrSize + 2;
    const qy = top + pad - 2;
    if (contactQr) drawCardQrPdf(doc, contactQr, qx, qy, qrSize, contactEmblem);
    txt('Scan to save my contact', qx + qrSize / 2, qy + qrSize + 5.5, { size: 7.5, bold: true, color: INK_2, align: 'center' });

    // Name and phone between the two, centred on the block.
    const tx = px + pw + 8;
    const tw = qx - 8 - tx;
    const nameLines = (doc.splitTextToSize(cleanSalesName || cleanBy || 'INDFURN', tw) as string[]).slice(0, 2);
    const textH = nameLines.length * 6.2 + (cleanSalesPhone ? 6 : 0);
    let ty = top + (boxH - textH) / 2 + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...INK);
    doc.text(nameLines, tx, ty);
    ty += nameLines.length * 6.2;
    if (cleanSalesPhone) txt(cleanSalesPhone, tx, ty, { size: 10, color: INK_2 });
  };

  if (cleanCardUrl) {
    // An odd count leaves the last page's lower slot free; an even one closes on a page of its own.
    if (products.length % 2 === 1) {
      drawContactBlock(PAGE_TOP + cardH + CARD_GAP);
    } else {
      addInnerPage();
      drawContactBlock(PAGE_TOP);
    }
  }

  /* ---- Footer (ZERO prices) ---- */
  const totalPages = doc.getNumberOfPages();
  const footerLine = [cleanCustomer ? `Prepared for ${cleanCustomer} by ${cleanBy || 'INDFURN'}` : `Prepared by ${cleanBy || 'INDFURN'}`, dateDisplay, cleanRef ? `Ref ${cleanRef}` : '', cleanStaffRef ? `Ref · ${cleanStaffRef}` : '']
    .filter(Boolean)
    .join(' · ');
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.line(M, H - 15, RIGHT, H - 15);
    txt('Colours and finishes may differ slightly from the delivered piece. A formal quotation is shared separately.', M, H - 11.5, { size: 7, color: MUTED });
    txt(footerLine, M, H - 7.5, { size: 7.5, color: INK_2, maxW: CONTENT_W - 24 });
    txt(`Page ${page} of ${totalPages}`, RIGHT, H - 7.5, { size: 7.5, color: MUTED, align: 'right' });
  }

  // In full on the last page, in the space the cards leave above the footer rule.
  doc.setPage(totalPages);
  txt(COLOUR_DISCLAIMER, M, H - 21.5, { size: 7, color: MUTED, maxW: CONTENT_W });

  const bytes = new Uint8Array(doc.output('arraybuffer'));
  return { bytes, filename: cleanRef ? `INDFURN-Lookbook-${cleanRef}.pdf` : `INDFURN-Lookbook-${istDay}.pdf` };
}
