// The device cookie's name and shape. No imports, so middleware (edge runtime) can read it; the rest is in device-key.ts.
export const DEVICE_COOKIE = 'indfurn_device_key';

/** The cookie value when it looks like a key we minted, else null. */
export const parseDeviceKey = (value: string | null | undefined): string | null => (value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null);
