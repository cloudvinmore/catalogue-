import type { DealerViewer } from '@/lib/dealer/viewer';

/*
 * Forensic watermark of every priced dealer screen: "<Dealer ID> · <Firm> · <Mobile> · <Date>" repeated on a diagonal over
 * the whole screen, so a leaked screenshot names the login it came from. Faint enough not to be read while browsing;
 * /admin/dealers "Inspect screenshot" brings it out. It never takes a touch and screen readers skip it.
 * A deterrent, not a control: someone with developer tools can remove it.
 */
const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function watermarkText(viewer: DealerViewer, now = new Date()) {
  const { me, org } = viewer.context;
  return [me.code, org.firm, me.mobile, day.format(now)].filter(Boolean).join(' · ');
}

/*
 * Rows alternate black and white at the same faint strength: black is the one that survives on paper and light photos, white
 * on dark photos and the lightbox (black on black cannot be recovered by anyone). No outline, so photos stay clean.
 */
const OPACITY = 0.024;
const ROW = 110;

function tile(text: string) {
  // Wider than the text, so a long firm name is never cut where the tile repeats.
  const width = Math.round(text.length * 8.8) + 90;
  const shift = Math.round(width / 3);
  const line = (x: number, y: number, colour: string) => `<text x="${x}" y="${y}" fill="${colour}" fill-opacity="${OPACITY}">${escapeXml(text)}</text>`;
  const rows = line(0, ROW / 2, '#000000') + line(shift, ROW * 1.5, '#ffffff') + line(shift - width, ROW * 1.5, '#ffffff');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${ROW * 2}" font-family="system-ui, sans-serif" font-size="15" font-weight="700">${rows}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * `page` covers the screen (above the header and dock); `lightbox` goes in the full-screen photos' overlay slot, because a
 * modal dialog is drawn above everything on the page. Renders nothing when this screen carries no price.
 */
export function DealerWatermark({ viewer, place = 'page' }: { viewer: DealerViewer; place?: 'page' | 'lightbox' }) {
  if (!viewer.showPrices) return null;
  return (
    <div aria-hidden data-watermark={place} className={`pointer-events-none inset-0 overflow-hidden select-none ${place === 'page' ? 'fixed z-50' : 'absolute'}`}>
      {/* The whole sheet is turned, not each line, so no line is clipped at a tile edge. 200vmax covers any screen at this angle. */}
      <div className="absolute top-1/2 left-1/2 size-[200vmax] -translate-x-1/2 -translate-y-1/2 -rotate-[28deg]" style={{ backgroundImage: tile(watermarkText(viewer)) }} />
    </div>
  );
}
