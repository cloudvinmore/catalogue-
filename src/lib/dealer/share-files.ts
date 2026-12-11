// Browser side of "Share photo": turns signed product photos (or a drawn summary card) into files for the phone's share
// sheet. Price-free: file names come from SKUs, and the card is drawn from name, colour, SKU, quantity and photo only.

/** The most photos sent with one enquiry. */
export const SHARE_MAX_PHOTOS = 5;

export type CardLine = { name: string; sku: string; colour: string | null; qty: number };

const fileStem = (sku: string) => sku.replace(/[^A-Za-z0-9._-]+/g, '-') || 'product';

/** True where the browser can hand files to another app (phones and tablets, mostly). */
export function canShareFiles(files: File[] = [new File([new Uint8Array(1)], 'photo.jpg', { type: 'image/jpeg' })]): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files }));
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * One photo as `<sku>.jpg`. Stored photos are WebP, which WhatsApp does not always treat as a picture, so they are redrawn as
 * JPEG; a browser that cannot redraw one sends the original `<sku>.webp`.
 */
export async function photoFile(url: string, sku: string): Promise<File> {
  // Not the cached copy: the page's <img> asked without CORS, and that answer cannot be read here.
  const res = await fetch(url, { cache: 'reload' });
  if (!res.ok) throw new Error('Photo link has expired');
  const blob = await res.blob();
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
    }
    bitmap.close();
    const jpeg = ctx ? await toBlob(canvas, 'image/jpeg', 0.9) : null;
    if (jpeg) return new File([jpeg], `${fileStem(sku)}.jpg`, { type: 'image/jpeg' });
  } catch {
    /* keep the original */
  }
  const type = blob.type || 'image/webp';
  return new File([blob], `${fileStem(sku)}.${type === 'image/jpeg' ? 'jpg' : (type.split('/')[1] ?? 'webp')}`, { type });
}

/** One PNG listing the enquiry, for a phone that shares only one file at a time. `photos[i]` belongs to `lines[i]`. */
export async function summaryCardFile(firm: string, lines: CardLine[], photos: (File | null)[]): Promise<File> {
  const W = 1080;
  const PAD = 56;
  const HEAD = 200;
  const ROW = 188;
  const shown = lines.slice(0, 10);
  const rest = lines.length - shown.length;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = HEAD + shown.length * ROW + (rest > 0 ? 76 : 0) + PAD;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot draw the summary card');

  const font = (size: number, weight = 400) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  /** One line of text, cut with an ellipsis to fit. */
  const write = (text: string, x: number, y: number, maxW: number) => {
    let t = text;
    while (t.length > 1 && ctx.measureText(t).width > maxW) t = `${t.slice(0, -2)}…`;
    ctx.fillText(t, x, y);
  };

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#1a1714';
  ctx.font = font(52, 700);
  write('INDFURN enquiry', PAD, 96, W - PAD * 2);
  ctx.fillStyle = '#625b52';
  ctx.font = font(32);
  write(`${firm} · ${lines.length} ${lines.length === 1 ? 'item' : 'items'}`, PAD, 150, W - PAD * 2);

  const SIZE = 150;
  for (const [i, line] of shown.entries()) {
    const y = HEAD + i * ROW;
    ctx.fillStyle = '#e4ded3';
    ctx.fillRect(PAD, y, W - PAD * 2, 2);
    ctx.fillStyle = '#f4f1eb';
    ctx.fillRect(PAD, y + 20, SIZE, SIZE);
    const photo = photos[i];
    if (photo) {
      try {
        const bitmap = await createImageBitmap(photo);
        const scale = Math.min(SIZE / bitmap.width, SIZE / bitmap.height);
        const w = bitmap.width * scale;
        const h = bitmap.height * scale;
        ctx.drawImage(bitmap, PAD + (SIZE - w) / 2, y + 20 + (SIZE - h) / 2, w, h);
        bitmap.close();
      } catch {
        /* the empty tile stays */
      }
    }
    const x = PAD + SIZE + 32;
    const maxW = W - PAD - x;
    ctx.fillStyle = '#1a1714';
    ctx.font = font(38, 600);
    write(line.name, x, y + 70, maxW);
    ctx.fillStyle = '#625b52';
    ctx.font = font(30);
    write([line.colour, line.sku].filter(Boolean).join(' · '), x, y + 116, maxW);
    write(`Qty ${line.qty}`, x, y + 158, maxW);
  }
  if (rest > 0) {
    ctx.fillStyle = '#625b52';
    ctx.font = font(30);
    write(`+ ${rest} more in the message`, PAD, HEAD + shown.length * ROW + 48, W - PAD * 2);
  }

  const png = await toBlob(canvas, 'image/png');
  if (!png) throw new Error('Cannot draw the summary card');
  return new File([png], 'INDFURN-enquiry.png', { type: 'image/png' });
}
