import 'server-only';
import { z } from 'zod';
import { parseBrand } from '@/lib/catalogue-shared';
import { istDay, monthStart, weekStart } from '@/lib/ist-date';
import { tidySearch } from '@/lib/search-normalize';
import { AVAILABILITY_OPTIONS } from '@/lib/specs';
import type { McpRpc } from '@/lib/mcp/data';
import {
  formatComplaints, formatDemand, formatPending, formatProduct, formatSales, formatSearch, formatTaxonomy, heroPhoto, visualCaption,
  type DbComplaints, type DbDemand, type DbPending, type DbProduct, type DbSales, type DbTaxonomy,
} from '@/lib/mcp/format';
import { assertSafePayload } from '@/lib/mcp/scrub';
import { scopeAllows, type McpScope } from '@/lib/mcp/scopes';

export const MAX_VISUALS = 8;
const MAX_COLOUR_PHOTOS = 4;

export type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/jpeg' };
export type ToolResult = { content: McpContent[]; isError?: true };
/** What a tool may touch: reads bound to the caller's key, and small pictures. Nothing here can write. */
export type ToolContext = { rpc: McpRpc; thumbnails: (paths: string[]) => Promise<Record<string, string>> };

const json = (value: unknown): McpContent => ({ type: 'text', text: JSON.stringify(assertSafePayload(value)) });
const picture = (data: string): McpContent => ({ type: 'image', data, mimeType: 'image/jpeg' });
export const problem = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

type Tool = {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  input: z.ZodType;
  run: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
};
function tool<S extends z.ZodType>(t: Omit<Tool, 'input' | 'run'> & { input: S; run: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult> }): Tool {
  return { ...t, run: (args, ctx) => t.run(args as z.infer<S>, ctx) };
}

// ---- Search words ---------------------------------------------------------------------------------------------------
const FILLER = new Set(['a', 'an', 'the', 'and', 'or', 'with', 'in', 'of', 'for', 'on', 'to', 'by', 'like']);

