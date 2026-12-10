import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * The product forms' sticky footer: one row of buttons just above the dock, with the status line over them when there is one.
 * Render it INSIDE the <form>, last: it sticks only while the form is on screen, so it never floats over the cards around it.
 * Buttons are laid out right to left, so pass the primary one FIRST (it is also the one Enter presses).
 */
export function ActionBar({ status, children }: { status?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 w-full rounded-panel border border-line bg-surface p-2 shadow-float lg:bottom-28">
      <div aria-live="polite" className="max-h-24 overflow-y-auto px-2 pb-2 text-sm empty:hidden">
        {status}
      </div>
      <div className="flex flex-row-reverse items-center gap-2">{children}</div>
    </div>
  );
}

export function CancelButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" onClick={onClick} disabled={disabled} className="mr-auto max-sm:size-11 max-sm:px-0">
      <X aria-hidden className="sm:hidden" />
      <span className="max-sm:sr-only">Cancel</span>
    </Button>
  );
}
