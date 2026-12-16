/**
 * `npm run icons` — draws the INDFURN app icons and writes them to public/:
 *
 *   public/icon.svg                         favicon (staff mark, rounded)
 *   public/apple-touch-icon.png             180, staff (iOS asks for this path when a page names no icon)
 *   public/icons/icon-192.png, icon-512.png staff, rounded corners (manifest purpose "any")
 *   public/icons/maskable-512.png           staff, full bleed, mark inside the 80% safe circle (purpose "maskable")
 *   public/icons/apple-touch-icon.png       180, staff, full bleed (iOS rounds it)
 *   public/icons/owner-192.png, owner-512.png, owner-maskable-512.png, owner-apple-touch-icon.png
 *   public/icons/partner-192.png, partner-512.png, partner-maskable-512.png, partner-apple-touch-icon.png   dealer app
 *   public/icons/team-192.png, team-512.png, team-maskable-512.png, team-apple-touch-icon.png               INDFURN Team app
 *
 * The mark is an architectural "IF" monogram drawn from rectangles (no font needed) with a square full stop, the "." of the
 * indfurn. wordmark. Staff: Gallery Alabaster ground, carbon mark, brushed champagne stop. Owner: Obsidian Carbon ground,
 * Bone mark, champagne stop and a hairline mat, so the owner tells the two home-screen icons apart at a glance. Dealer app:
 * the same mark on warm ivory with a small italic "Partner" below it (the one piece of text: set in the machine's Georgia
 * when the PNGs are drawn, so look at them after re-running elsewhere). Team app: the same mark in bone on deep slate.
 * Rendered with sharp (already installed with Next). Re-run after changing the colours below.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

type Palette = { ground: string; mark: string; stop: string; mat: string | null; matOpacity: number; cue?: { text: string; fill: string } };

const STAFF: Palette = { ground: '#F4F4F2', mark: '#161615', stop: '#A6895B', mat: '#161615', matOpacity: 0.14 };
const OWNER: Palette = { ground: '#0D0E10', mark: '#F2F2EF', stop: '#C9AD7D', mat: '#F0EFEA', matOpacity: 0.36 };
const PARTNER: Palette = { ground: '#F6EEDD', mark: '#2B2418', stop: '#A6895B', mat: '#2B2418', matOpacity: 0.14, cue: { text: 'Partner', fill: '#6E5A36' } };
const TEAM: Palette = { ground: '#2F3B47', mark: '#F2F2EF', stop: '#C9AD7D', mat: '#F0EFEA', matOpacity: 0.22 };

/**
 * One 512-unit icon. `rounded` gives the "any" icons soft corners (transparent outside); maskable and Apple icons are full bleed.
 * `scale` shrinks the mark around the centre (maskable icons keep it well inside the safe circle).
 */
