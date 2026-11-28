import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AlertTriangle, Boxes, ClipboardList, FileSpreadsheet, LayoutGrid, QrCode, ScanLine, Settings, Users } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { categoryHref } from '@/components/category-chips';
import { Alert } from '@/components/ui/card';

const tiles: { href: string; label: string; note: string; icon: typeof Boxes; cap: Capability }[] = [
  { href: '/catalogue', label: 'Catalogue', note: 'Browse Westla, Wonderwood and General', icon: LayoutGrid, cap: 'scan' },
  { href: '/scan', label: 'Scan a product', note: 'Open any sticker in one tap', icon: ScanLine, cap: 'scan' },
  { href: '/claims/new', label: 'Log a claim', note: 'Damage, missing part or return', icon: AlertTriangle, cap: 'claims' },
  { href: '/admin/claims', label: 'Review claims', note: 'Photos, status and notes', icon: ClipboardList, cap: 'resolveClaims' },
  { href: '/admin/products', label: 'Products', note: 'Add and edit products, colours and photos', icon: Boxes, cap: 'manageProducts' },
  { href: '/admin/products/import', label: 'Bulk import', note: 'Upload many products from Excel', icon: FileSpreadsheet, cap: 'manageProducts' },
  { href: '/admin/qr-studio', label: 'QR stickers', note: 'Print A4 sheets or thermal labels', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', note: 'Accounts and ID card QR codes', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/settings', label: 'Settings', note: 'Advance discount, bank and company details', icon: Settings, cap: 'manageSettings' },
];

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [{ denied }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  const { profile } = viewer;

  if (profile.role === 'warehouse_staff') {
    const categories = await getCategoryChips(await getBrandView());
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-6">
        {denied ? <Alert tone="error">That page is not available for your role.</Alert> : null}
        <Link
          href="/scan"
          className="flex h-28 items-center justify-center gap-3 rounded-xl bg-accent text-xl font-bold text-ink shadow-sm hover:bg-accent-strong"
        >
          <ScanLine className="size-8" /> Scan product / box QR
        </Link>
        <div>
          <h1 className="mb-3 text-lg font-bold">Find by category</h1>
          {categories.length ? (
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <Link key={c.category} href={categoryHref(c.category)} className="rounded-lg border border-line bg-surface px-4 py-3 text-base font-medium hover:border-ink">
                  {c.category}
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">No products yet. Use the search bar above or scan a sticker.</p>
          )}
        </div>
        <Link href="/claims" className="self-start text-sm text-muted underline underline-offset-4">
          My damage / return claims
        </Link>
      </div>
    );
  }

  const visible = tiles.filter((t) => can(profile.role, t.cap));
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Hello, {profile.full_name.split(/\s+/)[0]}</h1>
        <p className="text-sm text-muted">{profile.designation ?? 'INDFURN staff'}</p>
      </div>
      {denied ? <Alert tone="error">That page is not available for your role.</Alert> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map(({ href, label, note, icon: Icon }) => (
          <Link key={href} href={href} className="flex items-start gap-3 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/30">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-paper text-ink">
              <Icon className="size-5" />
            </span>
            <span>
              <span className="block font-semibold">{label}</span>
              <span className="block text-sm text-muted">{note}</span>
            </span>
          </Link>
        ))}
      </div>
      {profile.role === 'sales_staff' ? <p className="text-sm text-muted">Customer visits, carts and proforma invoices open here in the next update.</p> : null}
    </div>
  );
}
