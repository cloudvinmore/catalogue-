import { LOGISTICS_DEPARTMENT } from '@/lib/auth/permissions';

type Option = { id: string; name: string; driver?: boolean };
type Post = { id: string; department: string | null };

/**
 * The people dispatch can assign, Warehouse & Logistics drivers first, then Dispatch, Receiving and Warehouse manager.
 * `ops_list_drivers` (050) already returns only people who can confirm a pickup. `driver` there means "no desk duty", and
 * such a person handles pickups only from a Warehouse & Logistics department, so that half of the rule is repeated here:
 * a database still on 049 cannot put production, the cook or housekeeping in the list.
 */
export function orderDriverOptions<T extends Option>(options: readonly T[], posts: readonly Post[]): T[] {
  const departmentOf = new Map(posts.map((p) => [p.id, p.department]));
  return options
    .filter((o) => !o.driver || LOGISTICS_DEPARTMENT.test(departmentOf.get(o.id) ?? ''))
    .sort((a, b) => Number(!!b.driver) - Number(!!a.driver) || a.name.localeCompare(b.name));
}
