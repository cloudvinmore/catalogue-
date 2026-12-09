import 'server-only';
import { GState, jsPDF } from 'jspdf';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { LookbookProduct } from '@/lib/lookbook-shared';
import { loadPdfThumbs } from '@/lib/pdf/pdf-images';
import { assertPriceFree } from '@/lib/price-guard';
import { specRows } from '@/lib/specs';
import type { Brand } from '@/lib/types';

export type LookbookMeta = {
  customerName?: string | null;
  note?: string | null;
  salespersonName?: string | null;
  salespersonPhone?: string | null;
  /** LB-YYYY-NNNN from log_lookbook_share: printed on the cover and in every footer. */
  ref?: string | null;
  /** Who prepared it: "INDFURN" staff or a dealer login. Printed as "by <name>". */
  preparedBy?: string | null;
  /** Dealer lookbooks only: "<Firm> · <Mobile> · <Date>" repeated diagonally on every page (a deterrent, not a control). */
  watermark?: string | null;
};

type Rgb = [number, number, number];

const SPEC_PRIORITY = ['dimensions', 'frame_material', 'finish', 'availability', 'moq', 'packing', 'warranty', 'leg_base', 'weight', 'manufacturer'];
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

  const thumbs = await loadPdfThumbs(
    products.map((p) => p.heroUrl),
    { width: 520, height: 520, fit: 'cover', background: '#F4F1EB', quality: 86 },
  );

  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const istDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const dateDisplay = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());

  const cleanCustomer = meta.customerName ? safeEditorialText(meta.customerName).slice(0, 100) : '';
  const cleanNote = meta.note ? safeEditorialText(meta.note).slice(0, 300) : '';
  const cleanSalesName = meta.salespersonName ? safeEditorialText(meta.salespersonName).slice(0, 80) : '';
  const cleanSalesPhone = meta.salespersonPhone ? safeEditorialText(meta.salespersonPhone).slice(0, 24) : '';
  const cleanRef = meta.ref && /^LB-[0-9]{4}-[0-9]{4}$/.test(meta.ref) ? meta.ref : '';
  const cleanBy = safeEditorialText(meta.preparedBy ?? cleanSalesName).slice(0, 80);
  const cleanMark = meta.watermark ? safeEditorialText(meta.watermark).slice(0, 120) : '';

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
  txt('CURATED FURNITURE LOOKBOOK', M, 66, { size: 9, bold: true, color: GOLD });
  txt(`${products.length} ${products.length === 1 ? 'selected piece' : 'selected pieces'}`, M, 76, { size: 20, bold: true, color: INK });

  let cy = 92;
  if (cleanCustomer) {
    txt('PREPARED FOR', M, cy, { size: 7.5, bold: true, color: MUTED });
    cy += 6;
    cy += txt(cleanCustomer, M, cy, { size: 15, bold: true, color: INK, maxW: CONTENT_W }) * 6.4;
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
    const dotColor = BRAND_DOT[p.brand] ?? BRAND_DOT.GENERAL;
    doc.setFillColor(...dotColor);
    doc.circle(imgX + 1.5, brandY - 1, 1.3, 'F');
    const brandText = p.sub_brand ? `${formatBrandLabel(p.brand)} · ${safeEditorialText(p.sub_brand)}` : formatBrandLabel(p.brand);
    txt(brandText, imgX + 4.2, brandY, { size: 8, bold: true, color: INK_2, maxW: imgSize - 5 });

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

    const nameLines = (doc.splitTextToSize(safeEditorialText(p.name), dw) as string[]).slice(0, 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...INK);
    doc.text(nameLines, dx, dy);
    dy += nameLines.length * 5.2 + 0.5;

    txt(`SKU: ${safeEditorialText(p.sku_code)}`, dx, dy, { size: 8, color: MUTED });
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
    // Six fit on the card: what a buyer asks first, then whatever else the product records.
    const specBlock = specRows(p.specs)
      .sort((a, b) => specRank(a.key) - specRank(b.key))
      .slice(0, 6);
    const maxDescBottom = cardY + cardH - pad - (specBlock.length ? Math.ceil(specBlock.length / 2) * 8.5 + 8 : 2);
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

      const colW = (dw - 4) / 2;
      for (let i = 0; i < specBlock.length; i += 2) {
        if (dy + 7 > cardY + cardH - pad + 1) break;
        const leftSpec = specBlock[i];
        const rightSpec = specBlock[i + 1];

        txt(safeEditorialText(leftSpec.label).toUpperCase(), dx, dy, { size: 6.5, bold: true, color: MUTED, maxW: colW });
        const lv = (doc.splitTextToSize(safeEditorialText(leftSpec.value), colW) as string[])[0] ?? '';
        txt(lv, dx, dy + 3.4, { size: 8, color: INK });

        if (rightSpec) {
          txt(safeEditorialText(rightSpec.label).toUpperCase(), dx + colW + 4, dy, {
            size: 6.5,
            bold: true,
            color: MUTED,
            maxW: colW,
          });
          const rv = (doc.splitTextToSize(safeEditorialText(rightSpec.value), colW) as string[])[0] ?? '';
          txt(rv, dx + colW + 4, dy + 3.4, { size: 8, color: INK });
        }
        dy += 8.5;
      }
    }
  };

  // Layout cards cleanly: up to 2 products per page
  for (let i = 0; i < products.length; i += 2) {
    let y = M;
    doc.addPage();
    txt('INDFURN', M, y + 4, { size: 11, bold: true, color: INK });
    txt('CURATED FURNITURE LOOKBOOK', M + 22, y + 4, { size: 7.5, bold: true, color: GOLD });
    if (cleanCustomer) {
      txt(`Prepared for ${cleanCustomer}`, RIGHT, y + 4, { size: 8, color: MUTED, align: 'right' });
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.line(M, y + 7, RIGHT, y + 7);
    y += 13;

    const availableH = H - FOOTER_RESERVED - y;
    const cardH = Math.min(118, (availableH - CARD_GAP) / 2);

    drawProductCard(products[i], y, cardH);
    if (products[i + 1]) {
      drawProductCard(products[i + 1], y + cardH + CARD_GAP, cardH);
    }
  }

  /* ---- Footer and watermark (ZERO prices) ---- */
  const totalPages = doc.getNumberOfPages();
  const footerLine = [cleanCustomer ? `Prepared for ${cleanCustomer} by ${cleanBy || 'INDFURN'}` : `Prepared by ${cleanBy || 'INDFURN'}`, dateDisplay, cleanRef ? `Ref ${cleanRef}` : '']
    .filter(Boolean)
    .join(' · ');
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    if (cleanMark) {
      doc.saveGraphicsState();
      doc.setGState(new GState({ opacity: 0.09 }));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(60, 56, 50);
      for (let gy = -20; gy < H + 120; gy += 46) {
        for (let gx = -60; gx < W + 20; gx += 112) doc.text(cleanMark, gx + ((gy / 46) % 2 === 0 ? 0 : 56), gy, { angle: 30 });
      }
      doc.restoreGraphicsState();
    }
    doc.setDrawColor(...HAIR);
    doc.setLineWidth(0.2);
    doc.line(M, H - 15, RIGHT, H - 15);
    txt('Specifications and finishes for reference. A formal quotation is shared separately.', M, H - 11.5, { size: 7, color: MUTED });
    txt(footerLine, M, H - 7.5, { size: 7.5, color: INK_2, maxW: CONTENT_W - 24 });
    txt(`Page ${page} of ${totalPages}`, RIGHT, H - 7.5, { size: 7.5, color: MUTED, align: 'right' });
  }

  const bytes = new Uint8Array(doc.output('arraybuffer'));
  return { bytes, filename: cleanRef ? `INDFURN-Lookbook-${cleanRef}.pdf` : `INDFURN-Lookbook-${istDay}.pdf` };
}
