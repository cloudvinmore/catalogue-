import { MessageCircle, Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { complaintGreeting, telHref } from '@/lib/complaints/shared';
import { whatsappLink } from '@/lib/money';
import { cn } from '@/lib/utils';

/** Ring or message the dealer in one tap. Staff screens only. Renders nothing without a number. */
export function ContactButtons({ contact, tokenNo, iconOnly = false, className }: { contact: { name: string | null; mobile: string | null; staffName: string }; tokenNo: string; /** Round buttons, where the name and number stand beside them. */ iconOnly?: boolean; className?: string }) {
  if (!contact.mobile) return null;
  const small = iconOnly ? 'w-11 shrink-0 px-0' : 'min-w-0 flex-1 gap-1.5 px-2';
  const word = iconOnly ? 'sr-only' : undefined;
  return (
    <>
      <a href={telHref(contact.mobile)} className={cn(buttonVariants({ variant: 'outline' }), small, className)}>
        <Phone aria-hidden /> <span className={word}>Call</span>
      </a>
      <a href={whatsappLink(contact.mobile, complaintGreeting(contact.name, contact.staffName, tokenNo))} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: 'outline' }), small, className)}>
        <MessageCircle aria-hidden /> <span className={word}>WhatsApp</span>
      </a>
    </>
  );
}
