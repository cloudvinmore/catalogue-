import type { Metadata } from 'next';
import { EnquiryList } from '@/components/dealer/enquiry-list';
import { getDealerViewer } from '@/lib/dealer/viewer';

export const metadata: Metadata = { title: 'Cart' };

/** The cart. Its address stays `/dealer/enquiry`, so saved links and installed apps keep working. */
export default async function DealerEnquiryPage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null; // the layout says why
  const { me, org } = viewer.context;

  return (
    <div className="mx-auto w-full max-w-2xl">
      <EnquiryList sender={{ firm: org.firm, name: me.full_name, code: me.code }} isOwner={me.role === 'dealer_owner'} />
    </div>
  );
}
