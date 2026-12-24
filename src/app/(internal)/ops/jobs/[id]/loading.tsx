import { CardPageSkeleton } from '@/components/page-skeletons';

export default function OpsJobLoading() {
  return <CardPageSkeleton label="Loading task" cards={3} />;
}
