import { NavIcon } from '@/components/nav-links';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { manageNav, sideExtraNav } from '@/lib/nav';
import type { SessionProfile } from '@/lib/types';

/** One plain line per destination. A page without one (the temporary media tracker) shows its name alone. */
const NOTE: Record<string, string> = {
  '/catalogue': 'Browse the products',
  '/scan': 'Read a product sticker or QR code',
  '/team': 'Your team’s switches, passwords and ID cards',
  '/customers': 'Visitors, sessions and follow-ups',
  '/orders': 'Drafts and quotations',
  '/complaints': 'Dealer complaints and their progress',
  '/admin/products': 'Edit products, photos and stock',
  '/admin/qr-studio': 'Product stickers and tent cards',
  '/admin/staff-media': 'Portraits, card details and dealer logos',
  '/admin/dealers': 'Invite, approve and manage partner firms',
};

/**
 * Every page this person may open that the dock has no room for (`sideExtraNav` + `manageNav`, both already filtered by their
 * switches), one or two taps from any screen. Nothing when the dock holds everything.
 */
export function WorkspaceGroup({ profile }: { profile: SessionProfile }) {
  const items = [...sideExtraNav(profile), ...manageNav(profile)].filter((item, i, all) => all.findIndex((o) => o.href === item.href) === i);
  if (!items.length) return null;
  return (
    <SettingsGroup title="Workspace" id="workspace">
      {items.map((item) => (
        <SettingsRow key={item.href} href={item.href} icon={<NavIcon icon={item.icon} />} label={item.label} value={NOTE[item.href]} />
      ))}
    </SettingsGroup>
  );
}
