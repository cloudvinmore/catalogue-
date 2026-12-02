import { CLAIM_STATUS_LABEL, type ClaimStatus } from '@/lib/validation/claim';
import { cn } from '@/lib/utils';

const tone: Record<ClaimStatus, string> = {
  OPEN: 'border-accent/30 bg-accent/[0.09] text-accent-strong',
  UNDER_REVIEW: 'border-line-strong bg-soft/75 text-ink',
  RESOLVED: 'border-ok/25 bg-ok/[0.07] text-ok',
  REJECTED: 'border-danger/25 bg-danger/[0.06] text-danger',
};

export function ClaimStatusBadge({ status, className }: { status: ClaimStatus; className?: string }) {
  return <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', tone[status], className)}>{CLAIM_STATUS_LABEL[status]}</span>;
}
