/*
 * How "View in your room" opens on each phone, and what to say when it cannot. Pure and price-free: tested by
 * scripts/check-ar-config.ts.
 *
 * WebXR comes first wherever the browser has it: the camera opens inside our own page, so we know whether it worked. Google's
 * Scene Viewer app is chosen only where there is no WebXR. <model-viewer> takes the first mode that *looks* usable, and Scene Viewer
 * looks usable on every Android phone even while Google has it switched off, so never list it in front of webxr, and never behind it
 * either: after a WebXR failure the library would open it by itself, without a tap.
 * Quick Look (iPhone, iPad) is in both lists, because those devices have no WebXR camera mode.
 */
export const AR_MODES_WEBXR = 'webxr quick-look';
export const AR_MODES_APP = 'scene-viewer quick-look';

export type ArRoute = 'webxr' | 'scene-viewer' | 'quick-look';

export function arModes(webxr: boolean): string {
  return webxr ? AR_MODES_WEBXR : AR_MODES_APP;
}

/** What a tap will open, given what the browser says of itself. */
export function arRoute(webxr: boolean, ua: string): ArRoute {
  if (webxr) return 'webxr';
  return /Android/i.test(ua) ? 'scene-viewer' : 'quick-look';
}

/** A phone or tablet (an iPad calls itself a Mac, but a Mac has no touch screen). */
export function isHandheldUa(ua: string, touchPoints: number): boolean {
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

/**
 * The browser built into another app (WhatsApp, Instagram, Facebook, the Google app…), which is never given the camera view.
 * An app added to the iPhone Home Screen also leaves "Safari" out of its name, but it can open Quick Look: `standalone` tells them apart.
 */
export function isInAppBrowser(ua: string, standalone: boolean): boolean {
  if (/FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Snapchat|LinkedInApp|MicroMessenger|musical_ly|BytedanceWebview|\bLine\/|\bGSA\//i.test(ua)) return true;
  if (/Android/i.test(ua)) return /; wv\)/.test(ua);
  return /iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua) && !standalone;
}

/** Chrome itself on Android, and not another browser built on it. */
function isAndroidChrome(ua: string): boolean {
  return /Android/i.test(ua) && /Chrome\//.test(ua) && !/; wv\)|SamsungBrowser|EdgA|OPR\/|Firefox|UCBrowser|YaBrowser|Vivaldi|DuckDuckGo/i.test(ua);
}

/** Why the camera view did not open. `camera`: the browser has it, but it was refused or closed at once. */
export type ArProblem = 'in-app' | 'browser' | 'device' | 'camera';

/** For a browser without a working camera view: is it the browser or the phone? */
export function arProblemFor(ua: string, inApp: boolean): ArProblem {
  if (inApp) return 'in-app';
  return isAndroidChrome(ua) ? 'device' : 'browser';
}

export type ArAdvice = { title: string; body: string; action: 'copy' | 'reload' };

export function arAdvice(problem: ArProblem, ua: string): ArAdvice {
  const browser = /Android/i.test(ua) ? 'Chrome' : 'Safari';
  switch (problem) {
    case 'in-app':
      return {
        title: `Open this page in ${browser}`,
        body: `This page is open inside another app, which cannot use the camera for room view. Copy the link and open it in ${browser} to place this piece in your room.`,
        action: 'copy',
      };
    case 'browser':
      return {
        title: `Open this page in ${browser}`,
        body: `Room view did not open in this browser. Copy the link and open it in ${browser} to place this piece in your room.`,
        action: 'copy',
      };
    case 'device':
      return {
        title: 'Room view did not open',
        body: 'It needs Google Play Services for AR. Install or update it from the Play Store, then try again. Some phones do not support it: copy the link to open this piece on another phone.',
        action: 'copy',
      };
    case 'camera':
      return {
        title: 'The camera did not open',
        body: 'Allow camera access for this site, and install Google Play Services for AR if your phone asks. Then reload the page and try again.',
        action: 'reload',
      };
  }
}

/** Scene Viewer closing sooner than this after it opened never showed the room. */
const BOUNCE_MS = 2500;

/** Did the other app really open? `hiddenFor` is how long this page was in the background, null when it never was. */
export function appOpened(hiddenFor: number | null): boolean {
  return hiddenFor !== null && hiddenFor >= BOUNCE_MS;
}
