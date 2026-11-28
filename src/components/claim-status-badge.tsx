import { CLAIM_STATUS_LABEL, type ClaimStatus } from '@/lib/validation/claim';
import { cn } from '@/lib/utils';

const tone: Record<ClaimStatus, string> = {
  OPEN: 'border-accent/40 bg-accent/10 text-accent-strong',
  UNDER_REVIEW: 'border-ink/30 bg-ink/5 text-ink',
  RESOLVED: 'border-ok/40 bg-ok/10 text-ok',
  REJECTED: 'border-danger/40 bg-danger/10 text-danger',
};

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  return <span className={cn('inline-flex rounded-sm border px-1.5 py-0.5 text-xs font-semibold', tone[status])}>{CLAIM_STATUS_LABEL[status]}</span>;
}
