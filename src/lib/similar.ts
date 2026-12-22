/** "Similar products" holds up to this many. */
export const SIMILAR_LIMIT = 8;
/** Fewer than this in the same category and the rest of the brand tops the strip up. */
const SIMILAR_MIN = 4;

/**
 * Which cards "Similar products" shows: the product's first category within its brand, topped up from the brand when that gives
 * fewer than four. `read` is a catalogue reader already narrowed to the brand, in-stock products and everything but this one, so
 * locks, access rules and price guards are whatever that reader applies.
 */
export async function pickSimilar<T extends { id: string }>(read: (opts: { category?: string; limit: number }) => Promise<T[]>, category: string | undefined): Promise<T[]> {
  const inCategory = category ? await read({ category, limit: SIMILAR_LIMIT }) : [];
  if (inCategory.length >= SIMILAR_MIN) return inCategory;
  const taken = new Set(inCategory.map((c) => c.id));
  const fromBrand = await read({ limit: SIMILAR_LIMIT });
  return [...inCategory, ...fromBrand.filter((c) => !taken.has(c.id))].slice(0, SIMILAR_LIMIT);
}
