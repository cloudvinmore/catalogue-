import { CardPageSkeleton } from '@/components/page-skeletons';

export default function ComplaintDetailLoading() {
  return <CardPageSkeleton label="Loading complaint" cards={3} />;
}
