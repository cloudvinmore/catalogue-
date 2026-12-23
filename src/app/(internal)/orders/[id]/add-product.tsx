import Link from '@/components/app-link';
import { Plus } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { QuickStartButton } from '../../customers/quick-start-button';

const WIDE = 'w-full border-dashed border-line-strong';

/** Under a draft's last line: to the catalogue with this customer, who is attended on the way when they are not already. */
export function AddProduct({ customerId, name, attending, attendingName }: { customerId: string; name: string; attending: boolean; /** Someone else this person is with now. */ attendingName?: string }) {
  if (!attending) return <QuickStartButton customerId={customerId} name={name} attendingName={attendingName} quote quoteLabel="Add product" variant="outline" className={WIDE} />;
  return (
    <Link href="/catalogue" className={cn(buttonVariants({ variant: 'outline' }), WIDE)}>
      <Plus aria-hidden /> Add product
    </Link>
  );
}
