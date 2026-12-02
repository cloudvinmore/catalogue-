'use client';

import { useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Eye, Loader2 } from 'lucide-react';
import { enterPresentMode } from '@/app/(internal)/present-actions';
import { PinDialog, PinField } from '@/components/pin-dialog';
import { Button } from '@/components/ui/button';

/** "Customer view" in the top bar, on catalogue and product screens only. */
export function PresentEntry() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!/^\/(catalogue($|\/)|products\/|p\/)/.test(pathname)) return null;

  function close() {
    setOpen(false);
    setPin('');
    setAgain('');
    setError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pin.length !== 4) return setError('Enter 4 digits.');
    if (pin !== again) return setError('The two PINs do not match.');
    setError(null);
    start(async () => {
      try {
        const res = await enterPresentMode(pin);
        if (!res.ok) return setError(res.error);
        close();
        router.refresh();
      } catch {
        setError('No connection. Try again.');
      }
    });
  }

  return (
    <>
      <button
        type="button"
        aria-label="Customer view"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="press mr-1 inline-flex size-11 items-center justify-center gap-2 rounded-full text-sm font-medium text-ink hover:bg-tint sm:w-auto sm:border sm:border-line sm:px-4"
      >
        <Eye className="size-[18px]" strokeWidth={1.7} aria-hidden />
        <span className="hidden sm:inline">Customer view</span>
      </button>
      <PinDialog open={open} onClose={close} title="Customer view" note="The customer sees photos, colours, specs and MRP only.">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <PinField label="Choose a 4-digit PIN to exit" value={pin} onChange={setPin} />
          <PinField label="Enter the PIN again" value={again} onChange={setAgain} />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            Start customer view
          </Button>
        </form>
      </PinDialog>
    </>
  );
}
