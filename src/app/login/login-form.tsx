'use client';

import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { Fingerprint, Loader2, QrCode, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { DeviceHintField } from '@/components/device-hint-field';
import { Alert } from '@/components/ui/card';
import { QrScanner } from '@/components/qr-scanner';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { isAutofilledId } from '@/lib/auth/autofill';
import { EMPTY_PASSWORD, hasPassword } from '@/lib/auth/messages';
import { runSafeAction } from '@/lib/net-action';
import { EMPLOYEE_CODE_RE, STAFF_ID_SCAN_RE, normalizeEmployeeCode, parseStaffScan } from '@/lib/auth/employee';
import { safeNextPath, upperCaseInput } from '@/lib/utils';
import { biometricsAvailable, signInWithBiometrics } from '@/lib/webauthn/client';
import { signIn, type SignInState } from './actions';

type Greeting = { employee_code: string; first_name: string; designation?: string | null; hasPasskey: boolean; department?: string | null; avatarUrl?: string | null };

/**
 * Staff and manager portal. Scan the ID card (barcode or QR) or type the ID (IN… or VN…), then sign in with the password,
 * or with Face ID / fingerprint when this person has set it up. An ID alone never signs anyone in.
 * Step 1 is the ID alone. A password manager filling it goes on to step 2 by itself, and step 2 carries the ID in an off-screen
 * `username` field so the same manager fills and saves the right password.
 * There is deliberately no link to the owner door: an owner ID here gets the same "no active account" answer as an unknown one.
 */
export function LoginForm({ next, portal = 'staff' }: { next: string; portal?: 'staff' | 'ops' }) {
  const safeNext = safeNextPath(next, '');
  const isProductScan = safeNext.startsWith('/p/') || safeNext.startsWith('/products/');
  const [code, setCode] = useState('');
  const [back, setBack] = useState(false); // "Change" was tapped: the ID step slides in from the left
  const [greeting, setGreeting] = useState<Greeting | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanRejected, setScanRejected] = useState(false); // last scan was not an INDFURN ID card
  const [cameraDown, setCameraDown] = useState(false); // the way out of the scanner is then named after typing the ID
  const [looking, startLookup] = useTransition();
  const [state, formAction, signingIn] = useActionState<SignInState, FormData>(async (prev, form) => {
    const res = await runSafeAction(() => signIn(prev, form));
    return 'ok' in res ? { error: res.error } : res;
  }, {});
  // The server's answer stays under the password until the person types again (it is always the same generic wording).
  const [typedAfter, setTypedAfter] = useState<SignInState | null>(null);
  const [empty, setEmpty] = useState(false); // Sign in was tapped with no password
  const passwordError = empty ? EMPTY_PASSWORD : state.error && typedAfter !== state ? state.error : null;
  const [bio, setBio] = useState(false); // biometrics usable on this device
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const leftId = useRef(''); // the ID behind "Change": a browser refilling it must not bounce the person forward again

  useEffect(() => {
    void biometricsAvailable().then(setBio);
    // Filled before hydration, when no input event reached React.
    const filled = normalizeEmployeeCode(idRef.current?.value ?? '');
    if (STAFF_ID_SCAN_RE.test(filled)) {
      setCode(filled);
      lookup(filled);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  function onIdChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = upperCaseInput(e);
    setCode(value);
    setScanRejected(false);
    setLookupError(null);
    const inputType = (e.nativeEvent as Partial<InputEvent>).inputType;
    if (!looking && value !== leftId.current && isAutofilledId(code, value, inputType, STAFF_ID_SCAN_RE)) lookup(value);
  }

  function lookup(raw: string) {
    const value = normalizeEmployeeCode(raw);
    setLookupError(null);
    if (!EMPLOYEE_CODE_RE.test(value)) {
      setLookupError('Enter the Staff ID printed on your ID card.');
      return;
    }
    ask({ employee_code: value }, () => setLookupError(`No active account found for ${value}. Check the ID or contact your manager.`));
  }

  function ask(who: { employee_code: string } | { cardToken: string }, notFound: () => void) {
    setLookupError(null);
    startLookup(async () => {
      const res = await runSafeAction(async () => {
        const r = await fetch('/api/auth/employee-lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...who, portal }),
        });
        return { ok: true as const, status: r.status, body: await r.json().catch(() => ({})) };
      });
      if (!res.ok) return setLookupError(res.error);
      const { status, body } = res;
      if (status === 429) return setLookupError(body.error ?? 'Too many attempts. Please wait a minute.');
      // A server that did not answer properly says nothing about whether the ID exists.
      if (status >= 500) return setLookupError('Unable to continue. Please try again shortly.');
      if (!body.found) return notFound();
      setCode(body.employee_code);
      setGreeting(body);
      setBioError(null);
    });
  }

  function onScan(text: string) {
    const parsed = parseStaffScan(text);
    setScanning(false); // the camera stops either way
    // Not ours (UPI, website, another company's card): the Staff ID box keeps what it had, the scanned text goes nowhere.
    if (!parsed) return setScanRejected(true);
    setScanRejected(false);
    // A card link that resolves to nobody is treated like any other code that is not a current staff card.
    if ('cardToken' in parsed) return ask(parsed, () => setScanRejected(true));
    setCode(parsed.employeeCode);
    lookup(parsed.employeeCode);
  }

  async function unlock() {
    if (!greeting) return;
    setBioBusy(true);
    setBioError(null);
    const res = await runSafeAction(() => signInWithBiometrics({ portal: 'staff', employeeCode: greeting.employee_code, next: safeNext || undefined }));
    if (res.ok) {
      window.location.assign(res.redirect);
      return;
    }
    setBioBusy(false);
    setBioError(res.error);
    passwordRef.current?.focus();
  }

  const scanHint = isProductScan ? (
    <p className="rounded-panel border border-line bg-tint/60 px-4 py-2.5 text-[13px] text-ink-2">
      Sign in to open the scanned product.
    </p>
  ) : null;

  if (scanning) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">Position the barcode or QR code within the frame.</p>
        <QrScanner onResult={onScan} mode="id" onCameraState={(state) => setCameraDown(state !== 'scanning')} />
        <Button variant="outline" onClick={() => setScanning(false)}>
          <X /> {cameraDown ? 'Enter Staff ID instead' : 'Cancel scan'}
        </Button>
      </div>
    );
  }

  if (!greeting) {
    return (
      <div key="id" className={back ? 'step-in flex flex-col gap-5' : 'flex flex-col gap-5'} style={{ '--dx': '-12px' } as React.CSSProperties}>
        {scanHint}
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            lookup(code);
          }}
        >
          {scanRejected ? (
            <QrRejectNotice
              title="ID card not recognised"
              onScanAgain={() => {
                setScanRejected(false);
                setLookupError(null);
                setScanning(true);
              }}
            >
              Scan your INDFURN ID card or enter your Staff ID below.
            </QrRejectNotice>
          ) : (
            <Button size="lg" onClick={() => setScanning(true)}>
              <QrCode /> Scan ID card
            </Button>
          )}
          <div className="flex items-center gap-3 text-[13px] text-muted">
            <span className="h-px flex-1 bg-line" /> or enter Staff ID <span className="h-px flex-1 bg-line" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="username">Staff ID</Label>
            <Input
              ref={idRef}
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="As shown on your ID card"
              value={code}
              onChange={onIdChange}
              aria-invalid={lookupError ? true : undefined}
              aria-describedby={lookupError ? 'username-error' : undefined}
              className="h-12 text-base tracking-wide uppercase tabular-nums placeholder:tracking-normal placeholder:normal-case"
            />
            {lookupError ? (
              <p id="username-error" role="alert" className="text-[13px] font-medium text-danger">
                {lookupError}
              </p>
            ) : null}
          </div>
          <Button type="submit" variant="outline" size="lg" className="disabled:border-transparent disabled:bg-soft" disabled={looking || !code.trim()}>
            {looking ? <Loader2 className="animate-spin" /> : null} Continue
          </Button>
        </form>
      </div>
    );
  }

  const canUnlock = greeting.hasPasskey && bio;

  return (
    <div key="password" className="step-in flex flex-col gap-4">
      <div className="flex items-center gap-4">
        {greeting.avatarUrl ? <img src={greeting.avatarUrl} alt="" width={64} height={64} className="size-16 shrink-0 rounded-full object-cover" /> : null}
        <div className="min-w-0">
          <p className="font-display text-[28px] leading-[1.1] sm:text-[32px] break-words">Welcome, {greeting.first_name}</p>
          <p className="mt-1 text-sm text-muted">{[greeting.designation ?? 'INDFURN staff', greeting.department].filter(Boolean).join(', ')}</p>
        </div>
      </div>

      <div className="flex min-h-11 items-center justify-between gap-2 rounded-full border border-line bg-tint/60 pr-1 pl-4">
        <p className="min-w-0 text-sm text-muted">
          Staff ID <span className="ml-1 font-semibold break-all text-ink tabular-nums">{greeting.employee_code}</span>
        </p>
        <button
          type="button"
          onClick={() => {
            leftId.current = greeting.employee_code;
            setBack(true);
            setGreeting(null);
            setCode(greeting.employee_code); // kept, so a typing slip is corrected rather than typed again
            setEmpty(false);
            setTypedAfter(state);
            setBioError(null);
          }}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold text-ink-2 underline underline-offset-4 hover:text-ink"
          aria-label="Change Staff ID"
        >
          Change
        </button>
      </div>

      {canUnlock ? (
        <Button size="lg" className="px-3" onClick={unlock} disabled={bioBusy}>
          {bioBusy ? <Loader2 className="animate-spin" /> : <Fingerprint />} Use Face ID or fingerprint
        </Button>
      ) : null}
      {bioError ? <Alert tone="error">{bioError}</Alert> : null}

      {canUnlock ? (
        <div className="flex items-center gap-3 text-[13px] text-muted">
          <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
        </div>
      ) : null}

      <form
        action={formAction}
        noValidate
        onSubmit={(e) => {
          if (hasPassword(e.currentTarget)) return;
          e.preventDefault();
          setEmpty(true);
          passwordRef.current?.focus();
        }}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="employee_code" value={greeting.employee_code} />
        {safeNext ? <input type="hidden" name="next" value={safeNext} /> : null}
        <input type="hidden" name="portal" value={portal} />
        <DeviceHintField />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          {/* Off screen, not hidden: Chrome and Safari match and save the password against this ID. The action reads employee_code. */}
          <input type="text" name="username" autoComplete="username" readOnly value={greeting.employee_code} tabIndex={-1} aria-hidden="true" className="sr-only" />
          <PasswordInput
            ref={passwordRef}
            id="password"
            name="password"
            autoComplete="current-password"
            autoFocus
            enterKeyHint="go"
            required
            onChange={() => {
              setEmpty(false);
              setTypedAfter(state);
            }}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? 'password-error' : undefined}
            className="h-12 text-base"
          />
          {passwordError ? (
            <p id="password-error" role="alert" className="text-[13px] font-medium text-danger">
              {passwordError}
            </p>
          ) : null}
        </div>
        <Button type="submit" size="lg" variant={canUnlock ? 'outline' : 'default'} disabled={signingIn}>
          {signingIn ? <Loader2 className="animate-spin" /> : null} Sign in
        </Button>
      </form>
    </div>
  );
}
