import 'server-only';
import { z } from 'zod';
import { parseBrand } from '@/lib/catalogue-shared';
import { istDay, monthStart, weekStart } from '@/lib/ist-date';
import { tidySearch } from '@/lib/search-normalize';
import { AVAILABILITY_OPTIONS } from '@/lib/specs';
import { resolveCategories } from '@/lib/mcp/categories';
import type { McpRpc } from '@/lib/mcp/data';
import {
  categoryList, formatComplaints, formatDemand, formatHealth, formatPending, formatProduct, formatSales, formatSearch, formatTaxonomy, mainPhotos, visualCaption,
  type DbCatalogueHealth, type DbComplaints, type DbDemand, type DbPending, type DbProduct, type DbSales, type DbTaxonomy,
} from '@/lib/mcp/format';
import { assertSafePayload } from '@/lib/mcp/scrub';
import { scopeAllows, type McpScope, type ToolNeed } from '@/lib/mcp/scopes';

/** Never more than ten pictures in one answer: 8 products from one angle, or 5 from two. */
export const MAX_VISUALS = 8;
export const MAX_TWO_ANGLES = 5;
const MAX_COLOUR_PHOTOS = 4;

export type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/jpeg' };
/** `count` and `seen` are for the owner's Activity log only and never travel to the assistant. */
export type ToolResult = { content: McpContent[]; isError?: true; count?: number; seen?: string };
/** What a tool may touch: reads bound to the caller's key, small pictures and their one-hour links. Nothing here can write. */
export type ToolContext = { rpc: McpRpc; thumbnails: (paths: string[]) => Promise<Record<string, string>>; photoUrl: (path: string) => string };

const json = (value: unknown): McpContent => ({ type: 'text', text: JSON.stringify(assertSafePayload(value)) });
const picture = (data: string): McpContent => ({ type: 'image', data, mimeType: 'image/jpeg' });
export const problem = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

