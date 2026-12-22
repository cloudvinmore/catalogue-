// Wording for the Team's complaint tasks (046, 047). Client-safe.
const TASK_TITLE: Record<string, string> = {
  PICKUP: 'Pick up from the dealer',
  REPLACEMENT_DELIVERY: 'Deliver the replacement',
  SPARE_DELIVERY: 'Deliver the spare part',
  PART_ID: 'Identify the spare part',
  REPAIR: 'Repair & service',
  GUIDANCE: 'Technical guidance',
  RECEIVE: 'Check in the return',
  TRIAGE: 'Confirm the return outcome',
  ACCOUNTS: 'Record the credit note',
};

export function taskTitle(kind: string, duty: string): string {
  if (kind === 'COORDINATE') return duty === 'ops_dispatch' ? 'Repair task, for vehicle planning' : 'Return in transit';
  return TASK_TITLE[kind] ?? kind;
}
