// The three kinds of access to /api/mcp (066, 067). Client-safe: names and words only.

export const MCP_SCOPES = ['catalogue_stock', 'manager_briefing', 'owner_briefing'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
/** What a manager may ask for, and what an owner may make for themself. */
export const REQUEST_SCOPES = ['catalogue_stock', 'manager_briefing'] as const satisfies readonly McpScope[];
export type RequestScope = (typeof REQUEST_SCOPES)[number];
export const OWNER_SCOPES = ['catalogue_stock', 'owner_briefing'] as const satisfies readonly McpScope[];

export const isMcpScope = (value: unknown): value is McpScope => MCP_SCOPES.includes(value as McpScope);

export const SCOPE_LABEL: Record<McpScope, string> = {
  catalogue_stock: 'Catalogue & stock check',
  manager_briefing: 'Market & sales review',
  owner_briefing: 'Owner briefing',
};

export const SCOPE_NOTE: Record<McpScope, string> = {
  catalogue_stock: 'Products, photos and stock status. No prices, customers or staff details.',
  manager_briefing: 'Catalogue & stock check plus sales counts, dealer demand, complaints and pending work. No prices or customers.',
  owner_briefing: 'Everything above, with activity for the whole sales team. No prices or customers.',
};

/** What a tool needs: the catalogue, or a briefing. */
export type ToolNeed = 'catalogue' | 'briefing';
export const scopeAllows = (held: McpScope, needed: ToolNeed): boolean => needed === 'catalogue' || held === 'manager_briefing' || held === 'owner_briefing';
