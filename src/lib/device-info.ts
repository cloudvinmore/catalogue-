// Device type, OS, browser, PWA mode, and model parsing/capture. Pure and client-safe; zero dependencies.
// Display only: a user-agent or client hint never authenticates or proves a device.

export type DeviceFormFactor = 'phone' | 'tablet' | 'desktop' | 'unknown';

export type DeviceInfo = {
  formFactor: DeviceFormFactor;
  /** Short device + OS heading, e.g. "Android Phone", "iPhone (iOS)", "iPad (iPadOS)", "Windows", "macOS". */
  os: string;
  /** Major OS version when known (e.g. "18", "14"), else null. */
  osVersion: string | null;
  /** Browser or app shell, e.g. "Chrome", "Safari", "Edge", "Firefox", "Samsung Internet", "Installed App (PWA)". */
  browser: string | null;
  /** True when launched from an installed Home Screen / standalone PWA shell. */
  isPwa: boolean;
  /** Optional device model (e.g. "Pixel 8", "SM-S918B"), omitted for generic names. */
  model: string | null;
  /** Concise primary label: "Android Phone · Chrome", "iPhone · Installed App (PWA)", "iPad (iPadOS) · Safari". */
  label: string;
  /** Enriched summary suitable for storing in `ua_summary` (≤ 120 chars). */
  storedSummary: string;
};

export type ClientDeviceSignals = {
  userAgent?: string | null;
  platform?: string | null;
  maxTouchPoints?: number | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  standalone?: boolean;
  uaData?: {
    platform?: string | null;
    mobile?: boolean | null;
    model?: string | null;
    platformVersion?: string | null;
    brands?: readonly { brand: string; version?: string }[] | null;
  } | null;
};

const MAX_STORED_LEN = 120;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;
const RAW_UA_RE = /(Mozilla\/|AppleWebKit\/|Gecko\/|Chrome\/\d|Safari\/\d|Version\/\d|Trident\/|KHTML)/i;
const GENERIC_MODELS = new Set(['k', 'unknown', 'generic', 'android', 'iphone', 'ipad', 'macintosh', 'windows']);

function cleanText(raw: string | null | undefined, max = 60): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, max);
}

function cleanModel(raw: string | null | undefined): string | null {
  const cleaned = cleanText(raw, 40);
  if (!cleaned) return null;
  if (GENERIC_MODELS.has(cleaned.toLowerCase())) return null;
  if (/^build\//i.test(cleaned)) return null;
  return cleaned;
}

function majorVersion(raw: string | null | undefined): string | null {
  const m = /(\d{1,3})/.exec(raw ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? String(n) : null;
}

function detectBrowserFromUa(ua: string): string | null {
  if (/Edg(A|iOS)?\//i.test(ua)) return 'Edge';
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/(OPR|OPT|Opera)\//i.test(ua)) return 'Opera';
  if (/(Firefox|FxiOS)\//i.test(ua)) return 'Firefox';
  if (/(Chrome|CriOS)\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/; wv\)/i.test(ua)) return 'WebView';
  return null;
}

function detectBrowserFromBrands(brands: readonly { brand: string }[] | null | undefined, ua: string): string | null {
  if (brands?.length) {
    const names = brands.map((b) => b.brand.toLowerCase());
    if (names.some((n) => n.includes('edge'))) return 'Edge';
    if (names.some((n) => n.includes('samsung'))) return 'Samsung Internet';
    if (names.some((n) => n.includes('opera'))) return 'Opera';
    if (names.some((n) => n.includes('brave'))) return 'Brave';
    if (names.some((n) => n.includes('firefox'))) return 'Firefox';
    if (names.some((n) => n.includes('google chrome') || n === 'chrome')) return 'Chrome';
  }
  return detectBrowserFromUa(ua);
}

function extractAndroidModelFromUa(ua: string): string | null {
  const m = /Android\s+[\d.]+;\s*([^;)]+?)(?:\s+Build\/[^;)]+)?[;)]/i.exec(ua);
  if (!m) return null;
  const candidate = m[1].replace(/\bwv\b/gi, '').trim();
  return cleanModel(candidate);
}

function buildLabel(os: string, browser: string | null, isPwa: boolean): string {
  const mode = isPwa ? 'Installed App (PWA)' : browser;
  return mode ? `${os} · ${mode}` : os;
}

