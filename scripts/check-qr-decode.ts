// Screenshot rescue check (no browser, no database): npx tsx scripts/check-qr-decode.ts
// Builds full-phone "screenshots" (1080 x 2400, text-like clutter, a small QR) with sharp and runs the same passes and
// decoder the scanner uses. The browser only differs in drawing the passes on a canvas.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { code128Widths, widthOf } from '../src/lib/qr/code128';
import { planPasses, scanPasses, type Pass } from '../src/lib/qr/decode-image';
import { loadZXing } from '../src/lib/qr/zxing';

const URL_TEXT = 'https://catalogue.example.com/pickup/0123456789abcdef0123456789abcdef0123456789abcdef';
const W = 1080;
const H = 2400;

async function screenshot(left: number, top: number, { size = 260, dark = '#111111', light = '#ffffff', text = URL_TEXT } = {}) {
  const qr = await QRCode.toBuffer(text, { width: size, margin: 2, color: { dark, light } });
  // Chat-like clutter: a header bar, bubbles and lines of "text".
  const lines = Array.from({ length: 60 }, (_, i) => `<rect x="${60 + (i % 3) * 30}" y="${220 + i * 34}" width="${300 + ((i * 97) % 560)}" height="14" rx="7" fill="#3b4a54"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#efeae2"/><rect width="100%" height="180" fill="#075e54"/>${lines}</svg>`;
  return sharp(Buffer.from(svg)).composite([{ input: qr, left, top }]).png().toBuffer();
}

const renderer = (image: Buffer) => async (p: Pass) =>
  new Uint8Array(await sharp(image).extract({ left: p.x, top: p.y, width: p.w, height: p.h }).resize(p.outW, p.outH, { fit: 'fill' }).ensureAlpha().raw().toBuffer());

async function main() {
  for (const p of planPasses(W, H)) assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= W && p.y + p.h <= H, `pass inside the picture: ${JSON.stringify(p)}`);
  const decode = await loadZXing('qr', true);
  const cases: [string, Buffer][] = [
    ['middle', await screenshot(410, 1070)],
    ['top left', await screenshot(8, 190)],
    ['bottom right', await screenshot(W - 268, H - 268)],
    ['left edge, two thirds down', await screenshot(0, 1600)],
    ['small (180px) in a corner', await screenshot(850, 2150, { size: 180 })],
    ['faint grey on off-white', await screenshot(410, 1500, { dark: '#8a8a8a', light: '#d8d8d8' })],
  ];
  for (const [title, image] of cases) {
    const started = Date.now();
    assert.equal(await scanPasses(W, H, renderer(image), decode), URL_TEXT, title);
    console.log('ok', title, `${Date.now() - started}ms`);
  }
  const empty = await sharp({ create: { width: W, height: H, channels: 3, background: '#efeae2' } }).png().toBuffer();
  assert.equal(await scanPasses(W, H, renderer(empty), decode), null, 'no code: null');
  console.log('ok no code');

  // Fresh random pickup and product links, different code sizes and places: every one must read.
  for (let i = 0; i < 20; i++) {
    const text = i % 2 ? `https://catalogue.example.com/pickup/${randomBytes(24).toString('hex')}` : `https://catalogue.example.com/p/SKU-${randomBytes(3).toString('hex').toUpperCase()}`;
    const size = [220, 260, 340, 420, 520][i % 5];
    const image = await screenshot((i * 97) % (W - size), 200 + ((i * 311) % (H - size - 200)), { size, text });
    assert.equal(await scanPasses(W, H, renderer(image), decode), text, `random ${i} (${size}px) ${text}`);
  }
  console.log('ok 20 random links');

  // The sign-in scanner also reads the ID card's Code 128 barcode from a picture.
  const widths = code128Widths('IN0000');
  let x = 10;
  const bars = widths.map((w, i) => { const bar = i % 2 === 0 ? `<rect x="${x * 4}" y="1100" width="${w * 4}" height="160" fill="#000"/>` : ''; x += w; return bar; }).join('');
  const card = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/><g transform="translate(${(W - (widthOf(widths) + 20) * 4) / 2} 0)">${bars}</g></svg>`)).png().toBuffer();
  assert.equal(await scanPasses(W, H, renderer(card), await loadZXing('id', true)), 'IN0000', 'ID card barcode');
  console.log(`ok ID barcode\nQR decode: ${cases.length + 22} pictures passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
