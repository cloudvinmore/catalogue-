import type { Metadata } from 'next';
import { EnquiryList } from '@/components/dealer/enquiry-list';
import { getDealerViewer } from '@/lib/dealer/viewer';

export const metadata: Metadata = { title: 'Enquiry list' };

export default async function DealerEnquiryPage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null; // the layout says why
  const { me, org } = viewer.context;
  const isOwner = me.role === 'dealer_owner';

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <header className="reveal">
        <h1 className="page-title">Enquiry list</h1>
        <p className="mt-1 text-sm text-pretty text-muted">
          {isOwner ? 'Sent to your INDFURN salesperson on WhatsApp.' : 'Sent to your firm’s owner on WhatsApp.'} No prices are included.
        </p>
      </header>
      <EnquiryList sender={{ firm: org.firm, name: me.full_name, code: me.code }} isOwner={isOwner} />
    </div>
  );
}
