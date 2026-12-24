import { Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { telHref } from '@/lib/complaints/shared';
import { officePhone } from '@/lib/ops/office-phone';

/** "Call office" for a staff login, with the desk number its own ID card already shows. Nothing when no number is set. */
export async function CallOffice({ profileId }: { profileId: string }) {
  const phone = await officePhone(profileId);
  if (!phone) return null;
  return (
    <a href={telHref(phone)} className={buttonVariants({ variant: 'outline', className: 'min-h-11' })}>
      <Phone aria-hidden /> Call office
    </a>
  );
}
