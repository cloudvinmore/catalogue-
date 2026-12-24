// The Activity log (067) in words. Client-safe.

export const OUTCOMES = ['ok', 'denied', 'rate_limited', 'error'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_LABEL: Record<Outcome, string> = { ok: 'Answered', denied: 'Not allowed', rate_limited: 'Too many requests', error: 'Failed' };

export const CHANNELS = ['mcp', 'chatgpt'] as const;
export type Channel = (typeof CHANNELS)[number];
export const isChannel = (value: unknown): value is Channel => CHANNELS.includes(value as Channel);
export const CHANNEL_LABEL: Record<Channel, string> = { mcp: 'Access key', chatgpt: 'ChatGPT' };

export const RATE_LIMIT_EVENT = 'too_many_requests';
/** What a person did, per tool. The owner's filter lists these. */
export const TOOL_WORDS: Record<string, string> = {
  search_catalogue_for_match: 'Searched the catalogue',
  get_product_visuals: 'Looked at product photos',
  get_product_stock_detail: 'Checked one product',
  list_catalogue_taxonomy: 'Listed categories and colours',
  get_catalogue_health: 'Checked catalogue health',
  get_sales_briefing: 'Read the sales briefing',
  get_dealer_demand_summary: 'Read dealer demand',
  get_complaints_summary: 'Read open complaints',
  get_pending_summary: 'Read pending work',
  [RATE_LIMIT_EVENT]: 'Asked too often',
};
export const toolWords = (name: string): string => TOOL_WORDS[name] ?? 'Used another tool';

export type Activity = { tool: string; summary: string; count: number | null; outcome: Outcome };
