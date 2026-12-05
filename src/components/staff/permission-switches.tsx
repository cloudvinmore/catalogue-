'use client';

import { PERMISSIONS, PERMISSION_LABEL, PRICE_BLOCK_REASON, SECURITY_ONLY_NOTE, isPriceBlocked, permissionStates, togglePermission, type Permission, type PermissionSet } from '@/lib/auth/permissions';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/**
 * One switch per feature flag. Shows the EFFECTIVE value (ceilings applied) and greys out anything that cannot be switched on:
 * dealer price without MRP, anything price-related for warehouse / production, everything but the gate for Security, and (for a
 * manager) anything they lack themselves.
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
  const keys = PERMISSIONS.filter((k) => k !== 'manage_team' || role === 'manager');
  // One note above the list instead of the same sentence on every locked row.
  const ceiling = role === 'security_staff' ? SECURITY_ONLY_NOTE : isPriceBlocked(role, department) ? `${PRICE_BLOCK_REASON}.` : null;
  return (
    <div className="flex flex-col gap-2">
      {ceiling ? <p className="text-sm text-muted">{ceiling}</p> : null}
    <ul className="divide-y divide-line/80 rounded-card bg-tint/55" aria-label="Features">
      {keys.map((key: Permission) => {
        const st = states[key];
        const label = PERMISSION_LABEL[key];
        const locked = st.disabled || busy || (key === 'manage_team' && !!holder);
        return (
          <li key={key} className="flex items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className={cn('text-[15px] font-medium', locked && !st.checked && 'text-muted')}>{label.label}</p>
              <p className="text-xs leading-snug text-muted">{st.disabled && st.reason && st.reason !== PRICE_BLOCK_REASON && st.reason !== SECURITY_ONLY_NOTE ? st.reason : label.note}</p>
            </div>
            <Switch checked={st.checked} aria-label={label.label} disabled={locked} onCheckedChange={(on) => onChange(togglePermission(role, department, stored, key, on))} />
          </li>
        );
      })}
    </ul>
    </div>
  );
}
