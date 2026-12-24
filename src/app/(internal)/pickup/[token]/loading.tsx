import { CardPageSkeleton } from '@/components/page-skeletons';

export default function PickupDetailLoading() {
  return <CardPageSkeleton label="Loading pickup" cards={2} />;
}
