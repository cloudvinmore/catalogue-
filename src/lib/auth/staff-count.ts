/**
 * "65 active staff, 2 owners": one number on every owner screen, with the owner logins named beside it. **Owner screens only** —
 * no other role is told how many owners there are, or that there are any. `owners` null (the read failed) leaves them out.
 */
export function staffCount(staff: number, owners: number | null): string {
  const people = `${staff.toLocaleString('en-IN')} active staff`;
  return owners ? `${people}, ${owners} ${owners === 1 ? 'owner' : 'owners'}` : people;
}
