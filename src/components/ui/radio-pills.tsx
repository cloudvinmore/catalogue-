import { cn } from '@/lib/utils';

/** A single choice inside a form, as 44px pills over real radio inputs: the value goes with the form, no state needed. */
export function RadioPills({ name, legend, value, options, className }: { name: string; legend: string; value: string; options: { value: string; label: string }[]; className?: string }) {
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="mb-2.5 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="press-sm inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-tint/60 has-checked:border-primary has-checked:bg-primary has-checked:text-on-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
          >
            <input type="radio" name={name} value={o.value} defaultChecked={o.value === value} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
