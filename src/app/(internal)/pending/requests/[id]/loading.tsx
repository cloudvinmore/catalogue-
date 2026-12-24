import { CardPageSkeleton } from '@/components/page-skeletons';

export default function PendingRequestLoading() {
  return <CardPageSkeleton label="Loading request" cards={3} />;
}
