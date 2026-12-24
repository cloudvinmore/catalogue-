/** The four things a live product can lack (readMissingDetails), as separate lists on /pending. A product can be in several. */
export const NEEDS = [
  { key: 'photo', gap: 'colour photos', label: 'Colour photos', note: 'A live product colour without a photo' },
  { key: 'moq', gap: 'MOQ', label: 'Minimum order', note: 'No minimum order recorded' },
  { key: 'packing', gap: 'packing', label: 'Packing', note: 'No packing recorded' },
  { key: 'availability', gap: 'availability', label: 'Availability', note: 'No availability recorded' },
] as const;

export type Need = (typeof NEEDS)[number];

export const countNeeds = (missing: Map<string, string[]>) => NEEDS.map((n) => ({ ...n, count: [...missing.values()].filter((gaps) => gaps.includes(n.gap)).length }));
