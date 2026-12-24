import { CardPageSkeleton } from '@/components/page-skeletons';

export default function PendingProductLoading() {
  return <CardPageSkeleton label="Loading product review" cards={3} />;
}
