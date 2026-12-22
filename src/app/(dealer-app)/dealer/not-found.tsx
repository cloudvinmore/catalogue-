import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

export default function DealerNotFound() {
  return (
    <EmptyState
      icon={<SearchX />}
      title="Not in your catalogue"
      actions={
        <Link href="/dealer/catalogue" className={buttonVariants()}>
          Open catalogue
        </Link>
      }
    >
      This product is not in your collection. Please contact your INDFURN salesperson.
    </EmptyState>
  );
}
