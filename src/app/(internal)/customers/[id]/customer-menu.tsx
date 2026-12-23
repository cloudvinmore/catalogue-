import { BookOpen } from 'lucide-react';
import { ActionMenu } from '@/components/ui/action-menu';

/** What a customer page offers besides Attend, Call and WhatsApp. */
export function CustomerMenu({ customerId, name }: { customerId: string; name: string }) {
  return <ActionMenu label={`More for ${name}`} items={[{ key: 'lookbook', label: 'Lookbook PDF', icon: <BookOpen aria-hidden />, href: `/catalogue/lookbook?customerId=${customerId}` }]} />;
}
