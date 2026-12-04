import { StatusDot } from '@/components/ledger';
import { CLAIM_STATUS_LABEL, type ClaimStatus } from '@/lib/validation/claim';

const DOT: Record<ClaimStatus, string> = {
  OPEN: 'bg-accent',
  UNDER_REVIEW: 'bg-ink-2',
  RESOLVED: 'bg-ok',
  REJECTED: 'bg-danger',
};

/** Claim status as a quiet dot and the word (colour only reinforces it). */
export function ClaimStatusBadge({ status, className }: { status: ClaimStatus; className?: string }) {
  return (
    <StatusDot dot={DOT[status]} className={className}>
      {CLAIM_STATUS_LABEL[status]}
    </StatusDot>
  );
}
