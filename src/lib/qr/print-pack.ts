'use client';

import { strToU8, zipSync } from 'fflate';
import { entityOf } from '@/lib/entities';
import { buildPermanentCardQrUrl, getPermanentCardOrigin } from '@/lib/qr/base-url';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import { barcodeSvg, portraitDataUrl, staffQrDataUrl, staffQrSvg, type EmergencyPrintPolicy } from '@/lib/qr/id-card';
import { csvCell, uniqueCardFileStem, type CardPrintPerson } from '@/lib/staff-cards-shared';

export type DesignerPackOptions = {
  qrStyle?: CardQrStyle;
  includeQrSvg?: boolean;
  includeQrPng?: boolean;
  includePhotos?: boolean;
  includeBarcodes?: boolean;
  includeXlsx?: boolean;
  includeDoj?: boolean;
  emergencyPolicy?: EmergencyPrintPolicy;
  allowUnsafeOrigin?: boolean;
  onProgress?: (done: number, total: number, currentName: string) => void;
};

export type DesignerPackResult = {
  blob: Blob;
  filename: string;
  count: number;
  qrStyle: CardQrStyle;
  missingPhotos: string[];
  vinmoreMissingEmblem: boolean;
  includedSensitive: boolean;
  origin: string;
};

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function buildReadme(opts: {
  origin: string;
  isProductionSafe: boolean;
  count: number;
  qrStyle: CardQrStyle;
  includeBarcodes: boolean;
  vinmoreMissingEmblem: boolean;
  includedSensitive: boolean;
}): string {
  const styleDesc =
    opts.qrStyle === 'plain'
      ? 'No logo · Cleaner & larger dots (ECC M, Version 4, 33 × 33 modules — ~24% larger dots)'
      : 'With company logo (ECC H, Version 6, 41 × 41 modules)';
  const lines = [
    'INDFURN / VINMORE — STAFF ID CARD DESIGNER PRINT PACK',
    '=====================================================',
    '',
    `Exported cards : ${opts.count}`,
    `QR style       : ${styleDesc}`,
    `QR base origin : ${opts.origin.toUpperCase()}/I/<TOKEN>${opts.isProductionSafe ? '' : '  [DRAFT — NOT FOR FINAL PVC PRINTING]'}`,
    `Sensitive cols : ${opts.includedSensitive ? 'Included per owner print setting (handle confidentially)' : 'Omitted (DOJ / Blood group / Emergency phone not exported)'}`,
    '',
    'PRINT SPECIFICATIONS (CR80 PVC CARD)',
    '----------------------------------',
    '- Trim size     : 85.6 × 54 mm (horizontal) OR 54 × 85.6 mm (vertical)',
    '- Bleed         : 3 mm on all 4 sides (91.6 × 60 mm / 60 × 91.6 mm total canvas)',
    '- Resolution    : 300–600 DPI (vectors preferred for QR & barcodes; PNGs are 2048 × 2048 px)',
    '- QR print size : Keep code body at least 29 mm wide (35.4 mm with quiet zone)',
    '- Quiet zone    : Keep all 4 white border modules around the QR completely clear',
    '                  (no borders, gradients, lamination creases, or punch holes)',
    '- Portraits     : 600 × 750 px (4:5 ratio) JPEG in photos/',
    '',
    'CRITICAL LONGEVITY RULES (5–6+ YEAR CARDS)',
    '------------------------------------------',
    '1. NEVER alter, retype, shorten, or re-encode the QR URL inside qr_svg/ or qr_png_2048/.',
    '   Each QR contains a permanent, opaque 192-bit token (no Staff ID and no Name inside the URL).',
    '2. Staff ID and Name appear ONLY in filenames and manifest.csv for CorelDRAW Print Merge / Adobe Data Merge.',
    '3. Keep QR artwork black (#000000) on pure white (#FFFFFF) for reliable scanning after years of wear.',
  ];
  if (opts.includeBarcodes) {
    lines.push(
      '4. NOTE ON 1D BARCODES: barcodes_svg/ encodes raw Staff ID (employee_code). If a Staff ID changes later,',
      '   the 1D barcode stops matching — only the QR stays valid permanently.',
    );
  }
  if (opts.vinmoreMissingEmblem && opts.qrStyle === 'logo') {
    lines.push(
      '',
      'WARNING: public/icons/qr-emblem-vinmore.png was missing during export.',
      'Vinmore QR codes were exported with a clean emblem-free white center (never the INDFURN logo).',
    );
  }
  lines.push(
    '',
    'CORELDRAW / ADOBE DATA MERGE',
    '----------------------------',
    '- Import manifest.csv (UTF-8 with BOM).',
    '- Map qr_svg_file (vector) or qr_png_file (2048×2048 px PNG) and photo_file to image frames.',
    '- Do NOT delete the archive after printing — store securely for future reprints.',
    '',
  );
  return lines.join('\r\n');
}

