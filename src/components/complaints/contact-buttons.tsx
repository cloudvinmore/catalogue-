import { MessageCircle, Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { complaintGreeting, telHref } from '@/lib/complaints/shared';
import { whatsappLink } from '@/lib/money';
import { cn } from '@/lib/utils';

/** Ring or message the dealer in one tap. Staff screens only. Renders nothing without a number. */
export function ContactButtons({ contact, tokenNo, className }: { contact: { name: string | null; mobile: string | null; staffName: string }; tokenNo: string; className?: string }) {
  if (!contact.mobile) return null;
  const small = 'min-w-0 flex-1 gap-1.5 px-2 text-[13px]';
  return (
    <>
      <a href={telHref(contact.mobile)} className={cn(buttonVariants({ variant: 'outline' }), small, className)}>
        <Phone aria-hidden /> Call
      </a>
      <a href={whatsappLink(contact.mobile, complaintGreeting(contact.name, contact.staffName, tokenNo))} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: 'outline' }), small, className)}>
        <MessageCircle aria-hidden /> WhatsApp
      </a>
    </>
  );
}
