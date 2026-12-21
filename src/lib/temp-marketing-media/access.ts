import { canAccess, isDigitalMarketing } from '@/lib/auth/permissions';
import type { NavItem } from '@/lib/nav';
import type { PermissionSet } from '@/lib/auth/permissions';
import type { UserRole } from '@/lib/types';
import { TEMP_MARKETING_MEDIA_ENABLED, TEMP_MARKETING_MEDIA_ROUTE } from './config';

type ViewerCandidate = { role: UserRole; permissions: PermissionSet } | null | undefined;

/**
 * Single role + kill-switch gate for the temporary Digital Marketing photo-edit & tracking tool.
 * Strictly allows active Digital Marketing users (`marketing_staff` with `manage_media` enabled).
 * Owner, managers, sales, ops, warehouse, production, dealers, and all-off drivers always return false.
 */
export function canUseTempMarketingMedia(profile: ViewerCandidate): boolean {
  return TEMP_MARKETING_MEDIA_ENABLED && isDigitalMarketing(profile) && canAccess(profile, 'manage_media');
}

/** Returns the single Manage-menu entry for Digital Marketing users only; empty array for everyone else. */
export function tempMarketingMediaNav(profile: ViewerCandidate): NavItem[] {
  return canUseTempMarketingMedia(profile)
    ? [
        {
          href: TEMP_MARKETING_MEDIA_ROUTE,
          label: 'Media tracker',
          icon: 'banners',
          prefixes: [TEMP_MARKETING_MEDIA_ROUTE],
        },
      ]
    : [];
}