/**
 * Builds a complete, browser-side `.zip` print pack (`fflate`) ready for CorelDRAW Print Merge / Photoshop / Illustrator.
 * Fails closed if any card lacks a valid 48-hex token or if the QR domain is unsafe without draft opt-in.
 */
export async function buildDesignerPrintPack(
  people: CardPrintPerson[],
  opts: DesignerPackOptions = {},
): Promise<DesignerPackResult> {
  const qrStyle: CardQrStyle = opts.qrStyle === 'plain' ? 'plain' : 'logo';
  const includeQrSvg = opts.includeQrSvg ?? true;
  const includeQrPng = opts.includeQrPng ?? true;
  const includePhotos = opts.includePhotos ?? true;
  const includeBarcodes = opts.includeBarcodes ?? false;
  const includeXlsx = opts.includeXlsx ?? false;
  const includeDoj = opts.includeDoj ?? true;
  const emergencyPolicy: EmergencyPrintPolicy = opts.emergencyPolicy ?? 'all';
  const allowUnsafeOrigin = opts.allowUnsafeOrigin ?? false;

  const originStatus = getPermanentCardOrigin();
  if (!originStatus.isProductionSafe && !allowUnsafeOrigin) {
    throw new Error(`Blocked Designer Pack export: ${originStatus.reason ?? 'Unsafe QR origin.'} Set NEXT_PUBLIC_APP_URL to https://catalogue.indfurn.in before printing.`);
  }

  // Validate every token upfront before doing heavy rendering work.
  for (const p of people) {
    buildPermanentCardQrUrl(p.id_card_token, { allowUnsafeOrigin });
  }

  const files: Record<string, Uint8Array> = {};
  const usedStems = new Set<string>();
  const missingPhotos: string[] = [];
  const hasVinmore = people.some((p) => entityOf(p).value === 'Vinmore');
  let vinmoreMissingEmblem = false;
  if (hasVinmore && qrStyle === 'logo') {
    const { checkVinmoreEmblem } = await import('@/lib/qr/id-card');
    vinmoreMissingEmblem = !(await checkVinmoreEmblem());
  }

  const includeSensitiveColumns =
    people.some((p) => p.sensitive_allowed) && (includeDoj || emergencyPolicy !== 'hide');
  const allowDojCol = includeDoj && people.some((p) => p.sensitive_allowed);
  const allowEmergencyCols = emergencyPolicy !== 'hide' && people.some((p) => p.sensitive_allowed);

  const headers = [
    'staff_id',
    'full_name',
    'designation',
    'department',
    'organisation',
    'office_address',
    'work_phone',
    ...(includeQrSvg ? ['qr_svg_file'] : []),
    ...(includeQrPng ? ['qr_png_file'] : []),
    ...(includePhotos ? ['photo_file'] : []),
    ...(includeBarcodes ? ['barcode_svg_file'] : []),
    'card_url',
    'qr_style',
    ...(allowDojCol ? ['doj'] : []),
    ...(allowEmergencyCols ? ['blood_group', 'emergency_phone'] : []),
    'desk_phone',
  ];

  const rows: Record<string, string>[] = [];
  let actuallyIncludedSensitive = false;

  for (let i = 0; i < people.length; i += 1) {
    const p = people[i];
    opts.onProgress?.(i + 1, people.length, p.full_name);

    const entity = entityOf(p);
    const stem = uniqueCardFileStem(p.employee_code, p.full_name, usedStems);
    const cardUrl = buildPermanentCardQrUrl(p.id_card_token, { allowUnsafeOrigin });

    const qrSvgPath = includeQrSvg ? `qr_svg/${stem}_QR.svg` : '';
    const qrPngPath = includeQrPng ? `qr_png_2048/${stem}_QR.png` : '';
    const barcodePath = includeBarcodes ? `barcodes_svg/${stem}_Barcode.svg` : '';
    let photoPath = '';

    if (includeQrSvg) {
      const svg = await staffQrSvg(cardUrl, entity.value, `${p.employee_code} Verification QR`, { style: qrStyle });
      files[qrSvgPath] = strToU8(svg);
    }
    if (includeQrPng) {
      const pngUrl = await staffQrDataUrl(cardUrl, entity.value, 2048, { style: qrStyle, exactSize: true });
      files[qrPngPath] = dataUrlToBytes(pngUrl);
    }
    if (includePhotos) {
      if (p.avatarUrl) {
        const jpeg = await portraitDataUrl(p.avatarUrl, { width: 600, height: 750, quality: 0.92 });
        if (jpeg) {
          photoPath = `photos/${stem}_Photo.jpg`;
          files[photoPath] = dataUrlToBytes(jpeg);
        } else {
          missingPhotos.push(`${p.employee_code} (${p.full_name})`);
        }
      } else {
        missingPhotos.push(`${p.employee_code} (${p.full_name})`);
      }
    }
    if (includeBarcodes) {
      const bSvg = barcodeSvg(p.employee_code, { height: 60 });
      if (bSvg) files[barcodePath] = strToU8(bSvg);
    }

    const showEm =
      p.sensitive_allowed &&
      (emergencyPolicy === 'all' || (emergencyPolicy === 'opted_in' && p.show_emergency_on_card));
    const dojVal = allowDojCol && p.sensitive_allowed && p.doj ? p.doj.split('-').reverse().join('-') : '';
    const bloodVal = showEm ? (p.blood_group ?? '') : '';
    const emPhoneVal = showEm ? (p.emergency_phone ?? '') : '';
    if (dojVal || bloodVal || emPhoneVal) actuallyIncludedSensitive = true;

    const record: Record<string, string> = {
      staff_id: p.employee_code,
      full_name: p.full_name,
      designation: p.designation ?? '',
      department: p.department ?? '',
      organisation: entity.label,
      office_address: entity.address ?? '',
      // Hidden personal numbers NEVER appear in exports.
      work_phone: p.show_phone_on_card ? (p.work_phone ?? '') : '',
      ...(includeQrSvg ? { qr_svg_file: qrSvgPath } : {}),
      ...(includeQrPng ? { qr_png_file: qrPngPath } : {}),
      ...(includePhotos ? { photo_file: photoPath } : {}),
      ...(includeBarcodes ? { barcode_svg_file: barcodePath } : {}),
      card_url: cardUrl,
      qr_style: qrStyle,
      ...(allowDojCol ? { doj: dojVal } : {}),
      ...(allowEmergencyCols ? { blood_group: bloodVal, emergency_phone: emPhoneVal } : {}),
      desk_phone: p.desk_phone ?? '',
    };
    rows.push(record);
  }

  // UTF-8 BOM + CRLF + formula-injection neutralization for Excel & CorelDRAW Print Merge
  const csvLines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => headers.map((h) => csvCell(r[h] ?? '')).join(',')),
  ];
  files['manifest.csv'] = strToU8(`\uFEFF${csvLines.join('\r\n')}\r\n`);

  if (includeXlsx) {
    const XLSX = await import('xlsx');
    const safeRows = rows.map((r) =>
      Object.fromEntries(headers.map((h) => {
        const val = r[h] ?? '';
        return [h, /^[=+\-@\t\r]/.test(val) ? `'${val}` : val];
      })),
    );
    const ws = XLSX.utils.json_to_sheet(safeRows, { header: headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Staff ID Cards');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    files['manifest.xlsx'] = new Uint8Array(out);
  }

  files['README_PRINT_SPECS.txt'] = strToU8(
    buildReadme({
      origin: originStatus.origin,
      isProductionSafe: originStatus.isProductionSafe,
      count: people.length,
      qrStyle,
      includeBarcodes,
      vinmoreMissingEmblem,
      includedSensitive: includeSensitiveColumns && actuallyIncludedSensitive,
    }),
  );

  // Store-level compression (level 6) keeps zips fast and compact even with 100+ portraits.
  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy], { type: 'application/zip' });
  const date = new Date().toISOString().slice(0, 10);
  return {
    blob,
    filename: `INDFURN_ID_Designer_Pack_${qrStyle}_${date}.zip`,
    count: people.length,
    qrStyle,
    missingPhotos,
    vinmoreMissingEmblem,
    includedSensitive: actuallyIncludedSensitive,
    origin: originStatus.origin,
  };
}