function svg(p: Palette, { rounded, scale = 1, mat = true }: { rounded: boolean; scale?: number; mat?: boolean }) {
  // Monogram geometry in 512 units: cap height 220 (y 146..366), stroke 34, centred on x = 256.
  const s = 34;
  const top = 146;
  const cap = 220;
  const i = { x: 142 };
  const f = { x: 212, arm: 110, mid: 86, midY: 240 };
  const stop = { x: 336, size: 34 };
  const mark = [
    `<rect x="${i.x}" y="${top}" width="${s}" height="${cap}"/>`,
    `<rect x="${f.x}" y="${top}" width="${s}" height="${cap}"/>`,
    `<rect x="${f.x}" y="${top}" width="${f.arm}" height="${s}"/>`,
    `<rect x="${f.x}" y="${f.midY}" width="${f.mid}" height="${s - 2}"/>`,
  ].join('');
  // With a cue the mark moves up to make room for the word under it; both stay inside the maskable safe circle.
  const drawn = `<g fill="${p.mark}">${mark}</g>
    <rect x="${stop.x}" y="${top + cap - stop.size}" width="${stop.size}" height="${stop.size}" fill="${p.stop}"/>`;
  const cue = p.cue
    ? `<text x="256" y="414" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="68" fill="${p.cue.fill}">${p.cue.text}</text>`
    : '';
  const radius = rounded ? 112 : 0;
  const matRect =
    mat && p.mat
      ? `<rect x="30" y="30" width="452" height="452" rx="${rounded ? 86 : 64}" fill="none" stroke="${p.mat}" stroke-opacity="${p.matOpacity}" stroke-width="4"/>`
      : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" rx="${radius}" fill="${p.ground}"/>
  ${matRect}
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    ${p.cue ? `<g transform="translate(0 -26)">${drawn}</g>${cue}` : drawn}
  </g>
</svg>`;
}

async function png(source: string, size: number, out: string) {
  // The SVG is drawn at 512 px; sharp rasterises it at that size and scales down, which keeps the edges crisp.
  await sharp(Buffer.from(source))
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(`  ${path.relative(process.cwd(), out)}  ${size}x${size}`);
}

async function main() {
  const pub = path.join(process.cwd(), 'public');
  const icons = path.join(pub, 'icons');
  await mkdir(icons, { recursive: true });

  const staffAny = svg(STAFF, { rounded: true });
  const staffBleed = svg(STAFF, { rounded: false });
  const staffMaskable = svg(STAFF, { rounded: false, scale: 0.86, mat: false });
  const ownerAny = svg(OWNER, { rounded: true });
  const ownerBleed = svg(OWNER, { rounded: false });
  const ownerMaskable = svg(OWNER, { rounded: false, scale: 0.86, mat: false });

  console.log('Writing app icons:');
  await writeFile(path.join(pub, 'icon.svg'), `${staffAny}\n`);
  console.log('  public/icon.svg  (favicon)');
  await png(staffAny, 192, path.join(icons, 'icon-192.png'));
  await png(staffAny, 512, path.join(icons, 'icon-512.png'));
  await png(staffMaskable, 512, path.join(icons, 'maskable-512.png'));
  await png(staffBleed, 180, path.join(icons, 'apple-touch-icon.png'));
  await png(staffBleed, 180, path.join(pub, 'apple-touch-icon.png'));
  await png(ownerAny, 192, path.join(icons, 'owner-192.png'));
  await png(ownerAny, 512, path.join(icons, 'owner-512.png'));
  await png(ownerMaskable, 512, path.join(icons, 'owner-maskable-512.png'));
  await png(ownerBleed, 180, path.join(icons, 'owner-apple-touch-icon.png'));
  const partnerBleed = svg(PARTNER, { rounded: false });
  await png(svg(PARTNER, { rounded: true }), 192, path.join(icons, 'partner-192.png'));
  await png(svg(PARTNER, { rounded: true }), 512, path.join(icons, 'partner-512.png'));
  await png(svg(PARTNER, { rounded: false, scale: 0.86, mat: false }), 512, path.join(icons, 'partner-maskable-512.png'));
  await png(partnerBleed, 180, path.join(icons, 'partner-apple-touch-icon.png'));
  await png(svg(TEAM, { rounded: true }), 192, path.join(icons, 'team-192.png'));
  await png(svg(TEAM, { rounded: true }), 512, path.join(icons, 'team-512.png'));
  await png(svg(TEAM, { rounded: false, scale: 0.86, mat: false }), 512, path.join(icons, 'team-maskable-512.png'));
  await png(svg(TEAM, { rounded: false }), 180, path.join(icons, 'team-apple-touch-icon.png'));
  // The small mark Android shows in the status bar beside an alert (040): white on nothing, only its shape is used.
  await png(BADGE, 96, path.join(icons, 'badge-96.png'));
}

/** The monogram alone, cropped to it (same rectangles as `svg`). */
const BADGE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="126 126 260 260" width="512" height="512" fill="#ffffff">
  <rect x="142" y="146" width="34" height="220"/><rect x="212" y="146" width="34" height="220"/>
  <rect x="212" y="146" width="110" height="34"/><rect x="212" y="240" width="86" height="32"/>
  <rect x="336" y="332" width="34" height="34"/>
</svg>`;

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
