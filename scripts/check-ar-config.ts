/**
 * npx tsx scripts/check-ar-config.ts
 * Checks that "View in your room" can open the phone's camera view, and that it stays price-free. Reads files only: no database,
 * no network, no browser.
 */
import fs from 'node:fs';
import path from 'node:path';
import nextConfig from '../next.config';
import { appOpened, arAdvice, arModes, arProblemFor, arRoute, isHandheldUa, isInAppBrowser, type ArProblem } from '../src/lib/ar-launch';
import { androidChromeMajor, isBlank, layFurnitureOnRoom, mayReadRoomCamera, photoSize, roomPhotoName } from '../src/lib/ar-photo';
import { contentSecurityPolicy } from '../src/lib/csp';

let count = 0;
let failed = 0;
function check(name: string, ok: boolean) {
  count += 1;
  if (ok) return;
  failed += 1;
  console.error(`FAILED: ${name}`);
}

const read = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
/** Code without its comments, so an explanation can name what the code must not do. */
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');

const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko)';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const UA = {
  chrome: `${ANDROID} Chrome/156.0.0.0 Mobile Safari/537.36`,
  samsung: `${ANDROID} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
  webview: `${ANDROID.replace('Pixel 9)', 'Pixel 9; wv)')} Version/4.0 Chrome/156.0.0.0 Mobile Safari/537.36`,
  safari: `${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`,
  homeScreen: `${IPHONE} Mobile/15E148`,
  instagram: `${IPHONE} Mobile/15E148 Instagram 400.0.0`,
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
};

async function main() {
  // The page is allowed to use the camera and motion sensors, and to read the files a phone builds for itself.
  const headers = (await nextConfig.headers?.())?.flatMap((rule) => rule.headers) ?? [];
  const policy = headers.find((h) => h.key === 'Permissions-Policy')?.value ?? '';
  check('Permissions-Policy allows camera=(self)', policy.includes('camera=(self)'));
  check('Permissions-Policy allows xr-spatial-tracking=(self)', policy.includes('xr-spatial-tracking=(self)'));
  check('middleware does not replace Permissions-Policy', !/Permissions-Policy/i.test(code('src/middleware.ts')));

  const csp = contentSecurityPolicy({ nonce: 'test', supabaseUrl: 'https://example.supabase.co', isDev: false, https: true });
  for (const name of ['connect-src', 'img-src']) {
    const directive = csp.split(';').find((d) => d.trim().startsWith(name)) ?? '';
    check(`CSP ${name} allows blob:`, directive.includes(' blob:'));
    check(`CSP ${name} allows data:`, directive.includes(' data:'));
  }

  // How the room opens.
  check('WebXR is first wherever the browser has it', arModes(true).startsWith('webxr'));
  check('Scene Viewer is never listed with WebXR', !arModes(true).includes('scene-viewer'));
  check('without WebXR, Scene Viewer is used', arModes(false).startsWith('scene-viewer'));
  check('Quick Look is in both lists', arModes(true).includes('quick-look') && arModes(false).includes('quick-look'));
  check('Android with WebXR stays in our page', arRoute(true, UA.chrome) === 'webxr');
  check('Android without WebXR goes to Scene Viewer', arRoute(false, UA.samsung) === 'scene-viewer');
  check('iPhone goes to Quick Look', arRoute(false, UA.safari) === 'quick-look');
  check('an app that never opened is noticed', !appOpened(null));
  check('an app that closed at once is noticed', !appOpened(150));
  check('a real visit to the room is not an error', appOpened(20_000));

  // Which advice each browser gets.
  check('phones and iPads are handheld', [UA.chrome, UA.safari].every((ua) => isHandheldUa(ua, 5)) && isHandheldUa(MAC, 5));
  check('computers are not', !isHandheldUa(UA.windows, 0) && !isHandheldUa(UA.windows, 10) && !isHandheldUa(MAC, 0));
  check('an Android in-app browser is recognised', isInAppBrowser(UA.webview, false));
  check('an iPhone in-app browser is recognised', isInAppBrowser(UA.instagram, false) && isInAppBrowser(UA.homeScreen, false));
  check('the iPhone Home Screen app is not an in-app browser', !isInAppBrowser(UA.homeScreen, true));
  check('Chrome, Samsung Internet and Safari are not in-app browsers', ![UA.chrome, UA.samsung, UA.safari].some((ua) => isInAppBrowser(ua, false)));
  check('Chrome without the camera view means the phone', arProblemFor(UA.chrome, false) === 'device');
  check('another browser means the browser', arProblemFor(UA.samsung, false) === 'browser');
  for (const problem of ['in-app', 'browser', 'device', 'camera'] satisfies ArProblem[]) {
    const { title, body, action } = arAdvice(problem, UA.chrome);
    check(`${problem}: says what happened and offers a next step`, title.length > 0 && body.length > 0 && ['copy', 'reload'].includes(action));
  }
  check('Android is sent to Chrome', arAdvice('in-app', UA.webview).body.includes('Chrome'));
  check('iPhone is sent to Safari', arAdvice('in-app', UA.instagram).body.includes('Safari'));

  // The stage itself.
  const viewer = code('src/components/product-3d-viewer.tsx');
  const modal = code('src/components/product-3d-modal.tsx');
  check('the stage has ar switched on', /^\s*ar$/m.test(viewer));
  check('ar-modes come from the tested list', viewer.includes('ar-modes={arModes(webxr)}'));
  check('the piece can be resized in the room', viewer.includes('ar-scale="auto"') && !viewer.includes('ar-scale="fixed"'));
  for (const attr of ['ar-placement={placement}', 'shadow-intensity="0.85"', 'shadow-softness="0.8"', 'tone-mapping="neutral"', 'environment-image="neutral"']) {
    check(`the stage keeps ${attr}`, viewer.includes(attr));
  }
  const overlay = code('src/components/room-overlay.tsx');
  const capture = code('src/lib/ar-photo-capture.ts');
  check('the room view has its own close button', viewer.includes('<RoomOverlay') && overlay.includes('slot="exit-webxr-ar-button"'));
  check('a refused room view is reported', viewer.includes("'failed'") && viewer.includes("'ar-status'"));
  const place = viewer.slice(viewer.indexOf('place: () => {'), viewer.indexOf('viewer.activateAR()'));
  check('nothing is awaited between the tap and the camera', place.length > 0 && !/\bawait\b|\.then\(|setTimeout|requestAnimationFrame/.test(place));
  check('the button calls it straight from the tap', modal.includes('onClick={viewInRoom}') && !/async function viewInRoom/.test(modal));

  check('every optional decoder points at our own site', ['dracoDecoderLocation', 'ktx2TranscoderLocation', 'lottieLoaderLocation'].every((k) => viewer.includes(`${k}: '/none/'`)));

  // The photo taken in the room: asking for the camera must never cost the room view itself.
  const init = capture.slice(capture.indexOf('xr.requestSession = async'), capture.indexOf('return restore'));
  check('the room camera is an optional extra', init.includes('optionalFeatures: [...(init?.optionalFeatures ?? []), CAMERA]') && !/requiredFeatures/.test(capture));
  check('a refusal repeats the plain request', /catch \{[^}]*open\.call\(xr, mode, init\)/.test(init));
  check('the browser gets its own function back before the request', init.indexOf('restore();') > 0 && init.indexOf('restore();') < init.indexOf('open.call'));
  check('three.js never learns about the camera', /includes\(CAMERA\)\) \{\s*hideFromThree\(session\)/.test(init));
  check('the camera is read in one place, on a tap', capture.split('getCameraImage(').length === 2 && viewer.split('RoomPhoto').length === 1 && overlay.split('.takeRoomPhoto()').length === 2);
  check('the camera is asked for only with WebXR, and always put back', viewer.includes('webxr ? camera.current?.askForRoomCamera() : undefined') && viewer.includes('opened.then(stopAsking, stopAsking)'));
  check('three.js is fetched with the viewer, never before', !/^import (?!type).*(ar-photo-capture|model-viewer|three)/m.test(viewer) && !/^import .*(ar-photo-capture|model-viewer|three)/m.test(overlay));
  check('no second camera stream', !/getUserMedia/.test(capture + overlay + viewer));

  check('Chrome is read out of every Android browser', androidChromeMajor(UA.chrome) === 156 && androidChromeMajor(UA.samsung) === 136);
  check('iPhone, computers and headsets have no room camera', [UA.safari, UA.windows, `${ANDROID} OculusBrowser/40.0 Chrome/156.0.0.0 Safari/537.36`].every((ua) => !mayReadRoomCamera(ua, null)));
  const android = (major: number) => `${ANDROID} Chrome/${major}.0.0.0 Mobile Safari/537.36`;
  check('Chrome versions that crash are never asked', [140, 147, 148, 149].every((v) => !mayReadRoomCamera(android(v), null)));
  check('repaired versions are', [150, 159].every((v) => mayReadRoomCamera(android(v), null)));
  check('a phone that crashed is left alone until its browser is updated', !mayReadRoomCamera(android(159), '159') && mayReadRoomCamera(android(160), '159'));

  // The picture: shape, layers, orientation.
  const fits = (camera: [number, number], screen: [number, number]) => photoSize({ width: camera[0], height: camera[1] }, { width: screen[0], height: screen[1] });
  const same = (a: ArrayLike<number>, b: number[]) => a.length === b.length && b.every((v, i) => a[i] === v);
  check('the photo has the shape of the screen', same(Object.values(fits([1080, 2340], [540, 1170])), [1080, 2340]));
  check('it never exceeds 2560 px', same(Object.values(fits([3000, 6000], [1500, 3000])), [1280, 2560]));
  check('landscape works', same(Object.values(fits([1920, 1080], [960, 540])), [1920, 1080]));
  check('a sliver still has a pixel', Object.values(fits([1, 1], [1, 5000])).every((v) => v >= 1));
  // Two rows, bottom first: bottom is blue, top is red. Furniture: solid green bottom left, half-clear shadow top right.
  const room = Uint8Array.from([0, 0, 200, 255, 0, 0, 200, 255, 200, 0, 0, 255, 200, 0, 0, 255]);
  const piece = Uint8Array.from([0, 90, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 51]);
  const out = new Uint8ClampedArray(16);
  layFurnitureOnRoom(room, piece, out, { width: 2, height: 2 });
  check('top row comes first; furniture covers, a shadow darkens, the rest is the room', same(out, [200, 0, 0, 255, 160, 0, 0, 255, 0, 90, 0, 255, 0, 0, 200, 255]));
  let refused = false;
  try {
    layFurnitureOnRoom(room, piece.slice(4), out, { width: 2, height: 2 });
  } catch {
    refused = true;
  }
  check('layers of different sizes are refused', refused);
  const speck = new Uint8Array(400 * 400 * 4);
  check('a black picture is noticed', isBlank(speck) && isBlank(speck.map((_, i) => (i % 4 === 3 ? 255 : 4))));
  check('a dim room is not black', !isBlank(speck.map((_, i) => (i % 4 === 3 ? 255 : 14))) && !isBlank(speck.map((_, i) => (i > 320_000 ? 90 : 0))));

  check('file name', roomPhotoName('Oslo Lounge Chair') === 'indfurn-oslo-lounge-chair-room.jpg');
  check('a second photo has its own name', roomPhotoName('Oslo Lounge Chair', 2) === 'indfurn-oslo-lounge-chair-room-2.jpg');
  check('odd names are cleaned', roomPhotoName(' Café / Bar "XL" ..\\') === 'indfurn-cafe-bar-xl-room.jpg' && roomPhotoName('茶几') === 'indfurn-product-room.jpg');
  check('long names stay short and tidy', /^indfurn-[a-z0-9]+(-[a-z0-9]+)*-room\.jpg$/.test(roomPhotoName('Very long name '.repeat(20))) && roomPhotoName('x'.repeat(300)).length < 70);

  check('good JPEG', capture.includes('JPEG_QUALITY = 0.92') && capture.includes("'image/jpeg', JPEG_QUALITY"));
  check('save, share and take another', ['download={photo.file.name}', 'Save to gallery', 'Saved to gallery', 'navigator.canShare?.(', 'navigator.share(', 'Take another'].every((k) => overlay.includes(k)));
  check('photos are let go', overlay.split('createObjectURL').length === 2 && overlay.includes('URL.revokeObjectURL('));
  check('a phone that cannot is told how', overlay.includes('Press Power + Volume Down to save a photo on this phone') && overlay.includes('CLEAR_MS = 3000'));
  check('flash and tap', overlay.includes('FLASH_MS = 160') && overlay.includes('navigator.vibrate?.(20)'));
  check('the sheet does not move the furniture', overlay.split('data-pointer-coalesce=""').length === 3);
  check('nothing else over the camera', !/type="range"|<Slider|ActionMenu|Freeze|\bLock\b/.test(overlay));

  for (const [name, source] of [['viewer', viewer], ['modal', modal], ['advice', code('src/lib/ar-launch.ts')], ['overlay', overlay], ['photo', code('src/lib/ar-photo.ts')], ['camera', capture]] as const) {
    check(`${name}: no outside address`, !/https?:\/\//.test(source));
    check(`${name}: no price`, !/₹|\b(mrp|dp|srp)\b|price/i.test(source));
    check(`${name}: no watermark or reference`, !/watermark|RefTag|traceRef|PhotoMark|Ref ·/i.test(source));
  }

  console.log(`check-ar-config: ${count - failed} of ${count} passed`);
  if (failed) process.exit(1);
}
void main();
