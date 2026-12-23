import { CHOICE, CHOICE_OFF } from '@/components/ui/date-range-field';
import { cn } from '@/lib/utils';

/** A single choice inside a form, as 44px pills over real radio inputs: the value goes with the form, no state needed. */
export function RadioPills({ name, legend, value, options, onChange, className }: { name: string; legend: string; value: string; options: { value: string; label: string }[]; onChange?: (value: string) => void; className?: string }) {
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="mb-2.5 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className={cn(CHOICE, CHOICE_OFF, 'has-checked:border-primary/45 has-checked:bg-primary/[0.1] has-checked:font-semibold')}>
            <input type="radio" name={name} value={o.value} defaultChecked={o.value === value} onChange={onChange ? () => onChange(o.value) : undefined} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
