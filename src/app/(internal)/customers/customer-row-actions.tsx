'use client';

import { FilePlus2, FileText, Loader2, MessageCircle, Phone } from 'lucide-react';
import Link from '@/components/app-link';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';
import { Button, buttonVariants } from '@/components/ui/button';
import { whatsappHref } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { useQuickStart } from './quick-start-button';

const main = 'relative z-10 px-4';

/** A customer card's one main button (Attend, or the catalogue while they are attended) and everything else in `⋯`. */
export function CustomerRowActions({
  id,
  name,
  mobile,
  whatsapp,
  attendingName,
  isAttending,
  locked,
  next,
  openDraft,
  canQuote,
}: {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string;
  /** Whoever this device is with now. */
  attendingName?: string;
  isAttending: boolean;
  /** With a colleague: they cannot be attended here. */
  locked: boolean;
  next?: string;
  openDraft?: string;
  canQuote: boolean;
}) {
  const { ask, busy, dialog } = useQuickStart({ customerId: id, name, attendingName, next });
  const items: ActionMenuItem[] = [
    ...(openDraft ? [{ key: 'draft', label: 'Continue draft', icon: <FileText aria-hidden />, href: `/orders/${openDraft}` }] : canQuote && !locked && !isAttending ? [{ key: 'quote', label: 'New quotation', icon: <FilePlus2 aria-hidden />, onSelect: () => ask(true) }] : []),
    { key: 'call', label: 'Call', icon: <Phone aria-hidden />, href: `tel:+91${mobile}` },
    { key: 'whatsapp', label: 'WhatsApp', icon: <MessageCircle aria-hidden />, href: whatsappHref(whatsapp) },
  ];
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {isAttending ? (
        <Link href="/catalogue" aria-label={`Open catalogue for ${name}`} className={cn(buttonVariants(), main)}>
          Catalogue
        </Link>
      ) : locked ? null : (
        <Button variant="outline" className={cn(main, 'border-line-strong')} disabled={busy} aria-label={`Attend ${name}`} onClick={() => ask()}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Attend
        </Button>
      )}
      <ActionMenu quiet label={`More for ${name}`} items={items} className="relative z-10 -mr-1.5" />
      {dialog}
    </div>
  );
}
