import { CardPageSkeleton } from '@/components/page-skeletons';

export default function Loading() {
  return <CardPageSkeleton label="Loading the complaint form" cards={3} />;
}
