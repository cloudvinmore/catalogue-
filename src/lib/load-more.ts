// "Show more" on the two catalogue grids (client + server). Each batch is read by a server action and appended on screen.

/** Cards per batch, and the most the first server render draws when the address asks for a deeper list. */
export const CATALOGUE_PAGE = 36;
export const CATALOGUE_MAX_FIRST = 200;
export const DEALER_PAGE = 24;
export const DEALER_MAX_FIRST = 240;

/** `scope` names everything the cards depend on (see getCatalogueListing): a batch is appended only to the list it belongs to. */
export type NextBatch<T> = { ok: true; scope: string; items: T[]; hasMore: boolean; total: number } | { ok: false; error: string };

/** `?show=` / `?n=` as a number of cards for the first render: whole, at least one batch, at most `max`. */
export const firstBatchSize = (value: unknown, page: number, max: number) => Math.min(max, Math.max(page, Math.floor(Number(value)) || page));
