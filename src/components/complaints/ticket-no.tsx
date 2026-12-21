import { cn } from '@/lib/utils';
import { ticketLabel } from '@/lib/complaints/shared';

/**
 * A ticket number as the screen shows it: "Ticket # 123" on one line, never split between the word and the number. The plain
 * string from `ticketLabel()` stays untouched for PDFs, alerts and WhatsApp text, so search and copy keep working.
 */
export function TicketNo({ no, className }: { no: string; className?: string }) {
  return (
    <span translate="no" className={cn('whitespace-nowrap', className)}>
      {ticketLabel(no)}
    </span>
  );
}
