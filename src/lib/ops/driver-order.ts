type Option = { id: string; name: string; driver?: boolean };
type Post = { id: string; department: string | null; designation: string | null };

const LOGISTICS_DEPARTMENT = /(warehouse|logistic|despatch|dispatch|deliver)/i;
const DRIVING_DESIGNATION = /(driver|delivery|despatch|dispatch|warehouse)/i;

/**
 * Orders the Team members dispatch can assign. `ops_list_drivers` calls anyone without a desk duty a driver, which on the
 * real roster includes production, the cook and housekeeping: under "Drivers" only Warehouse & Logistics / Despatch people
 * and people with no department stay. Within each group, Warehouse & Logistics comes first. Nobody is left out.
 */
export function orderDriverOptions<T extends Option>(options: readonly T[], posts: readonly Post[]): T[] {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const rank = (id: string) => {
    const post = byId.get(id);
    if (LOGISTICS_DEPARTMENT.test(post?.department ?? '') || DRIVING_DESIGNATION.test(post?.designation ?? '')) return 0;
    return post?.department?.trim() ? 2 : 1;
  };
  return options
    .map((o) => ({ option: { ...o, driver: !!o.driver && rank(o.id) < 2 }, rank: rank(o.id) }))
    .sort((a, b) => Number(b.option.driver) - Number(a.option.driver) || a.rank - b.rank || a.option.name.localeCompare(b.option.name))
    .map((x) => x.option);
}
