/**
 * The two companies staff belong to (client-safe). Which one is stored as free text in `profiles.organisation`, spelled as
 * `value` (the database accepts exactly these from staff requests and the media studio). `address` prints on the ID card
 * once it is filled in; while it is null the card has no address line.
 */
export type Entity = {
  value: 'Indfurn' | 'Vinmore';
  /** As people read it: pickers, chips, filters. */
  label: string;
  /** As the credential and the printed card carry it, in the wordmark face. */
  masthead: string;
  /** How its Staff IDs start. */
  idPrefix: string;
  address: string | null;
};

export const ENTITIES: Record<'INDFURN' | 'VINMORE', Entity> = {
  INDFURN: { value: 'Indfurn', label: 'INDFURN', masthead: 'INDFURN', idPrefix: 'IN', address: null },
  VINMORE: { value: 'Vinmore', label: 'Vinmore', masthead: 'VINMORE', idPrefix: 'VN', address: null },
};

export const ENTITY_LIST: readonly Entity[] = [ENTITIES.INDFURN, ENTITIES.VINMORE];

/** The entity an `organisation` value names, or null when it is empty or names neither. */
export function namedEntity(organisation: string | null | undefined): Entity | null {
  const text = (organisation ?? '').toLowerCase();
  if (text.includes('vinmore')) return ENTITIES.VINMORE;
  if (text.includes('indfurn')) return ENTITIES.INDFURN;
  return null;
}

/** Which company a person's card is for: their organisation, else the start of their Staff ID, else INDFURN. */
export function entityOf(person: { organisation?: string | null; employee_code?: string | null }): Entity {
  const named = namedEntity(person.organisation);
  if (named) return named;
  return (person.employee_code ?? '').toUpperCase().startsWith(ENTITIES.VINMORE.idPrefix) ? ENTITIES.VINMORE : ENTITIES.INDFURN;
}
