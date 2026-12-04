import { ChevronDown } from 'lucide-react';

/** A native expandable section for the settings most people leave alone. Its fields stay in the form while closed; `forceOpen` shows an error inside. */
export function Disclosure({ label, forceOpen, children }: { label: string; forceOpen?: boolean; children: React.ReactNode }) {
  return (
    <details open={forceOpen || undefined} className="group rounded-panel border border-line sm:col-span-full">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line p-3.5">{children}</div>
    </details>
  );
}
