import Link from 'next/link';
import { Boxes, FileSpreadsheet, QrCode, ScanLine, Settings, Users } from 'lucide-react';
import { getSessionProfile } from '@/lib/auth/session';
import { can } from '@/lib/auth/roles';
import { Alert } from '@/components/ui/card';

const tiles = [
  { href: '/scan', label: 'Scan a product', note: 'Open any sticker in one tap', icon: ScanLine, cap: 'scan' },
  { href: '/admin/products', label: 'Products', note: 'Add and edit products, colours and photos', icon: Boxes, cap: 'manageProducts' },
  { href: '/admin/products/import', label: 'Bulk import', note: 'Upload many products from Excel', icon: FileSpreadsheet, cap: 'manageProducts' },
  { href: '/admin/qr-studio', label: 'QR stickers', note: 'Print A4 sheets or thermal labels', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', note: 'Accounts and ID card QR codes', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/settings', label: 'Settings', note: 'Advance discount, bank and company details', icon: Settings, cap: 'manageSettings' },
] as const;

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [{ denied }, profile] = await Promise.all([searchParams, getSessionProfile()]);
  if (!profile) return null;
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
          <Link
            key={href}
            href={href}
            className="flex items-start gap-3 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/30"
          >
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
      {profile.role !== 'super_admin' ? (
        <p className="text-sm text-muted">The catalogue, customer visits and orders open here in the next update.</p>
      ) : null}
    </div>
  );
}
