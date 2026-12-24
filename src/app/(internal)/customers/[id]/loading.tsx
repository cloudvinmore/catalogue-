import { CardPageSkeleton } from '@/components/page-skeletons';

export default function CustomerDetailLoading() {
  return <CardPageSkeleton label="Loading customer" cards={4} />;
}
