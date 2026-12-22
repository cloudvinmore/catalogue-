import { HelpCircle, Monitor, Smartphone, Tablet } from 'lucide-react';
import { parseDeviceInfo, type DeviceFormFactor } from '@/lib/device-info';
import { cn } from '@/lib/utils';

const ICON: Record<DeviceFormFactor, typeof Smartphone> = {
  phone: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
  unknown: HelpCircle,
};

/**
 * Renders any stored device string (enriched client hint, legacy summary, or raw UA) as a clean icon + human-readable
 * label ("Android Phone · Chrome", "iPhone (iOS) · Installed app") with optional model and timestamp line.
 */
export function DeviceInfoLabel({
  uaSummary,
  meta,
  compact = false,
  className,
}: {
  uaSummary: string | null | undefined;
  /** Optional timing or context line shown beneath (or beside in compact mode), e.g. "registered 3 Dec · last used today". */
  meta?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const info = parseDeviceInfo(uaSummary);
  const Icon = ICON[info.formFactor];
  const label = info.osVersion && info.formFactor !== 'desktop' && !info.label.includes(info.osVersion) ? info.label.replace(/^([^·]+?)(?=\s*·|$)/, (os) => (os.includes('(') ? os.replace(')', ` ${info.osVersion})`) : `${os} ${info.osVersion}`)) : info.label;

  return (
    <span className={cn('inline-flex min-w-0 items-start gap-2', compact ? 'text-xs' : 'text-[13px]', className)}>
      <Icon className={cn('shrink-0 text-ink-2', compact ? 'mt-0.5 size-3.5' : 'mt-0.5 size-4')} strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className={cn('block font-medium break-words text-ink', compact && 'leading-snug')} translate="no">
          {label}
        </span>
        {info.model || meta ? (
          <span className={cn('mt-0.5 block break-words text-muted tabular-nums', compact ? 'text-[11px] leading-snug' : 'text-xs leading-snug')}>
            {info.model ? <span translate="no">{info.model}</span> : null}
            {info.model && meta ? ' · ' : null}
            {meta ?? null}
          </span>
        ) : null}
      </span>
    </span>
  );
}