/** "Curved chairs with brass legs" -> curved, chair, brass, leg. A plural finds the singular too. */
export function searchTerms(query: string): string[] {
  const words = tidySearch(query)
    .toLowerCase()
    .split(/[\s,;/()"']+/)
    .filter((w) => w.length > 1 && !FILLER.has(w))
    .map((w) => (/[a-z]{3,}s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return [...new Set(words)].slice(0, 12);
}

/** Text that could be a product code (it holds a digit or a dash), without its punctuation. */
export function codeOf(query: string): string | null {
  const bare = query.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return bare.length >= 4 && bare.length <= 50 && /[\d-]/.test(query) ? bare : null;
}

const PERIODS = ['today', 'yesterday', 'this_week', 'this_month'] as const;
export function periodRange(period: (typeof PERIODS)[number], today = istDay()): { from: string; to: string } {
  if (period === 'yesterday') {
    const day = istDay(new Date(Date.parse(`${today}T12:00:00+05:30`) - 86_400_000));
    return { from: day, to: day };
  }
  return { from: period === 'this_week' ? weekStart(today) : period === 'this_month' ? monthStart(today) : today, to: today };
}

const brandInput = z
  .string()
  .max(40)
  .refine((b) => parseBrand(b) !== null, 'Use WESTLA (shown as VESLA), WONDERWOOD (shown as Wonderwud) or GENERAL')
  .optional()
  .describe('WESTLA (shown as VESLA), WONDERWOOD (shown as Wonderwud) or GENERAL. Leave out for all brands.');

// ---- The tools, in the order they are listed --------------------------------------------------------------------------
export const TOOLS: readonly Tool[] = [
  tool({
    name: 'list_catalogue_taxonomy',
    title: 'Catalogue overview',
    description:
      'Brands, categories with product counts, colour names and how many products are in each stock status. Call this once first, so that searches use the names the catalogue really has.',
    scope: 'catalogue_stock',
    input: z.strictObject({}),
    run: async (_args, ctx) => ({ content: [json(formatTaxonomy(await ctx.rpc<DbTaxonomy>('mcp_catalogue_taxonomy')))] }),
  }),
  tool({
    name: 'search_catalogue_for_match',
    title: 'Search the catalogue',
    description:
      'Find INDFURN products that could match a described item. Any word may match; products matching more words come first. Returns details without pictures: compare the likely ones with get_product_visuals. Supplier codes differ from INDFURN codes, so search by category, shape, material and colour. Set include_hidden to true to find products that are switched off in the catalogue.',
    scope: 'catalogue_stock',
    input: z.strictObject({
      query: z.string().max(200).optional().describe('Words such as "curved velvet sofa brass legs", or a product code.'),
      brand: brandInput,
      category: z.string().max(80).optional().describe('A category name, or part of one, from list_catalogue_taxonomy.'),
      availability: z.enum(AVAILABILITY_OPTIONS).optional(),
      colour: z.string().max(60).optional().describe('A colour name, or part of one.'),
      include_hidden: z.boolean().default(false).describe('Also return products hidden from the catalogue (is_active false).'),
      limit: z.int().min(1).max(30).default(15),
      offset: z.int().min(0).max(5000).default(0),
    }),
    run: async (a, ctx) => {
      const words = searchTerms(a.query ?? '');
      const data = await ctx.rpc<{ total: number; items: DbProduct[] }>('mcp_catalogue_search', {
        p_words: words,
        p_code: codeOf(a.query ?? ''),
        p_brand: a.brand ? parseBrand(a.brand) : null,
        p_category: a.category ?? null,
        p_availability: a.availability ?? null,
        p_colour: a.colour ?? null,
        p_include_hidden: a.include_hidden,
        p_limit: a.limit,
        p_offset: a.offset,
      });
      return { content: [json(formatSearch(data, { limit: a.limit, offset: a.offset, words: words.length }))] };
    },
  }),
  tool({
    name: 'get_product_visuals',
    title: 'See product photos',
    description: `Small photos (256 x 256) of up to ${MAX_VISUALS} products, each after a line with its name, code, brand, stock status and colours. Use them to compare shape, legs and upholstery with a supplier picture. Ask again for the next ${MAX_VISUALS}.`,
    scope: 'catalogue_stock',
    input: z.strictObject({
      product_ids: z.array(z.uuid()).min(1).max(MAX_VISUALS, `Ask for at most ${MAX_VISUALS} products at a time`).describe('product_id values from search_catalogue_for_match.'),
    }),
    run: async (a, ctx) => {
      const ids = [...new Set(a.product_ids.map((id) => id.toLowerCase()))];
      const products = await ctx.rpc<DbProduct[]>('mcp_catalogue_products', { p_ids: ids });
      const photos = await ctx.thumbnails(products.map((p) => heroPhoto(p) ?? ''));
      const content: McpContent[] = [];
      products.forEach((p, i) => {
        const path = heroPhoto(p);
        const data = path ? photos[path] : undefined;
        const caption = visualCaption(i + 1, p) + (path && !data ? ' · Photo could not be loaded' : '');
        content.push({ type: 'text', text: assertSafePayload(caption) });
        if (data) content.push(picture(data));
      });
      const missing = ids.filter((id) => !products.some((p) => p.id === id));
      if (missing.length) content.push({ type: 'text', text: `Not in the catalogue: ${missing.join(', ')}` });
      return { content };
    },
  }),
  tool({
    name: 'get_product_stock_detail',
    title: 'Check one product',
    description:
      'Stock status of one product by product_id or product code (a colour code works too; dashes and case do not matter): every colour with its own availability, dimensions, material, MOQ, packing, and whether the product is hidden. include_thumbnails adds up to 4 colour photos.',
    scope: 'catalogue_stock',
    input: z
      .strictObject({
        product_id: z.uuid().optional(),
        sku_code: z.string().trim().min(2).max(50).optional().describe('The INDFURN product or colour code.'),
        include_thumbnails: z.boolean().default(false),
      })
      .refine((a) => Boolean(a.product_id) !== Boolean(a.sku_code), 'Give either product_id or sku_code'),
    run: async (a, ctx) => {
      const [product] = await ctx.rpc<DbProduct[]>('mcp_catalogue_products', a.product_id ? { p_ids: [a.product_id] } : { p_code: a.sku_code });
      if (!product) return problem('No such product in the INDFURN catalogue. A supplier code will not match: search by description instead.');
      const content: McpContent[] = [json(formatProduct(product, { allColours: true }))];
      if (a.include_thumbnails) {
        const shown = (product.variants ?? []).filter((v) => v.photo).slice(0, MAX_COLOUR_PHOTOS);
        const photos = await ctx.thumbnails(shown.map((v) => v.photo ?? ''));
        const named = formatProduct(product, { allColours: true }).colours;
        for (const v of shown) {
          const data = v.photo ? photos[v.photo] : undefined;
          const c = named.find((n) => n.variant_sku === v.variant_sku);
          if (data && c) content.push({ type: 'text', text: assertSafePayload(`${c.color_name} · ${c.variant_sku} · ${c.availability}`) }, picture(data));
        }
      }
      return { content };
    },
  }),
  tool({
    name: 'get_sales_briefing',
    title: 'Sales briefing',
    description:
      'For today, yesterday, this week (from Monday) or this month, in India time: customers attended (showroom, expo, phone, field), quotations issued, the most quoted products with pieces, and activity per salesperson. Counts only, no amounts and no customers.',
    scope: 'owner_briefing',
    input: z.strictObject({ period: z.enum(PERIODS).default('today') }),
    run: async (a, ctx) => {
      const { from, to } = periodRange(a.period);
      return { content: [json(formatSales(await ctx.rpc<DbSales>('mcp_sales_briefing', { p_from: from, p_to: to }), { period: a.period, from, to }))] };
    },
  }),
  tool({
    name: 'get_pending_summary',
    title: 'What is waiting',
    description:
      'Counts of what is waiting: products and changes to approve, dealers and staff to approve, complaints awaiting a decision, live products missing photos, MOQ or packing, staff without an ID photo and dealers without a logo.',
    scope: 'owner_briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => ({ content: [json(formatPending(await ctx.rpc<DbPending>('mcp_pending_summary')))] }),
  }),
  tool({
    name: 'get_complaints_summary',
    title: 'Open complaints',
    description:
      'Open dealer complaints: how many at each stage, how many are high priority, and up to 40 tickets with firm, product, stage, age in days and who each one is with. No amounts and no phone numbers.',
    scope: 'owner_briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => ({ content: [json(formatComplaints(await ctx.rpc<DbComplaints>('mcp_complaints_summary')))] }),
  }),
  tool({
    name: 'get_dealer_demand_summary',
    title: 'What dealers are saving',
    description: 'The products most dealers have saved to their wishlist, with how many dealers saved each. No dealer is named.',
    scope: 'owner_briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => ({ content: [json(formatDemand(await ctx.rpc<DbDemand>('mcp_demand_summary')))] }),
  }),
];

export const findTool = (name: string) => TOOLS.find((t) => t.name === name);

/** What tools/list answers for a key. An assistant is told only about the tools its key can use. */
export function listTools(scope: McpScope) {
  return TOOLS.filter((t) => scopeAllows(scope, t.scope)).map((t) => {
    const inputSchema: Record<string, unknown> = { ...z.toJSONSchema(t.input, { io: 'input' }) };
    delete inputSchema.$schema;
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema,
      annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    };
  });
}
