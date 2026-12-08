import { MessageCircle, Phone } from 'lucide-react';
import { requireDealerReady } from '@/lib/dealer/context';
import { brandNames } from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default async function DealerHomePage() {
  const context = await requireDealerReady();
  if (!context) return null; // the layout says why
  const { me, org, salesperson } = context;
  const phone = salesperson?.phone ?? null;

  return (
    <div className="flex flex-col gap-5">
      <header className="reveal">
        <h1 className="page-title break-words">{org.firm}</h1>
        <p className="mt-1 text-sm text-muted">Welcome, {me.full_name}</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Your brands</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="font-display text-[28px] leading-tight font-medium" translate="no">
            {brandNames(org.allowed_brands)}
          </p>
          <p className="mt-2 text-sm text-pretty text-muted">The dealer catalogue is not open yet. Ask your salesperson for designs and rates.</p>
        </CardContent>
      </Card>

      {salesperson ? (
        <Card>
          <CardHeader>
            <CardTitle>Your INDFURN salesperson</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-base font-semibold break-words">{salesperson.name}</p>
            {phone ? (
              <div className="flex flex-wrap gap-2">
                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={buttonVariants()}>
                  <Phone aria-hidden /> Call
                </a>
                <a href={whatsappLink(phone, `Hello, this is ${me.full_name} from ${org.firm} (${me.code}).`)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>
                  <MessageCircle aria-hidden /> WhatsApp
                </a>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