type Tool = {
  name: string;
  title: string;
  description: string;
  needs: ToolNeed;
  input: z.ZodType;
  /** The question in a few words, for the Activity log. */
  summary: (args: never) => string;
  run: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
};
function tool<S extends z.ZodType>(t: Omit<Tool, 'input' | 'run' | 'summary'> & { input: S; summary?: (args: z.infer<S>) => string; run: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult> }): Tool {
  return { ...t, summary: t.summary ?? (() => ''), run: (args, ctx) => t.run(args as z.infer<S>, ctx) };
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
    needs: 'catalogue',
    input: z.strictObject({}),
    run: async (_args, ctx) => {
      const t = await ctx.rpc<DbTaxonomy>('mcp_catalogue_taxonomy');
      return { content: [json(formatTaxonomy(t))], count: t.categories.length };
    },
  }),
  tool({
    name: 'search_catalogue_for_match',
    title: 'Search the catalogue',
    description:
      'Find INDFURN products that could match a described item, or browse a whole category by leaving query out. Any word may match; products matching more words come first. A general category such as "table" or "table frame" finds every kind of table. Returns details without pictures: compare the likely ones with get_product_visuals. Supplier codes differ from INDFURN codes, so go by category, shape, material and colour. Set include_hidden to true to find products that are switched off in the catalogue. When next_offset is not null there are more. When nothing is found, available_categories lists the names to try.',
    needs: 'catalogue',
    input: z.strictObject({
      query: z.string().max(200).optional().describe('Words such as "curved velvet sofa brass legs", or an INDFURN product code. Leave out to browse.'),
      brand: brandInput,
      category: z.string().max(80).optional().describe('A category name, part of one, or the word a supplier uses ("coffee table", "table frame").'),
      availability: z.enum(AVAILABILITY_OPTIONS).optional(),
      colour: z.string().max(60).optional().describe('A colour name, or part of one.'),
      include_hidden: z.boolean().default(false).describe('Also return products hidden from the catalogue (is_active false).'),
      limit: z.int().min(1).max(30).default(15),
      offset: z.int().min(0).max(5000).default(0),
    }),
    summary: (a) =>
      [a.query ? `"${a.query}"` : 'Browsing', a.category, a.brand, a.colour && `colour ${a.colour}`, a.availability, a.include_hidden && 'hidden included', a.offset > 0 && `from ${a.offset + 1}`]
        .filter(Boolean)
        .join(' · '),
    run: async (a, ctx) => {
      const words = searchTerms(a.query ?? '');
      const asked = a.category?.trim() || null;
      const taxonomy = asked ? await ctx.rpc<DbTaxonomy>('mcp_catalogue_taxonomy') : null;
      const categories = asked && taxonomy ? resolveCategories(asked, taxonomy.categories.flatMap((c) => c.name ?? [])) : [];
      const search = (withWords: boolean) =>
        ctx.rpc<{ total: number; items: DbProduct[] }>('mcp_catalogue_search', {
          p_words: withWords ? words : [],
          p_code: withWords ? codeOf(a.query ?? '') : null,
          p_brand: a.brand ? parseBrand(a.brand) : null,
          p_category: categories.length > 0 ? categories.join('\n') : asked,
          p_availability: a.availability ?? null,
          p_colour: a.colour ?? null,
          p_include_hidden: a.include_hidden,
          p_limit: a.limit,
          p_offset: a.offset,
        });
      let data = await search(true);
      // A supplier's words often fit nothing: show the category itself rather than an empty answer.
      const widened = data.total === 0 && categories.length > 0 && words.length > 0;
      if (widened) data = await search(false);
      const found = formatSearch(data, { limit: a.limit, offset: a.offset, words: widened ? 0 : words.length });
      return {
        content: [
          json({
            ...found,
            ...(asked ? { categories_searched: categories } : {}),
            ...(widened && data.total > 0 ? { note: 'No product fits the words in query. These are all products in the category.' } : {}),
            ...(data.total === 0 ? { available_categories: categoryList(taxonomy ?? (await ctx.rpc<DbTaxonomy>('mcp_catalogue_taxonomy'))) } : {}),
          }),
        ],
        count: data.total,
      };
    },
  }),
  tool({
    name: 'get_product_visuals',
    title: 'See product photos',
    description: `Small photos (256 x 256) of up to ${MAX_VISUALS} products, each after a line with its name, code, brand, stock status and colours, and a photo link that works for about one hour. Show that link in your answer as a Markdown image so that the person sees the INDFURN product. Set angles_per_product to 2 for a second view of the main colour, with at most ${MAX_TWO_ANGLES} products. Use the photos to compare shape, legs and upholstery with a supplier picture.`,
    needs: 'catalogue',
    input: z
      .strictObject({
        product_ids: z.array(z.uuid()).min(1).max(MAX_VISUALS, `Ask for at most ${MAX_VISUALS} products at a time`).describe('product_id values from search_catalogue_for_match.'),
        angles_per_product: z.union([z.literal(1), z.literal(2)]).default(1).describe(`1, or 2 for a second angle (at most ${MAX_TWO_ANGLES} products then).`),
      })
      .refine((a) => a.angles_per_product === 1 || a.product_ids.length <= MAX_TWO_ANGLES, {
        path: ['product_ids'],
        message: `With 2 angles ask for at most ${MAX_TWO_ANGLES} products at a time`,
      }),
    summary: (a) => `${a.product_ids.length} products${a.angles_per_product === 2 ? ', 2 angles' : ''}`,
    run: async (a, ctx) => {
      const ids = [...new Set(a.product_ids.map((id) => id.toLowerCase()))];
      const products = await ctx.rpc<DbProduct[]>('mcp_catalogue_products', { p_ids: ids });
      const shown = products.map((p) => ({ product: p, paths: mainPhotos(p, a.angles_per_product) }));
      const photos = await ctx.thumbnails(shown.flatMap((s) => s.paths));
      const content: McpContent[] = [];
      shown.forEach(({ product, paths }, i) => {
        const ready = paths.filter((path) => photos[path]);
        const lines = [visualCaption(i + 1, product) + (paths.length > 0 && ready.length === 0 ? ' · Photo could not be loaded' : '')];
        ready.forEach((path, n) => lines.push(`${n === 0 ? 'Photo link (1 hour)' : 'Second angle (1 hour)'}: ${ctx.photoUrl(path)}`));
        content.push({ type: 'text', text: assertSafePayload(lines.join('\n')) });
        for (const path of ready) content.push(picture(photos[path]));
      });
      const missing = ids.filter((id) => !products.some((p) => p.id === id));
      if (missing.length) content.push({ type: 'text', text: `Not in the catalogue: ${missing.join(', ')}` });
      return { content, count: products.length, seen: products.map((p) => p.name).join(', ') };
    },
  }),
  tool({
    name: 'get_product_stock_detail',
    title: 'Check one product',
    description:
      'Stock status of one product by product_id or product code (a colour code works too; dashes and case do not matter): every colour with its own availability, dimensions, material, MOQ, packing, and whether the product is hidden. include_thumbnails adds up to 4 colour photos.',
    needs: 'catalogue',
    input: z
      .strictObject({
        product_id: z.uuid().optional(),
        sku_code: z.string().trim().min(2).max(50).optional().describe('The INDFURN product or colour code.'),
        include_thumbnails: z.boolean().default(false),
      })
      .refine((a) => Boolean(a.product_id) !== Boolean(a.sku_code), 'Give either product_id or sku_code'),
    summary: (a) => a.sku_code ?? '',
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
      return { content, count: 1, seen: `${product.name} (${product.sku_code})` };
    },
  }),
  tool({
    name: 'get_catalogue_health',
    title: 'Catalogue health',
    description:
      'How complete and how available the catalogue is, in total, by brand and by category: live and hidden products, ready, limited, made to order and out of stock, products missing photos, dimensions or specifications, and the categories with the highest share out of stock. Counts only.',
    needs: 'catalogue',
    input: z.strictObject({}),
    run: async (_args, ctx) => {
      const d = await ctx.rpc<DbCatalogueHealth>('mcp_catalogue_health');
      return { content: [json(formatHealth(d))], count: d.categories.length };
    },
  }),
  tool({
    name: 'get_sales_briefing',
    title: 'Sales briefing',
    description:
      'For today, yesterday, this week (from Monday) or this month, in India time: customers attended (showroom, expo, phone, field), quotations issued, the most quoted products, categories and brands with pieces, and activity per salesperson. Counts only, no amounts and no customers.',
    needs: 'briefing',
    input: z.strictObject({ period: z.enum(PERIODS).default('today') }),
    summary: (a) => a.period.replace('_', ' '),
    run: async (a, ctx) => {
      const { from, to } = periodRange(a.period);
      const d = await ctx.rpc<DbSales>('mcp_sales_briefing', { p_from: from, p_to: to });
      return { content: [json(formatSales(d, { period: a.period, from, to }))], count: d.quotations };
    },
  }),
  tool({
    name: 'get_pending_summary',
    title: 'What is waiting',
    description:
      'Counts of what is waiting: products and changes to approve, dealers to approve, complaints awaiting a decision, live products missing photos, MOQ or packing, and dealers without a logo. An owner also gets the staff figures.',
    needs: 'briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => ({ content: [json(formatPending(await ctx.rpc<DbPending>('mcp_pending_summary')))] }),
  }),
  tool({
    name: 'get_complaints_summary',
    title: 'Open complaints',
    description:
      'Open dealer complaints: how many at each stage, how many are high priority, and up to 40 tickets with firm, product, stage, age in days and who each one is with. No amounts and no phone numbers.',
    needs: 'briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => {
      const d = await ctx.rpc<DbComplaints>('mcp_complaints_summary');
      return { content: [json(formatComplaints(d))], count: d.open };
    },
  }),
  tool({
    name: 'get_dealer_demand_summary',
    title: 'What dealers are saving',
    description:
      'The products most dealers have saved to their wishlist, with how many dealers saved each and whether it is in stock, and the same demand by brand and by category. No dealer is named.',
    needs: 'briefing',
    input: z.strictObject({}),
    run: async (_args, ctx) => {
      const d = await ctx.rpc<DbDemand>('mcp_demand_summary');
      return { content: [json(formatDemand(d))], count: d.products };
    },
  }),
];

export const findTool = (name: string) => TOOLS.find((t) => t.name === name);

/** What tools/list answers for a key. An assistant is told only about the tools its key can use. */
export function listTools(scope: McpScope) {
  return TOOLS.filter((t) => scopeAllows(scope, t.needs)).map((t) => {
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