function buildStoredSummary(label: string, model: string | null, osVersion: string | null): string {
  let base = label;
  if (osVersion && !/\(\D*\d/.test(base) && !new RegExp(`\\b${osVersion}\\b`).test(base)) {
    if (base.startsWith('iPhone (iOS)')) base = base.replace('iPhone (iOS)', `iPhone (iOS ${osVersion})`);
    else if (base.startsWith('iPad (iPadOS)')) base = base.replace('iPad (iPadOS)', `iPad (iPadOS ${osVersion})`);
    else if (base.startsWith('Android Phone')) base = base.replace('Android Phone', `Android ${osVersion} Phone`);
    else if (base.startsWith('Android Tablet')) base = base.replace('Android Tablet', `Android ${osVersion} Tablet`);
  }
  const parts = [base];
  if (model && !base.toLowerCase().includes(model.toLowerCase())) parts.push(model);
  return parts.join(' · ').slice(0, MAX_STORED_LEN);
}

function parseRawUserAgent(ua: string): DeviceInfo {
  const browser = detectBrowserFromUa(ua);
  let formFactor: DeviceFormFactor = 'unknown';
  let os = 'Unknown device';
  let osVersion: string | null = null;
  let model: string | null = null;

  if (/iPhone/i.test(ua)) {
    formFactor = 'phone';
    os = 'iPhone (iOS)';
    osVersion = majorVersion(/CPU iPhone OS (\d+[_\d.]*)/i.exec(ua)?.[1]);
    model = 'iPhone';
  } else if (/iPad/i.test(ua)) {
    formFactor = 'tablet';
    os = 'iPad (iPadOS)';
    osVersion = majorVersion(/CPU OS (\d+[_\d.]*)/i.exec(ua)?.[1]);
    model = 'iPad';
  } else if (/Android/i.test(ua)) {
    const isPhone = /Mobile/i.test(ua);
    formFactor = isPhone ? 'phone' : 'tablet';
    os = isPhone ? 'Android Phone' : 'Android Tablet';
    osVersion = majorVersion(/Android\s+(\d+(?:\.\d+)?)/i.exec(ua)?.[1]);
    model = extractAndroidModelFromUa(ua);
  } else if (/CrOS/i.test(ua)) {
    formFactor = 'desktop';
    os = 'ChromeOS';
  } else if (/Windows/i.test(ua)) {
    formFactor = 'desktop';
    os = 'Windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    formFactor = 'desktop';
    os = 'macOS';
  } else if (/Linux/i.test(ua)) {
    formFactor = 'desktop';
    os = 'Linux';
  }

  const label = buildLabel(os, browser, false);
  return {
    formFactor,
    os,
    osVersion,
    browser,
    isPwa: false,
    model,
    label,
    storedSummary: buildStoredSummary(label, model === 'iPhone' || model === 'iPad' ? null : model, osVersion),
  };
}

function parseSummaryBrowser(text: string): { browser: string | null; isPwa: boolean } {
  const isPwa = /\b(installed app|pwa|standalone)\b/i.test(text);
  if (isPwa) return { browser: 'Installed App (PWA)', isPwa: true };
  if (/\bsamsung internet\b/i.test(text)) return { browser: 'Samsung Internet', isPwa: false };
  if (/\bedge\b/i.test(text)) return { browser: 'Edge', isPwa: false };
  if (/\bopera\b/i.test(text)) return { browser: 'Opera', isPwa: false };
  if (/\bbrave\b/i.test(text)) return { browser: 'Brave', isPwa: false };
  if (/\bfirefox\b/i.test(text)) return { browser: 'Firefox', isPwa: false };
  if (/\bchrome\b/i.test(text)) return { browser: 'Chrome', isPwa: false };
  if (/\bsafari\b/i.test(text)) return { browser: 'Safari', isPwa: false };
  if (/\bwebview\b/i.test(text)) return { browser: 'WebView', isPwa: false };
  return { browser: null, isPwa: false };
}

/**
 * Parses any stored `ua_summary` (enriched v2, legacy short summary like "Android phone · Chrome" or "Mac or iPad · Safari",
 * or a raw HTTP User-Agent string) into clean structured fields for display with icons.
 */
export function parseDeviceInfo(raw: string | null | undefined): DeviceInfo {
  const text = cleanText(raw, 400);
  if (!text) {
    return {
      formFactor: 'unknown',
      os: 'Unknown device',
      osVersion: null,
      browser: null,
      isPwa: false,
      model: null,
      label: 'Unknown device',
      storedSummary: 'Unknown device',
    };
  }

  if (RAW_UA_RE.test(text)) return parseRawUserAgent(text);

  const segments = text.split(/\s*·\s*|\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  const first = segments[0] ?? text;
  const rest = segments.slice(1);
  const { browser, isPwa } = parseSummaryBrowser(text);

  let formFactor: DeviceFormFactor = 'unknown';
  let os = 'Unknown device';
  let osVersion: string | null = null;

  if (/\bipad\b/i.test(first) && !/\bmac or ipad\b/i.test(first)) {
    formFactor = 'tablet';
    os = 'iPad (iPadOS)';
    osVersion = majorVersion(/iPadOS\s+(\d+)/i.exec(first)?.[1]);
  } else if (/\biphone\b/i.test(first)) {
    formFactor = 'phone';
    os = 'iPhone (iOS)';
    osVersion = majorVersion(/iOS\s+(\d+)/i.exec(first)?.[1]);
  } else if (/\bandroid\b/i.test(first)) {
    const tablet = /\btablet\b/i.test(first);
    formFactor = tablet ? 'tablet' : 'phone';
    os = tablet ? 'Android Tablet' : 'Android Phone';
    osVersion = majorVersion(/Android\s+(\d+)/i.exec(first)?.[1]);
  } else if (/\bchrome\s*os\b|\bcros\b/i.test(first)) {
    formFactor = 'desktop';
    os = 'ChromeOS';
  } else if (/\bwindows\b/i.test(first)) {
    formFactor = 'desktop';
    os = 'Windows';
  } else if (/\bmac or ipad\b/i.test(first)) {
    // Legacy rows before client hints could not separate desktop-mode iPadOS from macOS.
    formFactor = 'desktop';
    os = 'Mac or iPad';
  } else if (/\bmac\s*os\b|\bmac\b/i.test(first)) {
    formFactor = 'desktop';
    os = 'macOS';
  } else if (/\blinux\b/i.test(first)) {
    formFactor = 'desktop';
    os = 'Linux';
  } else if (/\bphone\b/i.test(first)) {
    formFactor = 'phone';
    os = first;
  } else if (/\btablet\b/i.test(first)) {
    formFactor = 'tablet';
    os = first;
  } else {
    os = first.slice(0, 48);
  }

  // Extract optional trailing model segment (anything not matching browser/PWA keywords or timestamp notes).
  const modelSeg = rest.find(
    (s) =>
      !/\b(installed app|pwa|standalone|chrome|safari|edge|firefox|samsung internet|opera|brave|webview|registered|bound|seen|since)\b/i.test(s) &&
      s.length >= 2 &&
      s.length <= 40,
  );
  const model = cleanModel(modelSeg);
  const label = buildLabel(os, browser, isPwa);
  const storedSummary = buildStoredSummary(label, model, osVersion);

  return { formFactor, os, osVersion, browser, isPwa, model, label, storedSummary };
}

/**
 * Builds structured device info from browser client signals (`navigator.userAgentData`, touch points, screen size,
 * standalone PWA check) combined with the UA string. Pure so unit tests can verify every platform edge case.
 */
export function buildClientDeviceInfo(signals: ClientDeviceSignals): DeviceInfo {
  const ua = signals.userAgent ?? '';
  const platform = signals.uaData?.platform ?? signals.platform ?? '';
  const touchPoints = signals.maxTouchPoints ?? 0;
  const minScreen =
    signals.screenWidth && signals.screenHeight ? Math.min(signals.screenWidth, signals.screenHeight) : null;
  const isPwa = Boolean(signals.standalone);
  const browser = detectBrowserFromBrands(signals.uaData?.brands, ua);

  let formFactor: DeviceFormFactor = 'unknown';
  let os = 'Unknown device';
  let osVersion: string | null = null;
  let model: string | null = cleanModel(signals.uaData?.model);

  const isIpadDesktopUa =
    /iPad/i.test(ua) ||
    (/Macintosh|MacIntel/i.test(ua) && touchPoints > 1) ||
    (/MacIntel|macOS/i.test(platform) && touchPoints > 1);

  if (/iPhone/i.test(ua)) {
    formFactor = 'phone';
    os = 'iPhone (iOS)';
    osVersion = majorVersion(/CPU iPhone OS (\d+[_\d.]*)/i.exec(ua)?.[1]);
    model = null;
  } else if (isIpadDesktopUa) {
    formFactor = 'tablet';
    os = 'iPad (iPadOS)';
    osVersion = majorVersion(/CPU OS (\d+[_\d.]*)/i.exec(ua)?.[1] ?? /Version\/(\d+)/i.exec(ua)?.[1]);
    model = null;
  } else if (/Android/i.test(ua) || /^Android$/i.test(platform)) {
    const mobileHint = signals.uaData?.mobile;
    const isPhone = typeof mobileHint === 'boolean' ? mobileHint : /Mobile/i.test(ua) || (minScreen !== null && minScreen < 600);
    formFactor = isPhone ? 'phone' : 'tablet';
    os = isPhone ? 'Android Phone' : 'Android Tablet';
    osVersion = majorVersion(signals.uaData?.platformVersion ?? /Android\s+(\d+(?:\.\d+)?)/i.exec(ua)?.[1]);
    if (!model) model = extractAndroidModelFromUa(ua);
  } else if (/CrOS|Chrome OS/i.test(ua) || /Chrome\s*OS/i.test(platform)) {
    formFactor = 'desktop';
    os = 'ChromeOS';
    model = null;
  } else if (/Windows/i.test(ua) || /Windows/i.test(platform)) {
    formFactor = 'desktop';
    os = 'Windows';
    model = null;
  } else if (/Macintosh|Mac OS X/i.test(ua) || /macOS|MacIntel/i.test(platform)) {
    formFactor = 'desktop';
    os = 'macOS';
    model = null;
  } else if (/Linux/i.test(ua) || /Linux/i.test(platform)) {
    formFactor = 'desktop';
    os = 'Linux';
    model = null;
  }

  const label = buildLabel(os, browser, isPwa);
  return {
    formFactor,
    os,
    osVersion,
    browser: isPwa ? 'Installed App (PWA)' : browser,
    isPwa,
    model,
    label,
    storedSummary: buildStoredSummary(label, model, osVersion),
  };
}

/**
 * Sanitizes a client-reported device hint before storing it in `ua_summary` (display only, capped at 120 chars).
 * Re-parses and formats through `parseDeviceInfo` so arbitrary strings can never be injected into the admin UI.
 */
export function sanitizeDeviceHint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = cleanText(raw, MAX_STORED_LEN);
  if (!cleaned || cleaned.length < 3 || RAW_UA_RE.test(cleaned)) return null;
  const parsed = parseDeviceInfo(cleaned);
  if (parsed.formFactor === 'unknown' && parsed.os === 'Unknown device') return null;
  return parsed.storedSummary.slice(0, MAX_STORED_LEN);
}

/** Safe wrapper to read the current browser's signals synchronously (for immediate hidden form input hydration). */
function readBaseSignals(): ClientDeviceSignals {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return {};
  const nav = navigator as Navigator & {
    standalone?: boolean;
    userAgentData?: {
      platform?: string;
      mobile?: boolean;
      brands?: { brand: string; version: string }[];
      getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string; platformVersion?: string; platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] }>;
    };
  };
  let standalone = false;
  try {
    standalone = window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true;
  } catch {
    standalone = nav.standalone === true;
  }
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    screenWidth: window.screen?.width ?? null,
    screenHeight: window.screen?.height ?? null,
    standalone,
    uaData: nav.userAgentData
      ? {
          platform: nav.userAgentData.platform,
          mobile: nav.userAgentData.mobile,
          brands: nav.userAgentData.brands,
        }
      : null,
  };
}

