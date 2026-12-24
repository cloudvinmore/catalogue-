// The two kinds of access key for /api/mcp (066). Client-safe: names and words only.

export const MCP_SCOPES = ['catalogue_stock', 'owner_briefing'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const isMcpScope = (value: unknown): value is McpScope => MCP_SCOPES.includes(value as McpScope);

export const SCOPE_LABEL: Record<McpScope, string> = {
  catalogue_stock: 'Catalogue & stock check',
  owner_briefing: 'Owner briefing',
};

export const SCOPE_NOTE: Record<McpScope, string> = {
  catalogue_stock: 'Products, photos and stock status only. No prices, customers or staff details.',
  owner_briefing: 'Catalogue & stock check plus daily sales, pending counts and complaint summaries. Read-only.',
};

/** What a key may use: an owner key holds everything, a catalogue key only the catalogue tools. */
export const scopeAllows = (held: McpScope, needed: McpScope): boolean => held === 'owner_briefing' || needed === 'catalogue_stock';
