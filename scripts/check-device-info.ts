// Pure unit checks for device/OS/browser/PWA detection & parsing (no database, no network).
// Run: npx tsx scripts/check-device-info.ts
import assert from 'node:assert/strict';
import { buildClientDeviceInfo, parseDeviceInfo, sanitizeDeviceHint } from '../src/lib/device-info';
import { summarizeUserAgent } from '../src/lib/device/ua';

// 1. Android Phone Chrome (UA-CH + high-entropy model)
const androidPhoneChrome = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  platform: 'Linux armv81',
  maxTouchPoints: 5,
  screenWidth: 412,
  screenHeight: 915,
  standalone: false,
  uaData: { platform: 'Android', mobile: true, model: 'Pixel 8', platformVersion: '14.0.0', brands: [{ brand: 'Google Chrome' }] },
});
assert.equal(androidPhoneChrome.formFactor, 'phone');
assert.equal(androidPhoneChrome.os, 'Android Phone');
assert.equal(androidPhoneChrome.browser, 'Chrome');
assert.equal(androidPhoneChrome.isPwa, false);
assert.equal(androidPhoneChrome.model, 'Pixel 8');
assert.equal(androidPhoneChrome.osVersion, '14');
assert.equal(androidPhoneChrome.label, 'Android Phone · Chrome');
assert.equal(androidPhoneChrome.storedSummary, 'Android 14 Phone · Chrome · Pixel 8');

// 2. Android Phone PWA (Installed App standalone mode)
const androidPhonePwa = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  standalone: true,
  uaData: { platform: 'Android', mobile: true, model: 'SM-S918B', platformVersion: '14.0.0', brands: [{ brand: 'Google Chrome' }] },
});
assert.equal(androidPhonePwa.formFactor, 'phone');
assert.equal(androidPhonePwa.isPwa, true);
assert.equal(androidPhonePwa.browser, 'Installed App (PWA)');
assert.equal(androidPhonePwa.label, 'Android Phone · Installed App (PWA)');
assert.equal(androidPhonePwa.storedSummary, 'Android 14 Phone · Installed App (PWA) · SM-S918B');

// 3. Android Tablet Chrome
const androidTablet = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  screenWidth: 800,
  screenHeight: 1280,
  standalone: false,
  uaData: { platform: 'Android', mobile: false, model: 'SM-X710', platformVersion: '13.0.0', brands: [{ brand: 'Google Chrome' }] },
});
assert.equal(androidTablet.formFactor, 'tablet');
assert.equal(androidTablet.os, 'Android Tablet');
assert.equal(androidTablet.browser, 'Chrome');
assert.equal(androidTablet.model, 'SM-X710');

// 4. iPhone Safari
const iphoneSafari = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  platform: 'iPhone',
  maxTouchPoints: 5,
  standalone: false,
});
assert.equal(iphoneSafari.formFactor, 'phone');
assert.equal(iphoneSafari.os, 'iPhone (iOS)');
assert.equal(iphoneSafari.osVersion, '18');
assert.equal(iphoneSafari.browser, 'Safari');
assert.equal(iphoneSafari.label, 'iPhone (iOS) · Safari');
assert.equal(iphoneSafari.storedSummary, 'iPhone (iOS 18) · Safari');

// 5. iPadOS desktop-mode UA Safari
const ipadDesktopUa = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  platform: 'MacIntel',
  maxTouchPoints: 5,
  standalone: false,
});
assert.equal(ipadDesktopUa.formFactor, 'tablet');
assert.equal(ipadDesktopUa.os, 'iPad (iPadOS)');
assert.equal(ipadDesktopUa.browser, 'Safari');
assert.equal(ipadDesktopUa.label, 'iPad (iPadOS) · Safari');
assert.equal(ipadDesktopUa.storedSummary, 'iPad (iPadOS 18) · Safari');

// 6. Windows Chrome
const windowsChrome = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  platform: 'Win32',
  maxTouchPoints: 0,
  standalone: false,
});
assert.equal(windowsChrome.formFactor, 'desktop');
assert.equal(windowsChrome.os, 'Windows');
assert.equal(windowsChrome.browser, 'Chrome');
assert.equal(windowsChrome.storedSummary, 'Windows · Chrome');

// 7. macOS Safari
const macosSafari = buildClientDeviceInfo({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  platform: 'MacIntel',
  maxTouchPoints: 0,
  standalone: false,
});
assert.equal(macosSafari.formFactor, 'desktop');
assert.equal(macosSafari.os, 'macOS');
assert.equal(macosSafari.browser, 'Safari');
assert.equal(macosSafari.storedSummary, 'macOS · Safari');

// 8. Round-trip parsing of enriched stored strings
const reparsedPwa = parseDeviceInfo(androidPhonePwa.storedSummary);
assert.equal(reparsedPwa.formFactor, 'phone');
assert.equal(reparsedPwa.os, 'Android Phone');
assert.equal(reparsedPwa.osVersion, '14');
assert.equal(reparsedPwa.isPwa, true);
assert.equal(reparsedPwa.browser, 'Installed App (PWA)');
assert.equal(reparsedPwa.model, 'SM-S918B');

// 9. Backward-compatible parsing of legacy stored summaries
const legacyAndroid = parseDeviceInfo('Android phone · Samsung Internet');
assert.equal(legacyAndroid.formFactor, 'phone');
assert.equal(legacyAndroid.os, 'Android Phone');
assert.equal(legacyAndroid.browser, 'Samsung Internet');

const legacyMacOrIpad = parseDeviceInfo('Mac or iPad · Safari');
assert.equal(legacyMacOrIpad.formFactor, 'desktop');
assert.equal(legacyMacOrIpad.os, 'Mac or iPad');
assert.equal(legacyMacOrIpad.browser, 'Safari');

// 10. Raw User-Agent parsing (ChromeOS, Edge, Firefox)
assert.equal(parseDeviceInfo('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36').os, 'ChromeOS');
assert.equal(parseDeviceInfo('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0').browser, 'Edge');
assert.equal(parseDeviceInfo('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 FxiOS/130.0 Mobile/15E148 Safari/605.1.15').browser, 'Firefox');

// 11. Sanitization & summarizeUserAgent preference
assert.equal(sanitizeDeviceHint('Mozilla/5.0 (Windows NT 10.0)'), null);
assert.equal(sanitizeDeviceHint('x'), null);
assert.equal(summarizeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 'iPad (iPadOS 18) · Installed App (PWA)'), 'iPad (iPadOS 18) · Installed App (PWA)');
assert.ok(androidPhonePwa.storedSummary.length <= 120);

console.log('ALL 11 DEVICE INFO CHECKS PASSED');
