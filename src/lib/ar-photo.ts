/*
 * The photo taken inside the Android room view: when the page may read the room camera, and how the room and the furniture become
 * one picture. Pure: no browser, no 3D library, tested by scripts/check-ar-config.ts. The part that touches the camera is
 * lib/ar-photo-capture.ts.
 */

/**
 * Chrome 147 to 149 crash the page when the room camera is read (crbug.com/507508099, three.js issue 33404; Samsung and Pixel
 * phones alike). Chrome's own engineers put the fix in 149.0.7821, and a browser names only its major version, so 150 is the first
 * one known to be whole. Older browsers keep the room view and are shown how to take a screenshot.
 */
const FIRST_SAFE_CHROME = 150;

/** localStorage: the Chrome version whose room view, with the camera readable, never closed properly on this phone. */
export const PHOTO_MARK = 'indfurn_room_photo';

/** The version of Chrome inside this browser (Samsung Internet and the others name it too); null outside Android. */
export function androidChromeMajor(ua: string): number | null {
  if (!/Android/i.test(ua) || /OculusBrowser/i.test(ua)) return null;
  const major = Number(/Chrome\/(\d+)/.exec(ua)?.[1]);
  return Number.isInteger(major) && major > 0 ? major : null;
}

/** Whether to ask for the room camera at all. `mark` is what PHOTO_MARK holds: a phone that crashed once is asked again only after its browser is updated. */
export function mayReadRoomCamera(ua: string, mark: string | null): boolean {
  const major = androidChromeMajor(ua);
  return major !== null && major >= FIRST_SAFE_CHROME && mark !== String(major);
}

type Size = { width: number; height: number };

/** Longest side of a saved photo: sharp on any phone, and small enough to send. */
const PHOTO_MAX = 2560;

/**
 * The photo has the shape of the screen, so it shows what the person framed, with the detail of the better of the two pictures.
 * Chrome cuts the camera picture to exactly what the screen shows, so neither picture is cropped here.
 */
export function photoSize(camera: Size, screen: Size): Size {
  const long = Math.min(PHOTO_MAX, Math.max(camera.width, camera.height, screen.width, screen.height));
  const scale = long / Math.max(screen.width, screen.height);
  return { width: Math.max(1, Math.round(screen.width * scale)), height: Math.max(1, Math.round(screen.height * scale)) };
}

/**
 * Lays the furniture over the room. Both are RGBA rows as the graphics chip returns them, bottom row first; the result is top row
 * first, as a canvas wants it. The furniture's colours are already multiplied by its opacity, which is what keeps its edges and
 * its shadow clean, and the room is solid.
 */
export function layFurnitureOnRoom(room: Uint8Array, furniture: Uint8Array, out: Uint8ClampedArray, { width, height }: Size): void {
  const row = width * 4;
  if (room.length !== row * height || furniture.length !== room.length || out.length !== room.length) throw new Error('Picture sizes differ');
  for (let y = 0; y < height; y += 1) {
    let from = (height - 1 - y) * row;
    let to = y * row;
    for (const end = from + row; from < end; from += 4, to += 4) {
      const through = 255 - furniture[from + 3];
      out[to] = furniture[from] + (room[from] * through) / 255;
      out[to + 1] = furniture[from + 1] + (room[from + 1] * through) / 255;
      out[to + 2] = furniture[from + 2] + (room[from + 2] * through) / 255;
      out[to + 3] = 255;
    }
  }
}

/** A camera that is still waking up gives a black picture. A dark room does not: its noise is brighter than this. */
export function isBlank(pixels: Uint8Array): boolean {
  // About a thousand points spread over the picture; the odd step keeps them out of one column.
  const step = 4 * (2 * Math.floor(pixels.length / 4 / 2000) + 1);
  for (let i = 0; i < pixels.length; i += step) if (pixels[i] > 6 || pixels[i + 1] > 6 || pixels[i + 2] > 6) return false;
  return true;
}

/** `indfurn-oslo-lounge-chair-room.jpg`; the second photo of a visit ends in `-2`, so Android does not ask about a repeated name. */
export function roomPhotoName(product: string, nth = 1): string {
  const slug = product
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '');
  return `indfurn-${slug || 'product'}-room${nth > 1 ? `-${nth}` : ''}.jpg`;
}
