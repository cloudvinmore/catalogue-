import { CardPageSkeleton } from '@/components/page-skeletons';

export default function Loading() {
  return <CardPageSkeleton label="Loading your tasks" cards={1} />;
}