/** Synchronous client device summary (no async wait; good fallback before high-entropy values resolve). */
export function captureClientDeviceHintSync(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return buildClientDeviceInfo(readBaseSignals()).storedSummary;
  } catch {
    return null;
  }
}

/**
 * Captures an enriched client device summary using `navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion'])`
 * when supported, combined with touch/screen heuristics for iPadOS and standalone PWA detection. Never throws.
 */
export async function captureClientDeviceHint(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const signals = readBaseSignals();
    const nav = navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string; platformVersion?: string; platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] }>;
      };
    };
    if (typeof nav.userAgentData?.getHighEntropyValues === 'function') {
      try {
        const high = await nav.userAgentData.getHighEntropyValues(['model', 'platformVersion']);
        signals.uaData = {
          ...signals.uaData,
          platform: high.platform ?? signals.uaData?.platform,
          mobile: typeof high.mobile === 'boolean' ? high.mobile : signals.uaData?.mobile,
          model: high.model ?? null,
          platformVersion: high.platformVersion ?? null,
          brands: high.brands ?? signals.uaData?.brands,
        };
      } catch {
        // High-entropy values refused or unsupported: keep base signals.
      }
    }
    return buildClientDeviceInfo(signals).storedSummary;
  } catch {
    return null;
  }
}
