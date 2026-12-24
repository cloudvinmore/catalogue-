import { canAccess, type PermissionSet } from '@/lib/auth/permissions';
import type { RequestScope } from '@/lib/mcp/scopes';

/*
 * Which kinds of AI assistant access a person may ask for. Mirrors app.ai_access_allows (067), which decides again in Postgres on every
 * request, every activation and every call made with a key.
 *   - catalogue_stock: a manager, or the Operations login that runs the warehouse desk.
 *   - manager_briefing: a manager who handles customers. Nobody in a Warehouse or Production department can hold that switch.
 * Everyone else, dealers included, gets an empty list and no screen names the feature to them. The owner has /admin/ai-access.
 */
export function requestableScopes(profile: { role: string; permissions: PermissionSet } | null | undefined): RequestScope[] {
  if (!profile || !canAccess(profile, 'view_catalogue')) return [];
  if (profile.role === 'manager') return canAccess(profile, 'manage_customers') ? ['catalogue_stock', 'manager_briefing'] : ['catalogue_stock'];
  if (profile.role === 'ops_staff' && canAccess(profile, 'ops_warehouse')) return ['catalogue_stock'];
  return [];
}

export const canRequestAiAccess = (profile: Parameters<typeof requestableScopes>[0]): boolean => requestableScopes(profile).length > 0;
