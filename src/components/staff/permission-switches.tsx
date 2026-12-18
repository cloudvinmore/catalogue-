'use client';

import { MARKETING_MRP_LABEL, OPS_DUTIES, PERMISSIONS, PERMISSION_LABEL, PRICE_BLOCK_REASON, effectivePermissions, isOpsDuty, isPriceBlocked, permissionStates, togglePermission, type Permission, type PermissionSet } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/**
 * One switch per feature flag. Shows the EFFECTIVE value (ceilings applied) and greys out anything that cannot be switched on:
 * dealer price without MRP, anything price-related for a price-free account, and (for a manager) anything they lack
 * themselves.
 * Flipping one switch cascades (MRP off also turns off dealer price, orders, ...). Postgres re-checks every write.
 */
export function PermissionSwitches({
  role,
  department,
  stored,
  holder,
  busy = false,
  onChange,
}: {
  role: string;
  department: string | null | undefined;
  stored: unknown;
  /** The caller's own flags when the caller is a manager; leave out for the owner. */
  holder?: PermissionSet;
  busy?: boolean;
  onChange: (next: PermissionSet) => void;
}) {
  const states = permissionStates(role, department, stored, holder);
  const team = role === 'ops_staff';
  const driver = team && !OPS_DUTIES.some((k) => states[k].checked);
  // INDFURN Team has one feature and five duties. Every other role never sees the duties.
  const keys = team ? (['view_catalogue'] as const) : PERMISSIONS.filter((k) => !isOpsDuty(k) && (k !== 'manage_team' || role === 'manager'));
  // One note above the list instead of the same sentence on every locked row.
  const ceiling = isPriceBlocked(role, department) ? `${PRICE_BLOCK_REASON}.` : null;
  const list = (items: readonly Permission[], label: string) => (
    <ul className="divide-y divide-line/80 rounded-card bg-tint/55" aria-label={label}>
      {items.map((key) => {
        const st = states[key];
        const label = key === 'view_mrp' && role === 'marketing_staff' ? MARKETING_MRP_LABEL : PERMISSION_LABEL[key];
        const locked = st.disabled || busy || (key === 'manage_team' && !!holder);
        return (
          <li key={key} className="flex items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className={cn('text-[15px] font-medium', locked && !st.checked && 'text-muted')}>{label.label}</p>
              <p className="text-xs leading-snug text-muted">{st.disabled && st.reason && st.reason !== PRICE_BLOCK_REASON ? st.reason : label.note}</p>
            </div>
            <Switch checked={st.checked} aria-label={label.label} disabled={locked} onCheckedChange={(on) => onChange(togglePermission(role, department, stored, key, on))} />
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="flex flex-col gap-2">
      {ceiling ? <p className="text-sm text-muted">{ceiling}</p> : null}
      {list(keys, 'Features')}
      {team ? (
        <>
          <p className="mt-2 text-sm font-medium">Operations</p>
          <div className="flex items-center gap-3 rounded-card bg-tint/55 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">Delivery / Driver</p>
              <p className="text-xs leading-snug text-muted">All five desk duties off. In Warehouse &amp; Logistics they open on the pickup scanner and are listed first when dispatch picks a driver. In any other department they have no pickup scanner.</p>
            </div>
            {driver ? (
              <span className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary">Selected</span>
            ) : (
              <Button variant="outline" size="sm" className="hit-44 shrink-0" disabled={busy} onClick={() => onChange(effectivePermissions(role, department, { view_catalogue: states.view_catalogue.checked }))}>
                Make driver
              </Button>
            )}
          </div>
          {list(OPS_DUTIES, 'Operations')}
        </>
      ) : null}
    </div>
  );
}
