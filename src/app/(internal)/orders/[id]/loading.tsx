import { CardPageSkeleton } from '@/components/page-skeletons';

export default function OrderDetailLoading() {
  return <CardPageSkeleton label="Loading quotation" cards={4} />;
}
