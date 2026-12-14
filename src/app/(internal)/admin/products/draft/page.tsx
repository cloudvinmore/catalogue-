import { redirect } from 'next/navigation';

/** The price-free draft form became "Submit new product" (039); old links and installed shortcuts still land there. */
export default function DraftPage() {
  redirect('/admin/products/new');
}
