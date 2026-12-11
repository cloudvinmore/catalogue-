import type { DealerViewer } from '@/lib/dealer/viewer';

/*
 * Anti-leak watermark of every priced dealer screen: "<Firm> · <Mobile> · <Date>" repeated on a diagonal over the whole
 * screen, so a screenshot or a photo of the phone names who took it. It never takes a touch and screen readers skip it.
 * A deterrent, not a control: someone with developer tools can remove it.
 */
const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function watermarkText(viewer: DealerViewer, now = new Date()) {
  const { me, org } = viewer.context;
  return `${org.firm} · ${me.mobile ?? me.code} · ${day.format(now)}`;
}

/*
 * Two tones in one mark: faint ink letters carry on light photography and paper, the light halo round them on dark photography
 * and the lightbox. A white halo all but disappears on white, so it can be the stronger of the two.
 */
const INK_OPACITY = 0.07;
const HALO_OPACITY = 0.13;

function tile(text: string) {
  // The tile grows with the text, so a long firm name is never cut where the tile repeats.
  const width = Math.max(300, Math.round(text.length * 8.2));
  const height = Math.round(width * 0.6);
  const paint = `fill="#000000" fill-opacity="${INK_OPACITY}" stroke="#ffffff" stroke-opacity="${HALO_OPACITY}" stroke-width="2.5" stroke-linejoin="round" paint-order="stroke"`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><text x="50%" y="50%" text-anchor="middle" transform="rotate(-28 ${width / 2} ${height / 2})" font-family="system-ui, sans-serif" font-size="14" font-weight="600" ${paint}>${escapeXml(text)}</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * `page` covers the screen (above the header and dock); `lightbox` goes in the full-screen photos' overlay slot, because a
 * modal dialog is drawn above everything on the page. Renders nothing when this screen carries no price.
 */
export function DealerWatermark({ viewer, place = 'page' }: { viewer: DealerViewer; place?: 'page' | 'lightbox' }) {
  if (!viewer.showPrices) return null;
  return (
    <div
      aria-hidden
      data-watermark={place}
      className={place === 'page' ? 'pointer-events-none fixed inset-0 z-50 select-none' : 'pointer-events-none absolute inset-0 select-none'}
      style={{ backgroundImage: tile(watermarkText(viewer)), backgroundRepeat: 'repeat' }}
    />
  );
}
