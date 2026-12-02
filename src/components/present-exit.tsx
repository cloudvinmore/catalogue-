'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LockOpen } from 'lucide-react';
import { exitPresentMode } from '@/app/(internal)/present-actions';
import { PinDialog, PinField } from '@/components/pin-dialog';
import { Button } from '@/components/ui/button';
import { STAFF_LOGIN_PATH } from '@/lib/auth/portal';
import { cn } from '@/lib/utils';

const HOLD_MS = 1200;
const MOVE_LIMIT_PX = 10;

/**
 * The only staff control in customer view: a quiet circle, bottom right. Hold it (finger, mouse or Enter) for 1.2 s, then type
 * the PIN. A tap does nothing, so a customer does not stumble into the sheet.
 */
export function PresentExit() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [holding, setHolding] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  function cancel() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }
  function begin() {
    cancel();
    setHolding(true);
    timer.current = setTimeout(() => {
      cancel();
      setOpen(true);
    }, HOLD_MS);
  }
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function close() {
    setOpen(false);
    setPin('');
    setError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pin.length !== 4) return setError('Enter 4 digits.');
    setError(null);
    start(async () => {
      try {
        const res = await exitPresentMode(pin);
        if (res.ok) {
          close();
          router.refresh();
        } else if (res.signedOut) {
          window.location.assign(STAFF_LOGIN_PATH);
        } else {
          setPin('');
          setError(res.error);
        }
      } catch {
        setError('No connection. Try again.');
      }
    });
  }

  return (
    <>
      <button
        type="button"
        aria-label="Staff exit"
        aria-describedby="present-exit-hint"
        aria-haspopup="dialog"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          origin.current = { x: e.clientX, y: e.clientY };
          begin();
        }}
        onPointerMove={(e) => {
          const o = origin.current;
          if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > MOVE_LIMIT_PX) cancel();
        }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onPointerLeave={cancel}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault(); // no synthetic click: the key has to be held
          if (!e.repeat) begin();
        }}
        onKeyUp={cancel}
        onBlur={cancel}
        onContextMenu={(e) => e.preventDefault()}
        className="fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex size-11 touch-none items-center justify-center rounded-full border border-line bg-surface/80 text-muted backdrop-blur-sm select-none hover:text-ink [-webkit-touch-callout:none]"
      >
        {/* Fills while held, so staff can tell the hold is counting. */}
        <span
          aria-hidden
          className={cn('absolute inset-0 rounded-full bg-primary/25 transition-transform ease-linear motion-reduce:transition-none', holding ? 'scale-100 duration-[1200ms]' : 'scale-0 duration-150')}
        />
        <LockOpen className="relative size-4" strokeWidth={1.7} aria-hidden />
      </button>
      <span id="present-exit-hint" className="sr-only">
        Press and hold for one second to exit customer view.
      </span>
      <PinDialog open={open} onClose={close} title="Staff exit" note="Enter the PIN chosen when customer view started.">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <PinField label="PIN" value={pin} onChange={setPin} />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            Exit customer view
          </Button>
        </form>
      </PinDialog>
    </>
  );
}
